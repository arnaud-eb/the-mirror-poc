import { applyPose, poseAngles, type Pose } from './pose';
import type { FaceResult } from './tracking';
import type { MirrorSource } from './main';

// MediaPipe's face geometry uses a perspective camera with a 63° vertical FOV.
const FOV_Y = (63 * Math.PI) / 180;
const AXIS_CM = 6;

export class DebugOverlay {
  private ctx: CanvasRenderingContext2D;
  visible = false;

  constructor(private canvas: HTMLCanvasElement, private hud: HTMLElement) {
    this.ctx = canvas.getContext('2d')!;
    this.setVisible(false);
  }

  setVisible(v: boolean): void {
    this.visible = v;
    this.canvas.hidden = !v;
    this.hud.hidden = !v;
  }

  draw(source: MirrorSource, face: FaceResult | null, smoothed: Pose | null, fps: number, irisK: number | null): void {
    if (!this.visible) return;
    const { canvas, ctx } = this;
    const dpr = window.devicePixelRatio || 1;
    const W = canvas.clientWidth, H = canvas.clientHeight;
    if (canvas.width !== Math.round(W * dpr) || canvas.height !== Math.round(H * dpr)) {
      canvas.width = Math.round(W * dpr);
      canvas.height = Math.round(H * dpr);
    }
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, W, H);

    const [sw, sh] = source instanceof HTMLVideoElement
      ? [source.videoWidth, source.videoHeight]
      : [source.naturalWidth, source.naturalHeight];
    if (!sw || !sh) return;

    // Same mapping as CSS object-fit: cover. The canvas itself is mirrored by CSS like the video.
    const k = Math.max(W / sw, H / sh);
    const dw = sw * k, dh = sh * k, ox = (W - dw) / 2, oy = (H - dh) / 2;
    const toScreen = (u: number, v: number): [number, number] => [ox + u * dw, oy + v * dh];

    if (face) {
      ctx.fillStyle = 'rgba(120, 255, 200, 0.8)';
      for (const p of face.landmarks) {
        const [x, y] = toScreen(p.x, p.y);
        ctx.fillRect(x - 1, y - 1, 2, 2);
      }
    }

    if (smoothed) {
      const f = 1 / Math.tan(FOV_Y / 2);
      const aspect = sw / sh;
      const project = (pt: [number, number, number]): [number, number] => {
        const z = -pt[2];
        return toScreen(0.5 + (0.5 * f * pt[0]) / (z * aspect), 0.5 - (0.5 * f * pt[1]) / z);
      };
      const o = project(applyPose(smoothed, [0, 0, 0]));
      const axes: [[number, number, number], string][] = [
        [[AXIS_CM, 0, 0], '#ff5a5a'],
        [[0, AXIS_CM, 0], '#5aff7a'],
        [[0, 0, AXIS_CM], '#5a9bff'],
      ];
      ctx.lineWidth = 3;
      for (const [axis, color] of axes) {
        const e = project(applyPose(smoothed, axis));
        ctx.strokeStyle = color;
        ctx.beginPath();
        ctx.moveTo(o[0], o[1]);
        ctx.lineTo(e[0], e[1]);
        ctx.stroke();
      }
    }

    const lines = [`${fps.toFixed(0)} fps`];
    if (smoothed) {
      const a = poseAngles(smoothed);
      lines.push(
        `yaw ${a.yaw.toFixed(0)}°  pitch ${a.pitch.toFixed(0)}°  roll ${a.roll.toFixed(0)}°`,
        `z ${smoothed.position[2].toFixed(0)} cm`,
        `iris scale ${irisK ? irisK.toFixed(2) : 'measuring…'}`,
      );
    } else {
      lines.push('no face');
    }
    this.hud.textContent = lines.join('\n');
  }
}
