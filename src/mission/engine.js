// SPDX-License-Identifier: GPL-3.0-only
// Mesin misi, aturan, skoring, pelanggaran, dan manajemen drone/baterai [PRD 5.5, 5.6, M-01..M-09, S-01..S-08].
// Modul murni tanpa Three.js, deterministik.
import { massProperties } from '../physics/mass.js';
import {
  nedToArena,
  getRegionAt,
  getZoneAt,
  isFloorContactAllowed,
  crossedRedLineOut,
  resolveDroneCollisions,
  DEFAULT_WORLD_PARAMS,
} from '../world/arena.js';
import { spawnDroppedPayload, stepPayload, REST_CRITERIA_ESTIMATE } from '../world/payload.js';
import { WinchSystem } from '../world/winch.js';

/** Payload yang dilepas sekaligus; sisanya satu hook per perintah. */
const GROUP_BULK = new Set(['green_beanbag', 'red_beanbag']);
const dist2 = ({ b, st }, [cx, cy]) => { const [x, y] = st.bodyArenaXY(b); return (x - cx) ** 2 + (y - cy) ** 2; };

/** Generator acak deterministik Mulberry32 untuk pengacakan pesanan (M-07). */
export function makeRng(seed = 1) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * Buat pesanan untuk 6 serving counter (M-07).
 * Format resmi tiap counter masih TBD di data/mission.json.
 * Default estimasi: tiap counter meminta 1 foam_ball + 1 cube_beanbag (total 6 bola + 6 kubus).
 * Jika preset === 'random', 6 bola dan 6 kubus dibagi acak dengan seed (min 1 item per counter).
 */
export function createServingOrders({ preset = 'balanced', seed = 42 } = {}) {
  const zones = ['serving_1', 'serving_2', 'serving_3', 'serving_4', 'serving_5', 'serving_6'];
  if (preset !== 'random') {
    return zones.map((zone) => ({
      zone,
      needs: { foam_ball: 1, cube_beanbag: 1 },
      delivered: { foam_ball: 0, cube_beanbag: 0 },
      completed: false,
    }));
  }
  const rng = makeRng(seed);
  const orders = zones.map((zone) => ({
    zone,
    needs: { foam_ball: 0, cube_beanbag: 0 },
    delivered: { foam_ball: 0, cube_beanbag: 0 },
    completed: false,
  }));
  // Pastikan tiap counter punya minimal 1 item, lalu sebar sisa 6 bola + 6 kubus
  const bag = [...Array(6).fill('foam_ball'), ...Array(6).fill('cube_beanbag')];
  for (let i = bag.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [bag[i], bag[j]] = [bag[j], bag[i]];
  }
  for (let i = 0; i < 6; i++) orders[i].needs[bag[i]]++;
  for (let i = 6; i < 12; i++) orders[Math.floor(rng() * 6)].needs[bag[i]]++;
  return orders;
}

/**
 * Rakit massProperties dinamis dari komponen dasar + payload terpasang kaku [F-04, PRD 6.2b].
 * Payload berayun (external) tidak ikut: beratnya masuk lewat gaya kait dari world/winch.js.
 */
export function computeDynamicMass(baseItems, carriedPayloads) {
  const items = [
    ...baseItems,
    ...carriedPayloads.filter((p) => !p.external).map((p) => ({ m: p.mass_kg, r: p.mountBodyM })),
  ];
  return massProperties(items);
}

/** Validasi batas aturan MTOW 2,5 kg [K-02, booklet 3.3.3.2]. */
export function validateMTOW(emptyMassKg, batteryMassKg, carrierMassKg, payloadMassTotalKg, maxMtowKg = 2.5) {
  const total = emptyMassKg + batteryMassKg + carrierMassKg + payloadMassTotalKg;
  return { totalKg: total, ok: total <= maxMtowKg, marginKg: maxMtowKg - total };
}

