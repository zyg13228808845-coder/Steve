import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
import type { Simulation } from '../physics/sim';
import { axialProfile } from '../physics/thermal';
import type { Field } from './colormap';
import { EngineModel } from './engineModel';
import { Environment } from './environment';
import { PALETTES, Plume } from './plume';

const FIT_LENGTH = 2.35;
const FIT_DIAMETER = 1.35;
const TARGET = new THREE.Vector3(0.75, -0.1, 0);
const VIEW = new THREE.Vector3(0.2, 0.2, 1).normalize();
const MIN_PIXEL_RATIO = 0.6;

export class Stage {
  cutaway = false;
  field: Field = 'temperature';
  private renderer: THREE.WebGLRenderer;
  private scene = new THREE.Scene();
  private camera = new THREE.PerspectiveCamera(30, 1, 0.1, 200);
  private controls: OrbitControls;
  private composer: EffectComposer;
  private bloom: UnrealBloomPass;
  /** Everything measured in metres; scaled so any engine fills the same frame. */
  private rig = new THREE.Group();
  private engine = new EngineModel();
  private plume = new Plume();
  private environment = new Environment();
  private flame = new THREE.PointLight(0xffffff, 0, 0, 1.6);
  private tint = new THREE.Color();
  private scale = 0;
  private scaleTarget = 1;
  private floorY = -1.6;
  private pixelRatio = Math.min(window.devicePixelRatio, 2);
  private slowFrames = 0;
  private calm = window.matchMedia('(prefers-reduced-motion: reduce)');
  private shake = new THREE.Vector3();

  constructor(private canvas: HTMLCanvasElement) {
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: false, powerPreference: 'high-performance' });
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1;

    const pmrem = new THREE.PMREMGenerator(this.renderer);
    this.scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.03).texture;
    this.scene.environmentIntensity = 0.42;
    pmrem.dispose();

    const key = new THREE.DirectionalLight(0xfff1e0, 1.5);
    key.position.set(-3, 5, 5);
    const rim = new THREE.DirectionalLight(0x9db8d8, 1.3);
    rim.position.set(-4, 2, -5);
    this.scene.add(key, rim, this.environment.sky, this.rig);
    this.rig.add(this.engine.group, this.plume.mesh, this.environment.floor, this.environment.figure, this.flame);

    this.controls = new OrbitControls(this.camera, canvas);
    this.controls.enableDamping = true;
    this.controls.enablePan = false;
    this.controls.minDistance = 3;
    this.controls.maxDistance = 30;
    this.controls.maxPolarAngle = Math.PI * 0.56;
    this.controls.rotateSpeed = 0.55;
    // Keep the camera out of the exhaust, where the jet would fill the frame.
    this.controls.minAzimuthAngle = -Math.PI * 0.8;
    this.controls.maxAzimuthAngle = Math.PI * 0.27;
    this.controls.target.copy(TARGET);

    const target = new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType, samples: 4 });
    this.composer = new EffectComposer(this.renderer, target);
    this.bloom = new UnrealBloomPass(new THREE.Vector2(1, 1), 0.3, 0.6, 0.9);
    this.composer.addPass(new RenderPass(this.scene, this.camera));
    this.composer.addPass(this.bloom);
    this.composer.addPass(new OutputPass());

    new ResizeObserver(() => this.resize()).observe(canvas.parentElement!);
    this.resize();
    this.resetView();
  }

  resetView() {
    // Narrow frames back off so the engine and the first shock cells stay visible.
    const distance = 9.6 * Math.max(1, 1.45 / this.camera.aspect);
    this.controls.target.copy(TARGET);
    this.camera.position.copy(TARGET).addScaledVector(VIEW, distance);
    this.controls.update();
  }

  rebuild(sim: Simulation) {
    const c = sim.contour;
    this.floorY = -Math.max(1.5, c.exitRadius * 1.25 + 0.5);
    this.engine.rebuild(sim.design, c, axialProfile(sim.design, c), this.cutaway, this.field, this.floorY);
    this.scaleTarget = Math.min(FIT_LENGTH / this.engine.length, FIT_DIAMETER / (2 * c.exitRadius));
    if (!this.scale) this.scale = this.scaleTarget;
    this.environment.figure.position.set(-this.engine.length - 0.75, 0, -c.exitRadius * 0.6 - 0.4);
  }

  render(sim: Simulation, dt: number, time: number) {
    this.scale += (this.scaleTarget - this.scale) * (1 - Math.exp(-7 * dt));
    this.rig.scale.setScalar(this.scale);

    const level = Math.max(0, sim.level);
    const palette = PALETTES[sim.design.propellant];
    const reach = 13 / this.scale;
    this.controls.update();

    const air = Math.min(1, sim.ambient / 101325);
    this.camera.position.sub(this.shake);
    if (!this.calm.matches && level > 0.01) {
      const a = 0.006 * level * (0.25 + 0.75 * air);
      this.shake.set(Math.sin(time * 71) * a, Math.sin(time * 93 + 1) * a, 0);
    } else this.shake.set(0, 0, 0);
    this.camera.position.add(this.shake);
    this.camera.updateMatrixWorld();

    this.plume.update({
      jet: sim.jet,
      exitRadius: sim.contour.exitRadius,
      reach,
      level,
      pressureRatio: sim.perf.exitPressure / Math.max(sim.ambient, 1e-3),
      ambient: sim.ambient,
      propellant: sim.design.propellant,
      time,
      camera: this.camera,
    });

    const flicker = 1 + 0.08 * Math.sin(time * 47) + 0.06 * Math.sin(time * 31.3);
    const brightness = level * flicker * palette.strength * (0.35 + 0.65 * air);
    this.tint.setRGB(palette.core.x, palette.core.y, palette.core.z);
    this.flame.color.copy(this.tint);
    this.flame.intensity = brightness * 9;
    this.flame.position.set(1.1 / this.scale, 0, 0);
    this.engine.setGlow(level * 0.9, this.tint);
    this.engine.updateField(this.field, sim.active && level > 0.02 ? sim.perf.flowEps : Infinity, sim.contour.throatRadius, level);
    this.engine.setStandOpacity(
      this.environment.update(sim.altitude, brightness, palette.core, this.floorY, reach),
    );

    this.composer.render(dt);
    this.adapt(dt);
  }

  /** Drops resolution on GPUs that cannot hold roughly 40 fps. */
  private adapt(dt: number) {
    this.slowFrames = dt > 0.026 ? this.slowFrames + 1 : Math.max(0, this.slowFrames - 1);
    if (this.slowFrames > 30 && this.pixelRatio > MIN_PIXEL_RATIO) {
      this.pixelRatio = Math.max(MIN_PIXEL_RATIO, this.pixelRatio * 0.8);
      this.slowFrames = 0;
      this.resize();
    }
  }

  private resize() {
    const { clientWidth: w, clientHeight: h } = this.canvas.parentElement!;
    if (!w || !h) return;
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.renderer.setPixelRatio(this.pixelRatio);
    this.renderer.setSize(w, h, false);
    this.composer.setPixelRatio(this.pixelRatio);
    this.composer.setSize(w, h);
  }
}
