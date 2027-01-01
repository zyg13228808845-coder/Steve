import * as THREE from 'three';
import type { Point } from '../physics/contour';

/** Angular span of a revolved part. The camera looks from +z, where the cutaway opens. */
export interface Span {
  start: number;
  length: number;
}

export const FULL: Span = { start: 0, length: Math.PI * 2 };
export const CUTAWAY: Span = { start: Math.PI, length: Math.PI };

/** Revolves a profile around the x axis. */
export function revolve(profile: Point[], span: Span, side: 'outward' | 'inward', segments = 96): THREE.BufferGeometry {
  const seg = Math.max(8, Math.round((segments * span.length) / (Math.PI * 2)));
  const n = profile.length;
  const position = new Float32Array(n * (seg + 1) * 3);
  const normal = new Float32Array(n * (seg + 1) * 3);
  const uv = new Float32Array(n * (seg + 1) * 2);
  const sign = side === 'outward' ? 1 : -1;

  for (let i = 0; i < n; i++) {
    const a = profile[Math.max(0, i - 1)];
    const b = profile[Math.min(n - 1, i + 1)];
    const len = Math.hypot(b.x - a.x, b.r - a.r) || 1;
    const nx = (-(b.r - a.r) / len) * sign;
    const nr = ((b.x - a.x) / len) * sign;
    for (let j = 0; j <= seg; j++) {
      const phi = span.start + (span.length * j) / seg;
      const k = i * (seg + 1) + j;
      const c = Math.cos(phi);
      const s = Math.sin(phi);
      position.set([profile[i].x, profile[i].r * c, profile[i].r * s], k * 3);
      normal.set([nx, nr * c, nr * s], k * 3);
      uv.set([i / (n - 1), phi / (Math.PI * 2)], k * 2);
    }
  }

  const index: number[] = [];
  for (let i = 0; i < n - 1; i++)
    for (let j = 0; j < seg; j++) {
      const a = i * (seg + 1) + j;
      const b = a + seg + 1;
      if (side === 'outward') index.push(a, a + 1, b, b, a + 1, b + 1);
      else index.push(a, b, a + 1, b, b + 1, a + 1);
    }

  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(position, 3));
  g.setAttribute('normal', new THREE.BufferAttribute(normal, 3));
  g.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  g.setIndex(index);
  return g;
}

/** Flat section faces at z = 0 between two curves, mirrored above and below the axis. */
export function sectionFaces(inner: Point[], outer: Point[]): THREE.BufferGeometry {
  const position: number[] = [];
  const index: number[] = [];
  for (const sign of [1, -1]) {
    const base = position.length / 3;
    inner.forEach((p, i) => position.push(p.x, sign * p.r, 0, outer[i].x, sign * outer[i].r, 0));
    for (let i = 0; i < inner.length - 1; i++) {
      const a = base + i * 2;
      if (sign > 0) index.push(a, a + 2, a + 1, a + 1, a + 2, a + 3);
      else index.push(a, a + 1, a + 2, a + 1, a + 3, a + 2);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(position, 3));
  g.setIndex(index);
  g.computeVertexNormals();
  return g;
}

export function offset(profile: Point[], thickness: (i: number) => number): Point[] {
  return profile.map((p, i) => {
    const a = profile[Math.max(0, i - 1)];
    const b = profile[Math.min(profile.length - 1, i + 1)];
    const len = Math.hypot(b.x - a.x, b.r - a.r) || 1;
    const t = thickness(i);
    return { x: p.x - ((b.r - a.r) / len) * t, r: p.r + ((b.x - a.x) / len) * t };
  });
}
