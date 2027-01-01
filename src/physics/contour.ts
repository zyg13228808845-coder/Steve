import type { EngineDesign } from './engine';
import { PROPELLANTS } from './propellants';

export interface Point {
  x: number;
  r: number;
}

export interface Contour {
  /** Inner wall from injector face to exit, throat at x = 0. */
  points: Point[];
  chamberRadius: number;
  throatRadius: number;
  exitRadius: number;
  injectorX: number;
  exitX: number;
  /** Wall angle at the exit lip, rad. */
  lipAngle: number;
}

const DEG = Math.PI / 180;
const CONVERGENT = 30 * DEG;
/** Bell length relative to a 15° cone of the same area ratio. */
const BELL_FRACTION = 0.8;

/** Rao-style thrust-optimised parabola joined to circular throat arcs. */
export function contour(d: EngineDesign): Contour {
  const rt = d.dt / 2;
  const re = rt * Math.sqrt(d.eps);
  const contraction = 8 * (d.dt * 100) ** -0.6 + 1.25;
  const rc = rt * Math.sqrt(contraction);
  const thetaN = (23 + 2.7 * Math.log(d.eps)) * DEG;
  const thetaE = (14 - 1.5 * Math.log(d.eps)) * DEG;

  const points: Point[] = [];

  const upR = 1.5 * rt;
  const arcStart = { x: -upR * Math.sin(CONVERGENT), r: rt + upR * (1 - Math.cos(CONVERGENT)) };
  const shoulder = 0.6 * rt;
  const shoulderDrop = shoulder * (1 - Math.cos(CONVERGENT));
  const coneTop = rc - shoulderDrop;
  const coneLen = Math.max(0, (coneTop - arcStart.r) / Math.tan(CONVERGENT));
  const shoulderX = arcStart.x - coneLen - shoulder * Math.sin(CONVERGENT);

  const volume = PROPELLANTS[d.propellant].lStar * Math.PI * rt * rt;
  const convergentLen = -shoulderX;
  const convergentVol = (Math.PI * convergentLen * (rc * rc + rc * rt + rt * rt)) / 3;
  const barrel = Math.max(0.5 * rc, (volume - convergentVol) / (Math.PI * rc * rc));
  const injectorX = shoulderX - barrel;

  for (let i = 0; i <= 10; i++) points.push({ x: injectorX + (barrel * i) / 10, r: rc });
  for (let i = 1; i <= 8; i++) {
    const a = (CONVERGENT * i) / 8;
    points.push({ x: shoulderX + shoulder * Math.sin(a), r: rc - shoulder * (1 - Math.cos(a)) });
  }
  for (let i = 0; i <= 12; i++) {
    const a = CONVERGENT * (1 - i / 12);
    points.push({ x: -upR * Math.sin(a), r: rt + upR * (1 - Math.cos(a)) });
  }
  const downR = 0.382 * rt;
  for (let i = 1; i <= 8; i++) {
    const a = (thetaN * i) / 8;
    points.push({ x: downR * Math.sin(a), r: rt + downR * (1 - Math.cos(a)) });
  }

  const n = points[points.length - 1];
  const exitX = Math.max(
    (BELL_FRACTION * (re - rt)) / Math.tan(15 * DEG),
    n.x + 0.2 * rt,
  );
  // Control point where the throat-side and lip-side tangents cross.
  const qx =
    (re - n.r + n.x * Math.tan(thetaN) - exitX * Math.tan(thetaE)) /
    (Math.tan(thetaN) - Math.tan(thetaE));
  const qr = n.r + (qx - n.x) * Math.tan(thetaN);
  for (let i = 1; i <= 48; i++) {
    const t = i / 48;
    const s = 1 - t;
    points.push({
      x: s * s * n.x + 2 * s * t * qx + t * t * exitX,
      r: s * s * n.r + 2 * s * t * qr + t * t * re,
    });
  }

  return {
    points,
    chamberRadius: rc,
    throatRadius: rt,
    exitRadius: re,
    injectorX,
    exitX,
    lipAngle: thetaE,
  };
}