export class MissionEngine {
  /**
   * arena: isi data/arena.json
   * missionCfg: isi data/mission.json
   * opts: { capacity, tPickupS, tDropS, onePerAction, orders, cleanInsideMargin, mountBodyM, allowExcessPickup, worldOpts, winch }
   * opts.winch: isi data/winch.json. Bila ada, payload yang punya mesin diambil 6 sekaligus lewat hook
   * (tanpa t_pickup / t_drop). Tanpa bagian stations, bola foam dan kubus tetap memakai timer.
   */
  constructor(arena, missionCfg, opts = {}) {
    this.arena = arena;
    this.cfg = missionCfg;
    this.opts = {
      capacity: opts.capacity ?? missionCfg.capacity.payloads_per_trip.value ?? 6, // 6 = estimasi sementara (TBD)
      tPickupS: opts.tPickupS ?? missionCfg.timing.t_pickup_s.value,
      tDropS: opts.tDropS ?? missionCfg.timing.t_drop_s.value,
      onePerAction: opts.onePerAction ?? missionCfg.release.one_per_action.value,
      cleanInsideMargin: opts.cleanInsideMargin ?? true,
      mountBodyM: opts.mountBodyM ?? [0, 0, 0.06], // estimasi 6 cm di bawah pusat body FRD
      allowExcessPickup: opts.allowExcessPickup ?? false,
      worldOpts: opts.worldOpts ?? {},
    };
    this.winch = opts.winch ? new WinchSystem(arena, opts.winch, missionCfg) : null;
    if (this.winch) this.opts.worldOpts = { ...this.opts.worldOpts, floorZM: this.winch.gearZ, softFloor: true };
    this.payloadSpecs = new Map(missionCfg.payloads.map((p) => [p.id, p]));
    this.ordersInput = opts.orders ?? null;
    this.reset();
  }

  reset() {
    const cfg = this.cfg;
    this.missionDurationS = cfg.timing.mission_s.value;
    this.maxTrips = cfg.trips.max_trips.value;
    this.maxWallOverflies = cfg.violations.wall_overfly_dq_after.value;
    this.allowedFloorIds = cfg.violations.floor_contact_allowed_in.value;

    this.started = false;
    this.finished = false;
    this.timeS = 0;
    this.score = 0;
    this.lastScoreTimeS = 0;
    this.trips = 0;
    this.wallOverflies = 0;
    this.disqualified = false;
    this.dqReason = null;

    this.deliveredGreen = 0;
    this.deliveredRed = 0;
    this.takenFoam = 0;
    this.takenCube = 0;
    this.deliveredFoam = 0;
    this.deliveredCube = 0;

    this.maxDrones = cfg.drones.max_identical.value;
    this.activeDrone = 0;
    this.droneStatus = Array.from({ length: this.maxDrones }, (_, i) => (i === 0 ? 'active' : 'standby'));
    this.batterySwaps = 0;

    this.violations = [];
    this.events = [];

    // Inisialisasi payload di lapangan dari data/arena.json
    this.fieldPayloads = [];
    let seq = 1;
    for (const it of this.arena.payload_start.pantry_beanbags.items) {
      const type = it.color === 'green' ? 'green_beanbag' : 'red_beanbag';
      this.fieldPayloads.push({
        id: `${type}_${seq++}`,
        type,
        zone: 'pickup_pantry',
        pos: [...it.pos],
        mass_kg: this.payloadSpecs.get(type).mass_kg.value,
        state: 'field',
      });
    }
    for (const it of this.arena.payload_start.ice_cream_maker_foam_balls.items) {
      this.fieldPayloads.push({
        id: `foam_ball_${seq++}`,
        type: 'foam_ball',
        zone: 'pickup_ice_cream_maker',
        pos: [...it.pos],
        mass_kg: this.payloadSpecs.get('foam_ball').mass_kg.value,
        state: 'field',
      });
    }
    for (const it of this.arena.payload_start.oven_cubes.items) {
      this.fieldPayloads.push({
        id: `cube_beanbag_${seq++}`,
        type: 'cube_beanbag',
        zone: 'pickup_oven',
        pos: [...it.pos],
        mass_kg: this.payloadSpecs.get('cube_beanbag').mass_kg.value,
        state: 'field',
      });
    }

    this.carried = [];
    this.dropped = [];
    this.orders = this.ordersInput
      ? this.ordersInput.map((o) => ({
          zone: o.zone,
          needs: { foam_ball: o.needs.foam_ball ?? 0, cube_beanbag: o.needs.cube_beanbag ?? 0 },
          delivered: { foam_ball: 0, cube_beanbag: 0 },
          completed: false,
        }))
      : createServingOrders();

    this.pickupTimer = 0;
    this.pickupZoneId = null;
    this.dropTimer = 0;
    this.dropLatch = false;
    this.hookLatch = false;
    this.hookedCount = 0;
    this.hookedTimer = 0;
    this.dockLogged = false;
    this.unitDown = false; // drone jatuh/terguling dan belum diangkat
    this.flyingT = 0;
    this.emptyOpen = false;
    this.dropWas = false;
    this.wasOnGround = true;
    this.prevRegion = 'launchpad';
    this.massChanged = false;
    if (this.winch) {
      this.winch.reset();
      for (const st of this.winch.stations) {
        const items = st.matchField(this.fieldPayloads);
        st.rig.bodies.forEach((b, i) => { b.item = items[i]; b.item.external = true; b.offTime = 0; b.dragging = false; });
      }
    }
  }

