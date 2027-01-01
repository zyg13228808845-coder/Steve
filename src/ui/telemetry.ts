import { solve, type Expansion, type Performance } from '../physics/engine';
import { CHUG_THROTTLE, type Phase, type Simulation } from '../physics/sim';
import { WALL_LIMIT, WALL_WARNING } from '../physics/thermal';
import { $, h, setText } from './dom';

const PHASES: readonly (readonly [Phase, string])[] = [
  ['idle', '待机'],
  ['prestart', '预启动'],
  ['ramp', '建压'],
  ['mainstage', '主级'],
  ['shutdown', '关机'],
];

const STATES: Record<Expansion, readonly [string, string]> = {
  off: ['未点火', '点火后，这里会说明喷流与外界气压的匹配情况。'],
  separated: [
    '流动分离',
    '出口压力远低于外界，空气挤进喷管，燃气提前脱离壁面。后半段喷管不再产生推力，真实发动机还会承受危险的侧向载荷。',
  ],
  over: ['过膨胀', '出口压力低于外界，喷流被大气压缩，形成激波和明亮的马赫环。'],
  matched: ['完全膨胀', '出口压力与外界相当，喷流平直，马赫环最弱，这是该喷管在此高度的最佳工况。'],
  under: ['欠膨胀', '出口压力高于外界，燃气离开喷管后继续向外膨胀，这部分能量没有转化为推力。'],
  vacuum: ['真空膨胀', '外界几乎没有压力，喷流大角度散开，马赫环消失，推力达到最大。'],
};

interface Reading {
  label: string;
  unit: string;
  value: (p: Performance, pc: number) => string;
}

const READINGS: readonly Reading[] = [
  { label: '室压', unit: 'bar', value: (_, pc) => (pc / 1e5).toFixed(1) },
  { label: '比冲', unit: 's', value: (p) => p.isp.toFixed(1) },
  { label: '总流量', unit: 'kg/s', value: (p) => p.mdot.toFixed(p.mdot < 100 ? 1 : 0) },
  { label: '氧化剂', unit: 'kg/s', value: (p) => p.mdotOx.toFixed(p.mdot < 100 ? 1 : 0) },
  { label: '燃料', unit: 'kg/s', value: (p) => p.mdotFuel.toFixed(p.mdot < 100 ? 1 : 0) },
  { label: '排气速度', unit: 'm/s', value: (p) => p.exitVelocity.toFixed(0) },
  { label: '出口马赫数', unit: '', value: (p) => p.exitMach.toFixed(2) },
  { label: '燃烧温度', unit: 'K', value: (p) => p.chamberTemperature.toFixed(0) },
  { label: '特征速度', unit: 'm/s', value: (p) => p.cStar.toFixed(0) },
  { label: '推力系数', unit: '', value: (p) => p.cf.toFixed(3) },
];

const GAUGE_MAX = 1100;

function advice(sim: Simulation): { alarm: boolean; text: string }[] {
  const out: { alarm: boolean; text: string }[] = [];
  if (!sim.firing) return out;
  if (sim.wall > WALL_LIMIT) out.push({ alarm: true, text: '壁温超限，即将红线关机。增大膜冷却或降低室压。' });
  else if (sim.wall > WALL_WARNING) out.push({ alarm: false, text: '壁温偏高。增大膜冷却、降低混合比或室压可以降温。' });
  if (sim.phase === 'mainstage' && sim.throttle < CHUG_THROTTLE)
    out.push({ alarm: false, text: '节流过深，喷注压降不足，真实发动机可能出现低频燃烧振荡。' });
  return out;
}

export class TelemetryPanel {
  private phaseItems = PHASES.map(([id, label]) => {
    const li = h('li', {}, label);
    $('sequence').append(li);
    return [id, li] as const;
  });
  private cells = READINGS.map((r) => {
    const now = h('td');
    const rated = h('td');
    const head = h('th', { scope: 'row' }, r.label, ' ', h('small', {}, r.unit));
    $('readings').append(h('tr', {}, head, now, rated));
    return { r, now, rated };
  });
  private adviceKey = '';
  private logged: unknown;
  private logCount = -1;

  constructor() {
    ($('wall-gauge').querySelector('b') as HTMLElement).style.left = `${(WALL_LIMIT / GAUGE_MAX) * 100}%`;
    setText($('wall-limit'), `上限 ${WALL_LIMIT} K`);
  }

  update(sim: Simulation) {
    const p = sim.perf;
    const live = p.expansion !== 'off';
    const rated = solve(sim.design, sim.design.pc, sim.ambient);

    const kn = p.thrust / 1e3;
    setText($('thrust'), kn.toFixed(kn < 100 && kn > 0 ? 1 : 0));
    const ref = `此高度额定 ${(rated.thrust / 1e3).toFixed(rated.thrust < 1e5 ? 1 : 0)} kN`;
    setText($('thrust-sub'), live ? `约 ${(p.thrust / 9806.65).toFixed(1)} 吨力，${ref}` : ref);

    for (const { r, now, rated: cell } of this.cells) {
      setText(now, live ? r.value(p, sim.pc) : '–');
      setText(cell, r.value(rated, sim.design.pc));
    }

    for (const [id, li] of this.phaseItems) li.classList.toggle('on', id === sim.phase);

    const gauge = $('wall-gauge');
    (gauge.firstElementChild as HTMLElement).style.transform = `scaleX(${Math.min(1, sim.wall / GAUGE_MAX)})`;
    gauge.className = `gauge ${sim.wall > WALL_LIMIT ? 'alarm' : sim.wall > WALL_WARNING ? 'warn' : ''}`;
    setText($('wall'), `${sim.wall.toFixed(0)} K，热流 ${(sim.flux / 1e6).toFixed(0)} MW/m²`);

    const [name, text] = STATES[p.expansion];
    setText($('state-name'), name);
    setText($('state-text'), text);

    const notes = advice(sim);
    const key = notes.map((n) => n.text).join();
    if (key !== this.adviceKey) {
      this.adviceKey = key;
      $('advice').replaceChildren(...notes.map((n) => h('li', { className: n.alarm ? 'alarm' : '' }, n.text)));
    }

    const totals: [string, string][] = [
      ['工作时间', `${sim.burnTime.toFixed(1)} s`],
      ['总冲', `${(sim.impulse / 1e6).toFixed(2)} MN·s`],
      ['推进剂消耗', `${(sim.propellantUsed / 1e3).toFixed(2)} t`],
    ];
    const dl = $('totals');
    if (!dl.children.length) dl.append(...totals.flatMap(([k]) => [h('dt', {}, k), h('dd')]));
    totals.forEach(([, v], i) => setText(dl.children[i * 2 + 1], v));

    if (this.logged !== sim.events || this.logCount !== sim.events.length) {
      this.logged = sim.events;
      this.logCount = sim.events.length;
      $('log').replaceChildren(
        ...sim.events.map((e) =>
          h('li', { className: e.kind }, h('time', {}, `T+${e.t.toFixed(1)}`), h('span', {}, e.text)),
        ),
      );
    }
  }
}
