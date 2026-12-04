import * as THREE from 'three';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import type { NormalizedLandmark } from '@mediapipe/tasks-vision';
import { OneEuro } from './filter';
import { applyPose, type Pose } from './pose';
import { buildFrame, type FrameSpec } from './frames';
import { CANONICAL_INDICES, CANONICAL_POSITIONS } from './canonicalFace';

// MediaPipe's face geometry assumes a camera with a 63° vertical FOV, and its pose depth follows from that.
// Real webcams are narrower (a 16:9 laptop camera is ~40° vertical), so taken as-is the head is placed
// too close and perspective is exaggerated: the frame, ~7cm in front of the sides of the head, looks too big.
// We render with a typical real camera instead (diagonal FOV, override with ?fov=<diagonal degrees>) and
// push the head back so it projects to the same place: x/y unchanged, z scaled by the focal-length ratio.
const MEDIAPIPE_FOV_Y_DEG = 63;
const DIAGONAL_FOV_DEG = Number(new URLSearchParams(location.search).get('fov')) || 70;

function cameraFovY(sw: number, sh: number): number {
  const half = THREE.MathUtils.degToRad(DIAGONAL_FOV_DEG / 2);
  return THREE.MathUtils.radToDeg(2 * Math.atan((Math.tan(half) * sh) / Math.hypot(sw, sh)));
}

// Points on MediaPipe's canonical face model, in canonical cm (+X wearer's left, +Y up, +Z out of the face).
const NOSE_BRIDGE_LM = 168;
const NOSE_BRIDGE: [number, number, number] = [0, 3.27, 5.24];
/** Frame origin (between lens centres): a little below pupil height, just in front of the nose bridge. */
const FRAME_ANCHOR = new THREE.Vector3(0, 2.35, 5.4);
/** Where the right temple rests at the top of the ear (mirrored for the left), just outside the head. */
const EAR_REST = new THREE.Vector3(-7.7, 2.6, -5.5);
/** Ears (right; mirrored for the left): the temple tail tucks behind them. */
const EAR = { position: new THREE.Vector3(-8.1, 0.2, -6.2), scale: new THREE.Vector3(0.8, 2.6, 1.8) };
/** The face mesh occluder is pushed back a little so it never cuts into the frame front. */
const FACE_OCCLUDER_INSET = 0.3;
/** Face mesh triangles closer than this to the midline are dropped: the nose would cut the rims. */
const FACE_OCCLUDER_MIN_X = 3.0;
/** Hide the far temple once the head turns this far away from it (sin of the angle, ~7°). */
const FAR_TEMPLE_HIDE = -0.12;

/** Lateral part of the canonical face mesh (cheeks, temples): what can hide a temple. */
function lateralFaceGeometry(): THREE.BufferGeometry {
  const idx: number[] = [];
  for (let t = 0; t < CANONICAL_INDICES.length; t += 3) {
    const tri = [CANONICAL_INDICES[t], CANONICAL_INDICES[t + 1], CANONICAL_INDICES[t + 2]];
    if (tri.every((v) => Math.abs(CANONICAL_POSITIONS[v * 3]) >= FACE_OCCLUDER_MIN_X)) idx.push(...tri);
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(CANONICAL_POSITIONS, 3));
  geo.setIndex(idx);
  geo.translate(0, 0, -FACE_OCCLUDER_INSET);
  return geo;
}

export type Source = HTMLVideoElement | HTMLImageElement;

function occluderMaterial(): THREE.Material {
  return new THREE.MeshBasicMaterial({ colorWrite: false, side: THREE.DoubleSide });
}
function debugMaterial(): THREE.Material {
  return new THREE.MeshBasicMaterial({ color: 0xff00ff, wireframe: true });
}

export class GlassesScene {
  private renderer: THREE.WebGLRenderer;
  private scene = new THREE.Scene();
  private camera = new THREE.PerspectiveCamera(40, 1, 1, 1000);
  /** Depth multiplier from MediaPipe's camera to ours (focal length ratio). */
  private depthScale = 1;
  /** Follows the head pose; children live in canonical face space. */
  private head = new THREE.Group();
  private occluderDebug: THREE.Object3D[] = [];
  private spec: FrameSpec | null = null;
  private frame: THREE.Group | null = null;
  /** Canonical units per real cm (from the iris); null until measured. */
  private k: number | null = null;
  // Screen-space correction from the nose bridge landmark, smoothed.
  private corrX = new OneEuro(1.0, 0.05);
  private corrY = new OneEuro(1.0, 0.05);
  private lastT: number | null = null;

  constructor(private canvas: HTMLCanvasElement) {
    this.renderer = new THREE.WebGLRenderer({ canvas, alpha: true, antialias: true });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.NeutralToneMapping; // keeps material colours (ACES greyed the brown)

    const pmrem = new THREE.PMREMGenerator(this.renderer);
    this.scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
    pmrem.dispose();
    const key = new THREE.DirectionalLight(0xffffff, 1.0);
    key.position.set(0, 30, 40);
    this.scene.add(key);

    // Occluder: invisible, depth-only shapes standing in for the head, so whatever is behind
    // the head (the far temple, the temples' ends) is hidden. Rendered before everything else.
    const sphere = new THREE.SphereGeometry(1, 32, 24);
    const skull = { position: new THREE.Vector3(0, 2, -5), scale: new THREE.Vector3(7.5, 10.5, 8) };
    const leftEar = { position: EAR.position.clone().setX(-EAR.position.x), scale: EAR.scale };
    const parts = [[lateralFaceGeometry(), null], [sphere, skull], [sphere, EAR], [sphere, leftEar]] as const;

    for (const [geo, place] of parts) {
      const occ = new THREE.Mesh(geo, occluderMaterial());
      const dbg = new THREE.Mesh(geo, debugMaterial());
      for (const m of [occ, dbg]) {
        if (place) { m.position.copy(place.position); m.scale.copy(place.scale); }
      }
      occ.renderOrder = -1;
      dbg.visible = false;
      this.occluderDebug.push(dbg);
      this.head.add(occ, dbg);
    }

    this.head.matrixAutoUpdate = false;
    this.head.visible = false;
    this.scene.add(this.head);
  }