  /** Tinggi origin drone saat mendarat di lantai datar (m). */
  get floorZM() { return this.opts.worldOpts.floorZM ?? 0; }
  /** Gaya/momen luar untuk physics/drone.js pada langkah berikutnya. */
  get externalLoad() { return this.winch ? this.winch.wrench : null; }
  /** Massa yang tergantung di hook (kg). */
  get hangingMassKg() { return this.winch ? [...this.winch.bodies()].reduce((s, b) => s + (b.on ? b.m : 0), 0) : 0; }

  get unlockedFoam() { return this.deliveredGreen; }
  get unlockedCube() { return this.deliveredRed; }

  /** Jumlah item terkunci yang masih boleh diambil di zona pickup tertentu. */
  availableUnlockedToTake(type) {
    if (type === 'foam_ball') return Math.max(0, this.unlockedFoam - this.takenFoam);
    if (type === 'cube_beanbag') return Math.max(0, this.unlockedCube - this.takenCube);
    return Infinity;
  }

  /** Pilih 1 payload eligible di zona pickup. */
  findEligibleFieldPayload(zoneId, preferredType = null) {
    const candidates = this.fieldPayloads.filter((p) => {
      if (p.state !== 'field' || p.zone !== zoneId) return false;
      if (!this.opts.allowExcessPickup && this.availableUnlockedToTake(p.type) <= 0) return false;
      return true;
    });
    if (!candidates.length) return null;
    if (preferredType) {
      const pref = candidates.find((p) => p.type === preferredType);
      if (pref) return pref;
    }
    return candidates[0];
  }

  /** Pilih payload yang akan dilepas (prioritas: preferredType, lalu kecocokan zona drop saat ini, lalu pertama). */
  pickPayloadToDrop(zone, preferredType = null) {
    if (!this.carried.some((p) => !p.external)) return -1;
    if (preferredType) {
      const i = this.carried.findIndex((p) => !p.external && p.type === preferredType);
      if (i >= 0) return i;
    }
    if (zone && zone.kind === 'drop' && zone.accepts) {
      const i = this.carried.findIndex((p) => !p.external && zone.accepts.includes(p.type));
      if (i >= 0) return i;
    }
    return this.carried.findIndex((p) => !p.external);
  }

  logViolation(type, detail) {
    this.violations.push({ t: this.timeS, type, detail });
    this.events.push({ t: this.timeS, type: 'violation', detail: `${type}: ${detail}` });
  }

  /**
   * Ganti baterai di Launchpad [S-05, booklet 3.3.6.4].
   * Harus tidak armed, di lantai, dan berada di region launchpad.
   */
  swapBattery(droneState, armed) {
    const [x, y, z] = nedToArena(droneState.slice(0, 3));
    const reg = getRegionAt(this.arena, x, y);
    if (armed) return { ok: false, reason: 'harus disarm dulu' };
    if (z > this.floorZM + 0.08) return { ok: false, reason: 'harus mendarat di lantai' };
    if (reg !== 'launchpad') return { ok: false, reason: 'ganti baterai hanya di Launchpad' };
    this.batterySwaps++;
    this.events.push({ t: this.timeS, type: 'battery_swap', detail: `swap #${this.batterySwaps}` });
    return { ok: true, reason: 'ok' };
  }

  /** Pindah ke drone cadangan setelah crash/disarm [S-07, S-08]. */
  switchToNextDrone() {
    const nextIdx = this.droneStatus.findIndex((s) => s === 'standby');
    if (nextIdx < 0) return { ok: false, reason: 'tidak ada drone cadangan tersisa' };
    if (this.droneStatus[this.activeDrone] === 'active') this.droneStatus[this.activeDrone] = 'standby';
    this.activeDrone = nextIdx;
    this.droneStatus[nextIdx] = 'active';
    this.unitDown = false;
    this.dropAllHooked();
    this.events.push({ t: this.timeS, type: 'drone_switch', detail: `drone #${nextIdx + 1}` });
    return { ok: true, activeDrone: nextIdx };
  }

