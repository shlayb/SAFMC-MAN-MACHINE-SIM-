// SPDX-License-Identifier: GPL-3.0-only
// Pilot Virtual (G-9, M5.5): menghasilkan perintah stick PWM (1000..2000) ke FlightController mode Angle.
// Bukan gerak linear: jalur melengkung (pure-pursuit + perlambatan tikungan), yaw menghadap arah terbang (FPV),
// serta sifat pilot manusia (tunda reaksi, penghalusan & batas laju stick, tremor kecil, noise persepsi, variasi tiap run).
// Semua parameter perilaku manusia berlabel ESTIMASI sampai dikalibrasi dengan rekaman terbang manusia (TBD).
// Modul murni tanpa Three.js, deterministik untuk seed yang sama.
import { rcLookup } from '../control/rc.js';
import { nedToArena } from '../world/arena.js';
import { makeRng } from '../mission/engine.js';
import { ArenaPlanner } from './planner.js';

export const MISSION_STRATEGIES = {
  green_first: 'Ice Cream dulu -> Oven (batch warna tunggal)',
  red_first: 'Oven dulu -> Ice Cream (batch warna tunggal)',
  mixed_ice_first: 'Campur 50/50 per trip (Ice Cream -> Oven)',
  mixed_oven_first: 'Campur 50/50 per trip (Oven -> Ice Cream)',
};

export const HUMAN_PILOT_ESTIMATE = {
  // Semua nilai di bawah adalah ESTIMASI (belum dikalibrasi dengan log terbang manusia)
  reactionDelayS: 0.12,       // tunda reaksi visual-motorik ~120 ms (rentang manusia 100-250 ms)
  perceptionPosNoiseM: 0.05,  // drift persepsi posisi FPV saat jelajah (m)
  perceptionVelNoiseMps: 0.06,// noise persepsi kecepatan (m/s)
  stickLpfHz: 7.0,            // bandwidth gerakan jempol manusia (Hz)
  stickSlewUsPerS: 2400,      // batas kecepatan gerak stick (us/s)
  tremorUs: 6.0,              // getaran halus jempol (us)
  cruiseSpeedMps: 3.0,        // kecepatan jelajah di koridor lurus (m/s)
  cornerSpeedMps: 1.3,        // kecepatan di tikungan tajam (m/s)
  cruiseAltM: 1.05,           // ketinggian terbang aman di bawah dinding 2 m
  pickupAltM: 0.50,           // hover rendah di zona pickup (menghindari sentuh lantai di luar zona)
  dropAltM: 0.55,             // hover rendah saat lepas payload (mengurangi pantulan)
  maxTiltCmdDeg: 28,          // kemiringan maksimal yang dipakai pilot dalam ruangan
  // Alur beanbag dengan mesin penarik (parkir di TOP BASE, kait 6 sekaligus)
  precisionGain: 0.5,         // gain posisi (1/s) saat hover presisi; lebih rendah = tanpa ayunan
  precisionBrakeMps2: 0.7,    // perlambatan saat mendekati tujuan; 1,4 membuat drone kelewatan dan bolak-balik (sesi 036)
  dockHoverAltM: 0.42,        // hover di atas TOP BASE sebelum turun
  dockTolM: 0.03,             // salah posisi yang diterima sebelum turun (corong menangkap ~0,045 m)
  dockTolYawDeg: 2,           // salah arah hidung yang diterima; pengait aman sampai +-2 derajat (tests/winch.test.js)
  dockDescendMps: 0.22,       // laju turun ke dok
  liftMps: 0.30,              // laju naik saat hook menarik 6 beanbag
  carrySpeedMps: 2.0,         // batas kecepatan saat payload berayun di hook
  carryTiltDeg: 15,           // batas kemiringan saat payload berayun di hook
  releaseHoldS: 0.6,          // tunggu ayunan mereda sebelum hook dibuka
  serveTolM: 0.08,            // salah posisi payload terhadap pusat counter 0,7 m sebelum hook dibuka
  serveDescendMps: 0.15,      // turun pelan dari dropAltM ke tinggi lepas setelah posisi tepat
  serveHoldS: 0.35,           // tunggu ayunan mereda sebelum melepas satu bola atau kubus
  source: 'estimasi',
};

const clamp = (x, lo, hi) => Math.min(hi, Math.max(lo, x));
const wrapPi = (a) => {
  while (a > Math.PI) a -= 2 * Math.PI;
  while (a < -Math.PI) a += 2 * Math.PI;
  return a;
};

/** Balikkan kurva rcLookup(defl, expo) ke stick deflection -500..500 (binary search). */
function invRcLookup(targetRc, expo) {
  const sgn = targetRc < 0 ? -1 : 1;
  const tgt = Math.min(500, Math.abs(targetRc));
  let lo = 0, hi = 500;
  for (let i = 0; i < 12; i++) {
    const mid = (lo + hi) * 0.5;
    if (rcLookup(mid, expo) < tgt) lo = mid;
    else hi = mid;
  }
  return sgn * (lo + hi) * 0.5;
}

/** Hitung sudut yaw NED (rad, 0 = Utara/+y arena, +pi/2 = Timur/+x arena) dari quaternion body->world. */
function yawFromQuat(q) {
  const [w, x, y, z] = q;
  return Math.atan2(2 * (w * z + x * y), 1 - 2 * (y * y + z * z));
}

function tiltCosFromQuat(q) {
  const [, x, y] = q;
  return Math.max(0.4, 1 - 2 * (x * x + y * y));
}

