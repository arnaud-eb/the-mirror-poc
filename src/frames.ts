import * as THREE from 'three';

/**
 * Procedural frames, built in real millimetres in a local space where:
 *   origin = centre of the frame front (between the lens centres), back face of the front at z = 0
 *   +X = wearer's left (matches MediaPipe's canonical face), +Y up, +Z out of the face.
 */
export interface FrameSpec {
  id: string;
  lensWidth: number;
  lensHeight: number;
  bridge: number;
  totalWidth: number;
  rim: number; // rim thickness around the lens, mm
  depth: number; // front thickness, mm
  cornerRadius: number;
  material: 'acetate' | 'metal';
  color: number;
}

export const SQUARE_52: FrameSpec = {
  id: 'square-52',
  lensWidth: 52,
  lensHeight: 40,
  bridge: 19,
  totalWidth: 140,
  rim: 5,
  depth: 4.5,
  cornerRadius: 6,
  material: 'acetate',
  color: 0x3b2216, // dark brown acetate
};

/** Forward tilt of the front (bottom towards the cheeks), as real glasses sit. Temples are not tilted. */
export const PANTOSCOPIC_TILT = THREE.MathUtils.degToRad(8);
const TEMPLE_W = 3.5;
const TEMPLE_H = 5;
/** Part of the temple that curls down behind the ear. */
const TAIL_LENGTH = 30;
const TAIL_DROP = THREE.MathUtils.degToRad(55);

function roundedRect(path: THREE.Path, cx: number, cy: number, w: number, h: number, r: number): void {
  const x = cx - w / 2, y = cy - h / 2;
  r = Math.min(r, w / 2, h / 2);
  path.moveTo(x + r, y);
  path.lineTo(x + w - r, y);
  path.quadraticCurveTo(x + w, y, x + w, y + r);
  path.lineTo(x + w, y + h - r);
  path.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
  path.lineTo(x + r, y + h);
  path.quadraticCurveTo(x, y + h, x, y + h - r);
  path.lineTo(x, y + r);
  path.quadraticCurveTo(x, y, x + r, y);
}

function frameMaterial(spec: FrameSpec): THREE.Material {
  return spec.material === 'acetate'
    ? new THREE.MeshPhysicalMaterial({
        // Low env reflection: the room environment is a bright grey box that otherwise greys the tops.
        color: spec.color, roughness: 0.5, clearcoat: 0.15, clearcoatRoughness: 0.3, envMapIntensity: 0.12, specularIntensity: 0.4,
      })
    : new THREE.MeshStandardMaterial({ color: spec.color, metalness: 1, roughness: 0.2 });
}

export const lensMaterial = new THREE.MeshPhysicalMaterial({
  color: 0xffffff,
  transparent: true,
  opacity: 0.1,
  roughness: 0.02,
  metalness: 0,
  envMapIntensity: 1.2,
  depthWrite: false,
});

/** A bar of the given section from a to b. */
/**
 * Temples are drawn this much closer to the camera than they are (view space, cm), along the line of sight
 * so they don't move on screen. The head occluder is a little wider than the temple's path, so the far
 * temple is always hidden behind it; this bias lets the near temple, which lies just inside it, still win.
 */
const TEMPLE_DEPTH_BIAS_CM = 0.6;

export function templeMaterial(base: THREE.Material): THREE.Material {
  const mat = base.clone();
  mat.onBeforeCompile = (shader) => {
    shader.vertexShader = shader.vertexShader.replace('#include <project_vertex>', `#include <project_vertex>
      mvPosition.xyz -= normalize(mvPosition.xyz) * ${TEMPLE_DEPTH_BIAS_CM.toFixed(2)};
      gl_Position = projectionMatrix * mvPosition;`);
  };
  mat.customProgramCacheKey = () => 'temple-depth-bias';
  return mat;
}

