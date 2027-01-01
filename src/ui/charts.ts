import { atmosphere } from '../physics/atmosphere';
import { areaRatio, machFromPressure } from '../physics/gas';
import { solve, type EngineDesign } from '../physics/engine';
import type { Simulation } from '../physics/sim';
import { axialProfile, type Station } from '../physics/thermal';
import { sample, type Field } from '../scene/colormap';
import { $ } from './dom';

const COLORS = { grid: '#2b2d30', label: '#9c9a94', text: '#ece8e0', flame: '#ff6a2b', steel: '#86aecb', muted: '#9c9a94' };
const FONT = "11px 'B612', 'PingFang SC', 'Noto Sans SC', 'Microsoft YaHei', sans-serif";

interface Axis {
  min: number;
  max: number;
  ticks: number[];
  format: (v: number) => string;
  log?: boolean;
}

function niceTicks(min: number, max: number, count: number): number[] {
  const raw = (max - min) / count;
  const mag = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 2.5, 5, 10].map((m) => m * mag).find((s) => s >= raw)!;
  const out: number[] = [];
  for (let v = Math.ceil(min / step - 1e-9) * step; v <= max + step * 1e-6; v += step) out.push(v);
  return out;
}

class Plot {
  ctx: CanvasRenderingContext2D;
  w = 0;
  height = 0;
  /** Pointer x in CSS pixels, or null when the pointer is elsewhere. */
  hover: number | null = null;
  dirty = true;
  private x!: Axis;
  private y!: Axis;
  private readonly pad = { l: 42, r: 8, t: 8, b: 20 };

  constructor(private canvas: HTMLCanvasElement) {
    this.ctx = canvas.getContext('2d')!;
    new ResizeObserver(() => {
      const ratio = window.devicePixelRatio;
      this.w = canvas.clientWidth;
      this.height = canvas.clientHeight;
      canvas.width = Math.round(this.w * ratio);
      canvas.height = Math.round(this.height * ratio);
      this.dirty = true;
    }).observe(canvas);
    canvas.addEventListener('pointermove', (e) => {
      this.hover = e.offsetX;
      this.dirty = true;
    });
    canvas.addEventListener('pointerleave', () => {
      this.hover = null;
      this.dirty = true;
    });
  }

  begin(x: Axis, y: Axis): boolean {
    if (this.w < 60 || this.height < 50) return false;
    this.x = x;
    this.y = y;
    const { ctx, pad } = this;
    ctx.setTransform(this.canvas.width / this.w, 0, 0, this.canvas.height / this.height, 0, 0);
    ctx.clearRect(0, 0, this.w, this.height);
    ctx.font = FONT;
    ctx.lineWidth = 1;
    ctx.textBaseline = 'middle';
    ctx.textAlign = 'right';
    for (const v of y.ticks) {
      const py = Math.round(this.py(v)) + 0.5;
      ctx.strokeStyle = COLORS.grid;
      ctx.beginPath();
      ctx.moveTo(pad.l, py);
      ctx.lineTo(this.w - pad.r, py);
      ctx.stroke();
      ctx.fillStyle = COLORS.label;
      ctx.fillText(y.format(v), pad.l - 6, py);
    }
    ctx.textBaseline = 'alphabetic';
    x.ticks.forEach((v, i) => {
      ctx.textAlign = i === 0 && this.px(v) < pad.l + 1 ? 'left' : i === x.ticks.length - 1 ? 'right' : 'center';
      ctx.fillStyle = COLORS.label;
      ctx.fillText(x.format(v), this.px(v), this.height - 4);
    });
    return true;
  }

  px(v: number) {
    const { l, r } = this.pad;
    return l + ((v - this.x.min) / (this.x.max - this.x.min)) * (this.w - l - r);
  }

  py(v: number) {
    const { t, b } = this.pad;
    const { min, max, log } = this.y;
    const f = log ? Math.log(Math.max(v, min) / min) / Math.log(max / min) : (v - min) / (max - min);
    return this.height - b - Math.min(Math.max(f, 0), 1.02) * (this.height - t - b);
  }

  /** Data x under the pointer. */
  hoverValue(): number | null {
    if (this.hover === null) return null;
    const { l, r } = this.pad;
    const f = (this.hover - l) / (this.w - l - r);
    return f < 0 || f > 1 ? null : this.x.min + f * (this.x.max - this.x.min);
  }

  get bottom() {
    return this.height - this.pad.b;
  }