  /**
   * Majukan misi selama dt detik setelah satu langkah fisika drone.
   * actions: { pickup?: bool, drop?: bool, preferredPickupType?: string, preferredDropType?: string,
   *   maxCount?: int (batas payload yang dikait mesin), dropItemId?: string (lepas payload tertentu dari hook), armed?: bool, cgBodyM?: [3] }
   * Mengembalikan { state (setelah tabrakan), collision, massChanged }.
   */
  step(prevDroneState, nextDroneState, dt, actions = {}) {
    this.massChanged = false;
    const col = resolveDroneCollisions(prevDroneState, nextDroneState, this.arena, this.opts.worldOpts);
    const xState = col.state;
    if (this.winch) this.applyContact(xState, dt, actions.cgBodyM ?? [0, 0, 0], col);

    if (!this.started && actions.armed) this.started = true;
    if (this.started && !this.finished) {
      this.timeS += dt;
      if (this.timeS >= this.missionDurationS) {
        this.timeS = this.missionDurationS;
        this.finished = true;
        this.events.push({ t: this.timeS, type: 'timeout', detail: 'waktu misi 15 menit habis' });
      }
    }

    const prevXY = [prevDroneState[1], prevDroneState[0]];
    const [ax, ay, az] = nedToArena(xState.slice(0, 3));
    const currXY = [ax, ay];
    const region = getRegionAt(this.arena, ax, ay);
    const zone = getZoneAt(this.arena, ax, ay);

    // 1. Trip counter [M-05]
    if (crossedRedLineOut(prevXY, currXY, this.arena)) {
      this.trips++;
      this.events.push({ t: this.timeS, type: 'trip', detail: `trip #${this.trips}` });
      if (this.trips > this.maxTrips) {
        this.logViolation('max_trips_exceeded', `trip ${this.trips} > ${this.maxTrips}`);
      }
    }

    // 2. Wall overfly [S-03]
    for (const wallId of col.overflies) {
      this.wallOverflies++;
      this.logViolation('wall_overfly', `${wallId} (#${this.wallOverflies})`);
      if (this.wallOverflies >= this.maxWallOverflies && !this.disqualified) {
        this.disqualified = true;
        this.dqReason = 'wall_overfly';
        this.finished = true;
        this.events.push({ t: this.timeS, type: 'dq', detail: 'diskualifikasi: 3x overfly dinding' });
      }
    }

    // 3. Cek excess payload keluar zona/region [M-04, booklet 3.3.1]
    if (this.prevRegion === 'ice_cream_maker' && region !== 'ice_cream_maker' && this.takenFoam > this.unlockedFoam) {
      this.logViolation('excess_foam_left_region', `diambil ${this.takenFoam} > terbuka ${this.unlockedFoam}`);
    }
    if (this.prevRegion === 'oven' && region !== 'oven' && this.takenCube > this.unlockedCube) {
      this.logViolation('excess_cube_left_region', `diambil ${this.takenCube} > terbuka ${this.unlockedCube}`);
    }
    this.prevRegion = region;

    // 4. Floor contact & payload drag [S-02, S-06]
    if (col.onGround && !this.wasOnGround) {
      const allowed = isFloorContactAllowed(this.arena, this.allowedFloorIds, ax, ay);
      if (!allowed) {
        this.logViolation('floor_contact', `menyentuh lantai di (${ax.toFixed(1)}, ${ay.toFixed(1)})`);
      }
      if (this.carried.length > 0 && region !== 'pantry' && !allowed) {
        this.logViolation('payload_drag', `membawa ${this.carried.length} payload saat menyentuh lantai`);
      }
    }
    this.wasOnGround = col.onGround;

    // 5. Crash handling [S-04, S-08]
    if (col.crashed) {
      const inPantryOrLaunch = region === 'pantry' || region === 'launchpad';
      if (inPantryOrLaunch) {
        this.events.push({ t: this.timeS, type: 'crash_pantry', detail: `${col.crashReason} di ${region} (bisa reset)` });
      } else {
        this.droneStatus[this.activeDrone] = 'lost';
        this.events.push({ t: this.timeS, type: 'drone_lost', detail: `drone #${this.activeDrone + 1} crash di luar pantry (${col.crashReason})` });
        if (!this.droneStatus.includes('standby')) {
          this.finished = true;
          this.events.push({ t: this.timeS, type: 'all_drones_lost', detail: 'semua 3 drone hilang' });
        }
      }
    }

    // 6. Pickup timer [M-01, M-02, M-04]
    const useWinch = zone !== null && this.winch?.stationInZone(zone.id) != null;
    if (useWinch && actions.pickup && !this.finished) this.pullPayloads(actions.preferredPickupType, actions.maxCount);
    const canPickupHere =
      !this.finished &&
      actions.pickup &&
      zone &&
      !useWinch &&
      zone.kind === 'pickup' &&
      this.carried.length < this.opts.capacity &&
      this.findEligibleFieldPayload(zone.id, actions.preferredPickupType) !== null;

    if (canPickupHere) {
      if (this.pickupZoneId !== zone.id) {
        this.pickupZoneId = zone.id;
        this.pickupTimer = 0;
      }
      this.pickupTimer += dt;
      if (this.pickupTimer >= this.opts.tPickupS) {
        const item = this.findEligibleFieldPayload(zone.id, actions.preferredPickupType);
        if (item) {
          item.state = 'carried';
          if (item.type === 'foam_ball') this.takenFoam++;
          if (item.type === 'cube_beanbag') this.takenCube++;
          this.carried.push({
            id: item.id,
            type: item.type,
            mass_kg: item.mass_kg,
            mountBodyM: [...this.opts.mountBodyM],
          });
          this.massChanged = true;
          this.events.push({ t: this.timeS, type: 'pickup', detail: `${item.type} di ${zone.id}` });
        }
        this.pickupTimer = 0;
      }
    } else {
      this.pickupTimer = 0;
      this.pickupZoneId = null;
    }

    // 7. Drop timer [M-01, M-03, M-08, M-09]
    if (!actions.drop) this.dropLatch = false;
    const airborne = !col.onGround && az > this.floorZM + 0.05;
    if (this.winch) this.stepWinch(dt, xState, { airborne, region, zone, actions });
    const wantDrop = !this.finished && actions.drop && (!this.opts.onePerAction || !this.dropLatch) && this.carried.some((p) => !p.external);
    if (wantDrop && (airborne || actions.allowGroundDropForTest)) {
      this.dropTimer += dt;
      if (this.dropTimer >= this.opts.tDropS) {
        const idx = this.pickPayloadToDrop(zone, actions.preferredDropType);
        if (idx >= 0) {
          const [item] = this.carried.splice(idx, 1);
          const pl = spawnDroppedPayload({
            id: item.id,
            type: item.type,
            droneState: xState,
            mountBodyM: item.mountBodyM,
            cgBodyM: actions.cgBodyM ?? [0, 0, 0],
            releasedAirborne: airborne,
          });
          this.dropped.push(pl);
          this.massChanged = true;
          this.events.push({ t: this.timeS, type: 'drop', detail: `${item.type} alt=${az.toFixed(2)}m airborne=${airborne}` });
          if (this.opts.onePerAction) this.dropLatch = true;
        }
        this.dropTimer = 0;
      }
    } else {
      this.dropTimer = 0;
    }

    // 8. Integrasi payload terlepas dan skoring saat berhenti [M-08, S-01]
    for (const pl of this.dropped) {
      if (!pl.resting && !pl.external) {
        stepPayload(pl, this.arena, dt, this.opts.worldOpts);
      }
      if (pl.resting && !pl.scored) {
        if (this.backInField(pl)) continue;
        pl.scored = true;
        this.scoreSettledPayload(pl);
      }
    }

    if (this.dropped.some((pl) => pl.returned)) this.dropped = this.dropped.filter((pl) => !pl.returned);

    return { state: xState, collision: col, massChanged: this.massChanged };
  }