export class VirtualPilot {
  /**
   * arena: data/arena.json, controlCfg: data/control.json
   * opts: { seed, human, hoverThrottle01 }
   */
  constructor(arena, controlCfg, opts = {}) {
    this.arena = arena;
    this.controlCfg = controlCfg;
    this.planner = new ArenaPlanner(arena, { clearanceM: opts.clearanceM ?? 0.72 });
    this.params = { ...HUMAN_PILOT_ESTIMATE, ...(opts.human ?? {}) };
    this.seed = opts.seed ?? 1;
    this.strategy = opts.strategy ?? 'green_first';
    this.allowBatterySwap = opts.allowBatterySwap ?? true;
    this.tSwapS = opts.tSwapS ?? 15.0; // estimasi waktu ganti baterai di Launchpad (S-05)
    this.altMode = opts.altMode ?? 'off'; // 'off' | 'althold' | 'surface'
    this.maxTerrainFollowAltM = (controlCfg.althold?.max_terrain_follow_alt_cm?.value ?? 100) / 100;
    this.altholdDeadband = controlCfg.althold?.alt_hold_deadband?.value ?? 50;
    this.altholdMaxClimbMps = (controlCfg.althold?.climb_rate_cms?.value ?? 200) / 100;
    this.nominalHoverThr = opts.hoverThrottle01 ?? 0.33; // estimasi awal; adaptif via hoverTrim
    this.unitMassKg = opts.unitMassKg ?? 1.0; // untuk perkiraan throttle saat beanbag tergantung di hook
    this.expoRP = controlCfg.rc.rc_expo.value;
    this.expoY = controlCfg.rc.rc_yaw_expo.value;
    this.maxAngleDeg = controlCfg.angle_horizon.max_angle_deg.value;
    this.maxYawRateDps = controlCfg.rc.rate_yaw_x10dps.value * 10;
    this.idleUs = Math.trunc(
      controlCfg.rc.min_command.value +
      ((controlCfg.rc.max_throttle.value - controlCfg.rc.min_command.value) / 100) * controlCfg.rc.throttle_idle_percent.value
    );
    this.minCheck = controlCfg.rc.min_check.value;
    this.reset(this.seed);
  }

  reset(seed = this.seed) {
    this.seed = seed;
    this.rng = makeRng(seed);
    // Variasi kecil gaya pilot per run (konsistensi G-1)
    const jitter = () => (this.rng() - 0.5) * 2;
    this.runSpeedScale = 1.0 + 0.08 * jitter();
    this.runDelayS = Math.max(0.05, this.params.reactionDelayS * (1.0 + 0.15 * jitter()));

    this.time = 0;
    this.delayBuf = [];
    this.armStepCount = 0;
    this.armedIssued = false;

    // Noise persepsi Ornstein-Uhlenbeck (halus, tidak melompat acak per 500 us)
    this.ouPos = [0, 0, 0];
    this.ouVel = [0, 0, 0];
    this.ouTremor = [0, 0, 0, 0];

    // Keadaan filter stick jempol
    this.stick = { roll: 1500, pitch: 1500, yaw: 1500, throttle: 1000 };
    this.hoverTrim = 0; // adaptasi beban payload & sag baterai
    this.zInt = 0;

    // Otak misi
    this.phase = 'arming';
    this.task = null;
    this.path = [];
    this.pathIdx = 0;
    this.holdTimer = 0;
    this.waitSettleTimer = 0;
    this.swapTimer = 0;
    this.served = new Map(); // id payload yang sudah dilepas -> counter tujuannya
    this.statusText = 'menyiapkan arming';
  }