  get top() {
    return this.pad.t;
  }

  line(points: Iterable<readonly [number, number]>, color: string, width = 1.75, dash: number[] = []) {
    const { ctx } = this;
    ctx.beginPath();
    let first = true;
    for (const [x, y] of points) {
      if (first) ctx.moveTo(this.px(x), this.py(y));
      else ctx.lineTo(this.px(x), this.py(y));
      first = false;
    }
    ctx.strokeStyle = color;
    ctx.lineWidth = width;
    ctx.lineJoin = 'round';
    ctx.setLineDash(dash);
    ctx.stroke();
    ctx.setLineDash([]);
  }

  marker(x: number, y: number, label: string) {
    const { ctx } = this;
    const px = this.px(x);
    const py = this.py(y);
    ctx.fillStyle = COLORS.text;
    ctx.beginPath();
    ctx.arc(px, py, 3.5, 0, Math.PI * 2);
    ctx.fill();
    const width = ctx.measureText(label).width;
    const left = px + width + 14 > this.w ? px - width - 9 : px + 9;
    const ty = py > this.top + 20 ? py - 10 : py + 16;
    ctx.fillStyle = 'rgb(23 24 26 / 0.85)';
    ctx.fillRect(left - 3, ty - 10, width + 6, 14);
    ctx.textAlign = 'left';
    ctx.fillStyle = COLORS.text;
    ctx.fillText(label, left, ty);
  }
}

const WINDOW = 20;
const SAMPLE_INTERVAL = 0.05;
const ALTITUDE_MAX = 60_000;

export class Charts {
  field: Field = 'temperature';
  private time = new Plot($<HTMLCanvasElement>('chart-time'));
  private axial = new Plot($<HTMLCanvasElement>('chart-axial'));
  private altitude = new Plot($<HTMLCanvasElement>('chart-altitude'));
  private history: { t: number; thrust: number; pc: number }[] = [];
  private nextSample = 0;
  private stations: Station[] = [];
  private curve: { h: number; isp: number; ideal: number }[] = [];
  private ratedThrust = 1;
  private marked = -1;

  setDesign(sim: Simulation) {
    const d = sim.design;
    this.stations = axialProfile(d, sim.contour);
    this.ratedThrust = solve(d, d.pc, 0).thrust;
    this.curve = [];
    for (let i = 0; i <= 80; i++) {
      const alt = (ALTITUDE_MAX * i) / 80;
      const pa = atmosphere(alt).pressure;
      this.curve.push({ h: alt, isp: solve(d, d.pc, pa).isp, ideal: adaptiveIsp(d, pa) });
    }
    this.invalidate();
  }

  invalidate() {
    this.axial.dirty = this.altitude.dirty = true;
  }

  record(sim: Simulation, t: number) {
    if (t < this.nextSample) return;
    this.nextSample = t + SAMPLE_INTERVAL;
    this.history.push({ t, thrust: (sim.perf.thrust / this.ratedThrust) * 100, pc: sim.level * 100 });
    while (this.history.length && this.history[0].t < t - WINDOW - 1) this.history.shift();
    this.time.dirty = true;
  }

  draw(sim: Simulation, t: number) {
    if (this.time.dirty) this.drawTime(t);
    if (this.axial.dirty) this.drawAxial(sim);
    if (this.altitude.dirty || this.marked !== sim.altitude) this.drawAltitude(sim);
  }

  private drawTime(now: number) {
    const p = this.time;
    p.dirty = false;
    const ok = p.begin(
      { min: -WINDOW, max: 0, ticks: [-20, -10, 0], format: (v) => (v === 0 ? '现在' : `${v} s`) },
      { min: 0, max: 120, ticks: [0, 50, 100], format: (v) => `${v}%` },
    );
    if (!ok) return;
    const visible = this.history.filter((s) => s.t >= now - WINDOW);
    p.line(visible.map((s) => [s.t - now, s.pc] as const), COLORS.steel);
    p.line(visible.map((s) => [s.t - now, s.thrust] as const), COLORS.flame, 2);
  }

