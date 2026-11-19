/** Head pose from MediaPipe's facial transformation matrix (camera space, cm, camera looks down -Z). */
export interface Pose {
  position: [number, number, number];
  /** Unit quaternion [x, y, z, w]. */
  rotation: [number, number, number, number];
  scale: number;
}

/** MediaPipe matrices are 4x4 column-major: m[col * 4 + row]. */
export function matrixToPose(m: ArrayLike<number>): Pose {
  const scale = Math.hypot(m[0], m[1], m[2]) || 1;
  const s = 1 / scale;
  // Rotation entries rRC, with the (possible) uniform scale removed.
  const r00 = m[0] * s, r10 = m[1] * s, r20 = m[2] * s;
  const r01 = m[4] * s, r11 = m[5] * s, r21 = m[6] * s;
  const r02 = m[8] * s, r12 = m[9] * s, r22 = m[10] * s;

  let x: number, y: number, z: number, w: number;
  const trace = r00 + r11 + r22;
  if (trace > 0) {
    const k = 0.5 / Math.sqrt(trace + 1);
    w = 0.25 / k; x = (r21 - r12) * k; y = (r02 - r20) * k; z = (r10 - r01) * k;
  } else if (r00 > r11 && r00 > r22) {
    const k = 2 * Math.sqrt(1 + r00 - r11 - r22);
    w = (r21 - r12) / k; x = 0.25 * k; y = (r01 + r10) / k; z = (r02 + r20) / k;
  } else if (r11 > r22) {
    const k = 2 * Math.sqrt(1 + r11 - r00 - r22);
    w = (r02 - r20) / k; x = (r01 + r10) / k; y = 0.25 * k; z = (r12 + r21) / k;
  } else {
    const k = 2 * Math.sqrt(1 + r22 - r00 - r11);
    w = (r10 - r01) / k; x = (r02 + r20) / k; y = (r12 + r21) / k; z = 0.25 * k;
  }
  return { position: [m[12], m[13], m[14]], rotation: [x, y, z, w], scale };
}

/** Transform a point in face space by the pose. */
export function applyPose(p: Pose, v: [number, number, number]): [number, number, number] {
  const [qx, qy, qz, qw] = p.rotation;
  const [vx, vy, vz] = [v[0] * p.scale, v[1] * p.scale, v[2] * p.scale];
  // v' = v + 2w(q×v) + 2q×(q×v)
  const tx = 2 * (qy * vz - qz * vy);
  const ty = 2 * (qz * vx - qx * vz);
  const tz = 2 * (qx * vy - qy * vx);
  return [
    vx + qw * tx + (qy * tz - qz * ty) + p.position[0],
    vy + qw * ty + (qz * tx - qx * tz) + p.position[1],
    vz + qw * tz + (qx * ty - qy * tx) + p.position[2],
  ];
}

/** Yaw/pitch/roll in degrees, for the debug readout. */
export function poseAngles(p: Pose): { yaw: number; pitch: number; roll: number } {
  const [x, y, z, w] = p.rotation;
  const deg = 180 / Math.PI;
  return {
    pitch: Math.atan2(2 * (w * x + y * z), 1 - 2 * (x * x + y * y)) * deg,
    yaw: Math.asin(Math.max(-1, Math.min(1, 2 * (w * y - z * x)))) * deg,
    roll: Math.atan2(2 * (w * z + x * y), 1 - 2 * (y * y + z * z)) * deg,
  };
}
