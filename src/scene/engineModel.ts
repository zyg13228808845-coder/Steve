import * as THREE from 'three';
import type { Contour, Point } from '../physics/contour';
import type { EngineDesign } from '../physics/engine';
import type { Station } from '../physics/thermal';
import { sample, type Field } from './colormap';
import { CUTAWAY, FULL, offset, revolve, sectionFaces, type Span } from './revolve';

function tubeWallTexture(): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 4;
  c.height = 64;
  const ctx = c.getContext('2d')!;
  for (let y = 0; y < 64; y++) {
    const v = Math.round(255 * Math.sqrt(Math.sin((Math.PI * (y + 0.5)) / 64)));
    ctx.fillStyle = `rgb(${v},${v},${v})`;
    ctx.fillRect(0, y, 4, 1);
  }
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.repeat.set(1, 150);
  t.anisotropy = 8;
  return t;
}

/** Procedural engine in metres. The nozzle exit plane is the local origin and the jet leaves along +x. */
export class EngineModel {
  readonly group = new THREE.Group();
  /** Overall length from gimbal to exit, m. */
  length = 1;
  private built: THREE.BufferGeometry[] = [];
  private field?: { mesh: THREE.Mesh; stations: Station[]; shift: number };
  private glowMaterial = new THREE.MeshBasicMaterial({
    vertexColors: true,
    transparent: true,
    opacity: 0,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    side: THREE.FrontSide,
  });
  private fieldMaterial = new THREE.MeshBasicMaterial({ vertexColors: true, toneMapped: false });
  private materials = (() => {
    const tubes = tubeWallTexture();
    return {
      jacket: new THREE.MeshStandardMaterial({ color: 0x8d8a86, metalness: 0.95, roughness: 0.38 }),
      bell: new THREE.MeshStandardMaterial({
        color: 0x77716c,
        metalness: 0.95,
        roughness: 0.42,
        bumpMap: tubes,
        bumpScale: 1.6,
      }),
      liner: new THREE.MeshStandardMaterial({ color: 0xb8714a, metalness: 0.9, roughness: 0.45 }),
      cutLiner: new THREE.MeshStandardMaterial({ color: 0xd07a45, metalness: 0.3, roughness: 0.6 }),
      cutJacket: new THREE.MeshStandardMaterial({ color: 0xa9a7a2, metalness: 0.3, roughness: 0.6 }),
      steel: new THREE.MeshStandardMaterial({ color: 0xb4b2ae, metalness: 1, roughness: 0.3 }),
      dark: new THREE.MeshStandardMaterial({ color: 0x4a4a4c, metalness: 0.85, roughness: 0.5 }),
      pipe: new THREE.MeshStandardMaterial({ color: 0xa39e97, metalness: 1, roughness: 0.34 }),
      stand: new THREE.MeshStandardMaterial({ color: 0x3a3c40, metalness: 0.5, roughness: 0.7, transparent: true }),
    };
  })();