  // ---- Mesin penarik payload (hanya bila opts.winch) ----
  /** Kontak badan unit dengan lantai dan TOP BASE (gaya, bukan posisi yang dipaksa); hasilnya masuk ke jalur aturan yang sama. */
  applyContact(x, dt, cgBody, col) {
    const w = this.winch, c = w.contactStep(x, cgBody, dt);
    col.onGround = c.onGround;
    col.impactSpeed = Math.max(col.impactSpeed, c.impact);
    const limit = this.opts.worldOpts.floorCrashSpeedMps ?? DEFAULT_WORLD_PARAMS.floorCrashSpeedMps.value;
    if (!this.unitDown && (c.impact > limit || c.tipped)) {
      col.crashed = true;
      col.crashReason = col.crashReason ?? (c.tipped ? 'tipped_over' : 'floor_crash');
    }
    if (col.crashed) this.unitDown = true; // satu jatuh = satu kejadian, sampai drone diangkat
    // mendarat keras lalu terbang lagi: bukan jatuh lagi
    const flying = this.unitDown && !c.onGround && 1 - 2 * (x[7] ** 2 + x[8] ** 2) > 0.8 && this.droneStatus[this.activeDrone] === 'active';
    this.flyingT = flying ? this.flyingT + dt : 0;
    if (this.flyingT > 0.5) this.unitDown = false;
    if (!w.stations.some((s) => s.inFunnel)) this.dockLogged = false;
    if (w.docked && !this.dockLogged) {
      this.dockLogged = true;
      this.events.push({ t: this.timeS, type: 'dock', detail: `unit terbang parkir di TOP BASE ${w.docked.id}` });
    }
  }

