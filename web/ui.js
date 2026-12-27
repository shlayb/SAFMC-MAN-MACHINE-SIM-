// SPDX-License-Identifier: GPL-3.0-only
// Panel Settings, HUD game, stick visualizer, start/pause/result modal, dan ekspor CSV (K-03).
import { validateMTOW } from '../src/mission/engine.js';
import { HUMAN_PILOT_ESTIMATE, MISSION_STRATEGIES } from '../src/pilot/virtualPilot.js';
import { BATTERY_PRESETS } from '../src/analysis/benchmark.js';
import { ROTOR_INERTIA } from '../src/data/synthetic.js';

export { BATTERY_PRESETS };

export function createDefaultSettings(controlCfg, missionCfg, winchCfg) {
  const massRefKg = winchCfg.flying_unit.mass_kg.value; // massa unit terbang (estimasi) dari data/winch.json
  return {
    droneId: 'plain', // 'guard' = dengan pelindung prop (data/drone.json prop_guard)
    useWinch: true, // beanbag lewat mesin penarik + hook; mati = semua payload memakai t_pickup / t_drop
    useWinchServe: true, // bola foam dan kubus juga lewat mesin penarik
    massRefKg,
    // Misi & Arena
    capacity: missionCfg.capacity.payloads_per_trip.value ?? 6,
    tPickupS: missionCfg.timing.t_pickup_s.value,
    tDropS: missionCfg.timing.t_drop_s.value,
    onePerAction: missionCfg.release.one_per_action.value,
    orderPreset: 'balanced',
    orderSeed: 42,
    cleanInsideMargin: true,
    arenaId: 'booklet', // id di data/arenas.json, atau 'booklet' untuk data/arena.json
    wallHeightM: 2.0,
    wallLook: 'solid', // 'solid' = padat, 'clear' = tembus pandang; hanya tampilan

    // Pilot Virtual (G-9)
    pilotStrategy: 'green_first',
    pilotSeed: 1,
    tSwapS: 15,
    cruiseSpeedMps: HUMAN_PILOT_ESTIMATE.cruiseSpeedMps,
    cornerSpeedMps: HUMAN_PILOT_ESTIMATE.cornerSpeedMps,
    cruiseAltM: HUMAN_PILOT_ESTIMATE.cruiseAltM,
    dropAltM: HUMAN_PILOT_ESTIMATE.dropAltM,
    maxTiltCmdDeg: HUMAN_PILOT_ESTIMATE.maxTiltCmdDeg,
    reactionDelayMs: Math.round(HUMAN_PILOT_ESTIMATE.reactionDelayS * 1000),
    perceptionPosNoiseM: HUMAN_PILOT_ESTIMATE.perceptionPosNoiseM,
    tremorUs: HUMAN_PILOT_ESTIMATE.tremorUs,
    stickLpfHz: HUMAN_PILOT_ESTIMATE.stickLpfHz,
    showPath: true,

    // Drone, Baterai & Lingkungan (sintetis)
    batteryPreset: 'synth_1500',
    droneBaseMassKg: massRefKg,
    capacityAh: 1.5,
    rInt: 0.02,
    rotorInertiaGcm2: ROTOR_INERTIA * 1e7,
    noiseScale: 1,
    mountXcm: 0,
    mountYcm: 0,
    mountZcm: 6,
    windE: 0,
    windN: 0,

    // Kendali INAV, AltHold/Surface (3901-L0X) & Kamera
    manualMode: 'angle',
    altMode: 'surface',
    altholdThrottleType: 'MID_STICK',
    navMcHoverThr: controlCfg.althold?.nav_mc_hover_thr?.value ?? 1300,
    maxTerrainFollowAltCm: controlCfg.althold?.max_terrain_follow_alt_cm?.value ?? 100,
    lidarMaxRangeM: controlCfg.sensor?.lidar_3901_max_range_m?.value ?? 2.0,
    rateRollPitch: controlCfg.rc.rate_roll_x10dps.value,
    rateYaw: controlCfg.rc.rate_yaw_x10dps.value,
    rcExpo: controlCfg.rc.rc_expo.value,
    rcYawExpo: controlCfg.rc.rc_yaw_expo.value,
    maxAngleDeg: controlCfg.angle_horizon.max_angle_deg.value,
    mcPLevel: controlCfg.angle_horizon.mc_p_level.value,
    laserOn: true, // laser merah di bawah corong
    fovDeg: 95,
    camTiltDeg: 15,
  };
}

