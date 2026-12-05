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
} from '../world/arena.js';
import { spawnDroppedPayload, stepPayload } from '../world/payload.js';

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

/** Rakit massProperties dinamis dari komponen dasar + payload terpasang [F-04, PRD 6.2b]. */
export function computeDynamicMass(baseItems, carriedPayloads) {
  const items = [
    ...baseItems,
    ...carriedPayloads.map((p) => ({ m: p.mass_kg, r: p.mountBodyM })),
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
   * opts: { capacity, tPickupS, tDropS, onePerAction, orders, cleanInsideMargin, mountBodyM, allowExcessPickup, worldOpts }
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
    this.wasOnGround = true;
    this.prevRegion = 'launchpad';
    this.massChanged = false;
  }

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
    if (!this.carried.length) return -1;
    if (preferredType) {
      const i = this.carried.findIndex((p) => p.type === preferredType);
      if (i >= 0) return i;
    }
    if (zone && zone.kind === 'drop' && zone.accepts) {
      const i = this.carried.findIndex((p) => zone.accepts.includes(p.type));
      if (i >= 0) return i;
    }
    return 0;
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
    if (z > 0.08) return { ok: false, reason: 'harus mendarat di lantai' };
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
    this.carried = [];
    this.pickupTimer = 0;
    this.dropTimer = 0;
    this.massChanged = true;
    this.events.push({ t: this.timeS, type: 'drone_switch', detail: `drone #${nextIdx + 1}` });
    return { ok: true, activeDrone: nextIdx };
  }

  /**
   * Majukan misi selama dt detik setelah satu langkah fisika drone.
   * actions: { pickup?: bool, drop?: bool, preferredPickupType?: string, preferredDropType?: string, armed?: bool, cgBodyM?: [3] }
   * Mengembalikan { state (setelah tabrakan), collision, massChanged }.
   */
  step(prevDroneState, nextDroneState, dt, actions = {}) {
    this.massChanged = false;
    const col = resolveDroneCollisions(prevDroneState, nextDroneState, this.arena, this.opts.worldOpts);
    const xState = col.state;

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
    const canPickupHere =
      !this.finished &&
      actions.pickup &&
      zone &&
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
    const airborne = !col.onGround && az > 0.05;
    const wantDrop = !this.finished && actions.drop && (!this.opts.onePerAction || !this.dropLatch) && this.carried.length > 0;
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
      if (!pl.resting) {
        stepPayload(pl, this.arena, dt, this.opts.worldOpts);
      }
      if (pl.resting && !pl.scored) {
        pl.scored = true;
        this.scoreSettledPayload(pl);
      }
    }

    return { state: xState, collision: col, massChanged: this.massChanged };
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