  rebuild(d: EngineDesign, c: Contour, stations: Station[], cutaway: boolean, field: Field, floorY: number) {
    this.group.clear();
    for (const g of this.built) g.dispose();
    this.built = [];
    this.field = undefined;

    const m = this.materials;
    const span: Span = cutaway ? CUTAWAY : FULL;
    const shift = -c.exitX;
    const { throatRadius: rt, chamberRadius: rc, exitRadius: re } = c;
    const inner: Point[] = c.points.map((p) => ({ x: p.x + shift, r: p.r }));
    const wall = (i: number) => {
      const x = c.points[i].x;
      const along = x <= 0 ? 0 : x / c.exitX;
      return rt * (0.2 - 0.1 * Math.sqrt(along));
    };
    const mid = offset(inner, (i) => wall(i) * 0.4);
    const outer = offset(inner, wall);
    const throatIndex = c.points.findIndex((p) => p.x >= 0);
    const headX = c.injectorX + shift;

    this.add(revolve(inner, span, 'inward', 128), m.liner);
    this.add(revolve(outer.slice(0, throatIndex + 1), span, 'outward', 128), m.jacket);
    this.add(revolve(outer.slice(throatIndex), span, 'outward', 128), m.bell);
    this.add(revolve([outer[outer.length - 1], inner[inner.length - 1]], span, 'outward', 128), m.steel);

    const hoop = (x: number, r: number, tube: number, mat: THREE.Material = m.steel) => {
      const ring: Point[] = [];
      for (let i = 0; i <= 14; i++) {
        const a = Math.PI - (Math.PI * 2 * i) / 14;
        ring.push({ x: x + Math.cos(a) * tube, r: r + Math.sin(a) * tube });
      }
      this.add(revolve(ring, span, 'outward', 96), mat);
      if (cutaway) {
        for (const s of [1, -1]) {
          const disc = this.add(new THREE.CircleGeometry(tube, 20), m.cutJacket);
          disc.position.set(x, s * r, 0);
        }
      }
    };
    const outerAt = (x: number) => {
      const i = Math.max(1, outer.findIndex((p) => p.x >= x));
      return outer[i];
    };
    const bellStart = shift;
    hoop(outer[outer.length - 1].x - rt * 0.05, re + rt * 0.12, rt * 0.07);
    for (const f of [0.55, 0.78]) {
      const p = outerAt(bellStart + c.exitX * f);
      hoop(p.x, p.r + rt * 0.02, rt * 0.05);
    }
    const manifold = outerAt(bellStart + c.exitX * 0.3);
    const manifoldR = rt * 0.24;
    hoop(manifold.x, manifold.r + manifoldR * 0.75, manifoldR, m.pipe);
    hoop(headX + rt * 0.1, outer[0].r + rt * 0.06, rt * 0.14);

    const faceOuter = outer[0].r;
    const domeLen = rc * 0.75;
    const plate: Point[] = [
      { x: headX - rt * 0.22, r: 0 },
      { x: headX, r: 0 },
    ];
    const dome: Point[] = [];
    for (let i = 0; i <= 16; i++) {
      const a = (Math.PI / 2) * (1 - i / 16);
      dome.push({
        x: headX - rt * 0.22 - domeLen * Math.sin(a),
        r: Math.max(0.001 * rt, faceOuter * Math.cos(a)),
      });
    }
    dome.push({ x: headX, r: faceOuter });
    this.add(revolve(dome, span, 'outward', 96), m.jacket);
    const face: Point[] = [
      { x: headX + 0.002 * rt, r: 0.001 * rt },
      { x: headX + 0.002 * rt, r: rc },
    ];
    this.add(revolve(face, span, 'inward', 64), m.liner);
    if (cutaway) {
      this.add(sectionFaces(inner, mid), m.cutLiner);
      this.add(sectionFaces(mid, outer), m.cutJacket);
      this.add(
        sectionFaces(
          plate.map((p) => ({ x: p.x, r: 0 })),
          plate.map((p) => ({ x: p.x, r: faceOuter })),
        ),
        m.cutLiner,
      );
      const domeInner = dome.slice(0, -1).map((p) => ({
        x: headX - rt * 0.22 + (p.x - headX + rt * 0.22) * 0.82,
        r: p.r * 0.86,
      }));
      this.add(sectionFaces(domeInner, dome.slice(0, -1)), m.cutJacket);
      this.add(revolve(domeInner, span, 'inward', 64), m.dark);
    }

    const backX = headX - rt * 0.22 - domeLen;
    this.addPowerhead(d, { rt, rc, re, headX, backX, manifold, manifoldR, exitR: re });

    const gimbalLen = rc * 0.55;
    const gimbal: Point[] = [
      { x: backX - gimbalLen, r: rc * 0.62 },
      { x: backX - gimbalLen * 0.55, r: rc * 0.3 },
      { x: backX + domeLen * 0.12, r: rc * 0.36 },
    ];
    this.add(revolve(gimbal, FULL, 'outward', 40), m.dark);
    this.length = -(backX - gimbalLen);
    this.addStand(-this.length, rc, re, floorY);

    this.addGlow(inner, stations, span);
    if (cutaway) this.addField(stations, shift, field);
  }