  /** Drone yang jatuh di pantry atau Launchpad boleh dikembalikan ke Launchpad; waktu tetap jalan [S-04, booklet 3.3.6.6]. */
  recoverDrone() {
    if (!this.unitDown || this.droneStatus[this.activeDrone] !== 'active') return { ok: false, reason: 'drone tidak jatuh di pantry' };
    this.dropAllHooked();
    this.unitDown = false;
    this.events.push({ t: this.timeS, type: 'drone_reset', detail: `drone #${this.activeDrone + 1} kembali ke Launchpad` });
    return { ok: true, activeDrone: this.activeDrone };
  }

  dropAllHooked() {
    if (this.winch) {
      for (const { b, st } of this.carriedBodies()) this.releaseHooked(b, st, false);
      this.winch.contactWrench = { force: [0, 0, 0], moment: [0, 0, 0] };
    }
    this.carried = [];
    this.pickupTimer = 0;
    this.dropTimer = 0;
    this.massChanged = true;
  }

  /**
   * Minta mesin tempat unit parkir menarik payload. Tanpa preferensi: lanjutkan yang sedang ditarik, lalu yang pertama tersedia.
   * maxCount membatasi jumlah yang dikait. Bola dan kubus juga dibatasi jumlah yang sudah terbuka [M-04]:
   * hook sisanya dibuka saat unit naik, jadi payload lebih tidak pernah keluar zona.
   */
  pullPayloads(preferredType = null, maxCount = 6) {
    const st = this.winch.docked;
    if (!st) return { ok: false, reason: 'parkir dulu di TOP BASE' };
    const types = st.groups.map((g) => st.typeOf[g]);
    const type = types.includes(preferredType) ? preferredType
      : types.find((t) => st.available(t) && st.progress(t) > 0) ?? types.find((t) => st.available(t));
    if (!type) return { ok: false, reason: 'payload mesin ini habis' };
    const unlocked = this.opts.allowExcessPickup ? 6 : this.availableUnlockedToTake(type);
    if (unlocked <= 0) return { ok: false, reason: `${type} masih terkunci` };
    const fresh = st.motor === 0;
    const r = st.pull(type, Math.min(unlocked, maxCount));
    if (r.ok && fresh && st.motor) this.events.push({ t: this.timeS, type: 'winch', detail: `motor ${st.motor > 0 ? 'CW' : 'CCW'} menarik 6 ${type}` });
    return r;
  }

  releaseHooked(b, st, airborne) {
    const item = b.item;
    item.state = 'dropped';
    this.carried = this.carried.filter((c) => c.id !== item.id);
    this.dropped.push({
      id: item.id, type: item.type, mass_kg: item.mass_kg, external: true, body: b, station: st,
      p: st.frame.posToNed(b.p), v: st.frame.vecToNed(b.v),
      radius_m: st.rig.footprintRadius(b), releasedAirborne: airborne, resting: false, scored: false,
    });
  }

  /**
   * Payload mana yang dilepas oleh satu perintah. Beanbag: semua sekaligus (zona 1,4 m).
   * Bola/kubus: satu per perintah, karena tiap serving counter meminta kombinasi sendiri.
   */
  pickHooksToOpen(actions, zone) {
    const loaded = this.carriedBodies().filter((q) => !this.winch.releasing(q.b));
    if (!loaded.length) return [];
    if (actions.dropItemId) return loaded.filter((q) => q.b.item.id === actions.dropItemId);
    const pref = loaded.filter((q) => q.b.type === actions.preferredDropType);
    const pool = pref.length ? pref : loaded;
    const bulk = pool.filter((q) => GROUP_BULK.has(q.b.type));
    if (bulk.length && !this.opts.onePerAction) return bulk;
    // satu saja: yang paling dekat ke pusat zona di bawah drone
    const c = zone?.center;
    if (c) pool.sort((m, n) => dist2(m, c) - dist2(n, c));
    return pool.slice(0, 1);
  }

  /** Semua payload yang sedang tergantung: [{ b, st }]. */
  carriedBodies() {
    const out = [];
    for (const st of this.winch.stations) for (const b of st.rig.bodies) if (b.item.state === 'carried') out.push({ b, st });
    return out;
  }