  /** Pilih tugas berikutnya berdasarkan strategi & status MissionEngine (G-1). */
  chooseNextTask(mission, droneXY) {
    const zoneById = (id) => this.arena.zones.find((z) => z.id === id);
    const carriedCount = (type) => mission.carried.filter((p) => p.type === type).length;
    const totalNeeded = (type) =>
      mission.orders.reduce((s, o) => s + Math.max(0, o.needs[type] - o.delivered[type]), 0);
    // Payload yang masih jatuh sudah dihitung untuk counter tujuannya, supaya counter yang sama tidak diberi dua kali
    const falling = (zoneId, type) => mission.dropped.filter((p) => !p.scored && p.type === type && this.served.get(p.id) === zoneId).length;
    const nearestServing = (type) => {
      const cands = mission.orders
        .filter((o) => o.delivered[type] + (mission.winch ? falling(o.zone, type) : 0) < o.needs[type])
        .map((o) => ({ order: o, zone: zoneById(o.zone) }));
      if (!cands.length) return null;
      cands.sort((a, b) =>
        Math.hypot(a.zone.center[0] - droneXY[0], a.zone.center[1] - droneXY[1]) -
        Math.hypot(b.zone.center[0] - droneXY[0], b.zone.center[1] - droneXY[1])
      );
      return cands[0];
    };

    // 1. Jika semua pesanan selesai -> pulang ke Launchpad
    if (mission.allOrdersCompleted() && mission.carried.length === 0) {
      return {
        kind: 'return_home',
        forSwap: false,
        targetXY: [...this.arena.launchpad_start.pos],
        altM: 0.4,
        label: 'misi selesai -> pulang Launchpad',
      };
    }

    const freeSlots = mission.opts.capacity - mission.carried.length;
    const greenStillNeeded = Math.max(0, totalNeeded('foam_ball') - mission.availableUnlockedToTake('foam_ball') - carriedCount('foam_ball') - carriedCount('green_beanbag'));
    const redStillNeeded = Math.max(0, totalNeeded('cube_beanbag') - mission.availableUnlockedToTake('cube_beanbag') - carriedCount('cube_beanbag') - carriedCount('red_beanbag'));
    const fieldGreen = mission.fieldPayloads.filter((p) => p.state === 'field' && p.type === 'green_beanbag').length;
    const fieldRed = mission.fieldPayloads.filter((p) => p.state === 'field' && p.type === 'red_beanbag').length;
    // Dengan mesin penarik, satu kali angkut = 6 payload sejenis, jadi hook harus kosong dulu
    const winch = mission.winch ?? null;
    const hookFree = !winch || !mission.carried.some((p) => p.external);
    const wantGreen = greenStillNeeded > 0 && fieldGreen > 0 && hookFree && (!winch || winch.pantry.available('green_beanbag'));
    const wantRed = redStillNeeded > 0 && fieldRed > 0 && hookFree && (!winch || winch.pantry.available('red_beanbag'));
    const winchTask = (st, pType, maxCount = 6) => ({
      kind: 'winch', stage: 'approach', timer: 0,
      station: st,
      zoneId: st.zoneId,
      targetXY: [...st.frame.center],
      altM: this.params.dockHoverAltM,
      payloadType: pType,
      maxCount,
      label: `menuju TOP BASE ${st.id} untuk ${pType}`,
    });
    const pantryTask = (pType) => {
      const z = zoneById('pickup_pantry');
      if (winch) return winchTask(winch.pantry, pType);
      return {
        kind: 'pickup',
        zoneId: z.id,
        targetXY: [...z.center],
        altM: this.params.pickupAltM,
        payloadType: pType,
        count: 1,
        label: `ambil ${pType} di Pantry`,
      };
    };

    // Pilih warna beanbag di pantry sesuai strategi
    const pickPantryType = () => {
      if (!wantGreen && !wantRed) return null;
      if (wantGreen && !wantRed) return 'green_beanbag';
      if (wantRed && !wantGreen) return 'red_beanbag';
      if (this.strategy === 'red_first') return 'red_beanbag';
      if (winch) return this.strategy === 'mixed_oven_first' ? 'red_beanbag' : 'green_beanbag'; // satu warna per angkut, tidak bisa campur
      if (this.strategy === 'mixed_ice_first') {
        return carriedCount('green_beanbag') <= carriedCount('red_beanbag') ? 'green_beanbag' : 'red_beanbag';
      }
      if (this.strategy === 'mixed_oven_first') {
        return carriedCount('red_beanbag') <= carriedCount('green_beanbag') ? 'red_beanbag' : 'green_beanbag';
      }
      return 'green_beanbag'; // green_first
    };

    // 1b. Jika masih di sisi pantry/launchpad (y < 5), penuhi kapasitas beanbag dulu sebelum keluar red line
    if (droneXY[1] < 5 && mission.trips < mission.maxTrips && freeSlots > 0) {
      const pType = pickPantryType();
      if (pType) return pantryTask(pType);
    }

    // 2. Jika membawa foam_ball atau cube_beanbag -> antar ke serving counter terdekat yang butuh
    const serveOrder = this.strategy === 'red_first' || this.strategy === 'mixed_oven_first'
      ? ['cube_beanbag', 'foam_ball']
      : ['foam_ball', 'cube_beanbag'];
    for (const type of serveOrder) {
      if (carriedCount(type) > 0) {
        const hit = nearestServing(type);
        const st = winch?.stationFor(type);
        if (hit && st) {
          const item = this.pickServeItem(mission, type);
          return {
            kind: 'drop',
            zoneId: hit.zone.id,
            targetXY: [...hit.zone.center],
            altM: st.station.release.altitude_m.value,
            payloadType: type,
            itemId: item,
            count: 1,
            label: `antar ${type} -> ${hit.zone.id}`,
          };
        }
        if (hit) {
          return {
            kind: 'drop',
            zoneId: hit.zone.id,
            targetXY: [...hit.zone.center],
            altM: this.params.dropAltM,
            payloadType: type,
            count: Math.min(carriedCount(type), hit.order.needs[type] - hit.order.delivered[type]),
            label: `antar ${type} -> ${hit.zone.id}`,
          };
        }
      }
    }

    // 3. Jalur Ice Cream vs Oven sesuai urutan strategi
    const checkIceCream = () => {
      if (carriedCount('green_beanbag') > 0) {
        const z = zoneById('drop_ice_cream_maker');
        return {
          kind: 'drop',
          zoneId: z.id,
          targetXY: [...z.center],
          altM: this.params.dropAltM,
          payloadType: 'green_beanbag',
          count: carriedCount('green_beanbag'),
          label: 'antar green_beanbag -> Ice Cream Maker',
        };
      }
      const availFoam = mission.availableUnlockedToTake('foam_ball');
      const needFoam = Math.max(0, totalNeeded('foam_ball') - carriedCount('foam_ball'));
      const foamSt = winch?.stationFor('foam_ball');
      if (foamSt) return availFoam > 0 && needFoam > 0 && hookFree && foamSt.available('foam_ball') ? winchTask(foamSt, 'foam_ball', needFoam) : null;
      if (availFoam > 0 && needFoam > 0 && freeSlots > 0) {
        const z = zoneById('pickup_ice_cream_maker');
        return {
          kind: 'pickup',
          zoneId: z.id,
          targetXY: [...z.center],
          altM: this.params.pickupAltM,
          payloadType: 'foam_ball',
          count: Math.min(availFoam, needFoam, freeSlots),
          label: 'ambil foam_ball di Ice Cream Maker',
        };
      }
      return null;
    };

    const checkOven = () => {
      if (carriedCount('red_beanbag') > 0) {
        const z = zoneById('drop_oven');
        return {
          kind: 'drop',
          zoneId: z.id,
          targetXY: [...z.center],
          altM: this.params.dropAltM,
          payloadType: 'red_beanbag',
          count: carriedCount('red_beanbag'),
          label: 'antar red_beanbag -> Oven',
        };
      }
      const availCube = mission.availableUnlockedToTake('cube_beanbag');
      const needCube = Math.max(0, totalNeeded('cube_beanbag') - carriedCount('cube_beanbag'));
      const cubeSt = winch?.stationFor('cube_beanbag');
      if (cubeSt) return availCube > 0 && needCube > 0 && hookFree && cubeSt.available('cube_beanbag') ? winchTask(cubeSt, 'cube_beanbag', needCube) : null;
      if (availCube > 0 && needCube > 0 && freeSlots > 0) {
        const z = zoneById('pickup_oven');
        return {
          kind: 'pickup',
          zoneId: z.id,
          targetXY: [...z.center],
          altM: this.params.pickupAltM,
          payloadType: 'cube_beanbag',
          count: Math.min(availCube, needCube, freeSlots),
          label: 'ambil cube_beanbag di Oven',
        };
      }
      return null;
    };

    const ovenFirst = this.strategy === 'red_first' || this.strategy === 'mixed_oven_first';
    const legA = ovenFirst ? checkOven() : checkIceCream();
    if (legA) return legA;
    const legB = ovenFirst ? checkIceCream() : checkOven();
    if (legB) return legB;

    // 7. Jika ada payload yang masih melayang/belum berhenti -> tunggu sebentar di tempat
    if (mission.dropped.some((p) => !p.resting)) {
      return {
        kind: 'wait_settle',
        targetXY: [...droneXY],
        altM: this.params.cruiseAltM,
        label: 'menunggu payload berhenti',
      };
    }

    // 8. Kembali ke pantry untuk mengambil beanbag berikutnya (jika trip < maxTrips)
    if (mission.trips < mission.maxTrips && freeSlots > 0) {
      const pType = pickPantryType();
      if (pType) return pantryTask(pType);
    }

    // Selesai / tidak ada tugas tersisa -> pulang
    return {
      kind: 'return_home',
      forSwap: false,
      targetXY: [...this.arena.launchpad_start.pos],
      altM: 0.4,
      label: 'pulang ke Launchpad',
    };
  }

