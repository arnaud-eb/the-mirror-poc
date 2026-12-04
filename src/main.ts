import './style.css';
import { Tracker, type FaceResult } from './tracking';
import { PoseFilter } from './filter';
import { DebugOverlay } from './debug';
import type { Pose } from './pose';
import { GlassesScene } from './scene';
import { SQUARE_52 } from './frames';
import { ScaleEstimator } from './scale';
import { loadRealFrame } from './realFrame';

const video = document.querySelector<HTMLVideoElement>('#video')!;
const still = document.querySelector<HTMLImageElement>('#still')!;
const fallback = document.querySelector<HTMLElement>('#fallback')!;
const fileInput = document.querySelector<HTMLInputElement>('#file')!;

/** What we track on: the live video, or the uploaded selfie. */
export type MirrorSource = HTMLVideoElement | HTMLImageElement;
let source: MirrorSource | null = null;

// ---- Camera / selfie -------------------------------------------------------

async function startCamera(): Promise<void> {
  // ?nocam forces the selfie fallback, to test it on a machine with a working camera.
  if (new URLSearchParams(location.search).has('nocam')) throw new Error('Camera skipped (?nocam)');
  // getUserMedia is undefined outside a secure context (e.g. plain http on a phone).
  if (!navigator.mediaDevices?.getUserMedia) throw new Error('Camera API unavailable');
  const stream = await navigator.mediaDevices.getUserMedia({
    audio: false,
    video: { facingMode: 'user', width: { ideal: 1280 }, height: { ideal: 720 } },
  });
  video.srcObject = stream;
  await video.play();
  setSource(video);
}

function showFallback(reason: unknown): void {
  console.warn('[mirror] camera unavailable, showing selfie fallback:', reason);
  video.hidden = true;
  fallback.hidden = false;
}

let stillUrl: string | null = null;
fileInput.addEventListener('change', () => {
  const file = fileInput.files?.[0];
  if (!file) return;
  if (stillUrl) URL.revokeObjectURL(stillUrl);
  stillUrl = URL.createObjectURL(file); // stays on device, never uploaded
  still.onload = () => {
    still.hidden = false;
    fallback.hidden = true;
    setSource(still);
  };
  still.src = stillUrl;
});

// ---- Tracking --------------------------------------------------------------

let tracker: Tracker | null = null;
const poseFilter = new PoseFilter();
const scale = new ScaleEstimator();
let face: FaceResult | null = null;
let pose: Pose | null = null; // smoothed

function setSource(s: MirrorSource): void {
  source = s;
  face = null;
  pose = null;
  poseFilter.reset();
  scale.reset();
  if (s instanceof HTMLImageElement) void trackStill(s);
}

async function trackStill(img: HTMLImageElement): Promise<void> {
  if (!tracker) return; // trackStill runs again once the tracker loads
  face = await tracker.detectImage(img);
  pose = face?.pose ?? null; // single shot: nothing to smooth
  if (face) scale.add(face.pose, face.landmarks, img.naturalWidth, img.naturalHeight, true);
}

let busy = false;
let lastVideoTime = -1;
let fps = 0;
let lastDetectT = 0;

async function trackVideoFrame(now: number): Promise<void> {
  if (!tracker || busy || video.readyState < 2 || video.currentTime === lastVideoTime) return;
  busy = true;
  lastVideoTime = video.currentTime;
  try {
    face = await tracker.detectVideo(video, now);
    if (face) {
      pose = poseFilter.filter(face.pose, now);
      scale.add(face.pose, face.landmarks, video.videoWidth, video.videoHeight);
    }
    else { pose = null; poseFilter.reset(); }
    if (lastDetectT) fps += (1000 / (now - lastDetectT) - fps) * 0.1;
    lastDetectT = now;
  } finally {
    busy = false;
  }
}

// ---- Debug overlay (D, or ?debug in the URL for phones) ---------------------

const overlay = new DebugOverlay(
  document.querySelector<HTMLCanvasElement>('#debug')!,
  document.querySelector<HTMLElement>('#hud')!,
);
const glasses = new GlassesScene(document.querySelector<HTMLCanvasElement>('#glasses')!);
glasses.setFrame(SQUARE_52);
void loadRealFrame().then((model) => glasses.setRealModel(model));

function setDebug(on: boolean): void {
  overlay.setVisible(on);
  glasses.setDebug(on); // shows the head occluder as a wireframe
}
setDebug(new URLSearchParams(location.search).has('debug'));
window.addEventListener('keydown', (e) => {
  if (e.metaKey || e.ctrlKey) return;
  if (e.key.toLowerCase() === 'd') setDebug(!overlay.visible);
  if (e.key.toLowerCase() === 'm') glasses.toggleReal(); // real model <-> procedural frame
});

function loop(now: number): void {
  if (source === video) void trackVideoFrame(now);
  if (source) {
    glasses.setScale(scale.k);
    glasses.update(source, pose, face?.landmarks ?? null, now);
    overlay.draw(source, face, pose, source === video ? fps : 0, scale.k);
  }
  requestAnimationFrame(loop);
}

// ---- Start: video first, tracking joins when ready -------------------------

startCamera().catch(showFallback);
Tracker.load()
  .then((t) => {
    tracker = t;
    if (source instanceof HTMLImageElement) void trackStill(source);
  })
  .catch((err) => console.error('[mirror] face tracking failed to load:', err));
requestAnimationFrame(loop);
