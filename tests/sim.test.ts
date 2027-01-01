import { expect, test } from 'vitest';
import { PRESETS } from '../src/physics/presets';
import { Simulation } from '../src/physics/sim';

const run = (sim: Simulation, seconds: number) => {
  for (let t = 0; t < seconds; t += 1 / 120) sim.step(1 / 120);
};

test('start, mainstage, shutdown', () => {
  const sim = new Simulation(PRESETS[0].design);
  run(sim, 1);
  expect(sim.perf.thrust).toBe(0);
  sim.ignite();
  run(sim, 0.5);
  expect(sim.phase).toBe('prestart');
  expect(sim.perf.thrust).toBe(0);
  run(sim, 4);
  expect(sim.phase).toBe('mainstage');
  expect(sim.perf.thrust / 1e3).toBeGreaterThan(800);
  expect(sim.impulse).toBeGreaterThan(0);
  sim.shutdown();
  run(sim, 3);
  expect(sim.phase).toBe('idle');
  expect(sim.perf.thrust).toBe(0);
});

test('every preset holds mainstage without tripping the redline', () => {
  for (const { design } of PRESETS) {
    const sim = new Simulation(design);
    sim.ignite();
    run(sim, 15);
    expect(sim.phase).toBe('mainstage');
  }
});

test('removing film cooling at excessive pressure trips the redline', () => {
  const sim = new Simulation({ ...PRESETS[0].design, pc: 3e7, film: 0, of: 2.8 });
  sim.ignite();
  run(sim, 10);
  expect(sim.events.some((e) => e.kind === 'alarm')).toBe(true);
  expect(sim.phase).toBe('idle');
});

test('throttling lowers thrust, climbing raises it and stops at the top', () => {
  const sim = new Simulation(PRESETS[0].design);
  sim.ignite();
  run(sim, 4);
  const full = sim.perf.thrust;
  sim.throttle = 0.6;
  run(sim, 2);
  expect(sim.perf.thrust).toBeLessThan(full * 0.65);
  sim.throttle = 1;
  sim.startClimb();
  run(sim, 40);
  expect(sim.altitude).toBe(120_000);
  expect(sim.climbing).toBe(false);
  expect(sim.perf.thrust).toBeGreaterThan(full);
});

test('re-ignition during shutdown tail works', () => {
  const sim = new Simulation(PRESETS[0].design);
  sim.ignite();
  run(sim, 4);
  sim.shutdown();
  run(sim, 0.1);
  sim.ignite();
  run(sim, 5);
  expect(sim.phase).toBe('mainstage');
});
