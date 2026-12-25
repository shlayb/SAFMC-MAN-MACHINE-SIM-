// Konfigurasi untuk memeriksa persamaan: tanpa drag, ground effect, dan propwash.
import { makeCfg as make } from '../src/data/synthetic.js';

export const makeCfg = (opts = {}) => make({ ideal: true, ...opts });
