import { CYCLES, designExitPressure, type CycleId, type EngineDesign } from '../physics/engine';
import { atmosphere } from '../physics/atmosphere';
import type { Contour } from '../physics/contour';
import { PRESETS } from '../physics/presets';
import { PROPELLANTS, type PropellantId } from '../physics/propellants';
import { $, fillTrack, h, segmented } from './dom';

interface SliderSpec {
  key: 'pc' | 'of' | 'dt' | 'eps' | 'film';
  label: string;
  unit: string;
  /** SI value of one displayed unit. */
  unitSize: number;
  digits: number;
  log?: boolean;
  range: (d: EngineDesign) => readonly [number, number];
}

const SLIDERS: readonly SliderSpec[] = [
  { key: 'pc', label: '额定室压', unit: 'bar', unitSize: 1e5, digits: 0, range: () => [20, 350] },
  { key: 'of', label: '混合比 O/F', unit: '', unitSize: 1, digits: 2, range: (d) => PROPELLANTS[d.propellant].ofRange },
  { key: 'dt', label: '喉部直径', unit: 'mm', unitSize: 1e-3, digits: 0, log: true, range: () => [50, 950] },
  { key: 'eps', label: '喷管面积比', unit: ':1', unitSize: 1, digits: 1, log: true, range: () => [3, 200] },
  { key: 'film', label: '膜冷却流量', unit: '%', unitSize: 0.01, digits: 1, range: () => [0, 10] },
];

const STEPS = 1000;
const clamp = (v: number, [lo, hi]: readonly [number, number]) => Math.min(hi, Math.max(lo, v));

/** Altitude at which the bell expands exactly to ambient, m. */
function matchedAltitude(d: EngineDesign): number | null {
  const pe = designExitPressure(d);
  if (pe >= atmosphere(0).pressure) return null;
  let lo = 0;
  let hi = 86_000;
  for (let i = 0; i < 40; i++) {
    const mid = (lo + hi) / 2;
    if (atmosphere(mid).pressure > pe) lo = mid;
    else hi = mid;
  }
  return lo;
}

export class ConfigPanel {
  private presetButtons = new Map<string, HTMLButtonElement>();
  private setPropellant: (v: PropellantId) => void;
  private setCycle: (v: CycleId) => void;
  private rows = new Map<SliderSpec['key'], { spec: SliderSpec; range: HTMLInputElement; box: HTMLInputElement }>();

  constructor(
    private design: EngineDesign,
    private onChange: (d: EngineDesign) => void,
  ) {
    for (const p of PRESETS) {
      const b = h('button', { type: 'button', onclick: () => this.apply({ ...p.design }) }, p.name, h('span', {}, p.note));
      this.presetButtons.set(p.id, b);
      $('presets').append(b);
    }
    this.setPropellant = segmented(
      $('propellant'),
      [
        ['rp1', '液氧煤油'],
        ['ch4', '液氧甲烷'],
        ['lh2', '液氧液氢'],
      ],
      (propellant) => {
        if (propellant === this.design.propellant) return;
        // Carry the same richness across, since the O/F scales differ widely.
        const richness = this.design.of / PROPELLANTS[this.design.propellant].stoich;
        const next = PROPELLANTS[propellant];
        this.apply({ ...this.design, propellant, of: clamp(richness * next.stoich, next.ofRange) });
      },
    );
    this.setCycle = segmented(
      $('cycle'),
      (Object.keys(CYCLES) as CycleId[]).map((id) => [id, CYCLES[id].name] as const),
      (cycle) => this.apply({ ...this.design, cycle }),
    );
    for (const spec of SLIDERS) this.addSlider(spec);
    this.sync();
  }

  showGeometry(d: EngineDesign, c: Contour) {
    const alt = matchedAltitude(d);
    const facts: [string, string][] = [
      ['出口直径', `${(c.exitRadius * 2).toFixed(2)} m`],
      ['推力室长度', `${(c.exitX - c.injectorX).toFixed(2)} m`],
      ['出口压力', `${(designExitPressure(d) / 1e5).toFixed(3)} bar`],
      ['完全膨胀高度', alt === null ? '低于海平面' : `${(alt / 1000).toFixed(1)} km`],
    ];
    $('geometry').replaceChildren(...facts.flatMap(([k, v]) => [h('dt', {}, k), h('dd', {}, v)]));
  }

  private addSlider(spec: SliderSpec) {
    const id = `design-${spec.key}`;
    const range = h('input', { type: 'range', id, min: '0', max: String(STEPS), step: '1' });
    const box = h('input', { type: 'number', step: 'any' });
    box.setAttribute('aria-label', `${spec.label}数值`);
    range.addEventListener('input', () => {
      const [lo, hi] = spec.range(this.design);
      const f = Number(range.value) / STEPS;
      const shown = spec.log ? lo * (hi / lo) ** f : lo + (hi - lo) * f;
      this.set(spec, Number(shown.toFixed(spec.digits)));
    });
    box.addEventListener('change', () => {
      const typed = box.valueAsNumber;
      this.set(spec, Number.isFinite(typed) ? clamp(typed, spec.range(this.design)) : this.design[spec.key] / spec.unitSize);
    });
    $('sliders').append(
      h('div', { className: 'slider' }, h('label', { htmlFor: id }, spec.label), box, h('span', {}, spec.unit), range),
    );
    this.rows.set(spec.key, { spec, range, box });
  }

  private set(spec: SliderSpec, shown: number) {
    this.apply({ ...this.design, [spec.key]: shown * spec.unitSize });
  }

  private apply(d: EngineDesign) {
    this.design = d;
    this.sync();
    this.onChange(d);
  }

  private sync() {
    const d = this.design;
    this.setPropellant(d.propellant);
    this.setCycle(d.cycle);
    for (const { spec, range, box } of this.rows.values()) {
      const [lo, hi] = spec.range(d);
      const shown = d[spec.key] / spec.unitSize;
      const f = spec.log ? Math.log(shown / lo) / Math.log(hi / lo) : (shown - lo) / (hi - lo);
      range.value = String(Math.round(f * STEPS));
      range.setAttribute('aria-valuetext', `${shown.toFixed(spec.digits)} ${spec.unit}`);
      box.value = shown.toFixed(spec.digits);
      fillTrack(range);
    }
    const same = (a: EngineDesign) =>
      a.propellant === d.propellant &&
      a.cycle === d.cycle &&
      SLIDERS.every(({ key, unitSize, digits }) => Math.abs(a[key] - d[key]) < 0.5 * unitSize * 10 ** -digits);
    for (const p of PRESETS) this.presetButtons.get(p.id)!.setAttribute('aria-pressed', String(same(p.design)));
  }
}
