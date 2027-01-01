import {
  G0,
  RU,
  areaRatio,
  characteristicVelocity,
  machFromArea,
  machFromPressure,
  prandtlMeyer,
  pressureRatio,
  tempRatio,
} from './gas';
import { PROPELLANTS, combustion, type PropellantId } from './propellants';

export type CycleId = 'gg' | 'staged' | 'expander';

export const CYCLES: Record<CycleId, { name: string; dumped: number }> = {
  gg: { name: '燃气发生器', dumped: 0.03 },
  staged: { name: '分级燃烧', dumped: 0 },
  expander: { name: '膨胀循环', dumped: 0 },
};

export interface EngineDesign {
  propellant: PropellantId;
  cycle: CycleId;
  /** Rated chamber pressure, Pa. */
  pc: number;
  /** Oxidiser to fuel mass ratio. */
  of: number;
  /** Throat diameter, m. */
  dt: number;
  /** Nozzle area ratio Ae/At. */
  eps: number;
  /** Film-cooling fraction of total flow. */
  film: number;
}

export type Expansion = 'off' | 'separated' | 'over' | 'matched' | 'under' | 'vacuum';

export interface Performance {
  thrust: number;
  isp: number;
  /** Total propellant flow, including turbine gas dumped overboard. */
  mdot: number;
  mdotFuel: number;
  mdotOx: number;
  cStar: number;
  cf: number;
  exitMach: number;
  exitVelocity: number;
  exitPressure: number;
  exitTemperature: number;
  chamberTemperature: number;
  gamma: number;
  /** Area ratio the flow actually fills; below design when separated. */
  flowEps: number;
  expansion: Expansion;
}

const COMBUSTION_EFFICIENCY = 0.98;
const NOZZLE_EFFICIENCY = 0.98;
/** Film coolant leaves partly unburnt, so it costs about half its share of c*. */
const FILM_PENALTY = 0.5;
/** Wall pressure near the lip of a contoured bell sits above the 1D mean. */
const WALL_PRESSURE_FACTOR = 1.25;
const VACUUM_PRESSURE = 1;

export const throatArea = (d: EngineDesign) => (Math.PI / 4) * d.dt ** 2;
export const exitDiameter = (d: EngineDesign) => d.dt * Math.sqrt(d.eps);

/** Schmucker criterion: wall-to-ambient pressure ratio at which a turbulent boundary layer detaches. */
const separationRatio = (mach: number) => (1.88 * mach - 1) ** -0.64;

const detaches = (mach: number, pc: number, pa: number, g: number) =>
  pc * pressureRatio(mach, g) * WALL_PRESSURE_FACTOR < pa * separationRatio(mach);

function separationMach(pc: number, pa: number, g: number, exitMach: number): number {
  let lo = 1;
  let hi = exitMach;
  for (let i = 0; i < 40; i++) {
    const mid = (lo + hi) / 2;
    if (detaches(mid, pc, pa, g)) hi = mid;
    else lo = mid;
  }
  return lo;
}

function classify(pe: number, pa: number, separated: boolean): Expansion {
  if (separated) return 'separated';
  if (pa < VACUUM_PRESSURE) return 'vacuum';
  const ratio = pe / pa;
  if (ratio < 0.9) return 'over';
  return ratio > 1.1 ? 'under' : 'matched';
}

export function solve(d: EngineDesign, pc: number, pa: number): Performance {
  const gas = combustion(PROPELLANTS[d.propellant], d.of, pc);
  const g = gas.gamma;
  const r = RU / gas.molarMass;
  const eta = COMBUSTION_EFFICIENCY * (1 - FILM_PENALTY * d.film);
  const cStar = characteristicVelocity(gas.temperature, gas.molarMass, g) * eta;
  const t0 = gas.temperature * eta * eta;
  const at = throatArea(d);
  const dumped = CYCLES[d.cycle].dumped;

  const finish = (
    chamberFlow: number,
    thrust: number,
    mach: number,
    pe: number,
    flowEps: number,
    expansion: Expansion,
  ): Performance => {
    const mdot = chamberFlow / (1 - dumped);
    const te = t0 * tempRatio(mach, g);
    return {
      thrust,
      isp: mdot > 0 ? thrust / (mdot * G0) : 0,
      mdot,
      mdotFuel: mdot / (1 + d.of),
      mdotOx: (mdot * d.of) / (1 + d.of),
      cStar,
      cf: pc > 0 ? thrust / (pc * at) : 0,
      exitMach: mach,
      exitVelocity: mach * Math.sqrt(g * r * te),
      exitPressure: pe,
      exitTemperature: te,
      chamberTemperature: t0,
      gamma: g,
      flowEps,
      expansion,
    };
  };

  if (pc <= pa * 1.001 || pc <= 0) return finish(0, 0, 0, pa, 1, 'off');

  // Below the critical ratio the throat is not choked and the bell does no useful work.
  if (pa / pc > pressureRatio(1, g)) {
    const m = machFromPressure(pa / pc, g);
    const flow = ((pc * at) / cStar) / areaRatio(m, g);
    const v = m * Math.sqrt(g * r * t0 * tempRatio(m, g));
    return finish(flow, flow * v * NOZZLE_EFFICIENCY, m, pa, 1, 'separated');
  }

  let mach = machFromArea(d.eps, g, true);
  let pe = pc * pressureRatio(mach, g);
  let eps = d.eps;
  const separated = detaches(mach, pc, pa, g);
  if (separated) {
    mach = separationMach(pc, pa, g, mach);
    pe = pc * pressureRatio(mach, g);
    eps = areaRatio(mach, g);
  }
  const flow = (pc * at) / cStar;
  const ve = mach * Math.sqrt(g * r * t0 * tempRatio(mach, g));
  const thrust = flow * ve * NOZZLE_EFFICIENCY + (pe - pa) * at * eps;
  return finish(flow, Math.max(0, thrust), mach, pe, eps, classify(pe, pa, separated));
}

export interface Jet {
  /** Mach number after expanding fully to ambient. */
  mach: number;
  /** Fully expanded jet diameter over nozzle exit diameter. */
  diameter: number;
  /** Shock-cell length in nozzle exit diameters (Prandtl–Pack). */
  cell: number;
  /** Initial plume boundary angle relative to the axis, rad. */
  angle: number;
  /** Diameter of the attached flow at the exit plane over exit diameter. */
  attached: number;
}

const MAX_JET_MACH = 14;

export function jet(d: EngineDesign, perf: Performance, pc: number, pa: number, lipAngle: number): Jet {
  if (perf.expansion === 'off') return { mach: 0, diameter: 1, cell: 1, angle: 0, attached: 1 };
  const g = perf.gamma;
  const mach = Math.min(MAX_JET_MACH, machFromPressure(Math.max(pa, 1e-3) / pc, g));
  const attached = Math.sqrt(perf.flowEps / d.eps);
  const diameter = mach > 1 ? Math.sqrt(areaRatio(mach, g) / d.eps) : attached;
  const cell = 1.306 * diameter * Math.sqrt(Math.max(mach * mach - 1, 0.05));
  const turn = prandtlMeyer(mach, g) - prandtlMeyer(perf.exitMach, g);
  return { mach, diameter, cell, angle: lipAngle + turn, attached };
}

/** Altitude-free optimum: ambient pressure at which the full bell is matched. */
export function designExitPressure(d: EngineDesign): number {
  return solve(d, d.pc, 0).exitPressure;
}
