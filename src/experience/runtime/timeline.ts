import { Vector3 } from 'three';

/** World anchors of the seven chapters. The black hole sits at the origin. */
export const ANCHORS: Vector3[] = [
  new Vector3(0, 0, 0),
  new Vector3(40, 6, -10),
  new Vector3(80, 0, -4),
  new Vector3(120, -2, 0),
  new Vector3(160, 4, -6),
  new Vector3(200, 0, 0),
  new Vector3(240, -6, 0),
];

export const CHAPTERS = ['monument', 'formation', 'systems', 'exhibition', 'constellation', 'complexity', 'horizon'] as const;

export interface Pose {
  pos: Vector3;
  target: Vector3;
  fov: number;
  /** Where the target projects on screen, as a fraction of width/height from top-left. */
  shift: [number, number];
  roll: number;
}

const pose = (anchor: number, off: [number, number, number], tgt: [number, number, number], fov: number, shift: [number, number], roll = 0): Pose => ({
  pos: ANCHORS[anchor].clone().add(new Vector3(...off)),
  target: ANCHORS[anchor].clone().add(new Vector3(...tgt)),
  fov,
  shift,
  roll,
});

/** Desktop (landscape) poses; chapters with two entries pan across sub-subjects. */
const DESKTOP: Pose[][] = [
  [pose(0, [0, 2.0, 21], [0, 0, 0], 33, [0.73, 0.45], 0)],
  [pose(1, [-2, 3.5, 25], [0, 0, 0], 34, [0.7, 0.5])],
  [pose(2, [-8, 8.5, 24], [0, 0, 0], 34, [0.27, 0.52])],
  [pose(3, [-1.2, 1.8, 14], [0.6, 0.2, -0.4], 36, [0.8, 0.52]), pose(3, [19, 1.5, 15], [16, -1, 0], 36, [0.3, 0.5])],
  [pose(4, [0, 1.5, 23], [0, 0.6, 0], 34, [0.73, 0.5])],
  [pose(5, [0, 1.2, 15], [1.2, 0, 0], 40, [0.47, 0.5]), pose(5, [5, 1.0, 12.5], [5.0, 0.3, -2.5], 40, [0.3, 0.45])],
  [pose(6, [0, 3.5, 12], [0, 2.2, -30], 42, [0.5, 0.42])],
];

/** Portrait poses: subject in the upper/central region, deliberate crops and diagonals. */
const PORTRAIT: Pose[][] = [
  [pose(0, [0, 2.6, 20], [0, 0, 0], 62, [0.54, 0.31], -0.38)],
  [pose(1, [0, 3.5, 30], [0, 0, 0], 52, [0.5, 0.3])],
  [pose(2, [-5, 8, 27], [0, 0, 0], 52, [0.5, 0.28])],
  [pose(3, [-1.4, 2.6, 22], [-1.4, 0.3, -0.4], 54, [0.5, 0.3]), pose(3, [17, 1.5, 21], [16.8, -0.4, -1], 54, [0.5, 0.3])],
  [pose(4, [0, 1.5, 27], [0, 0.4, 0], 52, [0.5, 0.27])],
  [pose(5, [2.2, 1.2, 26], [2.2, 0.2, -0.5], 56, [0.5, 0.27]), pose(5, [5, 1.0, 16], [5.0, 0.3, -2.5], 56, [0.5, 0.27])],
  [pose(6, [0, 3.5, 12], [0, 9, -30], 60, [0.5, 0.5])],
];

export function posesFor(aspect: number): Pose[][] {
  return aspect < 0.85 ? PORTRAIT : DESKTOP;
}

export interface ScrollState {
  from: number;
  to: number;
  /** Eased transition progress between `from` and `to`. */
  mix: number;
  /** Raw (linear) transition progress, for capture tooling. */
  raw: number;
  /** Progress through the current chapter's own scroll length (0..1). */
  intra: number;
}

export class ChapterTrack {
  private tops: number[] = [];
  private heights: number[] = [];
  private vh = 1;

  constructor(private sections: HTMLElement[]) {
    this.measure();
  }

  measure(): void {
    const sy = window.scrollY;
    this.vh = window.innerHeight;
    this.tops = this.sections.map((s) => s.getBoundingClientRect().top + sy);
    this.heights = this.sections.map((s) => s.offsetHeight);
  }

  sectionTop(i: number): number {
    return this.tops[i] ?? 0;
  }

  get viewportHeight(): number {
    return this.vh;
  }

  /** Scroll position where the transition into chapter i starts and how long it lasts. */
  transitionWindow(i: number): [number, number] {
    return [this.tops[i] - 0.85 * this.vh, 0.7 * this.vh];
  }

  state(scrollY: number): ScrollState {
    let c = 0;
    for (let k = 1; k < this.tops.length; k++) {
      if (scrollY >= this.transitionWindow(k)[0]) c = k;
    }
    let from = c;
    let to = c;
    let raw = 1;
    if (c > 0) {
      const [start, len] = this.transitionWindow(c);
      raw = Math.min(1, Math.max(0, (scrollY - start) / len));
      if (raw < 1) from = c - 1;
    }
    const mix = raw < 1 && from !== to ? easeInOut(raw) : 1;
    const cur = mix < 0.5 && from !== to ? from : to;
    const span = Math.max(1, this.heights[cur] - this.vh);
    const intra = Math.min(1, Math.max(0, (scrollY - this.tops[cur]) / span));
    return { from, to, mix: from === to ? 0 : mix, raw, intra };
  }
}

export const easeInOut = (t: number) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);

/** Frame-rate independent exponential smoothing factor. */
export const damp = (lambda: number, dt: number) => 1 - Math.exp(-lambda * dt);

/** Pose of a chapter at a given intra-chapter progress. */
export function chapterPose(poses: Pose[][], chapter: number, intra: number, out: Pose): Pose {
  const list = poses[chapter];
  if (list.length === 1) return copyPose(list[0], out);
  const t = easeInOut(Math.min(1, Math.max(0, (intra - 0.15) / 0.55)));
  return lerpPose(list[0], list[1], t, out);
}

export function copyPose(p: Pose, out: Pose): Pose {
  out.pos.copy(p.pos);
  out.target.copy(p.target);
  out.fov = p.fov;
  out.shift[0] = p.shift[0];
  out.shift[1] = p.shift[1];
  out.roll = p.roll;
  return out;
}

export function lerpPose(a: Pose, b: Pose, t: number, out: Pose): Pose {
  out.pos.lerpVectors(a.pos, b.pos, t);
  out.target.lerpVectors(a.target, b.target, t);
  out.fov = a.fov + (b.fov - a.fov) * t;
  out.shift[0] = a.shift[0] + (b.shift[0] - a.shift[0]) * t;
  out.shift[1] = a.shift[1] + (b.shift[1] - a.shift[1]) * t;
  out.roll = a.roll + (b.roll - a.roll) * t;
  return out;
}

export const newPose = (): Pose => ({ pos: new Vector3(), target: new Vector3(), fov: 35, shift: [0.5, 0.5], roll: 0 });