  /** Pilih bola/kubus yang dilepas berikutnya: yang membuat sisa beban paling seimbang di keenam hook. */
  pickServeItem(mission, type) {
    const hooks = mission.winch.servos.hooks;
    const all = mission.carriedBodies().filter((q) => !mission.winch.releasing(q.b));
    const cand = all.filter((q) => q.b.type === type);
    let best = null, bestM = Infinity;
    for (const q of cand) {
      let mx = 0, my = 0;
      for (const o of all) if (o !== q) { mx += o.b.m * hooks[o.b.hook].c; my += o.b.m * hooks[o.b.hook].s; }
      const m = Math.hypot(mx, my);
      if (m < bestM - 1e-9) { bestM = m; best = q.b.item.id; }
    }
    return best;
  }

  /**
   * Urutan ambil payload dengan mesin penarik: hover -> turun ke TOP BASE -> disarm & motor menarik 6 payload
   * -> arm -> naik pelan sehingga hook masuk ke oval. Mengembalikan { rc, actions } saat motor drone mati,
   * atau { targetAlt, yaw, speedLimit } untuk diteruskan ke kendali terbang.
   */
  stepWinchTask(mission, dt, s) {
    const t = this.task, w = t.station, P = this.params;
    const say = (stage, text) => { t.stage = stage; t.timer = 0; this.statusText = text; };
    const grounded = (arm, pickup) => {
      this.stick = { roll: 1500, pitch: 1500, yaw: 1500, throttle: 1000 };
      return {
        rc: { ...this.stick, arm, kill: false, linkOk: true, mode: 'angle', altMode: this.altMode },
        actions: { pickup, drop: false, preferredPickupType: t.payloadType, maxCount: t.maxCount },
        status: this.statusText,
      };
    };
    const yaw = w.alignedYaw(s.psi) + w.yawBias(t.payloadType);
    t.timer += dt;

    if (t.stage === 'approach') {
      if (s.dist > 0.9) { t.timer = 0; return { targetAlt: P.cruiseAltM }; }
      const steady = s.dist < P.dockTolM && s.speed < 0.12 && Math.abs(s.z - P.dockHoverAltM) < 0.12
        && Math.abs(wrapPi(yaw - s.psi)) < (P.dockTolYawDeg * Math.PI) / 180;
      if (!steady) t.timer = 0;
      if (t.timer > 0.25) { t.altRef = s.z; say('descend', 'turun ke TOP BASE'); }
      return { targetAlt: P.dockHoverAltM, yaw };
    }
    if (t.stage === 'descend') {
      if (w.docked) { say('pull', `parkir, spool menarik 6 ${t.payloadType}`); return grounded(false, true); }
      const missed = !w.inFunnel && s.z < w.funnel.topZ + 0.03 && s.dist > w.funnel.captureR - 0.003;
      if (missed || t.timer > 6) { say('approach', 'meleset, naik dan coba lagi'); return { targetAlt: P.dockHoverAltM, yaw }; }
      t.altRef = Math.max(0, t.altRef - P.dockDescendMps * dt);
      return { targetAlt: t.altRef, yaw };
    }
    if (t.stage === 'pull') {
      const ready = w.readyGroup() !== 0;
      if (!ready) t.timer = 0;
      if (t.timer > 0.3) say('arm', 'payload di pusat, arm lagi');
      return grounded(false, !ready);
    }
    if (t.stage === 'arm') {
      if (t.timer > 0.1) { t.altRef = s.z; say('lift', 'naik, hook masuk ke pengait'); }
      return grounded(true, false);
    }
    // lift
    t.altRef = Math.min(P.cruiseAltM, t.altRef + P.liftMps * dt);
    if (s.z > 0.7 || t.timer > 8) this.task = null; // lanjut mengantar; yang tertinggal dicatat MissionEngine
    return { targetAlt: t.altRef, yaw };
  }

