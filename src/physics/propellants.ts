export type PropellantId = 'rp1' | 'ch4' | 'lh2';

export interface Propellant {
  id: PropellantId;
  name: string;
  fuel: string;
  /** Stoichiometric O/F by mass. */
  stoich: number;
  ofRange: readonly [number, number];
  /** Characteristic chamber length L*, m. */
  lStar: number;
  /**
   * Coolant-side film coefficient at 1000 kg/s of fuel per square metre of
   * throat diameter squared, W/(m²·K). Calibrated so the preset engines run
   * their liners near 800 K.
   */
  coolantH: number;
  /** Coolant bulk temperature near the throat, K. */
  coolantT: number;
  /** [O/F, Tc (K), molar mass (kg/kmol), effective gamma] at 7 MPa. */
  table: readonly (readonly [number, number, number, number])[];
}

export const PROPELLANTS: Record<PropellantId, Propellant> = {
  rp1: {
    id: 'rp1',
    name: '液氧 / 煤油',
    fuel: 'RP-1',
    stoich: 3.4,
    ofRange: [1.6, 3.4],
    lStar: 1.1,
    coolantH: 1.2e5,
    coolantT: 420,
    table: [
      [1.6, 2860, 18.7, 1.235],
      [1.8, 3130, 19.9, 1.215],
      [2.0, 3350, 21.0, 1.195],
      [2.2, 3510, 22.0, 1.178],
      [2.4, 3610, 22.9, 1.165],
      [2.6, 3660, 23.7, 1.158],
      [2.8, 3680, 24.4, 1.154],
      [3.0, 3675, 25.1, 1.152],
      [3.4, 3620, 26.2, 1.152],
    ],
  },
  ch4: {
    id: 'ch4',
    name: '液氧 / 甲烷',
    fuel: 'CH₄',
    stoich: 4.0,
    ofRange: [2.2, 4.4],
    lStar: 1.0,
    coolantH: 2.2e5,
    coolantT: 300,
    table: [
      [2.2, 2700, 16.8, 1.24],
      [2.6, 3090, 18.6, 1.212],
      [3.0, 3370, 20.2, 1.185],
      [3.2, 3450, 20.9, 1.174],
      [3.4, 3510, 21.5, 1.166],
      [3.6, 3540, 22.1, 1.16],
      [3.8, 3550, 22.6, 1.157],
      [4.0, 3550, 23.1, 1.155],
      [4.4, 3520, 24.0, 1.154],
    ],
  },
  lh2: {
    id: 'lh2',
    name: '液氧 / 液氢',
    fuel: 'LH₂',
    stoich: 7.94,
    ofRange: [3.5, 8],
    lStar: 0.85,
    coolantH: 3.2e5,
    coolantT: 120,
    table: [
      [3.5, 2700, 9.0, 1.222],
      [4.0, 2960, 10.0, 1.205],
      [4.5, 3150, 10.95, 1.189],
      [5.0, 3300, 11.8, 1.176],
      [5.5, 3410, 12.65, 1.166],
      [6.0, 3490, 13.45, 1.158],
      [6.5, 3550, 14.2, 1.152],
      [7.0, 3590, 14.9, 1.147],
      [8.0, 3610, 16.1, 1.142],
    ],
  },
};

export interface CombustionGas {
  temperature: number;
  molarMass: number;
  gamma: number;
}

const TABLE_PRESSURE = 7e6;
/** Higher pressure suppresses dissociation and raises flame temperature slightly. */
const PRESSURE_EXPONENT = 0.03;

export function combustion(p: Propellant, of: number, pc: number): CombustionGas {
  const t = p.table;
  const x = Math.min(Math.max(of, t[0][0]), t[t.length - 1][0]);
  let i = 0;
  while (i < t.length - 2 && x > t[i + 1][0]) i++;
  const [a, b] = [t[i], t[i + 1]];
  const f = (x - a[0]) / (b[0] - a[0]);
  const lerp = (k: 1 | 2 | 3) => a[k] + (b[k] - a[k]) * f;
  return {
    temperature: lerp(1) * (Math.max(pc, 1e5) / TABLE_PRESSURE) ** PRESSURE_EXPONENT,
    molarMass: lerp(2),
    gamma: lerp(3),
  };
}