  stepWinch(dt, x, { airborne, region, zone, actions }) {
    const w = this.winch;
    if (!actions.drop) this.hookLatch = false;
    const canDrop = actions.drop && airborne && !this.finished && (!this.hookLatch || actions.dropItemId);
    if (canDrop && this.carried.some((p) => p.external)) {
      const open = this.pickHooksToOpen(actions, zone);
      for (const q of open) w.release(q.b);
      if (open.length) {
        this.hookLatch = true;
        this.events.push({ t: this.timeS, type: 'servo', detail: `${open.length} hook dibuka: ${open[0].b.type}` });
      }
    }

    // hook kosong pun ikut membuka selama perintah lepas ditahan, seperti servo aslinya
    this.emptyOpen = Boolean(actions.drop) && (this.emptyOpen || (!this.dropWas && !this.carried.length));
    this.dropWas = Boolean(actions.drop);
    if (this.emptyOpen) w.openAll(x);
    const cg = actions.cgBodyM ?? [0, 0, 0];
    for (const st of w.stations) st.tendLeft(x, cg, (b) => b.item.state === 'field' && st.lifted[b.g]);
    w.step(dt, x, cg);

    let picked = 0;
    for (const st of w.stations) {
      if (!st.rig.active) continue;
      const ready = st.readyGroup();
      if (ready) {
        // hook untuk payload yang belum terbuka kuncinya diputar turun sebelum unit naik
        const group = st.rig.bodies.filter((b) => b.g === ready);
        for (const b of group.slice(st.catchLimit[ready])) w.servos.open(b.hook, 0.5, b.side);
        if (-x[2] > st.dockZ + 0.2) {
          st.lifted[ready] = true;
          const left = group.filter((b) => b.item.state === 'field').length, missed = left - (6 - st.catchLimit[ready]);
          if (missed > 0) this.events.push({ t: this.timeS, type: 'pickup_missed', detail: `${missed} ${st.typeOf[ready]} tertinggal di pusat` });
        }
      }
      for (const b of st.rig.bodies) {
        const item = b.item;
        if (item.state === 'field' && b.on && !b.floor && airborne) {
          item.state = 'carried';
          b.offTime = 0;
          if (item.type === 'foam_ball') this.takenFoam++;
          if (item.type === 'cube_beanbag') this.takenCube++;
          this.carried.push({ id: item.id, type: item.type, mass_kg: item.mass_kg, mountBodyM: [...this.opts.mountBodyM], external: true });
          picked++;
        } else if (item.state === 'carried') {
          b.offTime = b.on ? 0 : b.offTime + dt;
          if (b.offTime > 0.05) {
            if (!w.releasing(b)) this.events.push({ t: this.timeS, type: 'payload_lost', detail: `${item.type} lepas dari hook tanpa perintah` });
            this.releaseHooked(b, st, airborne);
          } else if (b.floor && region !== 'pantry' && !isFloorContactAllowed(this.arena, this.allowedFloorIds, ...st.bodyArenaXY(b))) {
            if (!b.dragging) this.logViolation('payload_drag', `${item.type} menyentuh lantai di ${zone?.id ?? region ?? 'luar zona'}`);
            b.dragging = true;
            b.clearS = 0;
          } else if (b.dragging && !b.floor && (b.clearS += dt) > 0.5) b.dragging = false; // satu seretan = satu pelanggaran
        }
      }
    }
    // Hook menangkap dalam selang milidetik; dicatat sebagai satu kejadian
    this.hookedCount += picked;
    this.hookedTimer = picked ? 0.1 : this.hookedTimer - dt;
    if (this.hookedCount && this.hookedTimer <= 0) {
      this.events.push({ t: this.timeS, type: 'pickup', detail: `${this.hookedCount} ${this.carried.at(-1)?.type ?? 'payload'} terkait di hook` });
      this.hookedCount = 0;
    }

    for (const pl of this.dropped) {
      if (!pl.external || pl.resting) continue;
      const b = pl.body;
      pl.p = pl.station.frame.posToNed(b.p);
      pl.v = pl.station.frame.vecToNed(b.v);
      if (b.rest >= (this.opts.worldOpts.restTimeS ?? REST_CRITERIA_ESTIMATE.timeS)) {
        pl.radius_m = pl.station.rig.footprintRadius(b);
        pl.resting = true;
        b.asleep = true;
        b.on = false;
      }
    }
  }

