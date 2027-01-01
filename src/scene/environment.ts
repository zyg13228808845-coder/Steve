import * as THREE from 'three';

const skyVertex = /* glsl */ `
varying vec3 vDir;
void main() {
  vDir = position;
  vec4 p = projectionMatrix * mat4(mat3(viewMatrix)) * vec4(position, 1.0);
  gl_Position = p.xyww;
}`;

const skyFragment = /* glsl */ `
precision highp float;
varying vec3 vDir;
uniform float uAltitude;

float hash(vec3 p) {
  p = fract(p * vec3(443.897, 441.423, 437.195));
  p += dot(p, p.yzx + 19.19);
  return fract((p.x + p.y) * p.z);
}

void main() {
  vec3 d = normalize(vDir);
  // Horizon dips below level as the vehicle climbs.
  float dip = acos(6371.0 / (6371.0 + uAltitude * 0.001));
  float e = asin(clamp(d.y, -1.0, 1.0)) + dip;
  float air = exp(-uAltitude / 14000.0);

  vec3 zenith = vec3(0.012, 0.02, 0.034) * (0.15 + 0.85 * air);
  vec3 haze = mix(vec3(0.05, 0.13, 0.26), vec3(0.035, 0.05, 0.075), air);
  float thickness = mix(0.02, 0.22, air);
  vec3 sky = zenith + haze * exp(-max(e, 0.0) / thickness);
  sky += air * vec3(0.16, 0.075, 0.03) * exp(-max(e, 0.0) / 0.035);

  vec3 cell = floor(d * 190.0);
  float star = step(0.9972, hash(cell));
  vec3 f = fract(d * 190.0) - 0.5;
  float spark = star * smoothstep(0.35, 0.0, length(f)) * (0.3 + 0.7 * hash(cell + 7.0));
  sky += spark * (1.0 - air) * step(0.0, e) * vec3(0.9, 0.95, 1.0);

  vec3 ground = mix(vec3(0.014, 0.03, 0.05), vec3(0.018, 0.018, 0.019), air);
  ground += haze * 0.5 * exp(e / (thickness * 0.6)) * step(e, 0.0);
  vec3 c = mix(ground, sky, smoothstep(-0.002, 0.002, e));
  gl_FragColor = vec4(c, 1.0);
}`;

const floorVertex = /* glsl */ `
varying vec3 vPos;
varying vec3 vView;
void main() {
  vPos = position;
  vec4 mv = modelViewMatrix * vec4(position, 1.0);
  vView = mv.xyz;
  gl_Position = projectionMatrix * mv;
}`;

const floorFragment = /* glsl */ `
precision highp float;
varying vec3 vPos;
varying vec3 vView;
uniform float uFade, uLevel, uHeight, uReach;
uniform vec3 uLight;

float grid(vec2 p, float w) {
  vec2 g = abs(fract(p - 0.5) - 0.5) / fwidth(p);
  return 1.0 - min(min(g.x, g.y) / w, 1.0);
}

void main() {
  vec2 p = vPos.xz;
  float far = exp(-length(vView) * 0.05);
  float lines = grid(p, 1.1) * 0.07 + grid(p / 5.0, 1.6) * 0.1;
  float along = smoothstep(-1.5, 1.5, p.x) * (1.0 - smoothstep(uReach * 0.5, uReach * 1.2, p.x));
  float h2 = uHeight * uHeight * 5.0;
  float lit = along * h2 / (h2 + p.y * p.y * 0.8);
  vec3 base = vec3(0.022, 0.0225, 0.024);
  vec3 c = base + lines * vec3(0.55, 0.57, 0.6);
  c += (base * 7.0 + lines * 0.5) * uLight * lit * uLevel;
  gl_FragColor = vec4(c, far * uFade);
}`;

/** Sky, horizon and the 1 m floor grid that gives the engine its scale. */
export class Environment {
  readonly sky: THREE.Mesh<THREE.SphereGeometry, THREE.ShaderMaterial>;
  readonly floor: THREE.Mesh<THREE.PlaneGeometry, THREE.ShaderMaterial>;
  readonly figure: THREE.Mesh<THREE.ShapeGeometry, THREE.MeshBasicMaterial>;

  constructor() {
    this.sky = new THREE.Mesh(
      new THREE.SphereGeometry(1, 48, 32),
      new THREE.ShaderMaterial({
        vertexShader: skyVertex,
        fragmentShader: skyFragment,
        side: THREE.BackSide,
        depthWrite: false,
        uniforms: { uAltitude: { value: 0 } },
      }),
    );
    this.sky.frustumCulled = false;
    this.sky.renderOrder = -10;

    this.floor = new THREE.Mesh(
      new THREE.PlaneGeometry(160, 160).rotateX(-Math.PI / 2),
      new THREE.ShaderMaterial({
        vertexShader: floorVertex,
        fragmentShader: floorFragment,
        transparent: true,
        depthWrite: false,
        uniforms: {
          uFade: { value: 1 },
          uLevel: { value: 0 },
          uHeight: { value: 1.5 },
          uReach: { value: 10 },
          uLight: { value: new THREE.Vector3() },
        },
      }),
    );
    this.floor.renderOrder = -5;

    this.figure = new THREE.Mesh(
      figureGeometry(),
      new THREE.MeshBasicMaterial({ color: 0x5d6066, transparent: true, side: THREE.DoubleSide }),
    );
  }

  /** Returns how much of the ground facility is still in view, 0 to 1. */
  update(altitude: number, level: number, light: THREE.Vector3, floorY: number, reach: number): number {
    this.sky.material.uniforms.uAltitude.value = altitude;
    const fade = 1 - THREE.MathUtils.smoothstep(altitude, 300, 6000);
    const u = this.floor.material.uniforms;
    u.uFade.value = fade;
    u.uLevel.value = level;
    u.uHeight.value = -floorY;
    u.uReach.value = reach;
    u.uLight.value.copy(light);
    this.floor.position.y = floorY;
    this.floor.visible = fade > 0.001;
    this.figure.position.y = floorY;
    this.figure.material.opacity = fade;
    this.figure.visible = fade > 0.001;
    return fade;
  }
}

/** Standing figure, 1.75 m tall, feet at the origin. */
function figureGeometry(): THREE.ShapeGeometry {
  const body = new THREE.Shape();
  body.moveTo(-0.15, 0);
  body.lineTo(-0.03, 0);
  body.lineTo(0, 0.78);
  body.lineTo(0.03, 0);
  body.lineTo(0.15, 0);
  body.lineTo(0.17, 0.85);
  body.lineTo(0.2, 0.82);
  body.lineTo(0.27, 0.84);
  body.lineTo(0.235, 1.36);
  body.quadraticCurveTo(0.22, 1.45, 0.1, 1.47);
  body.lineTo(-0.1, 1.47);
  body.quadraticCurveTo(-0.22, 1.45, -0.235, 1.36);
  body.lineTo(-0.27, 0.84);
  body.lineTo(-0.2, 0.82);
  body.lineTo(-0.17, 0.85);
  const head = new THREE.Shape();
  head.absellipse(0, 1.625, 0.095, 0.125, 0, Math.PI * 2, false, 0);
  return new THREE.ShapeGeometry([body, head], 16);
}
