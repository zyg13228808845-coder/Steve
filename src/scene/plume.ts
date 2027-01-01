import * as THREE from 'three';
import type { Jet } from '../physics/engine';
import type { PropellantId } from '../physics/propellants';

interface Palette {
  core: THREE.Vector3;
  edge: THREE.Vector3;
  shock: THREE.Vector3;
  strength: number;
  /** How strongly the jet hides what is behind it. */
  soot: number;
}

const v = (r: number, g: number, b: number) => new THREE.Vector3(r, g, b);

export const PALETTES: Record<PropellantId, Palette> = {
  rp1: { core: v(1.0, 0.56, 0.2), edge: v(1.0, 0.3, 0.06), shock: v(1.0, 0.82, 0.55), strength: 1.05, soot: 0.6 },
  ch4: { core: v(0.42, 0.46, 1.0), edge: v(0.62, 0.24, 0.62), shock: v(0.9, 0.66, 0.84), strength: 0.7, soot: 0.12 },
  lh2: { core: v(0.3, 0.46, 1.0), edge: v(0.26, 0.3, 0.72), shock: v(0.62, 0.38, 0.34), strength: 0.36, soot: 0.03 },
};

const NOISE = 32;

/** Tiling value noise, sampled twice per step instead of hashing in the shader. */
function noiseTexture(): THREE.Data3DTexture {
  const data = new Uint8Array(NOISE ** 3);
  let seed = 1337;
  for (let i = 0; i < data.length; i++) {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    data[i] = seed >>> 24;
  }
  const t = new THREE.Data3DTexture(data, NOISE, NOISE, NOISE);
  t.format = THREE.RedFormat;
  t.minFilter = t.magFilter = THREE.LinearFilter;
  t.wrapS = t.wrapT = t.wrapR = THREE.RepeatWrapping;
  t.needsUpdate = true;
  return t;
}

const vertexShader = /* glsl */ `
varying vec3 vPos;
void main() {
  vPos = position;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}`;

// Lengths inside the shader are in nozzle exit radii; the jet starts at x = 0.
const fragmentShader = /* glsl */ `
precision highp float;
precision highp sampler3D;
varying vec3 vPos;
uniform vec3 uCam, uCore, uEdge, uShock;
uniform float uTime, uLevel, uStrength, uSoot, uLength;
uniform float uAttached, uJet, uTan, uCell, uShockAmp, uAir;
uniform sampler3D uNoise;
const int STEPS = 52;

float radius(float x) {
  float grow = uJet - uAttached;
  float r = grow > 0.0
    ? uAttached + grow * (1.0 - exp(-x * uTan / max(grow, 0.02)))
    : uAttached + grow * (1.0 - exp(-x * 1.1));
  float wave = sin(6.28318 * (x / uCell - 0.25)) + 1.0;
  return r * (1.0 + 0.07 * uShockAmp * wave * exp(-x / (uCell * 4.0))) + 0.035 * x * uAir;
}

float hash(vec2 p) { return fract(52.9829189 * fract(dot(p, vec2(0.06711056, 0.00583715)))); }

void main() {
  vec3 dir = normalize(vPos - uCam);
  float perp = max(dot(dir.yz, dir.yz), 1e-4);
  float tMid = -dot(uCam.yz, dir.yz) / perp;
  float xMid = clamp(uCam.x + dir.x * tMid, 0.0, uLength);
  float s = max(sqrt(perp), 0.12);
  float reach = radius(xMid) * 1.5 / s;
  reach = radius(clamp(xMid + abs(dir.x) * reach, 0.0, uLength)) * 1.5 / s;
  float t0 = max(tMid - reach, 0.0);
  float t1 = tMid + reach;
  if (abs(dir.x) > 1e-4) {
    float a = -uCam.x / dir.x;
    float b = (uLength - uCam.x) / dir.x;
    t0 = max(t0, min(a, b));
    t1 = min(t1, max(a, b));
  }
  if (t1 <= t0) discard;

  float dt = (t1 - t0) / float(STEPS);
  float t = t0 + dt * hash(gl_FragCoord.xy + fract(uTime) * 61.0);
  vec3 light = vec3(0.0);
  float through = 1.0;

  for (int i = 0; i < STEPS; i++) {
    vec3 p = uCam + dir * t;
    t += dt;
    float R = radius(p.x);
    float rn = length(p.yz) / R;
    if (rn > 1.6) continue;

    vec3 q = vec3(p.x * 0.055 - uTime * 1.9, p.yz * 0.11);
    float n = texture(uNoise, q).r * 0.65 + texture(uNoise, q * 2.7 + 0.3).r * 0.35 - 0.5;
    float ragged = smoothstep(0.0, 7.0, p.x) * uAir;
    rn += n * (0.1 + 0.5 * ragged) * uAir;

    // Thin air lets the jet fan out, but most of the mass stays close to the axis.
    float dilute = min(uAttached / (R * mix(0.34, 1.0, uAir)), 1.0);
    dilute *= dilute;
    float fade = 1.0 - smoothstep(0.55, 1.0, p.x / uLength);
    float body = exp(-rn * rn * mix(13.0, 2.1, uAir)) * smoothstep(1.35, 0.75, rn) * dilute;
    body *= 1.0 + n * 0.9 * ragged;

    float sCell = p.x / uCell - 0.62;
    float k = max(floor(sCell + 0.5), 0.0);
    float u = sCell - k;
    float decay = exp(-k * 0.24);
    float wedge = 1.0 - abs(u) / (u < 0.0 ? 0.15 : 0.27);
    float diamond = smoothstep(0.0, 0.5, wedge - rn / 0.6) * decay;
    float lattice = exp(-pow((rn - abs(u) * 1.9) / 0.1, 2.0)) * smoothstep(1.05, 0.7, rn) * decay;

    float rim = exp(-pow((rn - 0.92) / 0.2, 2.0)) * uAir * (0.35 + 0.65 * smoothstep(0.0, 6.0, p.x));
    rim *= 0.75 + n * 1.2;

    vec3 e = mix(uCore, uEdge, smoothstep(0.25, 1.0, rn)) * body * uStrength;
    e += uEdge * max(rim, 0.0) * 0.32 * uStrength;
    e += uShock * uShockAmp * (diamond * 1.9 + lattice * 0.24);
    float density = (body * 0.9 + max(rim, 0.0) * 0.3) * uSoot * fade;
    light += through * e * fade * dt;
    through *= exp(-density * dt);
  }

  gl_FragColor = vec4(light * uLevel, (1.0 - through) * min(uLevel, 1.0));
}`;