  /** Konversi throttle motor 0..1 ke raw PWM stick (1000..2000). */
  throttle01ToRawUs(thr01) {
    const motorUs = 1000 + 1000 * clamp(thr01, 0, 1);
    const span = this.controlCfg.rc.max_throttle.value - this.idleUs;
    const raw = this.minCheck + ((2000 - this.minCheck) * (motorUs - this.idleUs)) / span;
    return clamp(raw, 1000, 2000);
  }

  /**
   * Satu langkah kendali pilot virtual.
   * Mengembalikan { rc: { roll, pitch, yaw, throttle, arm, kill, linkOk, mode }, actions: { pickup, drop, preferredPickupType, preferredDropType }, status }.
   */
  step(droneState, dt, mission = null, opts = {}) {
    this.time += dt;

    // 1. Rekam state aktual ke delay ring buffer (tunda reaksi manusia)
    const [axTrue, ayTrue, azTrue] = nedToArena(droneState.slice(0, 3));
    const vxTrue = droneState[4], vyTrue = droneState[3], vzTrue = -droneState[5];
    const qTrue = [droneState[6], droneState[7], droneState[8], droneState[9]];
    const psiTrue = yawFromQuat(qTrue);
    const cosTilt = tiltCosFromQuat(qTrue);
    const soc = droneState[17];

    this.delayBuf.push({ t: this.time, p: [axTrue, ayTrue, azTrue], v: [vxTrue, vyTrue, vzTrue], psi: psiTrue });
    while (this.delayBuf.length > 2 && this.time - this.delayBuf[1].t >= this.runDelayS) {
      this.delayBuf.shift();
    }
    const delayed = this.delayBuf[0];

    // 2. Perbarui noise persepsi & tremor (proses Ornstein-Uhlenbeck halus)
    const gauss = () => {
      // Box-Muller cepat (deterministik dari this.rng)
      const u1 = Math.max(1e-7, this.rng());
      const u2 = this.rng();
      return Math.sqrt(-2 * Math.log(u1)) * Math.cos(2 * Math.PI * u2);
    };
    const ouStep = (arr, tau, sigma) => {
      const a = Math.exp(-dt / tau);
      const s = sigma * Math.sqrt(Math.max(0, 1 - a * a));
      for (let i = 0; i < arr.length; i++) arr[i] = a * arr[i] + s * gauss();
    };
    ouStep(this.ouPos, 0.8, this.params.perceptionPosNoiseM);
    ouStep(this.ouVel, 0.4, this.params.perceptionVelNoiseMps);
    ouStep(this.ouTremor, 0.08, this.params.tremorUs);

    // Fase 0: Arming di lantai (throttle rendah 1000 us dulu agar FlightController mau arm)
    if (this.phase === 'arming') {
      this.armStepCount++;
      this.stick = { roll: 1500, pitch: 1500, yaw: 1500, throttle: 1000 };
      if (this.armStepCount >= Math.max(4, Math.round(0.05 / dt))) {
        this.phase = 'takeoff';
        this.statusText = 'lepas landas';
      }
      return {
        rc: { ...this.stick, arm: true, kill: false, linkOk: true, mode: 'angle', altMode: this.altMode },
        actions: { pickup: false, drop: false },
        status: this.statusText,
      };
    }

    // Fase ganti baterai di Launchpad (S-05): disarm, tunggu tSwapS, lalu arm & lanjut misi
    if (this.phase === 'swapping') {
      this.swapTimer += dt;
      let doSwap = false;
      this.statusText = `ganti baterai (${Math.max(0, this.tSwapS - this.swapTimer).toFixed(0)}s)`;
      if (this.swapTimer >= this.tSwapS) {
        doSwap = true;
        this.swapTimer = 0;
        this.phase = 'arming';
        this.armStepCount = 0;
        this.task = null;
        this.statusText = 'baterai baru -> lepas landas';
      }
      return {
        rc: { roll: 1500, pitch: 1500, yaw: 1500, throttle: 1000, arm: false, kill: false, linkOk: true, mode: 'angle', altMode: this.altMode },
        actions: { pickup: false, drop: false, swapBattery: doSwap },
        status: this.statusText,
      };
    }

    // Jika baterai kritis atau misi selesai -> mendarat & disarm di Launchpad
    if (this.phase === 'done') {
      return {
        rc: { roll: 1500, pitch: 1500, yaw: 1500, throttle: 1000, arm: false, kill: false, linkOk: true, mode: 'angle', altMode: this.altMode },
        actions: { pickup: false, drop: false, swapBattery: false },
        status: 'misi selesai (disarmed)',
      };
    }

    // 3. Pilih / jalankan tugas misi atau waypoint manual
    let goalXY = opts.waypointXY ?? [axTrue, ayTrue];
    let targetAlt = this.params.cruiseAltM;
    let pickupCmd = false;
    let dropCmd = false;
    let prefPick = null;
    let prefDrop = null;
    let holdYaw = null;
    let dropItemId = null;
    let straightUp = false;
    const carrying = mission?.winch ? mission.carried.some((p) => p.external) : false;
    const floorZ = mission?.floorZM ?? 0;

    if (this.phase === 'takeoff') {
      goalXY = [axTrue, ayTrue];
      targetAlt = this.altMode === 'surface' ? Math.min(this.params.cruiseAltM, this.maxTerrainFollowAltM * 0.9) : this.params.cruiseAltM;
      if (azTrue >= targetAlt * 0.75) {
        this.phase = 'fly';
        this.task = null;
      }
    } else if (mission) {
      // Cek baterai rendah: pulang ke Launchpad untuk ganti baterai (S-05) jika < 20%
      if (soc < 0.20 && (!this.task || this.task.kind !== 'return_home')) {
        this.task = {
          kind: 'return_home',
          forSwap: this.allowBatterySwap && !mission.allOrdersCompleted(),
          targetXY: [...this.arena.launchpad_start.pos],
          altM: 0.4,
          label: 'baterai rendah -> pulang Launchpad',
        };
        this.path = this.planner.plan([axTrue, ayTrue], this.task.targetXY);
        this.pathIdx = 0;
        this.holdTimer = 0;
        this.statusText = this.task.label;
      }

      if (!this.task) {
        this.task = this.chooseNextTask(mission, [axTrue, ayTrue]);
        this.path = this.planner.plan([axTrue, ayTrue], this.task.targetXY);
        this.pathIdx = 0;
        this.holdTimer = 0;
        this.statusText = this.task.label;
      }

      goalXY = this.task.targetXY;
      const serve = this.task.itemId ? mission.carriedBodies().find((q) => q.b.item.id === this.task.itemId) : null;
      if (serve) {
        // yang dibidik ke pusat counter adalah tengah sebaran letak akhir payload (termasuk terguling), bukan pusat drone
        const h = mission.winch.servos.hooks[serve.b.hook], st = serve.st;
        const R = st.frame.unitRotation(qTrue), [r, side] = st.station.release.landing_offset_mm.value.map((v) => v / 1000);
        const ux = r * h.c - side * h.s, uy = r * h.s + side * h.c;
        const [n, e] = st.frame.vecToNed([R[0] * ux + R[1] * uy, R[3] * ux + R[4] * uy, 0]);
        goalXY = [goalXY[0] - e, goalXY[1] - n];
      }
      const distGoal = Math.hypot(goalXY[0] - axTrue, goalXY[1] - ayTrue);
      const horizSpd = Math.hypot(vxTrue, vyTrue);

      // Ketinggian: jelajah aman 1,05 m saat jauh; turun halus hanya saat sudah sangat dekat target
      targetAlt = distGoal < 0.9 ? this.task.altM : this.params.cruiseAltM;

      if (this.task.kind === 'wait_settle') {
        if (!mission.dropped.some((p) => !p.resting)) {
          this.task = null;
        }
      } else if (this.task.kind === 'winch') {
        const r = this.stepWinchTask(mission, dt, { dist: distGoal, speed: horizSpd, z: azTrue, psi: psiTrue });
        if (r.rc) return r;
        targetAlt = r.targetAlt;
        holdYaw = r.yaw ?? null;
        // Di dalam corong: naik lurus tanpa koreksi posisi, supaya hook tidak bergeser keluar dari pengait
        straightUp = this.task?.stage === 'lift' && this.task.station.inFunnel;
      } else if (this.task.kind === 'pickup') {
        const beforeCount = mission.carried.length;
        if (distGoal < 0.85 && azTrue <= this.task.altM + 0.45 && horizSpd < 0.7) {
          pickupCmd = true;
          prefPick = this.task.payloadType;
          // Cek apakah sudah memenuhi target pickup atau kapasitas penuh atau stok habis
          const avail = mission.findEligibleFieldPayload(this.task.zoneId, this.task.payloadType);
          if (!avail || mission.carried.length >= mission.opts.capacity) {
            this.task = null;
          } else if (this.task._startCarried === undefined) {
            this.task._startCarried = beforeCount;
          } else if (beforeCount - this.task._startCarried >= this.task.count) {
            this.task = null;
          }
        }
      } else if (this.task.kind === 'drop') {
        // 6 beanbag jatuh melingkar (radius ~0,26 m) di zona 1,4 m, jadi posisi harus lebih tepat
        const tolXY = serve ? this.params.serveTolM : this.task.zoneId.startsWith('serving_') ? 0.18 : carrying ? 0.2 : 0.35;
        if (serve) {
          // mendekat di dropAltM, lalu turun pelan ke tinggi lepas supaya payload tidak menyentuh lantai
          const from = this.params.dropAltM, ref = this.task.altRef ?? from;
          this.task.altRef = distGoal < 0.2 ? Math.max(this.task.altM, ref - this.params.serveDescendMps * dt) : from;
          if (distGoal < 0.9) targetAlt = this.task.altRef;
        }
        // tinggi lepas menentukan sebaran jatuh; batasnya baru dilonggarkan bila drone lama tidak bisa pas
        if (serve) this.task.waitS = distGoal < 0.2 ? (this.task.waitS ?? 0) + dt : 0;
        const altOk = serve
          ? azTrue < this.task.altM + Math.min(0.13, 0.03 + 0.01 * Math.max(0, this.task.waitS - 3)) && azTrue > this.task.altM - 0.07
          : Math.abs(azTrue - this.task.altM) < 0.25;
        const hasType = this.task.itemId ? serve != null : mission.carried.some((p) => p.type === this.task.payloadType);
        if (!hasType) {
          this.task = null;
        } else if (distGoal < tolXY && altOk && horizSpd < (serve ? 0.1 : 0.28)) {
          this.holdTimer += dt;
          dropCmd = !carrying || this.holdTimer > (serve ? this.params.serveHoldS : this.params.releaseHoldS);
          if (dropCmd && serve) { dropItemId = this.task.itemId; this.served.set(dropItemId, this.task.zoneId); }
          prefDrop = this.task.payloadType;
        } else this.holdTimer = 0;
      } else if (this.task.kind === 'return_home') {
        if (distGoal < 0.6 && horizSpd < 0.4) {
          targetAlt = 0.0;
          if (azTrue <= floorZ + 0.06) {
            if (this.task.forSwap) {
              this.phase = 'swapping';
              this.swapTimer = 0;
            } else {
              this.phase = 'done';
            }
          }
        }
      }
    } else if (opts.waypointXY) {
      if (!this.path.length || Math.hypot(this.path[this.path.length - 1][0] - goalXY[0], this.path[this.path.length - 1][1] - goalXY[1]) > 0.25) {
        this.path = this.planner.plan([axTrue, ayTrue], goalXY);
        this.pathIdx = 0;
      }
      targetAlt = opts.altM ?? this.params.cruiseAltM;
    }

    // 4. Pure-pursuit di sepanjang jalur melengkung (bukan gerak garis lurus kaku)
    const distToGoal = Math.hypot(goalXY[0] - delayed.p[0], goalXY[1] - delayed.p[1]);
    // Skala noise persepsi mengecil saat hover presisi dekat target (mata fokus ke zona)
    const focusScale = clamp(distToGoal / 1.5, 0.25, 1.0);
    const px = delayed.p[0] + this.ouPos[0] * focusScale;
    const py = delayed.p[1] + this.ouPos[1] * focusScale;
    const pz = delayed.p[2] + this.ouPos[2] * 0.4 * focusScale;
    const vx = delayed.v[0] + this.ouVel[0] * focusScale;
    const vy = delayed.v[1] + this.ouVel[1] * focusScale;
    const vz = delayed.v[2] + this.ouVel[2] * 0.5 * focusScale;
    const psi = delayed.psi;

    // Dok dan lepas beanbag butuh hover presisi; tugas lain memakai gain lama
    const precise = this.task?.kind === 'winch' || (carrying && this.task?.kind === 'drop');
    const hoverGain = precise ? this.params.precisionGain : 0.95;

    let targetPt = goalXY;
    let desiredSpd = 0;
    let lookYaw = psi;

    if (this.path.length >= 2 && distToGoal > 0.45) {
      // Maju ke titik terdekat dalam ~2 m di depan. Mencari berjendela, bukan satu-satu: di belokan tajam titik
      // sesudah ujung belokan menjauh dulu sebelum mendekat, sehingga indeks bisa macet dan drone berbalik arah.
      let best = this.pathIdx, bestD = Infinity;
      for (let i = this.pathIdx; i < Math.min(this.path.length, this.pathIdx + 7); i++) {
        const d = Math.hypot(this.path[i][0] - px, this.path[i][1] - py);
        if (d <= bestD) { bestD = d; best = i; }
      }
      this.pathIdx = best;
      // Titik look-ahead ~1.1 m di depan pada jalur
      const lookAhead = clamp(0.8 + 0.35 * Math.hypot(vx, vy), 0.7, 1.5);
      let li = this.pathIdx;
      while (li < this.path.length - 1 && Math.hypot(this.path[li][0] - px, this.path[li][1] - py) < lookAhead) {
        li++;
      }
      targetPt = this.path[li];

      // Hitung kelengkungan di depan untuk perlambatan di tikungan (sifat manusia)
      const i0 = Math.max(0, li - 2);
      const i1 = li;
      const i2 = Math.min(this.path.length - 1, li + 3);
      let turnAngle = 0;
      if (i2 > i1 && i1 > i0) {
        const a1 = Math.atan2(this.path[i1][0] - this.path[i0][0], this.path[i1][1] - this.path[i0][1]);
        const a2 = Math.atan2(this.path[i2][0] - this.path[i1][0], this.path[i2][1] - this.path[i1][1]);
        turnAngle = Math.abs(wrapPi(a2 - a1));
      }
      const turnFactor = clamp(1 - turnAngle / (Math.PI * 0.55), 0.35, 1.0);
      const dWall = this.planner.wallDistance(px, py);
      const wallFactor = clamp((dWall - 0.5) / 1.0, 0.45, 1.0);
      const maxCruise = Math.min(this.params.cruiseSpeedMps, carrying ? this.params.carrySpeedMps : Infinity) * this.runSpeedScale;
      const curveSpd = this.params.cornerSpeedMps + (maxCruise - this.params.cornerSpeedMps) * turnFactor * wallFactor;
      const brakeSpd = Math.sqrt(2 * this.params.precisionBrakeMps2 * Math.max(0, distToGoal - 0.1));
      desiredSpd = Math.min(curveSpd, brakeSpd);

      // FPV look-ahead yaw: hidung mengarah ke depan lintasan
      const yawIdx = Math.min(this.path.length - 1, li + 2);
      const dxY = this.path[yawIdx][0] - px;
      const dyY = this.path[yawIdx][1] - py;
      if (Math.hypot(dxY, dyY) > 0.35) {
        lookYaw = Math.atan2(dxY, dyY); // NED yaw: 0 = +y (Utara), +pi/2 = +x (Timur)
      }
    } else {
      // Hover & penempatan halus di target
      targetPt = goalXY;
      desiredSpd = Math.min(1.2, distToGoal * (precise ? hoverGain : 1.3));
    }

    if (holdYaw !== null) lookYaw = holdYaw;

    // 5. Kendali luar kaskade posisi -> kecepatan -> percepatan dunia (Arena x=E, y=N)
    // Ditala agar tetap stabil dengan tunda reaksi manusia (~120 ms) + lag Angle mode INAV
    const ex = targetPt[0] - px;
    const ey = targetPt[1] - py;
    const ed = Math.hypot(ex, ey);
    const vHover = Math.min(desiredSpd, ed * hoverGain);
    const vDesX = ed > 0.02 ? (ex / ed) * (distToGoal > 0.6 ? desiredSpd : vHover) : 0;
    const vDesY = ed > 0.02 ? (ey / ed) * (distToGoal > 0.6 ? desiredSpd : vHover) : 0;

    const kv = 1.35;
    let aE = kv * (vDesX - vx);
    let aN = kv * (vDesY - vy);
    const maxTiltDeg = Math.min(this.params.maxTiltCmdDeg, carrying ? this.params.carryTiltDeg : Infinity);
    const aMax = 9.80665 * Math.tan((maxTiltDeg * Math.PI) / 180);
    if (straightUp) aE = aN = 0;
    const aHoriz = Math.hypot(aE, aN);
    if (aHoriz > aMax) {
      aE = (aE / aHoriz) * aMax;
      aN = (aN / aHoriz) * aMax;
    }

    // Proyeksikan percepatan horizontal ke frame heading drone (psi)
    const cP = Math.cos(psi), sP = Math.sin(psi);
    const aFwd = aN * cP + aE * sP;
    const aRight = -aN * sP + aE * cP;

    const pitchDeg = clamp((Math.atan2(aFwd, 9.80665) * 180) / Math.PI, -this.params.maxTiltCmdDeg, this.params.maxTiltCmdDeg);
    const rollDeg = clamp((Math.atan2(aRight, 9.80665) * 180) / Math.PI, -this.params.maxTiltCmdDeg, this.params.maxTiltCmdDeg);

    // Yaw rate target -> stick yaw (belok halus agar seperti pilot FPV)
    const yawErr = straightUp ? 0 : wrapPi(lookYaw - psi);
    const yawRateCmdDps = clamp(((yawErr * 180) / Math.PI) * 1.8, -140, 140);

    // 6. Kendali ketinggian sesuai mode throttle: manual ('off'), NAV ALTHOLD ('althold'), atau SURFACE ('surface')
    if (this.altMode === 'surface') {
      targetAlt = Math.min(targetAlt, this.maxTerrainFollowAltM * 0.95);
    }
    const ez = targetAlt - pz;
    let rawThrTargetUs;
    if (this.altMode === 'surface') {
      // INAV SURFACE: posisi stick throttle langsung memetakan target AGL 0..max_terrain_follow_alt
      const frac = clamp(targetAlt / Math.max(0.2, this.maxTerrainFollowAltM), 0, 1);
      rawThrTargetUs = this.minCheck + (2000 - this.minCheck) * frac;
    } else if (this.altMode === 'althold') {
      // INAV NAV ALTHOLD: tengah (~1500) menahan tinggi; dorong di luar deadband untuk naik/turun
      // titik netral FlightController = stick 1500; 1550 membuat perintah turun kecil tenggelam di deadband
      const rcMidRaw = mission?.winch ? 1500 : 1550;
      if (Math.abs(ez) < 0.06 && Math.abs(vz) < 0.2) {
        rawThrTargetUs = rcMidRaw;
      } else {
        const climbDes = clamp(ez * 1.4, -this.altholdMaxClimbMps, this.altholdMaxClimbMps);
        const sign = climbDes >= 0 ? 1 : -1;
        const mag = (Math.abs(climbDes) / this.altholdMaxClimbMps) * 350;
        rawThrTargetUs = clamp(rcMidRaw + sign * (this.altholdDeadband + 15 + mag), 1000, 2000);
      }
    } else {
      // unit bercorong lebih rendah 10 cm dari pusatnya, jadi turun lebih pelan agar tidak menyentuh lantai
      const vzDes = mission?.winch ? clamp(ez * 0.7, -0.4, 0.8) : clamp(ez * 1.2, -1.4, 1.4);
      const azCmd = clamp(1.9 * (vzDes - vz), -4.0, 5.5);
      if (targetAlt > 0.1) {
        // unit terbang berubah berat 65%: trim mengejar galat laju naik/turun, bukan galat tinggi, agar tidak windup
        const rate = mission?.winch ? (vzDes - vz) * 0.028 : ez * 0.04;
        this.hoverTrim = clamp(this.hoverTrim + rate * dt, -0.08, 0.3);
      }
      // unit terbang: pilot memperhitungkan beban di hook dan tegangan baterai yang turun (terlihat di OSD)
      const sag = mission?.winch ? 1 + 0.27 * (1 - soc) : 1;
      const hoverEst = this.nominalHoverThr * sag * Math.sqrt(1 + (mission?.hangingMassKg ?? 0) / this.unitMassKg) + this.hoverTrim;
      const thrustRatio = Math.max(0.08, (9.80665 + azCmd) / (9.80665 * cosTilt));
      const thr01 = clamp(hoverEst * Math.sqrt(thrustRatio), 0.12, 0.88);
      rawThrTargetUs = this.throttle01ToRawUs(thr01);
    }

    // 7. Konversi ke raw stick PWM (memperhitungkan kurva expo INAV)
    const rcRollTarget = (rollDeg / this.maxAngleDeg) * 500;
    const rcPitchTarget = (pitchDeg / this.maxAngleDeg) * 500;
    const rcYawTarget = (yawRateCmdDps / this.maxYawRateDps) * 500; // +rawYaw -> putar kanan

    const rawCmd = {
      roll: clamp(1500 + invRcLookup(rcRollTarget, this.expoRP) + this.ouTremor[0], 1000, 2000),
      pitch: clamp(1500 + invRcLookup(rcPitchTarget, this.expoRP) + this.ouTremor[1], 1000, 2000),
      yaw: clamp(1500 + invRcLookup(rcYawTarget, this.expoY) + this.ouTremor[2], 1000, 2000),
      throttle: clamp(rawThrTargetUs + this.ouTremor[3] * 0.5, 1000, 2000),
    };

    // 8. Penghalusan & batas laju gerak jempol manusia
    const rcTau = 1 / (2 * Math.PI * this.params.stickLpfHz);
    const alpha = dt / (rcTau + dt);
    const maxStep = this.params.stickSlewUsPerS * dt;
    for (const k of ['roll', 'pitch', 'yaw', 'throttle']) {
      const filt = this.stick[k] + alpha * (rawCmd[k] - this.stick[k]);
      this.stick[k] += clamp(filt - this.stick[k], -maxStep, maxStep);
    }

    return {
      rc: { ...this.stick, arm: true, kill: false, linkOk: true, mode: 'angle', altMode: this.altMode },
      actions: {
        pickup: pickupCmd,
        drop: dropCmd,
        preferredPickupType: prefPick,
        preferredDropType: prefDrop,
        dropItemId,
      },
      status: this.statusText,
      path: this.path,
    };
  }
}
