import * as THREE from 'three';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import type { NormalizedLandmark } from '@mediapipe/tasks-vision';
import { OneEuro } from './filter';
import { applyPose, type Pose } from './pose';
import { buildFrame, type FrameSpec } from './frames';

// MediaPipe's face geometry uses a perspective camera with a 63° vertical FOV.
const FOV_Y_DEG = 63;

// Points on MediaPipe's canonical face model, in cm (+X wearer's left, +Y up, +Z out of the face).
const NOSE_BRIDGE_LM = 168;
const NOSE_BRIDGE: [number, number, number] = [0, 3.27, 5.24];
/** Where the frame's local origin sits on the face: at pupil height, just in front of the bridge. */
const FRAME_ANCHOR = new THREE.Vector3(0, 2.65, 5.7);
/** Forward tilt of the frame front (bottom towards the cheeks), as real glasses sit. */
const PANTOSCOPIC_TILT = THREE.MathUtils.degToRad(8);

export type Source = HTMLVideoElement | HTMLImageElement;

export class GlassesScene {
  private renderer: THREE.WebGLRenderer;
  private scene = new THREE.Scene();
  private camera = new THREE.PerspectiveCamera(FOV_Y_DEG, 1, 1, 1000);
  /** Follows the head pose; children live in canonical face space (cm). */
  private head = new THREE.Group();
  private occluderDebug: THREE.Mesh;
  private frame: THREE.Group | null = null;
  // Screen-space correction from the nose bridge landmark, smoothed.
  private corrX = new OneEuro(1.0, 0.05);
  private corrY = new OneEuro(1.0, 0.05);
  private lastT: number | null = null;

  constructor(private canvas: HTMLCanvasElement) {
    this.renderer = new THREE.WebGLRenderer({ canvas, alpha: true, antialias: true });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;

    const pmrem = new THREE.PMREMGenerator(this.renderer);
    this.scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
    pmrem.dispose();
    const key = new THREE.DirectionalLight(0xffffff, 1.2);
    key.position.set(0, 30, 40);
    this.scene.add(key);

    // Head occluder: an ellipsoid that writes depth only, so temples vanish behind the head.
    const occGeo = new THREE.SphereGeometry(1, 32, 24);
    const occluder = new THREE.Mesh(occGeo, new THREE.MeshBasicMaterial({ colorWrite: false }));
    occluder.position.set(0, 1.5, -2.6);
    occluder.scale.set(7.5, 10.5, 7.8); // front reaches z ≈ 5.2, just behind the frame
    occluder.renderOrder = -1;
    this.occluderDebug = new THREE.Mesh(occGeo, new THREE.MeshBasicMaterial({ color: 0xff00ff, wireframe: true }));
    this.occluderDebug.position.copy(occluder.position);
    this.occluderDebug.scale.copy(occluder.scale);
    this.occluderDebug.visible = false;
    this.head.add(occluder, this.occluderDebug);

    this.head.matrixAutoUpdate = false;
    this.head.visible = false;
    this.scene.add(this.head);
  }

  setFrame(spec: FrameSpec): void {
    if (this.frame) this.head.remove(this.frame);
    const frame = buildFrame(spec);
    frame.scale.setScalar(0.1); // mm → cm
    frame.position.copy(FRAME_ANCHOR);
    frame.rotation.x = PANTOSCOPIC_TILT;
    this.frame = frame;
    this.head.add(frame);
  }

  setDebug(on: boolean): void {
    this.occluderDebug.visible = on;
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
      this.camera.updateProjectionMatrix();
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
      // Refine: shift the head so the canonical nose bridge lands on the detected one.
      let dx = 0, dy = 0;
      const lm = landmarks?.[NOSE_BRIDGE_LM];
      if (lm) {
        const p = applyPose(pose, NOSE_BRIDGE);
        const depth = -p[2];
        const f = 1 / Math.tan(THREE.MathUtils.degToRad(FOV_Y_DEG) / 2);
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
    }
    this.renderer.render(this.scene, this.camera);
  }
}
