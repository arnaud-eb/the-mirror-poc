import * as THREE from 'three';

/**
 * Procedural frames, built in millimetres in a local space where:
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
  color: 0x2a1a12, // dark tortoise brown
};

const TEMPLE_LENGTH = 135;
/** Half-width at the ears: temples splay out so they clear the side of the head. */
const HEAD_HALF_WIDTH = 78;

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
    ? new THREE.MeshPhysicalMaterial({ color: spec.color, roughness: 0.28, clearcoat: 1, clearcoatRoughness: 0.08 })
    : new THREE.MeshStandardMaterial({ color: spec.color, metalness: 1, roughness: 0.2 });
}

const lensMaterial = new THREE.MeshPhysicalMaterial({
  color: 0xffffff,
  transparent: true,
  opacity: 0.12,
  roughness: 0.02,
  metalness: 0,
  envMapIntensity: 1.5,
  depthWrite: false,
});

export function buildFrame(spec: FrameSpec): THREE.Group {
  const group = new THREE.Group();
  group.name = spec.id;
  const mat = frameMaterial(spec);
  const lensCx = spec.bridge / 2 + spec.lensWidth / 2;
  const extrude = { depth: spec.depth, bevelEnabled: true, bevelThickness: 0.6, bevelSize: 0.6, bevelSegments: 3, curveSegments: 12 };

  for (const side of [-1, 1]) {
    const cx = side * lensCx;

    // Rim: outer rounded rect with the lens-shaped hole.
    const rim = new THREE.Shape();
    roundedRect(rim, cx, 0, spec.lensWidth + 2 * spec.rim, spec.lensHeight + 2 * spec.rim, spec.cornerRadius + spec.rim);
    const hole = new THREE.Path();
    roundedRect(hole, cx, 0, spec.lensWidth, spec.lensHeight, spec.cornerRadius);
    rim.holes.push(hole);
    group.add(new THREE.Mesh(new THREE.ExtrudeGeometry(rim, extrude), mat));

    // Lens: same outline as the hole, sitting mid-depth in the rim.
    const lensShape = new THREE.Shape();
    roundedRect(lensShape, cx, 0, spec.lensWidth, spec.lensHeight, spec.cornerRadius);
    const lens = new THREE.Mesh(new THREE.ShapeGeometry(lensShape, 12), lensMaterial);
    lens.position.z = spec.depth / 2;
    group.add(lens);

    // End piece: from the rim's outer edge out to the total width.
    const rimOuter = lensCx + spec.lensWidth / 2 + spec.rim;
    const endW = Math.max(spec.totalWidth / 2 - rimOuter, 2) + 2; // +2 overlaps the rim
    const end = new THREE.Mesh(new THREE.BoxGeometry(endW, 8, spec.depth), mat);
    end.position.set(side * (spec.totalWidth / 2 - endW / 2), spec.lensHeight / 2 - 2, spec.depth / 2);
    group.add(end);

    // Temple: from the hinge at the back of the end piece, back towards the ear, splayed outwards.
    const hinge = new THREE.Vector3(side * (spec.totalWidth / 2 - 2), spec.lensHeight / 2 - 2, 0);
    const splay = Math.atan2(Math.max(HEAD_HALF_WIDTH - Math.abs(hinge.x), 0), TEMPLE_LENGTH);
    const temple = new THREE.Mesh(new THREE.BoxGeometry(3.5, 5, TEMPLE_LENGTH), mat);
    temple.geometry.translate(0, 0, -TEMPLE_LENGTH / 2); // pivot at the hinge
    temple.position.copy(hinge);
    temple.rotation.y = -side * splay;
    group.add(temple);
  }

  // Bridge: a short bar joining the rims, a little above the lens centres.
  const bridge = new THREE.Mesh(new THREE.BoxGeometry(spec.bridge + 2 * spec.rim, 6, spec.depth), mat);
  bridge.position.set(0, 6, spec.depth / 2);
  group.add(bridge);

  return group;
}