  private drawAxial(sim: Simulation) {
    const p = this.axial;
    p.dirty = false;
    const s = this.stations;
    if (!s.length) return;
    const rated = solve(sim.design, sim.design.pc, 0);
    const { field } = this;
    const value = (st: Station) =>
      field === 'temperature' ? st.t * rated.chamberTemperature : field === 'mach' ? st.mach : (st.p * sim.design.pc) / 1e5;
    const values = s.map(value);
    const max = Math.max(...values);
    const min = Math.min(...values);
    const first = s[0].x;
    const last = s[s.length - 1].x;
    const x: Axis = { min: first, max: last, ticks: (0 - first) / (last - first) > 0.28 ? [first, 0, last] : [0, last], format: (v) => (v === first ? '喷注面' : v === 0 ? '喉部' : '出口') };
    let y: Axis;
    if (field === 'pressure') {
      const lo = 10 ** Math.floor(Math.log10(min));
      const ticks: number[] = [];
      for (let v = lo; v <= max * 1.01; v *= 10) ticks.push(v);
      y = { min: lo, max: max * 1.15, ticks, format: (v) => (v >= 1 ? String(Math.round(v)) : String(Number(v.toPrecision(1)))), log: true };
    } else {
      const top = max * 1.08;
      y = { min: 0, max: top, ticks: niceTicks(0, top, 3), format: (v) => String(Number(v.toFixed(1))) };
    }
    if (!p.begin(x, y)) return;

    const { ctx } = p;
    const fill = ctx.createLinearGradient(p.px(first), 0, p.px(last), 0);
    s.forEach((st) => {
      const v = field === 'mach' ? st.mach / max : field === 'temperature' ? st.t : st.p ** 0.35;
      const [r, g, b] = sample(field, v);
      fill.addColorStop(Math.min(1, Math.max(0, (st.x - first) / (last - first))), `rgb(${r} ${g} ${b} / 0.75)`);
    });
    // The fill takes the nozzle's own outline, so the plot doubles as a section drawing.
    const re = Math.max(...s.map((st) => st.r));
    const mid = (p.top + p.bottom) / 2;
    const k = (p.bottom - p.top) / 2 / re;
    ctx.beginPath();
    s.forEach((st, i) => (i ? ctx.lineTo(p.px(st.x), mid - st.r * k) : ctx.moveTo(p.px(st.x), mid - st.r * k)));
    for (let i = s.length - 1; i >= 0; i--) ctx.lineTo(p.px(s[i].x), mid + s[i].r * k);
    ctx.closePath();
    ctx.globalAlpha = 0.5;
    ctx.fillStyle = fill;
    ctx.fill();
    ctx.globalAlpha = 1;
    p.line(s.map((st, i) => [st.x, values[i]] as const), COLORS.text, 2);

    const at = p.hoverValue();
    if (at !== null) {
      const i = s.reduce((best, st, j) => (Math.abs(st.x - at) < Math.abs(s[best].x - at) ? j : best), 0);
      const v = values[i];
      const label = field === 'temperature' ? `${v.toFixed(0)} K` : field === 'mach' ? `Ma ${v.toFixed(2)}` : `${v.toPrecision(3)} bar`;
      p.marker(s[i].x, v, label);
    }
  }

  private drawAltitude(sim: Simulation) {
    const p = this.altitude;
    p.dirty = false;
    this.marked = sim.altitude;
    const all = this.curve.flatMap((c) => [c.isp, c.ideal]);
    const lo = Math.floor((Math.min(...all) - 8) / 10) * 10;
    const hi = Math.ceil((Math.max(...all) + 8) / 10) * 10;
    const ok = p.begin(
      { min: 0, max: ALTITUDE_MAX, ticks: [0, 20_000, 40_000, 60_000], format: (v) => `${v / 1000} km` },
      { min: lo, max: hi, ticks: niceTicks(lo, hi, 3), format: (v) => `${v} s` },
    );
    if (!ok) return;
    p.line(this.curve.map((c) => [c.h, c.ideal] as const), COLORS.muted, 1.5, [4, 4]);
    p.line(this.curve.map((c) => [c.h, c.isp] as const), COLORS.flame, 2);
    const at = p.hoverValue() ?? Math.min(sim.altitude, ALTITUDE_MAX);
    const isp = solve(sim.design, sim.design.pc, atmosphere(at).pressure).isp;
    p.marker(at, isp, `${isp.toFixed(0)} s`);
  }
}

/** Isp of a nozzle whose area ratio always matches ambient, limited to the largest bell on offer. */
function adaptiveIsp(d: EngineDesign, pa: number): number {
  const g = solve(d, d.pc, 0).gamma;
  const eps = areaRatio(machFromPressure(pa / d.pc, g), g);
  return solve({ ...d, eps: Math.min(eps, 200) }, d.pc, pa).isp;
}
