import type { Contour } from './contour';
import { CYCLES, solve, type EngineDesign, type Performance } from './engine';
import { RU, machFromArea, pressureRatio, tempRatio } from './gas';
import { PROPELLANTS, combustion } from './propellants';

/** Copper-alloy liner: allowable hot-wall temperature, K. */
export const WALL_LIMIT = 900;
export const WALL_WARNING = 820;
const WALL_THICKNESS = 0.0008;
const WALL_CONDUCTIVITY = 330;
const FILM_TEMPERATURE = 1200;
const FILM_EFFECTIVENESS = 9;

export interface WallState {
  /** Steady hot-side wall temperature at the throat, K. */
  temperature: number;
  /** Throat heat flux, W/m². */
  flux: number;
}

/** Bartz gas-side coefficient at the throat against regenerative coolant through the liner. */
export function throatWall(d: EngineDesign, perf: Performance, pc: number): WallState {
  const prop = PROPELLANTS[d.propellant];
  if (pc < 1e4 || perf.mdot <= 0) return { temperature: 300, flux: 0 };
  const g = perf.gamma;
  const gas = combustion(prop, d.of, pc);
  const cp = (g * RU) / gas.molarMass / (g - 1);
  const pr = (4 * g) / (9 * g - 5);
  const mu = 1.184e-7 * Math.sqrt(gas.molarMass) * gas.temperature ** 0.6;
  const throatCurvature = 0.94 * (d.dt / 2);
  const base =
    (0.026 / d.dt ** 0.2) *
    ((mu ** 0.2 * cp) / pr ** 0.6) *
    (pc / perf.cStar) ** 0.8 *
    (d.dt / throatCurvature) ** 0.1;

  const recovery = (1 + (pr ** (1 / 3) * (g - 1)) / 2) * tempRatio(1, g);
  const adiabatic = perf.chamberTemperature * recovery;
  const shielding = 1 - Math.exp(-FILM_EFFECTIVENESS * d.film);
  const driving = adiabatic - (adiabatic - FILM_TEMPERATURE) * shielding;

  const chamberFuel = perf.mdotFuel * (1 - CYCLES[d.cycle].dumped);
  const hCool = prop.coolantH * (chamberFuel / d.dt ** 2 / 1000) ** 0.8;
  const coldResistance = WALL_THICKNESS / WALL_CONDUCTIVITY + 1 / hCool;

  let wall = 800;
  let flux = 0;
  // Bartz sigma depends on the wall temperature it predicts.
  for (let i = 0; i < 12; i++) {
    const s = 0.5 * (wall / perf.chamberTemperature) * (1 + (g - 1) / 2) + 0.5;
    const sigma = s ** -0.68 * (1 + (g - 1) / 2) ** -0.12;
    const hGas = base * sigma;
    flux = (driving - prop.coolantT) / (1 / hGas + coldResistance);
    wall = prop.coolantT + flux * coldResistance;
  }
  return { temperature: wall, flux };
}

export interface Station {
  x: number;
  r: number;
  mach: number;
  /** p/pc */
  p: number;
  /** T/Tc */
  t: number;
  /** Heat flux relative to the throat. */
  q: number;
}

/** Axial distribution through the nozzle at rated conditions. */
export function axialProfile(d: EngineDesign, c: Contour): Station[] {
  const g = solve(d, d.pc, 0).gamma;
  return c.points.map(({ x, r }) => {
    const ar = (r / c.throatRadius) ** 2;
    const mach = machFromArea(ar, g, x > 0);
    return {
      x,
      r,
      mach,
      p: pressureRatio(mach, g),
      t: tempRatio(mach, g),
      q: ar ** -0.9,
    };
  });
}