const tagHtml = (kind, txt) => `<span class="tag ${kind}">${txt}</span>`;

function rangeCtrl(id, label, tag, val, min, max, step, unit = '') {
  return `
    <div class="ctrl">
      <div class="ctrl-head">
        <span>${label}${tag ? tagHtml(tag[0], tag[1]) : ''}</span>
        <span class="val" id="v-${id}">${val}${unit}</span>
      </div>
      <input type="range" id="s-${id}" data-key="${id}" data-unit="${unit}" min="${min}" max="${max}" step="${step}" value="${val}">
    </div>`;
}

function checkCtrl(id, label, tag, checked) {
  return `
    <label class="ctrl-check">
      <span>${label}${tag ? tagHtml(tag[0], tag[1]) : ''}</span>
      <input type="checkbox" id="s-${id}" data-key="${id}" ${checked ? 'checked' : ''}>
    </label>`;
}

function numCtrl(id, label, tag, val, min, max, step = 1) {
  return `
    <div class="ctrl">
      <div class="ctrl-head"><span>${label}${tag ? tagHtml(tag[0], tag[1]) : ''}</span></div>
      <input type="number" id="s-${id}" data-key="${id}" min="${min}" max="${max}" step="${step}" value="${val}">
    </div>`;
}

function selectCtrl(id, label, tag, val, options) {
  const opts = options.map(([k, lbl]) => `<option value="${k}" ${k === val ? 'selected' : ''}>${lbl}</option>`).join('');
  return `
    <div class="ctrl">
      <div class="ctrl-head"><span>${label}${tag ? tagHtml(tag[0], tag[1]) : ''}</span></div>
      <select id="s-${id}" data-key="${id}">${opts}</select>
    </div>`;
}