/** Ray-marched exhaust whose shape comes from the jet solution. */
export class Plume {
  readonly mesh: THREE.Mesh<THREE.BoxGeometry, THREE.ShaderMaterial>;
  private camera = new THREE.Vector3();

  constructor() {
    const material = new THREE.ShaderMaterial({
      vertexShader,
      fragmentShader,
      side: THREE.BackSide,
      transparent: true,
      depthWrite: false,
      blending: THREE.CustomBlending,
      blendSrc: THREE.OneFactor,
      blendDst: THREE.OneMinusSrcAlphaFactor,
      uniforms: {
        uCam: { value: this.camera },
        uCore: { value: new THREE.Vector3() },
        uEdge: { value: new THREE.Vector3() },
        uShock: { value: new THREE.Vector3() },
        uTime: { value: 0 },
        uLevel: { value: 0 },
        uStrength: { value: 1 },
        uSoot: { value: 0 },
        uLength: { value: 30 },
        uAttached: { value: 1 },
        uJet: { value: 1 },
        uTan: { value: 0.1 },
        uCell: { value: 3 },
        uShockAmp: { value: 0 },
        uAir: { value: 1 },
        uNoise: { value: noiseTexture() },
      },
    });
    const box = new THREE.BoxGeometry(1, 2, 2).translate(0.5, 0, 0);
    // The shader works in exit radii, so the box is stretched in the vertex data, not by the mesh.
    this.mesh = new THREE.Mesh(box, material);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 5;
  }

  update(o: {
    jet: Jet;
    exitRadius: number;
    /** Visible jet length in metres. */
    reach: number;
    level: number;
    /** pe/pa */
    pressureRatio: number;
    ambient: number;
    propellant: PropellantId;
    time: number;
    camera: THREE.Camera;
  }) {
    const u = this.mesh.material.uniforms;
    this.mesh.visible = o.level > 0.004;
    if (!this.mesh.visible) return;

    const length = o.reach / o.exitRadius;
    const angle = Math.min(Math.max(o.jet.angle, 0.02), 1.05);
    const grow = o.jet.diameter - o.jet.attached;
    const widest = grow > 0 ? Math.min(o.jet.diameter, o.jet.attached + length * Math.tan(angle)) : o.jet.attached;
    const half = Math.min(widest * 1.7 + 0.06 * length, 60);
    this.setBox(length, half);
    this.mesh.scale.setScalar(o.exitRadius);
    this.mesh.updateWorldMatrix(true, false);
    this.camera.setFromMatrixPosition(o.camera.matrixWorld);
    this.mesh.worldToLocal(this.camera);

    const p = PALETTES[o.propellant];
    u.uCore.value.copy(p.core);
    u.uEdge.value.copy(p.edge);
    u.uShock.value.copy(p.shock);
    u.uStrength.value = p.strength;
    u.uSoot.value = p.soot;
    u.uTime.value = o.time;
    u.uLevel.value = Math.min(1.25, o.level) ** 0.8;
    u.uLength.value = length;
    u.uAttached.value = o.jet.attached;
    u.uJet.value = Math.min(o.jet.diameter, 400);
    u.uTan.value = Math.tan(angle);
    // Prandtl–Pack gives lengths in diameters; the shader uses radii.
    u.uCell.value = Math.max(o.jet.cell * 2, 0.4);
    const air = THREE.MathUtils.smoothstep(Math.log10(Math.max(o.ambient, 1e-3)), 1.5, 4.6);
    u.uAir.value = air;
    u.uShockAmp.value = air * Math.min(1, 0.12 + 0.75 * Math.abs(Math.log(Math.max(o.pressureRatio, 1e-3))));
  }

  private setBox(length: number, half: number) {
    const pos = this.mesh.geometry.getAttribute('position') as THREE.BufferAttribute;
    for (let i = 0; i < pos.count; i++) {
      pos.setXYZ(
        i,
        pos.getX(i) > 1e-9 ? length : 0,
        Math.sign(pos.getY(i)) * half,
        Math.sign(pos.getZ(i)) * half,
      );
    }
    pos.needsUpdate = true;
  }
}
