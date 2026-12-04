import type { NormalizedLandmark } from '@mediapipe/tasks-vision';
import { applyPose, poseAngles, type Pose } from './pose';

/**
 * True scale from the iris. MediaPipe's pose is in "canonical face" units (cm on an average face, with depth
 * guessed from an assumed 63° FOV), so a real 140mm frame is not 14 canonical units on *this* face and camera.
 * The iris is ~11.7mm on everyone: measuring it in pixels at the eye gives the real→canonical factor there.
 */
const IRIS_MM = 11.7;
const FOV_Y = (63 * Math.PI) / 180;
// Iris edge landmarks (horizontal): right eye 469/471, left eye 474/476.
const IRIS_EDGES: [number, number][] = [[469, 471], [474, 476]];
/** Approximate canonical position of the cornea (between eye corners, slightly forward). */
const EYE_CANONICAL: [number, number, number] = [0, 2.62, 4.4];
const MAX_YAW_DEG = 15; // the iris foreshortens when the head turns
const SHOW_AFTER = 8; // samples before we trust it enough to show the frame
const LOCK_AFTER = 30; // ~1s at 30fps

export class ScaleEstimator {
  private samples: number[] = [];

  reset(): void { this.samples = []; }

  get locked(): boolean { return this.samples.length >= LOCK_AFTER; }

  /**
   * Canonical units per real cm at the eye plane (k), or null until enough samples.
   * Multiply real-world sizes (cm) by k to place them in canonical face space.
   */
  get k(): number | null {
    if (this.samples.length < SHOW_AFTER) return null;
    const s = [...this.samples].sort((a, b) => a - b);
    return s[Math.floor(s.length / 2)];
  }

  /** @param still single image: one sample is all we get */
  add(pose: Pose, landmarks: NormalizedLandmark[], sw: number, sh: number, still = false): void {
    if (this.locked || landmarks.length < 478) return;
    if (Math.abs(poseAngles(pose).yaw) > MAX_YAW_DEG) return;

    let irisPx = 0;
    for (const [a, b] of IRIS_EDGES) {
      irisPx += Math.hypot((landmarks[a].x - landmarks[b].x) * sw, (landmarks[a].y - landmarks[b].y) * sh);
    }
    irisPx /= IRIS_EDGES.length;

    // Pixels per canonical cm at the eye's depth, under MediaPipe's camera model.
    const depth = -applyPose(pose, EYE_CANONICAL)[2];
    const pxPerCanonicalCm = (0.5 * sh) / Math.tan(FOV_Y / 2) / depth;
    const pxPerRealCm = irisPx / (IRIS_MM / 10);
    const k = pxPerRealCm / pxPerCanonicalCm;
    if (!(k > 0.5 && k < 2)) return; // implausible: blink, bad detection

    if (still) this.samples = Array(LOCK_AFTER).fill(k);
    else this.samples.push(k);
  }
}
