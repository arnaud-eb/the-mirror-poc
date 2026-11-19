import { FaceLandmarker, FilesetResolver, type NormalizedLandmark } from '@mediapipe/tasks-vision';
import { matrixToPose, type Pose } from './pose';

export interface FaceResult {
  /** 478 landmarks, normalized to the source image (x right, y down, unmirrored). */
  landmarks: NormalizedLandmark[];
  pose: Pose;
}

const base = import.meta.env.BASE_URL;

async function create(delegate: 'GPU' | 'CPU'): Promise<FaceLandmarker> {
  // WASM and model are served locally (see postinstall + public/models): nothing leaves the device.
  const fileset = await FilesetResolver.forVisionTasks(`${base}mediapipe`);
  return FaceLandmarker.createFromOptions(fileset, {
    baseOptions: { modelAssetPath: `${base}models/face_landmarker.task`, delegate },
    runningMode: 'VIDEO',
    numFaces: 1,
    outputFaceBlendshapes: false,
    outputFacialTransformationMatrixes: true,
  });
}

export class Tracker {
  private mode: 'VIDEO' | 'IMAGE' = 'VIDEO';
  private constructor(private landmarker: FaceLandmarker) {}

  static async load(): Promise<Tracker> {
    try {
      return new Tracker(await create('GPU'));
    } catch (err) {
      console.warn('[mirror] GPU delegate failed, using CPU:', err);
      return new Tracker(await create('CPU'));
    }
  }

  private async setMode(mode: 'VIDEO' | 'IMAGE'): Promise<void> {
    if (mode === this.mode) return;
    await this.landmarker.setOptions({ runningMode: mode });
    this.mode = mode;
  }

  /** @param tMs must increase between calls */
  async detectVideo(video: HTMLVideoElement, tMs: number): Promise<FaceResult | null> {
    await this.setMode('VIDEO');
    return toResult(this.landmarker.detectForVideo(video, tMs));
  }

  async detectImage(image: HTMLImageElement): Promise<FaceResult | null> {
    await this.setMode('IMAGE');
    return toResult(this.landmarker.detect(image));
  }
}

function toResult(r: ReturnType<FaceLandmarker['detect']>): FaceResult | null {
  const landmarks = r.faceLandmarks[0];
  const matrix = r.facialTransformationMatrixes?.[0];
  if (!landmarks || !matrix) return null;
  return { landmarks, pose: matrixToPose(matrix.data) };
}
