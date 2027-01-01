import type { EngineDesign } from './engine';

export interface Preset {
  id: string;
  name: string;
  note: string;
  design: EngineDesign;
  /** Published figures used to check the model. Thrust in N, Isp in s. */
  published: { seaLevel?: { thrust: number; isp: number }; vacuum: { thrust: number; isp: number } };
}

const BAR = 1e5;

export const PRESETS: readonly Preset[] = [
  {
    id: 'merlin',
    name: 'Merlin 1D',
    note: '猎鹰 9 一级',
    design: { propellant: 'rp1', cycle: 'gg', pc: 97 * BAR, of: 2.36, dt: 0.264, eps: 16, film: 0.03 },
    published: { seaLevel: { thrust: 845e3, isp: 282 }, vacuum: { thrust: 914e3, isp: 311 } },
  },
  {
    id: 'raptor',
    name: 'Raptor 2',
    note: '星舰助推器',
    design: { propellant: 'ch4', cycle: 'staged', pc: 300 * BAR, of: 3.6, dt: 0.23, eps: 34, film: 0.03 },
    published: { seaLevel: { thrust: 2256e3, isp: 327 }, vacuum: { thrust: 2400e3, isp: 347 } },
  },
  {
    id: 'rs25',
    name: 'RS-25',
    note: '航天飞机主机',
    design: { propellant: 'lh2', cycle: 'staged', pc: 206 * BAR, of: 6.0, dt: 0.262, eps: 69, film: 0.01 },
    published: { seaLevel: { thrust: 1860e3, isp: 366 }, vacuum: { thrust: 2279e3, isp: 452 } },
  },
  {
    id: 'f1',
    name: 'F-1',
    note: '土星五号一级',
    design: { propellant: 'rp1', cycle: 'gg', pc: 70 * BAR, of: 2.27, dt: 0.889, eps: 16, film: 0.03 },
    published: { seaLevel: { thrust: 6770e3, isp: 263 }, vacuum: { thrust: 7770e3, isp: 304 } },
  },
  {
    id: 'rl10',
    name: 'RL10A-4-2',
    note: '半人马座上面级',
    design: { propellant: 'lh2', cycle: 'expander', pc: 42 * BAR, of: 5.5, dt: 0.125, eps: 84, film: 0 },
    published: { vacuum: { thrust: 99.1e3, isp: 451 } },
  },
];