/** arenas: [{ id, name }] yang bisa dipilih. */
export function buildSettingsUI(container, draft, onLiveChange, carrierKg = 0, arenas = []) {
  container.innerHTML = `
    <div class="tab-pane active" data-pane="misi">
      <div class="sec-title">Payload dan waktu</div>
      ${checkCtrl('useWinch', 'Mesin penarik beanbag (6 sekaligus)', ['est', 'izin TBD'], draft.useWinch)}
      ${checkCtrl('useWinchServe', 'Mesin penarik bola dan kubus', ['est', 'usulan'], draft.useWinchServe)}
      ${rangeCtrl('capacity', 'Kapasitas tanpa mesin', ['est', 'TBD'], draft.capacity, 1, 6, 1, ' item')}
      ${rangeCtrl('tPickupS', 'Waktu ambil tanpa mesin', ['est', 'estimasi'], draft.tPickupS, 0.5, 10, 0.5, ' s')}
      ${rangeCtrl('tDropS', 'Waktu lepas tanpa mesin', ['est', 'estimasi'], draft.tDropS, 0.2, 5, 0.2, ' s')}
      ${checkCtrl('onePerAction', 'Lepas satu per perintah', ['atr', 'v1.0 OFF'], draft.onePerAction)}
      ${checkCtrl('cleanInsideMargin', 'Payload harus utuh di dalam zona', ['est', 'Q&A TBD'], draft.cleanInsideMargin)}

      <div class="sec-title">Pesanan serving counter</div>
      ${selectCtrl('orderPreset', 'Preset pesanan', ['est', 'TBD'], draft.orderPreset, [
        ['balanced', 'Seimbang (tiap counter: 1 bola + 1 kubus)'],
        ['random', 'Acak deterministik (ber-seed)'],
      ])}
      ${numCtrl('orderSeed', 'Seed pesanan acak', null, draft.orderSeed, 1, 99999)}

      <div class="sec-title">Arena</div>
      ${selectCtrl('arenaId', 'Layout', ['est', 'usulan'], draft.arenaId, arenas.map((a) => [a.id, a.name]))}
      ${selectCtrl('wallLook', 'Tampilan dinding', null, draft.wallLook, [
        ['solid', 'Padat, tidak tembus pandang'],
        ['clear', 'Tembus pandang'],
      ])}
      ${rangeCtrl('wallHeightM', 'Tinggi dinding', ['est', 'TBD'], draft.wallHeightM, 1.0, 4.0, 0.1, ' m')}
    </div>

    <div class="tab-pane" data-pane="pilot">
      <div class="sec-title">Pilot virtual</div>
      ${selectCtrl('pilotStrategy', 'Urutan misi', ['est', 'G-1'], draft.pilotStrategy, Object.entries(MISSION_STRATEGIES))}
      ${numCtrl('pilotSeed', 'Seed variasi run', ['est', 'deterministik'], draft.pilotSeed, 1, 99999)}
      ${rangeCtrl('tSwapS', 'Waktu ganti baterai', ['est', 'estimasi'], draft.tSwapS, 5, 45, 5, ' s')}
      ${rangeCtrl('cruiseSpeedMps', 'Kecepatan jelajah', ['est', 'estimasi'], draft.cruiseSpeedMps, 1.0, 6.0, 0.1, ' m/s')}
      ${rangeCtrl('cornerSpeedMps', 'Kecepatan tikungan', ['est', 'estimasi'], draft.cornerSpeedMps, 0.5, 3.0, 0.1, ' m/s')}
      ${rangeCtrl('cruiseAltM', 'Ketinggian jelajah', ['est', 'estimasi'], draft.cruiseAltM, 0.5, 2.2, 0.05, ' m')}
      ${rangeCtrl('dropAltM', 'Ketinggian lepas', ['est', 'estimasi'], draft.dropAltM, 0.2, 1.5, 0.05, ' m')}
      ${rangeCtrl('maxTiltCmdDeg', 'Sudut miring maks', ['est', 'estimasi'], draft.maxTiltCmdDeg, 10, 40, 1, '°')}

      <div class="sec-title">Sifat manusia</div>
      ${rangeCtrl('reactionDelayMs', 'Tunda reaksi visual-motorik', ['est', 'estimasi'], draft.reactionDelayMs, 0, 280, 10, ' ms')}
      ${rangeCtrl('perceptionPosNoiseM', 'Noise persepsi posisi FPV', ['est', 'estimasi'], draft.perceptionPosNoiseM, 0, 0.20, 0.01, ' m')}
      ${rangeCtrl('tremorUs', 'Tremor jempol', ['est', 'estimasi'], draft.tremorUs, 0, 25, 1, ' us')}
      ${rangeCtrl('stickLpfHz', 'Bandwidth jempol (LPF)', ['est', 'estimasi'], draft.stickLpfHz, 2, 20, 0.5, ' Hz')}
      ${checkCtrl('showPath', 'Tampilkan garis jalur', null, draft.showPath)}
    </div>

    <div class="tab-pane" data-pane="drone">
      <div class="sec-title">Baterai dan massa</div>
      ${selectCtrl('batteryPreset', 'Preset baterai', ['sin', 'sintetis'], draft.batteryPreset,
        Object.entries(BATTERY_PRESETS).map(([k, v]) => [k, v.label])
      )}
      ${rangeCtrl('droneBaseMassKg', 'Massa drone + baterai', ['sin', 'sintetis'], draft.droneBaseMassKg, 0.4, 2.0, 0.02, ' kg')}
      <div class="mtow-box ok" id="mtow-preview"></div>
      ${rangeCtrl('capacityAh', 'Kapasitas baterai', ['sin', 'sintetis'], draft.capacityAh, 0.8, 6.0, 0.1, ' Ah')}
      ${rangeCtrl('rInt', 'Resistansi dalam (R_int)', ['sin', 'sintetis'], draft.rInt, 0.005, 0.08, 0.002, ' Ω')}
      ${rangeCtrl('rotorInertiaGcm2', 'Inersia rotor (prop + bell)', ['est', 'CAD'], draft.rotorInertiaGcm2, 20, 100, 1, ' g·cm²')}

      <div class="sec-title">Posisi muatan tanpa mesin</div>
      ${rangeCtrl('mountXcm', 'Offset X (depan +)', ['est', 'TBD'], draft.mountXcm, -10, 10, 0.5, ' cm')}
      ${rangeCtrl('mountYcm', 'Offset Y (kanan +)', ['est', 'TBD'], draft.mountYcm, -10, 10, 0.5, ' cm')}
      ${rangeCtrl('mountZcm', 'Offset Z (bawah +)', ['est', 'TBD'], draft.mountZcm, -5, 15, 0.5, ' cm')}

      <div class="sec-title">Sensor</div>
      ${rangeCtrl('noiseScale', 'Noise gyro dan LiDAR (0 = sempurna)', ['est', 'estimasi'], draft.noiseScale, 0, 3, 0.25, 'x')}

      <div class="sec-title">Angin</div>
      ${rangeCtrl('windE', 'Angin Timur (+X)', ['est', 'sim'], draft.windE, -4, 4, 0.2, ' m/s')}
      ${rangeCtrl('windN', 'Angin Utara (+Y)', ['est', 'sim'], draft.windN, -4, 4, 0.2, ' m/s')}
    </div>

    <div class="tab-pane" data-pane="inav">
      <div class="sec-title">Kendali INAV 9.0.1</div>
      ${selectCtrl('manualMode', 'Mode terbang manual', ['inav', 'INAV'], draft.manualMode, [
        ['acro', 'Acro (rate)'],
        ['angle', 'Angle (self-level)'],
        ['horizon', 'Horizon (campuran)'],
      ])}
      ${rangeCtrl('rateRollPitch', 'Rate Roll &amp; Pitch (x10 dps)', ['inav', 'diff=70'], draft.rateRollPitch, 20, 100, 2, '0 dps')}
      ${rangeCtrl('rateYaw', 'Rate Yaw (x10 dps)', ['inav', 'diff=60'], draft.rateYaw, 20, 100, 2, '0 dps')}
      ${rangeCtrl('rcExpo', 'RC Expo Roll/Pitch', ['inav', 'diff=80'], draft.rcExpo, 0, 100, 2, '')}
      ${rangeCtrl('rcYawExpo', 'RC Expo Yaw', ['inav', 'diff=80'], draft.rcYawExpo, 0, 100, 2, '')}
      ${rangeCtrl('maxAngleDeg', 'Sudut maks Angle', ['inav', 'def=45'], draft.maxAngleDeg, 15, 70, 1, '°')}
      ${rangeCtrl('mcPLevel', 'Level P (mc_p_level)', ['inav', 'def=20'], draft.mcPLevel, 5, 60, 1, '')}

      <div class="sec-title">AltHold dan Surface</div>
      ${selectCtrl('altMode', 'Mode ketinggian', ['inav', 'AUX2 diff'], draft.altMode, [
        ['off', 'Manual Throttle (tanpa AltHold)'],
        ['althold', 'NAV ALTHOLD (Baro SPL06 + LiDAR)'],
        ['surface', 'SURFACE (Terrain Follow 3901-L0X)'],
      ])}
      ${selectCtrl('altholdThrottleType', 'Tipe throttle AltHold', ['inav', 'INAV'], draft.altholdThrottleType, [
        ['MID_STICK', 'MID_STICK (tengah 1500 = tahan)'],
        ['STICK', 'STICK (posisi saat aktif = tahan)'],
        ['HOVER', 'HOVER (nav_mc_hover_thr = tahan)'],
      ])}
      ${rangeCtrl('maxTerrainFollowAltCm', 'Tinggi maks SURFACE', ['inav', 'def=100cm'], draft.maxTerrainFollowAltCm, 50, 200, 5, ' cm')}
      ${rangeCtrl('navMcHoverThr', 'nav_mc_hover_thr', ['inav', 'def=1300'], draft.navMcHoverThr, 1150, 1700, 10, ' us')}
      ${rangeCtrl('lidarMaxRangeM', 'Jangkauan LiDAR VL53L0X', ['est', '3901-L0X'], draft.lidarMaxRangeM, 1.0, 4.0, 0.1, ' m')}

      <div class="sec-title">Kamera FPV</div>
      ${checkCtrl('laserOn', 'Laser merah di bawah corong', null, draft.laserOn)}
      ${rangeCtrl('fovDeg', 'FOV Kamera FPV', ['est', 'TBD'], draft.fovDeg, 60, 140, 1, '°')}
      ${rangeCtrl('camTiltDeg', 'Sudut kamera saat mulai (atas +)', ['est', 'TBD'], draft.camTiltDeg, -90, 45, 1, '°')}
    </div>
  `;

  const updateMtow = () => {
    const n = draft.useWinch ? 6 : draft.capacity; // hook selalu membawa 6 beanbag
    const worstPayloadKg = n * 0.085; // beban terberat = beanbag 85 g
    const guardKg = draft.droneId === 'guard' ? draft.guardMassKg : 0;
    const res = validateMTOW(draft.droneBaseMassKg + guardKg, 0, draft.useWinch ? 6 * carrierKg : 0, worstPayloadKg, 2.5);
    const el = container.querySelector('#mtow-preview');
    if (!el) return;
    el.className = `mtow-box ${res.ok ? 'ok' : 'over'}`;
    el.textContent = `Berat terbang (${n}x85g${draft.useWinch ? ' + carrier' : ''}): ${res.totalKg.toFixed(2)} dari 2,50 kg, ${res.ok ? 'aman' : 'melebihi batas'}`;
  };
  updateMtow();

  // Wire semua input
  container.querySelectorAll('input, select').forEach((el) => {
    const key = el.dataset.key;
    if (!key) return;
    const handler = () => {
      if (el.type === 'checkbox') {
        draft[key] = el.checked;
        if (key === 'useWinch') {
          draft.droneBaseMassKg = Number(((draft.useWinch ? draft.massRefKg : 0.80) + (BATTERY_PRESETS[draft.batteryPreset]?.massDeltaKg ?? 0)).toFixed(2));
          container.querySelector('#s-droneBaseMassKg').value = draft.droneBaseMassKg;
          container.querySelector('#v-droneBaseMassKg').textContent = `${draft.droneBaseMassKg} kg`;
        }
      } else if (el.type === 'range' || el.type === 'number') {
        draft[key] = Number(el.value);
        const vEl = container.querySelector(`#v-${key}`);
        if (vEl) vEl.textContent = `${draft[key]}${el.dataset.unit ?? ''}`;
      } else {
        draft[key] = el.value;
        if (key === 'batteryPreset') {
          const pr = BATTERY_PRESETS[draft.batteryPreset];
          if (pr) {
            draft.capacityAh = pr.capacityAh;
            draft.rInt = pr.rInt;
            draft.droneBaseMassKg = Number(((draft.useWinch ? draft.massRefKg : 0.80) + pr.massDeltaKg).toFixed(2));
            for (const k of ['capacityAh', 'rInt', 'droneBaseMassKg']) {
              const inp = container.querySelector(`#s-${k}`);
              const vEl = container.querySelector(`#v-${k}`);
              if (inp) inp.value = draft[k];
              if (vEl) vEl.textContent = `${draft[k]}${inp.dataset.unit ?? ''}`;
            }
          }
        }
      }
      updateMtow();
      onLiveChange?.(key, draft);
    };
    el.addEventListener('input', handler);
    el.addEventListener('change', handler);
  });
}

export function updateStickDots(sticks) {
  const pct = (us) => `${Math.max(6, Math.min(94, ((us - 1000) / 1000) * 100))}%`;
  const pctInv = (us) => `${Math.max(6, Math.min(94, (1 - (us - 1000) / 1000) * 100))}%`;
  const dl = document.getElementById('dot-left');
  const dr = document.getElementById('dot-right');
  if (dl && sticks) {
    dl.style.left = pct(sticks.yaw);
    dl.style.top = pctInv(sticks.throttle);
  }
  if (dr && sticks) {
    dr.style.left = pct(sticks.roll);
    dr.style.top = pctInv(sticks.pitch);
  }
}

export function downloadFlightCsv(rows) {
  const header = 't_s,x_m,y_m,alt_m,speed_mps,V,I_A,mAh,soc,mass_kg,score,trips,carried,roll_us,pitch_us,yaw_us,thr_us\n';
  const body = rows.map((r) => r.join(',')).join('\n');
  const blob = new Blob([header + body], { type: 'text/csv;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `safmc-flight-log-${Date.now()}.csv`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
