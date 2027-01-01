/** ISA 1976 up to 86 km, exponential decay above it. */

const R_AIR = 287.053;
const G = 9.80665;
const EARTH_RADIUS = 6_356_766;

// [geopotential base height m, base temperature K, lapse rate K/m, base pressure Pa]
const LAYERS: readonly (readonly [number, number, number, number])[] = [
  [0, 288.15, -0.0065, 101325],
  [11000, 216.65, 0, 22632.06],
  [20000, 216.65, 0.001, 5474.889],
  [32000, 228.65, 0.0028, 868.0187],
  [47000, 270.65, 0, 110.9063],
  [51000, 270.65, -0.0028, 66.93887],
  [71000, 214.65, -0.002, 3.95642],
];

const TOP = 86_000;
const SCALE_HEIGHT_ABOVE_TOP = 6_800;

export interface Air {
  pressure: number;
  temperature: number;
  density: number;
}

function isa(altitude: number): Air {
  const h = (EARTH_RADIUS * altitude) / (EARTH_RADIUS + altitude);
  let layer = LAYERS[0];
  for (const l of LAYERS) if (h >= l[0]) layer = l;
  const [h0, t0, lapse, p0] = layer;
  const temperature = t0 + lapse * (h - h0);
  const pressure =
    lapse === 0
      ? p0 * Math.exp((-G * (h - h0)) / (R_AIR * t0))
      : p0 * (t0 / temperature) ** (G / (R_AIR * lapse));
  return { pressure, temperature, density: pressure / (R_AIR * temperature) };
}

export function atmosphere(altitude: number): Air {
  const h = Math.max(0, altitude);
  if (h <= TOP) return isa(h);
  const top = isa(TOP);
  const f = Math.exp(-(h - TOP) / SCALE_HEIGHT_ABOVE_TOP);
  return { pressure: top.pressure * f, temperature: top.temperature, density: top.density * f };
}
