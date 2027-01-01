import { describe, expect, test } from 'vitest';
import { atmosphere } from '../src/physics/atmosphere';
import { contour } from '../src/physics/contour';
import { exitDiameter, jet, solve } from '../src/physics/engine';
import { areaRatio, machFromArea, machFromPressure, prandtlMeyer, pressureRatio } from '../src/physics/gas';
import { PRESETS } from '../src/physics/presets';
import { PROPELLANTS, combustion } from '../src/physics/propellants';
import { WALL_LIMIT, throatWall } from '../src/physics/thermal';

const SEA_LEVEL = 101325;
const [merlin, , rs25, , rl10] = PRESETS.map((p) => p.design);

describe('gas dynamics', () => {
  test('matches γ=1.4 tables at Mach 2', () => {
    expect(areaRatio(2, 1.4)).toBeCloseTo(1.6875, 4);
    expect(pressureRatio(2, 1.4)).toBeCloseTo(0.1278, 4);
    expect((prandtlMeyer(2, 1.4) * 180) / Math.PI).toBeCloseTo(26.38, 2);
  });

  test('inversions round-trip on both branches', () => {
    for (const ar of [1.01, 2, 16, 84, 200]) {
      expect(areaRatio(machFromArea(ar, 1.2, true), 1.2)).toBeCloseTo(ar, 5);
      expect(areaRatio(machFromArea(ar, 1.2, false), 1.2)).toBeCloseTo(ar, 2);
    }
    expect(machFromPressure(pressureRatio(3.3, 1.17), 1.17)).toBeCloseTo(3.3, 8);
  });
});

test('atmosphere follows ISA and keeps falling above 86 km', () => {
  expect(atmosphere(0).pressure).toBeCloseTo(101325, 0);
  expect(atmosphere(11000).pressure / 22700).toBeCloseTo(1, 2);
  expect(atmosphere(86000).pressure / 0.3734).toBeCloseTo(1, 1);
  expect(atmosphere(120000).pressure).toBeLessThan(0.005);
});

describe('model against published engines', () => {
  for (const { name, design, published } of PRESETS) {
    const cases = [
      ['sea level', SEA_LEVEL, published.seaLevel],
      ['vacuum', 0, published.vacuum],
    ] as const;
    for (const [label, pa, ref] of cases) {
      if (!ref) continue;
      test(`${name} ${label} within 6%`, () => {
        const s = solve(design, design.pc, pa);
        expect(Math.abs(s.thrust / ref.thrust - 1)).toBeLessThan(0.06);
        expect(Math.abs(s.isp / ref.isp - 1)).toBeLessThan(0.06);
      });
    }
    test(`${name} survives rated conditions with margin`, () => {
      const wall = throatWall(design, solve(design, design.pc, 0), design.pc).temperature;
      expect(wall).toBeLessThan(WALL_LIMIT - 40);
      expect(wall).toBeGreaterThan(500);
    });
  }
});

describe('nozzle behaviour', () => {
  test('thrust rises monotonically with altitude at constant chamber pressure', () => {
    let last = 0;
    for (let h = 0; h <= 100_000; h += 2000) {
      const f = solve(rs25, rs25.pc, atmosphere(h).pressure).thrust;
      expect(f).toBeGreaterThanOrEqual(last);
      last = f;
    }
  });

  test('a vacuum bell separates at sea level, a booster bell does not', () => {
    expect(solve(rl10, rl10.pc, SEA_LEVEL).expansion).toBe('separated');
    expect(solve(merlin, merlin.pc, SEA_LEVEL).expansion).toBe('over');
    expect(solve(rs25, rs25.pc, SEA_LEVEL).expansion).not.toBe('separated');
    expect(solve(rl10, rl10.pc, 0).expansion).toBe('vacuum');
  });

  test('sea-level thrust peaks when exit pressure is near ambient', () => {
    let best = { eps: 0, thrust: 0, pe: 0 };
    for (let eps = 3; eps <= 40; eps += 0.25) {
      const s = solve({ ...merlin, eps }, merlin.pc, SEA_LEVEL);
      if (s.thrust > best.thrust) best = { eps, thrust: s.thrust, pe: s.exitPressure };
    }
    expect(best.pe / SEA_LEVEL).toBeGreaterThan(0.8);
    expect(best.pe / SEA_LEVEL).toBeLessThan(1.2);
  });

  test('plume widens as ambient pressure drops', () => {
    const at = (h: number) => {
      const pa = atmosphere(h).pressure;
      const s = solve(merlin, merlin.pc, pa);
      return jet(merlin, s, merlin.pc, pa, 0.1);
    };
    expect(at(30_000).diameter).toBeGreaterThan(at(0).diameter);
    expect(at(30_000).angle).toBeGreaterThan(at(0).angle);
  });

  test('stays finite over the whole control range', () => {
    for (const p of ['rp1', 'ch4', 'lh2'] as const)
      for (const pc of [0, 1e5, 1.5e5, 3e5, 2e6, 3.5e7])
        for (const pa of [0, 1, 2e4, SEA_LEVEL])
          for (const eps of [3, 60, 200]) {
            const s = solve({ ...merlin, propellant: p, eps }, pc, pa);
            for (const v of Object.values(s)) if (typeof v === 'number') expect(Number.isFinite(v)).toBe(true);
            expect(s.thrust).toBeGreaterThanOrEqual(0);
          }
  });
});

test('mixture ratio for best vacuum Isp is fuel-rich for every propellant', () => {
  for (const p of Object.values(PROPELLANTS)) {
    let best = { of: 0, isp: 0 };
    for (let of = p.ofRange[0]; of <= p.ofRange[1]; of += 0.05) {
      const isp = solve({ ...merlin, propellant: p.id, of, eps: 40 }, 1e7, 0).isp;
      if (isp > best.isp) best = { of, isp };
    }
    expect(best.of).toBeLessThan(p.stoich);
    expect(best.of).toBeGreaterThan(p.ofRange[0]);
  }
});

test('combustion table clamps outside its range', () => {
  expect(combustion(PROPELLANTS.rp1, 99, 7e6)).toEqual(combustion(PROPELLANTS.rp1, 3.4, 7e6));
});

test('contour is continuous, has its minimum at the throat and ends at the exit radius', () => {
  for (const { design } of PRESETS)
    for (const eps of [3, design.eps, 200]) {
      const d = { ...design, eps };
      const c = contour(d);
      for (let i = 1; i < c.points.length; i++) expect(c.points[i].x).toBeGreaterThanOrEqual(c.points[i - 1].x - 1e-9);
      expect(Math.min(...c.points.map((p) => p.r))).toBeCloseTo(d.dt / 2, 6);
      expect(c.points.at(-1)!.r * 2).toBeCloseTo(exitDiameter(d), 6);
      const bell = c.points.filter((p) => p.x > 0);
      for (let i = 1; i < bell.length; i++) expect(bell[i].r).toBeGreaterThan(bell[i - 1].r);
    }
});
