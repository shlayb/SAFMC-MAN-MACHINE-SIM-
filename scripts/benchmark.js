// SPDX-License-Identifier: GPL-3.0-only
// CLI perulangan benchmark untuk mencari urutan misi, kapasitas, dan baterai paling cepat (G-1..G-3).
// Jalankan: npm run benchmark  (atau: node scripts/benchmark.js --seeds=3 --alt=surface)
// CATATAN: Memakai fisika SINTETIS (belum terkalibrasi M1.5).
import { readFileSync } from 'node:fs';
import { runBatchSweep } from '../src/analysis/benchmark.js';

const arena = JSON.parse(readFileSync(new URL('../data/arena.json', import.meta.url), 'utf8'));
const control = JSON.parse(readFileSync(new URL('../data/control.json', import.meta.url), 'utf8'));
const missionCfg = JSON.parse(readFileSync(new URL('../data/mission.json', import.meta.url), 'utf8'));

const winchCfg = JSON.parse(readFileSync(new URL('../data/winch.json', import.meta.url), 'utf8'));

const args = Object.fromEntries(
  process.argv.slice(2).map((a) => {
    const [k, v] = a.replace(/^--/, '').split('=');
    return [k, v ?? 'true'];
  })
);

const nSeeds = Number(args.seeds ?? 2);
const seeds = Array.from({ length: nSeeds }, (_, i) => i + 1);
const altMode = args.alt ?? 'surface';
const strategies = (args.strategies ?? 'green_first,red_first,mixed_ice_first,mixed_oven_first').split(',');
const capacities = (args.capacities ?? '3,4,6').split(',').map(Number);
const batteries = (args.batteries ?? 'synth_1500,est_5000').split(',');

const winch = args.winch === 'true' || args.winch === '1' ? winchCfg : null; // --winch: beanbag lewat mesin penarik

const configs = [];
for (const strategy of strategies) {
  for (const capacity of capacities) {
    for (const battery of batteries) {
      configs.push({ strategy, capacity, battery, altMode });
    }
  }
}

console.log(`=== SAFMC 2027 Benchmark (FISIKA SINTETIS - BELUM TERKALIBRASI M1.5) ===`);
console.log(`Kombinasi: ${configs.length} x ${seeds.length} seed = ${configs.length * seeds.length} run | altMode=${altMode}\n`);

const t0 = performance.now();
const { ranked } = runBatchSweep({
  arena, control, missionCfg, configs, seeds,
  commonOpts: { winch },
  onEpisodeDone: (ep, idx, total) => {
    console.log(`[${idx}/${total}] ${ep.strategy.padEnd(17)} kap=${ep.capacity} ${ep.battery.padEnd(10)} -> skor ${ep.score}/${ep.maxScore} | t_poin=${ep.lastScoreTimeS}s | trip=${ep.trips} | swap=${ep.batterySwaps} | soc=${ep.finalSoc}% | viol=${ep.violations}`);
  },
});
const wallS = ((performance.now() - t0) / 1000).toFixed(1);

console.table(ranked.map((r) => ({
  '#': r.rank,
  Strategi: r.strategy,
  Kap: r.capacity,
  Baterai: r.battery,
  Skor: `${r.avgScore}/${r.maxScore}`,
  'Selesai%': `${r.completionPct}%`,
  'T_poin(s)': r.avgLastScoreTimeS,
  'Best(s)': r.bestLastScoreTimeS,
  Trip: r.avgTrips,
  Swap: r.avgSwaps,
  mAh: r.avgMah,
  Viol: r.avgViolations,
  Crash: r.crashes,
})));
console.log(`Selesai dalam ${wallS} detik wall-clock.`);
