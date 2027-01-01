import { atmosphere } from './atmosphere';
import { contour, type Contour } from './contour';
import { jet, solve, type EngineDesign, type Jet, type Performance } from './engine';
import { WALL_LIMIT, throatWall } from './thermal';

export type Phase = 'idle' | 'prestart' | 'ramp' | 'mainstage' | 'shutdown';

export interface SimEvent {
  t: number;
  kind: 'info' | 'alarm';
  text: string;
}

const PRESTART_TIME = 0.9;
const RAMP_RATE = 3.2;
const THROTTLE_RATE = 4.5;
const SHUTDOWN_RATE = 5.5;
const WALL_TIME_CONSTANT = 0.35;
const REDLINE_HOLD = 1.2;
const AMBIENT_TEMPERATURE = 300;
/** Below this throttle the injector pressure drop is too small to decouple feed and chamber. */
export const CHUG_THROTTLE = 0.45;
export const CLIMB_TOP = 120_000;
const CLIMB_TIME = 36;

/** Time-stepped engine: start sequence, throttle lag, wall heating, redline cutoff, ascent. */
export class Simulation {
  phase: Phase = 'idle';
  throttle = 1;
  altitude = 0;
  climbing = false;
  /** Seconds since the last ignition command. */
  clock = 0;
  burnTime = 0;
  impulse = 0;
  propellantUsed = 0;
  /** Chamber pressure above ambient, Pa. */
  private gauge = 0;
  wall = AMBIENT_TEMPERATURE;
  flux = 0;
  perf!: Performance;
  jet!: Jet;
  contour!: Contour;
  ambient = 101325;
  events: SimEvent[] = [];
  private overTemp = 0;
  private climbClock = 0;

  constructor(public design: EngineDesign) {
    this.setDesign(design);
  }

  setDesign(design: EngineDesign) {
    // Hold the throttle fraction through a live redesign so it does not read as a pressure transient.
    this.gauge *= design.pc / this.design.pc;
    this.design = design;
    this.contour = contour(design);
    this.refresh();
  }

  get pc() {
    return this.ambient + this.gauge;
  }

  get firing() {
    return this.phase === 'ramp' || this.phase === 'mainstage';
  }

  get active() {
    return this.phase !== 'idle';
  }

  /** Chamber pressure as a fraction of rated, which drives flame brightness and sound. */
  get level() {
    return this.gauge / this.design.pc;
  }

  ignite() {
    if (this.phase !== 'idle' && this.phase !== 'shutdown') return;
    this.phase = 'prestart';
    this.clock = 0;
    this.burnTime = 0;
    this.impulse = 0;
    this.propellantUsed = 0;
    this.overTemp = 0;
    this.events = [];
    this.log('info', '预冷完成，主阀开启');
  }

  shutdown(reason = '关机指令，主阀关闭', kind: SimEvent['kind'] = 'info') {
    if (this.phase === 'idle' || this.phase === 'shutdown') return;
    this.phase = 'shutdown';
    this.climbing = false;
    this.log(kind, reason);
  }

  startClimb() {
    if (this.altitude >= CLIMB_TOP * 0.98) this.altitude = 0;
    this.climbClock = CLIMB_TIME * Math.sqrt(this.altitude / CLIMB_TOP);
    this.climbing = true;
    this.ignite();
  }

  step(dt: number) {
    const target = this.design.pc * this.throttle - this.ambient;
    if (this.active) this.clock += dt;

    if (this.phase === 'prestart' && this.clock >= PRESTART_TIME) {
      this.phase = 'ramp';
      this.log('info', '点火，燃烧室建压');
    }
    if (this.firing) {
      const rate = this.phase === 'ramp' ? RAMP_RATE : THROTTLE_RATE;
      this.gauge += (target - this.gauge) * (1 - Math.exp(-rate * dt));
      if (this.phase === 'ramp' && this.gauge > target * 0.95) {
        this.phase = 'mainstage';
        this.log('info', '进入主级工况');
      }
    } else {
      this.gauge *= Math.exp(-SHUTDOWN_RATE * dt);
      if (this.phase === 'shutdown' && this.level < 0.004) {
        this.gauge = 0;
        this.phase = 'idle';
        this.log('info', '发动机停车');
      }
    }

    if (this.climbing && this.firing) {
      this.climbClock += dt;
      this.altitude = Math.min(CLIMB_TOP, CLIMB_TOP * (this.climbClock / CLIMB_TIME) ** 2);
      if (this.altitude >= CLIMB_TOP) this.climbing = false;
    }

    this.refresh();

    const steady = throatWall(this.design, this.perf, this.gauge > 0 ? this.pc : 0);
    this.flux = steady.flux;
    this.wall += (steady.temperature - this.wall) * (1 - Math.exp(-dt / WALL_TIME_CONSTANT));

    if (this.firing) {
      this.burnTime += dt;
      this.impulse += this.perf.thrust * dt;
      this.propellantUsed += this.perf.mdot * dt;
      this.overTemp = this.wall > WALL_LIMIT ? this.overTemp + dt : 0;
      if (this.overTemp > REDLINE_HOLD) {
        this.shutdown(`红线关机：喉部壁温 ${Math.round(this.wall)} K，超过 ${WALL_LIMIT} K`, 'alarm');
      }
    }
  }

  private refresh() {
    this.ambient = atmosphere(this.altitude).pressure;
    this.perf = solve(this.design, this.gauge > 0 ? this.pc : 0, this.ambient);
    this.jet = jet(this.design, this.perf, this.pc, this.ambient, this.contour.lipAngle);
  }

  private log(kind: SimEvent['kind'], text: string) {
    this.events.push({ t: this.clock, kind, text });
  }
}