  setFrame(spec: FrameSpec): void {
    this.spec = spec;
    this.rebuild();
  }

  /** @param k canonical units per real cm at the eyes (see ScaleEstimator) */
  setScale(k: number | null): void {
    if (k === this.k || (k && this.k && Math.abs(k / this.k - 1) < 0.02)) return;
    this.k = k;
    this.rebuild();
  }

  private rebuild(): void {
    if (this.frame) this.head.remove(this.frame);
    this.frame = null;
    if (!this.spec || !this.k) return;
    const mmToCanonical = 0.1 * this.k;
    // Ear rest point expressed in the frame's own (real mm) space.
    const earRest = EAR_REST.clone().sub(FRAME_ANCHOR).divideScalar(mmToCanonical);
    const frame = buildFrame(this.spec, earRest);
    frame.scale.setScalar(mmToCanonical);
    frame.position.copy(FRAME_ANCHOR);
    this.frame = frame;
    this.head.add(frame);
  }

  /**
   * The occluder can't hide the far temple reliably (it runs just outside an approximate head),
   * so hide it outright once the head turns away from it, as it would be behind the head.
   */
  private updateTempleVisibility(): void {
    if (!this.frame) return;
    const headPos = new THREE.Vector3().setFromMatrixPosition(this.head.matrix);
    const toCamera = headPos.clone().negate().normalize();
    const rotation = new THREE.Quaternion().setFromRotationMatrix(this.head.matrix);
    for (const temple of this.frame.children) {
      const side = temple.userData.side as number | undefined;
      if (!side) continue;
      const outward = new THREE.Vector3(side, 0, 0).applyQuaternion(rotation);
      temple.visible = outward.dot(toCamera) > FAR_TEMPLE_HIDE;
    }
  }

  setDebug(on: boolean): void {
    for (const d of this.occluderDebug) d.visible = on;
  }

  /** Size and place the canvas exactly over the visible video (CSS object-fit: cover). */
  private layout(sw: number, sh: number): void {
    const W = window.innerWidth, H = window.innerHeight;
    const k = Math.max(W / sw, H / sh);
    const dw = Math.round(sw * k), dh = Math.round(sh * k);
    const style = this.canvas.style;
    style.width = `${dw}px`;
    style.height = `${dh}px`;
    style.left = `${Math.round((W - dw) / 2)}px`;
    style.top = `${Math.round((H - dh) / 2)}px`;
    const size = this.renderer.getSize(new THREE.Vector2());
    if (size.x !== dw || size.y !== dh) this.renderer.setSize(dw, dh, false);
    if (this.camera.aspect !== sw / sh) {
      this.camera.aspect = sw / sh;
      this.camera.fov = cameraFovY(sw, sh);
      this.camera.updateProjectionMatrix();
      const focal = (fovDeg: number) => 1 / Math.tan(THREE.MathUtils.degToRad(fovDeg) / 2);
      this.depthScale = focal(this.camera.fov) / focal(MEDIAPIPE_FOV_Y_DEG);
    }
  }

  update(source: Source, pose: Pose | null, landmarks: NormalizedLandmark[] | null, tMs: number): void {
    const [sw, sh] = source instanceof HTMLVideoElement
      ? [source.videoWidth, source.videoHeight]
      : [source.naturalWidth, source.naturalHeight];
    if (!sw || !sh) return;
    this.layout(sw, sh);

    if (!pose) {
      this.head.visible = false;
      this.corrX.reset();
      this.corrY.reset();
      this.lastT = null;
    } else {
      pose = { ...pose, position: [pose.position[0], pose.position[1], pose.position[2] * this.depthScale] };
      // Refine: shift the head so the canonical nose bridge lands on the detected one.
      let dx = 0, dy = 0;
      const lm = landmarks?.[NOSE_BRIDGE_LM];
      if (lm) {
        const p = applyPose(pose, NOSE_BRIDGE);
        const depth = -p[2];
        const f = 1 / Math.tan(THREE.MathUtils.degToRad(this.camera.fov) / 2);
        const aspect = sw / sh;
        const u = 0.5 + (0.5 * f * p[0]) / (depth * aspect);
        const v = 0.5 - (0.5 * f * p[1]) / depth;
        const dt = this.lastT === null ? 0 : (tMs - this.lastT) / 1000;
        this.lastT = tMs;
        dx = this.corrX.filter((2 * (lm.x - u) * depth * aspect) / f, dt);
        dy = this.corrY.filter((-2 * (lm.y - v) * depth) / f, dt);
      }
      const [qx, qy, qz, qw] = pose.rotation;
      this.head.matrix.compose(
        new THREE.Vector3(pose.position[0] + dx, pose.position[1] + dy, pose.position[2]),
        new THREE.Quaternion(qx, qy, qz, qw),
        new THREE.Vector3(pose.scale, pose.scale, pose.scale),
      );
      this.head.matrixWorldNeedsUpdate = true;
      this.head.visible = true;
      this.updateTempleVisibility();
    }
    this.renderer.render(this.scene, this.camera);
  }
}