  /** Recolours and reshapes the section gas field for the current operating point. */
  updateField(field: Field, flowEps: number, throatRadius: number, level: number) {
    if (!this.field) return;
    const { mesh, stations } = this.field;
    const pos = mesh.geometry.getAttribute('position') as THREE.BufferAttribute;
    const col = mesh.geometry.getAttribute('color') as THREE.BufferAttribute;
    const last = stations[stations.length - 1];
    const color = new THREE.Color();
    let held: Station | undefined;
    stations.forEach((s, i) => {
      if (!held && s.x > 0 && (s.r / throatRadius) ** 2 > flowEps * 1.001) held = stations[i - 1] ?? s;
      const src = held ?? s;
      const r = held ? held.r : s.r;
      const v = field === 'mach' ? src.mach / last.mach : field === 'temperature' ? src.t : src.p ** 0.35;
      const [cr, cg, cb] = sample(field, v);
      color.setRGB(cr / 255, cg / 255, cb / 255, THREE.SRGBColorSpace);
      const dim = 0.3 + 0.6 * Math.min(1, level * 1.4);
      for (let k = 0; k < 2; k++) {
        pos.setY(i * 2 + k, k ? -r : r);
        col.setXYZ(i * 2 + k, color.r * dim, color.g * dim, color.b * dim);
      }
    });
    pos.needsUpdate = true;
    col.needsUpdate = true;
  }

  setStandOpacity(opacity: number) {
    this.materials.stand.opacity = opacity;
    this.materials.stand.visible = opacity > 0.001;
  }

  setGlow(level: number, tint: THREE.Color) {
    this.glowMaterial.opacity = Math.min(1, level);
    this.glowMaterial.color.copy(tint);
    this.glowMaterial.visible = level > 0.004;
  }

  private add(geometry: THREE.BufferGeometry, material: THREE.Material): THREE.Mesh {
    this.built.push(geometry);
    const mesh = new THREE.Mesh(geometry, material);
    this.group.add(mesh);
    return mesh;
  }

  private tube(points: [number, number, number][], radius: number, material: THREE.Material = this.materials.pipe) {
    const curve = new THREE.CatmullRomCurve3(points.map((p) => new THREE.Vector3(...p)), false, 'centripetal');
    this.add(new THREE.TubeGeometry(curve, 48, radius, 16), material);
  }

  private addPump(x: number, y: number, z: number, s: number) {
    const m = this.materials;
    const body: Point[] = [
      [-1.5, 0.001],
      [-1.5, 0.42],
      [-1.05, 0.46],
      [-0.95, 0.72],
      [-0.55, 0.72],
      [-0.45, 0.4],
      [0.1, 0.4],
      [0.2, 0.62],
      [0.62, 0.62],
      [0.72, 0.36],
      [1.1, 0.34],
      [1.2, 0.58],
      [1.65, 0.58],
      [1.8, 0.3],
      [1.8, 0.001],
    ].map(([px, r]) => ({ x: px * s, r: r * s }));
    // Split at every corner so each facet keeps a hard edge.
    for (let i = 0; i < body.length - 1; i++) {
      const mesh = this.add(revolve([body[i], body[i + 1]], FULL, 'outward', 48), i % 4 === 1 ? m.dark : m.steel);
      mesh.position.set(x, y, z);
    }
    for (const [vx, r, t] of [
      [-0.75, 0.78, 0.2],
      [0.41, 0.66, 0.17],
    ]) {
      const volute = this.add(new THREE.TorusGeometry(r * s, t * s, 14, 48), m.pipe);
      volute.rotation.y = Math.PI / 2;
      volute.position.set(x + vx * s, y, z);
    }
  }

