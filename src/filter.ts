import type { Pose } from './pose';

/**
 * One-euro filter (Casiez et al. 2012): heavy smoothing when still, low lag when moving.
 * minCutoff (Hz) sets jitter at rest; beta sets how fast the cutoff rises with speed.
 */
export class OneEuro {
  private x: number | null = null;
  private dx = 0;
  constructor(private minCutoff: number, private beta: number, private dCutoff = 1) {}

  private static alpha(cutoff: number, dt: number): number {
    const tau = 1 / (2 * Math.PI * cutoff);
    return 1 / (1 + tau / dt);
  }

  filter(value: number, dt: number): number {
    if (this.x === null || dt <= 0) return (this.x = value);
    const rawDx = (value - this.x) / dt;
    this.dx += OneEuro.alpha(this.dCutoff, dt) * (rawDx - this.dx);
    const cutoff = this.minCutoff + this.beta * Math.abs(this.dx);
    this.x += OneEuro.alpha(cutoff, dt) * (value - this.x);
    return this.x;
  }

  reset(): void { this.x = null; this.dx = 0; }
}

// Tuning: position in cm, rotation as quaternion components (unitless).
const POS = { minCutoff: 1.0, beta: 0.05 };
const ROT = { minCutoff: 1.0, beta: 0.5 };

export class PoseFilter {
  private pos = [0, 1, 2].map(() => new OneEuro(POS.minCutoff, POS.beta));
  private rot = [0, 1, 2, 3].map(() => new OneEuro(ROT.minCutoff, ROT.beta));
  private scale = new OneEuro(POS.minCutoff, POS.beta);
  private lastQ: [number, number, number, number] | null = null;
  private lastT: number | null = null;

  /** @param tMs timestamp in milliseconds */
  filter(p: Pose, tMs: number): Pose {
    const dt = this.lastT === null ? 0 : (tMs - this.lastT) / 1000;
    this.lastT = tMs;

    // q and -q are the same rotation: keep the sign continuous so the filter doesn't swing through zero.
    let q = p.rotation;
    if (this.lastQ && q[0] * this.lastQ[0] + q[1] * this.lastQ[1] + q[2] * this.lastQ[2] + q[3] * this.lastQ[3] < 0) {
      q = [-q[0], -q[1], -q[2], -q[3]];
    }
    const fq = q.map((v, i) => this.rot[i].filter(v, dt)) as [number, number, number, number];
    const n = Math.hypot(...fq) || 1;
    const rotation = fq.map((v) => v / n) as [number, number, number, number];
    this.lastQ = rotation;

    return {
      position: p.position.map((v, i) => this.pos[i].filter(v, dt)) as [number, number, number],
      rotation,
      scale: this.scale.filter(p.scale, dt),
    };
  }

  reset(): void {
    [...this.pos, ...this.rot, this.scale].forEach((f) => f.reset());
    this.lastQ = null;
    this.lastT = null;
  }
}
