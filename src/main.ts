import '@fontsource/b612/latin-400.css';
import '@fontsource/b612/latin-700.css';
import './style.css';
import { PRESETS } from './physics/presets';
import { CLIMB_TOP, Simulation } from './physics/sim';
import { solve } from './physics/engine';
import { gradientCss, type Field } from './scene/colormap';
import { Stage } from './scene/stage';
import { Rumble } from './sound';
import { Charts } from './ui/charts';
import { ConfigPanel } from './ui/configPanel';
import { $, fillTrack, segmented, setText } from './ui/dom';
import { TelemetryPanel } from './ui/telemetry';

const STEP = 1 / 120;
const MAX_FRAME = 0.1;
const READOUT_INTERVAL = 0.08;

const sim = new Simulation({ ...PRESETS[0].design });
const rumble = new Rumble();
const charts = new Charts();
const telemetry = new TelemetryPanel();

let stage: Stage | null = null;
try {
  stage = new Stage($<HTMLCanvasElement>('scene'));
} catch (error) {
  console.error(error);
  $('fallback').hidden = false;
  $('grid-note').hidden = true;
}

const config = new ConfigPanel(sim.design, (design) => {
  sim.setDesign(design);
  designChanged();
});

function designChanged() {
  stage?.rebuild(sim);
  charts.setDesign(sim);
  config.showGeometry(sim.design, sim.contour);
  updateLegend();
}

const fire = $<HTMLButtonElement>('fire');
function toggleFire() {
  rumble.unlock();
  if (sim.firing || sim.phase === 'prestart') sim.shutdown();
  else sim.ignite();
}
fire.addEventListener('click', toggleFire);

const throttle = $<HTMLInputElement>('throttle');
function setThrottle() {
  sim.throttle = Number(throttle.value) / 100;
  setText($('throttle-out'), `${throttle.value}%`);
  fillTrack(throttle);
}
throttle.addEventListener('input', setThrottle);
setThrottle();

// Squared scale: most of the change in ambient pressure happens in the first 20 km.
const altitude = $<HTMLInputElement>('altitude');
altitude.addEventListener('input', () => {
  sim.climbing = false;
  sim.altitude = CLIMB_TOP * (Number(altitude.value) / 1000) ** 2;
});

const climb = $<HTMLButtonElement>('climb');
climb.addEventListener('click', () => {
  rumble.unlock();
  if (sim.climbing) sim.climbing = false;
  else sim.startClimb();
});

const cutaway = $<HTMLButtonElement>('cutaway');
function toggleCutaway() {
  if (!stage) return;
  stage.cutaway = !stage.cutaway;
  cutaway.setAttribute('aria-pressed', String(stage.cutaway));
  $('legend').hidden = !stage.cutaway;
  stage.rebuild(sim);
}
cutaway.addEventListener('click', toggleCutaway);
$('reset').addEventListener('click', () => stage?.resetView());

const sound = $<HTMLButtonElement>('sound');
function toggleSound() {
  rumble.enabled = !rumble.enabled;
  sound.setAttribute('aria-pressed', String(rumble.enabled));
}
sound.addEventListener('click', toggleSound);

const showField = segmented<Field>(
  $('field'),
  [
    ['temperature', '温度'],
    ['mach', '马赫数'],
    ['pressure', '压力'],
  ],
  setField,
);
function setField(field: Field) {
  showField(field);
  charts.field = field;
  charts.invalidate();
  if (stage) stage.field = field;
  updateLegend();
}

function updateLegend() {
  const rated = solve(sim.design, sim.design.pc, 0);
  const ranges: Record<Field, [string, string]> = {
    temperature: ['0 K', `${rated.chamberTemperature.toFixed(0)} K`],
    mach: ['Ma 0', `Ma ${rated.exitMach.toFixed(1)}`],
    pressure: ['0 bar', `${(sim.design.pc / 1e5).toFixed(0)} bar`],
  };
  const [min, max] = ranges[charts.field];
  setText($('legend-min'), min);
  setText($('legend-max'), max);
  $('legend-bar').style.background = gradientCss(charts.field);
}

window.addEventListener('keydown', (e) => {
  if (e.metaKey || e.ctrlKey || e.altKey || e.repeat) return;
  const el = e.target as HTMLElement;
  if (el instanceof HTMLButtonElement || (el instanceof HTMLInputElement && el.type === 'number')) return;
  if (e.code === 'Space') {
    e.preventDefault();
    toggleFire();
  } else if (e.code === 'KeyC') toggleCutaway();
  else if (e.code === 'KeyM') toggleSound();
});

function updateControls() {
  const running = sim.firing || sim.phase === 'prestart';
  setText(fire, running ? '关机' : '点火');
  fire.classList.toggle('stop', running);
  climb.setAttribute('aria-pressed', String(sim.climbing));
  setText(climb, sim.climbing ? '停止爬升' : '模拟爬升');
  const slot = String(Math.round(1000 * Math.sqrt(sim.altitude / CLIMB_TOP)));
  if (altitude.value !== slot) altitude.value = slot;
  fillTrack(altitude);
  const km = sim.altitude / 1000;
  const bar = sim.ambient / 1e5;
  const pressure = bar >= 0.001 ? `${bar.toFixed(3)} bar` : `${sim.ambient.toPrecision(2)} Pa`;
  const text = `${km.toFixed(km < 10 ? 1 : 0)} km, ${pressure}`;
  setText($('altitude-out'), text);
  altitude.setAttribute('aria-valuetext', text);
  $('grid-note').style.opacity = sim.altitude < 3000 ? '1' : '0';
}

designChanged();
setField('temperature');

let last = performance.now();
let elapsed = 0;
let backlog = 0;
let nextReadout = 0;

function frame(now: number) {
  const dt = Math.min(MAX_FRAME, Math.max(0, (now - last) / 1000));
  last = now;
  elapsed += dt;
  backlog += dt;
  while (backlog >= STEP) {
    sim.step(STEP);
    backlog -= STEP;
  }
  rumble.update(sim.level, sim.ambient);
  charts.record(sim, elapsed);
  stage?.render(sim, dt, elapsed);
  charts.draw(sim, elapsed);
  if (elapsed >= nextReadout) {
    nextReadout = elapsed + READOUT_INTERVAL;
    telemetry.update(sim);
    updateControls();
  }
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);