function bar(a: THREE.Vector3, b: THREE.Vector3, mat: THREE.Material): THREE.Mesh {
  const dir = b.clone().sub(a);
  const mesh = new THREE.Mesh(new THREE.BoxGeometry(TEMPLE_W, TEMPLE_H, dir.length() + TEMPLE_W), mat);
  mesh.position.copy(a).add(b).multiplyScalar(0.5);
  mesh.quaternion.setFromUnitVectors(new THREE.Vector3(0, 0, 1), dir.normalize());
  return mesh;
}

/**
 * @param templePath points the right temple passes through after the hinge (wearer's right, x < 0), in this
 *                   frame's local mm: it bows out around the head, ends resting on the ear, then curls down.
 *                   Mirrored for the left.
 */
export function buildFrame(spec: FrameSpec, templePath: THREE.Vector3[]): THREE.Group {
  const group = new THREE.Group();
  group.name = spec.id;
  const front = new THREE.Group();
  front.rotation.x = PANTOSCOPIC_TILT;
  group.add(front);

  const mat = frameMaterial(spec);
  const templeMat = templeMaterial(mat);
  const lensCx = spec.bridge / 2 + spec.lensWidth / 2;
  const extrude = { depth: spec.depth, bevelEnabled: true, bevelThickness: 0.6, bevelSize: 0.6, bevelSegments: 3, curveSegments: 12 };
  const hingeY = spec.lensHeight / 2 - 2;

  for (const side of [-1, 1]) {
    const cx = side * lensCx;

    // Rim: outer rounded rect with the lens-shaped hole.
    const rim = new THREE.Shape();
    roundedRect(rim, cx, 0, spec.lensWidth + 2 * spec.rim, spec.lensHeight + 2 * spec.rim, spec.cornerRadius + spec.rim);
    const hole = new THREE.Path();
    roundedRect(hole, cx, 0, spec.lensWidth, spec.lensHeight, spec.cornerRadius);
    rim.holes.push(hole);
    front.add(new THREE.Mesh(new THREE.ExtrudeGeometry(rim, extrude), mat));

    // Lens: same outline as the hole, mid-depth in the rim.
    const lensShape = new THREE.Shape();
    roundedRect(lensShape, cx, 0, spec.lensWidth, spec.lensHeight, spec.cornerRadius);
    const lens = new THREE.Mesh(new THREE.ShapeGeometry(lensShape, 12), lensMaterial);
    lens.position.z = spec.depth / 2;
    front.add(lens);

    // End piece: from the rim's outer edge out to the total width.
    const rimOuter = lensCx + spec.lensWidth / 2 + spec.rim;
    const endW = Math.max(spec.totalWidth / 2 - rimOuter, 2) + 2; // +2 overlaps the rim
    const end = new THREE.Mesh(new THREE.BoxGeometry(endW, 8, spec.depth), mat);
    end.position.set(side * (spec.totalWidth / 2 - endW / 2), hingeY, spec.depth / 2);
    front.add(end);

    // Temple: hinge (on the tilted front) → around the head → ear rest → tail curling down behind the ear.
    const hinge = new THREE.Vector3(side * (spec.totalWidth / 2 - TEMPLE_W / 2), hingeY, 0).applyEuler(front.rotation);
    const path = templePath.map((p) => new THREE.Vector3(side * Math.abs(p.x), p.y, p.z));
    const ear = path[path.length - 1];
    const tail = ear.clone().add(new THREE.Vector3(0, -Math.sin(TAIL_DROP), -Math.cos(TAIL_DROP)).multiplyScalar(TAIL_LENGTH));
    const points = [hinge, ...path, tail];
    const temple = new THREE.Group();
    temple.name = side < 0 ? 'temple-right' : 'temple-left';
    for (let i = 1; i < points.length; i++) temple.add(bar(points[i - 1], points[i], templeMat));
    group.add(temple);
  }

  // Bridge: a short bar joining the rims, a little above the lens centres.
  const bridge = new THREE.Mesh(new THREE.BoxGeometry(spec.bridge + 2 * spec.rim, 6, spec.depth), mat);
  bridge.position.set(0, 6, spec.depth / 2);
  front.add(bridge);

  return group;
}
