export type Field = 'temperature' | 'mach' | 'pressure';

type Stop = readonly [number, number, number];

const MAPS: Record<Field, readonly Stop[]> = {
  temperature: [
    [28, 22, 46],
    [110, 28, 72],
    [196, 58, 42],
    [242, 140, 40],
    [255, 236, 170],
  ],
  mach: [
    [20, 38, 66],
    [24, 92, 122],
    [56, 150, 138],
    [150, 200, 120],
    [244, 236, 150],
  ],
  pressure: [
    [26, 28, 44],
    [52, 66, 122],
    [106, 110, 188],
    [186, 150, 206],
    [250, 226, 226],
  ],
};

/** sRGB 0-255 colour for a value in [0, 1]. */
export function sample(field: Field, v: number): Stop {
  const map = MAPS[field];
  const x = Math.min(Math.max(v, 0), 1) * (map.length - 1);
  const i = Math.min(Math.floor(x), map.length - 2);
  const f = x - i;
  const mix = (k: 0 | 1 | 2) => map[i][k] + (map[i + 1][k] - map[i][k]) * f;
  return [mix(0), mix(1), mix(2)];
}

export const gradientCss = (field: Field) =>
  `linear-gradient(90deg, ${MAPS[field].map((c) => `rgb(${c.join(' ')})`).join(', ')})`;
