/** Quasi-1D isentropic relations for a calorically perfect gas. */

export const RU = 8314.462;
export const G0 = 9.80665;

/** T/T0 */
export const tempRatio = (m: number, g: number) => 1 / (1 + ((g - 1) / 2) * m * m);

/** p/p0 */
export const pressureRatio = (m: number, g: number) => tempRatio(m, g) ** (g / (g - 1));

/** A/A* */
export function areaRatio(m: number, g: number): number {
  const k = (g + 1) / (2 * (g - 1));
  return ((2 / (g + 1)) * (1 + ((g - 1) / 2) * m * m)) ** k / m;
}

/** Mach number that expands the flow to the given p/p0. */
export function machFromPressure(pr: number, g: number): number {
  if (pr >= 1) return 0;
  return Math.sqrt((2 / (g - 1)) * (pr ** (-(g - 1) / g) - 1));
}

/** Inverts A/A* on the chosen branch. */
export function machFromArea(ar: number, g: number, supersonic: boolean): number {
  if (ar <= 1) return 1;
  let lo = supersonic ? 1 : 1e-5;
  let hi = supersonic ? 60 : 1;
  for (let i = 0; i < 60; i++) {
    const mid = (lo + hi) / 2;
    const tooBig = areaRatio(mid, g) > ar;
    if (tooBig === supersonic) hi = mid;
    else lo = mid;
  }
  return (lo + hi) / 2;
}

/** Prandtl–Meyer angle in radians. */
export function prandtlMeyer(m: number, g: number): number {
  if (m <= 1) return 0;
  const a = Math.sqrt((g + 1) / (g - 1));
  const b = Math.sqrt(m * m - 1);
  return a * Math.atan(b / a) - Math.atan(b);
}

export function characteristicVelocity(t0: number, molarMass: number, g: number): number {
  const r = RU / molarMass;
  return Math.sqrt((r * t0) / g) * ((g + 1) / 2) ** ((g + 1) / (2 * (g - 1)));
}