  private addPowerhead(
    d: EngineDesign,
    g: {
      rt: number;
      rc: number;
      re: number;
      headX: number;
      backX: number;
      manifold: Point;
      manifoldR: number;
      exitR: number;
    },
  ) {
    const { rt, rc, headX, backX, manifold } = g;
    const size = rt * (d.cycle === 'expander' ? 0.72 : 0.9);
    const y = rc + size * 1.55;
    const x = (headX + manifold.x) / 2 - size * 0.2;
    const z = -rc * 0.35;
    this.addPump(x, y, z, size);
    const main = rt * 0.24;

    this.tube(
      [
        [x - size * 0.75, y + size * 0.75, z],
        [x - size * 1.7, y + size * 0.95, z],
        [backX - rt * 0.1, y * 0.85, z * 0.6],
        [backX - rt * 0.05, rc * 0.5, 0],
        [backX + rc * 0.3, rc * 0.35, 0],
      ],
      main,
    );
    this.tube(
      [
        [x + size * 0.41, y - size * 0.1, z - size * 0.6],
        [x + size * 1.2, y * 0.95, z - size * 0.95],
        [manifold.x - rt * 0.5, manifold.r + rt * 0.7, z * 0.9],
        [manifold.x, manifold.r + rt * 0.2, z * 0.4],
      ],
      main * 0.85,
    );
    this.tube(
      [
        [x - size * 1.45, y, z],
        [x - size * 2.4, y + size * 0.1, z],
        [backX - rc * 1.1, y + size * 0.3, z],
      ],
      main * 1.25,
    );

    if (d.cycle === 'gg') {
      const lip = g.exitR;
      this.tube(
        [
          [x + size * 1.7, y, z],
          [x + size * 2.5, y + size * 0.05, z],
          [manifold.x + (0 - manifold.x) * 0.45, Math.max(y, lip * 1.05), z],
          [-rt * 0.2, lip + rt * 0.75, z],
          [rt * 0.15, lip + rt * 0.78, z],
        ],
        main * 1.15,
        this.materials.dark,
      );
    }
    if (d.cycle === 'staged') {
      const y2 = -(rc + size * 1.45);
      this.addPump(x, y2, z, size * 0.85);
      this.tube(
        [
          [x - size * 0.7, y2 - size * 0.4, z],
          [x - size * 1.9, y2 * 0.98, z],
          [backX + rc * 0.1, y2 * 0.7, z * 0.6],
          [backX + rc * 0.35, -rc * 0.5, 0],
        ],
        main,
      );
    }
  }

  private addStand(x: number, rc: number, re: number, floorY: number) {
    const m = this.materials.stand;
    const half = Math.max(rc * 1.9, re * 0.75);
    const beam = rc * 0.3;
    const top = half * 1.15;
    const box = (sx: number, sy: number, sz: number, px: number, py: number, pz: number, rz = 0) => {
      const b = this.add(new THREE.BoxGeometry(sx, sy, sz), m);
      b.position.set(px, py, pz);
      b.rotation.z = rz;
    };
    const bx = x - beam / 2;
    for (const s of [1, -1]) {
      box(beam, top - floorY, beam, bx, (top + floorY) / 2, s * half);
      const run = (0 - floorY) * 0.9;
      const len = Math.hypot(run, -floorY);
      box(beam * 0.7, len, beam * 0.7, bx - run / 2, floorY / 2, s * half, -Math.atan2(run, -floorY));
    }
    box(beam, beam, half * 2, bx, top, 0);
    box(beam, beam * 1.3, half * 2, bx, 0, 0);
    box(beam * 0.5, rc * 1.7, rc * 1.7, x - beam * 0.1, 0, 0);
  }

  private addGlow(inner: Point[], stations: Station[], span: Span) {
    const g = revolve(
      inner.map((p) => ({ x: p.x, r: p.r * 0.985 })),
      span,
      'inward',
      64,
    );
    const rows = inner.length;
    const cols = g.getAttribute('position').count / rows;
    const color = new Float32Array(rows * cols * 3);
    for (let i = 0; i < rows; i++) {
      const v = stations[i].t ** 3 * 2.2;
      color.fill(v, i * cols * 3, (i + 1) * cols * 3);
    }
    g.setAttribute('color', new THREE.BufferAttribute(color, 3));
    this.add(g, this.glowMaterial);
  }

  private addField(stations: Station[], shift: number, field: Field) {
    const n = stations.length;
    const position = new Float32Array(n * 6);
    const index: number[] = [];
    stations.forEach((s, i) => {
      position.set([s.x + shift, s.r, -0.001, s.x + shift, -s.r, -0.001], i * 6);
      if (i < n - 1) index.push(i * 2, i * 2 + 1, i * 2 + 2, i * 2 + 1, i * 2 + 3, i * 2 + 2);
    });
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(position, 3));
    g.setAttribute('color', new THREE.BufferAttribute(new Float32Array(n * 6), 3));
    g.setIndex(index);
    this.field = { mesh: this.add(g, this.fieldMaterial), stations, shift };
    this.updateField(field, Infinity, 1, 0);
  }
}