  /** Payload mesin yang lepas di zona pickup-nya sendiri kembali jadi payload lapangan: boleh dikait lagi (asumsi, booklet tidak mengatur). */
  backInField(pl) {
    if (!pl.external || getZoneAt(this.arena, pl.p[1], pl.p[0])?.id !== pl.station.zoneId) return false;
    pl.returned = true;
    pl.body.item.state = 'field';
    if (pl.type === 'foam_ball') this.takenFoam--;
    if (pl.type === 'cube_beanbag') this.takenCube--;
    this.events.push({ t: this.timeS, type: 'payload_back', detail: `${pl.type} kembali di ${pl.station.zoneId}` });
    return true;
  }

  scoreSettledPayload(pl) {
    if (!pl.releasedAirborne) {
      this.events.push({ t: this.timeS, type: 'drop_ignored', detail: `${pl.type} dilepas tidak saat terbang` });
      return;
    }
    if (this.disqualified || this.trips > this.maxTrips) return;

    const px = pl.p[1];
    const py = pl.p[0];
    const margin = this.opts.cleanInsideMargin ? pl.radius_m : 0;
    const zone = getZoneAt(this.arena, px, py, margin);
    if (!zone || zone.kind !== 'drop' || !zone.accepts?.includes(pl.type)) {
      this.events.push({ t: this.timeS, type: 'wrong_delivery', detail: `${pl.type} berhenti di ${zone?.id ?? 'luar zona'} (diabaikan)` });
      return;
    }

    if (zone.id === 'drop_ice_cream_maker' && pl.type === 'green_beanbag') {
      this.score += this.cfg.scoring.beanbag_point.value;
      this.deliveredGreen++;
      this.lastScoreTimeS = this.timeS;
      this.events.push({ t: this.timeS, type: 'score', detail: `+1 green_beanbag (unlock foam=${this.unlockedFoam})` });
      return;
    }
    if (zone.id === 'drop_oven' && pl.type === 'red_beanbag') {
      this.score += this.cfg.scoring.beanbag_point.value;
      this.deliveredRed++;
      this.lastScoreTimeS = this.timeS;
      this.events.push({ t: this.timeS, type: 'score', detail: `+1 red_beanbag (unlock cube=${this.unlockedCube})` });
      return;
    }

    // Serving counter 1..6
    const order = this.orders.find((o) => o.zone === zone.id);
    if (!order) return;
    if (order.delivered[pl.type] < order.needs[pl.type]) {
      order.delivered[pl.type]++;
      this.score += this.cfg.scoring.foam_or_cube_point.value;
      if (pl.type === 'foam_ball') this.deliveredFoam++;
      if (pl.type === 'cube_beanbag') this.deliveredCube++;
      this.lastScoreTimeS = this.timeS;
      this.events.push({ t: this.timeS, type: 'score', detail: `+2 ${pl.type} di ${zone.id}` });
      if (!order.completed && order.delivered.foam_ball >= order.needs.foam_ball && order.delivered.cube_beanbag >= order.needs.cube_beanbag) {
        order.completed = true;
        this.score += this.cfg.scoring.order_bonus_point.value;
        this.lastScoreTimeS = this.timeS;
        this.events.push({ t: this.timeS, type: 'order_bonus', detail: `+2 pesanan ${zone.id} lengkap` });
      }
    } else {
      this.events.push({ t: this.timeS, type: 'wrong_delivery', detail: `${pl.type} berlebih di ${zone.id} (diabaikan)` });
    }
  }

  /** Apakah semua pesanan serving counter sudah terpenuhi. */
  allOrdersCompleted() {
    return this.orders.every((o) => o.completed);
  }

  summary() {
    return {
      timeS: this.timeS,
      score: this.score,
      lastScoreTimeS: this.lastScoreTimeS,
      trips: this.trips,
      maxTrips: this.maxTrips,
      carried: this.carried.map((p) => p.type),
      deliveredGreen: this.deliveredGreen,
      deliveredRed: this.deliveredRed,
      unlockedFoam: this.unlockedFoam,
      unlockedCube: this.unlockedCube,
      deliveredFoam: this.deliveredFoam,
      deliveredCube: this.deliveredCube,
      ordersCompleted: this.orders.filter((o) => o.completed).length,
      ordersTotal: this.orders.length,
      wallOverflies: this.wallOverflies,
      disqualified: this.disqualified,
      finished: this.finished,
      activeDrone: this.activeDrone + 1,
      dronesLeft: this.droneStatus.filter((s) => s !== 'lost').length,
      violations: this.violations.length,
    };
  }
}
