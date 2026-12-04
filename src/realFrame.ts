import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { lensMaterial, PANTOSCOPIC_TILT, templeMaterial } from './frames';

/**
 * A purchased, real-looking frame (M3.5). The file is licensed and git-ignored (see
 * scripts/convert-eyeglasses.py): on a fresh clone it is missing and the app keeps the procedural frame.
 * Expected nodes: Front, Lenses, Temple_L, Temple_R (temple origins at their hinge); metres;
 * +X wearer's left, +Y up, +Z out of the face.
 */
const URL = `${import.meta.env.BASE_URL}models/licensed/eyeglasses.glb`;
/** Where the front surface of the frame sits in frame-local mm, matching the procedural frames. */
const FRONT_Z_MM = 4.5;

export type RealFrameModel = THREE.Group;

/** Loads and normalises the model to frame-local mm (origin between the lens centres), or null if absent. */
export async function loadRealFrame(): Promise<RealFrameModel | null> {
  try {
    const gltf = await new GLTFLoader().loadAsync(URL);
    const model = gltf.scene;
    // The model's own glass (made for an offline renderer) shows as an opaque grey mirror: use our clear lens.
    model.getObjectByName('Lenses')?.traverse((o) => {
      if (o instanceof THREE.Mesh) o.material = lensMaterial;
    });
    model.scale.setScalar(1000); // m -> mm
    model.updateMatrixWorld(true);
    const lenses = new THREE.Box3().setFromObject(model.getObjectByName('Lenses')!);
    const front = new THREE.Box3().setFromObject(model.getObjectByName('Front')!);
    const c = lenses.getCenter(new THREE.Vector3());
    model.position.set(-c.x, -c.y, FRONT_Z_MM - front.max.z);

    const tilt = new THREE.Group(); // tilted at the lens centres, like the procedural front
    tilt.rotation.x = PANTOSCOPIC_TILT;
    tilt.add(model);
    const root = new THREE.Group();
    root.name = 'real-frame';
    root.add(tilt);
    return root;
  } catch (err) {
    console.info('[mirror] no real frame model, keeping the procedural frame:', (err as Error).message);
    return null;
  }
}

/**
 * A ready-to-place copy of the model, in frame-local mm, with each temple swung on its hinge so that it
 * reaches the ear rest (right ear given, mirrored for the left).
 */
export function instantiateRealFrame(model: RealFrameModel, earRestRight: THREE.Vector3): THREE.Group {
  const root = model.clone(true);
  root.updateMatrixWorld(true);
  for (const name of ['Temple_L', 'Temple_R']) {
    const temple = root.getObjectByName(name);
    if (!temple?.parent) continue;
    const pivot = temple.getWorldPosition(new THREE.Vector3());
    const ear = earRestRight.clone().setX(Math.sign(pivot.x) * Math.abs(earRestRight.x));
    const reach = pivot.distanceTo(ear);

    // The point on the temple's top edge that far from the hinge: that is where it should touch the ear.
    const target = topPointAtDistance(temple, reach);
    if (!target) continue;
    const want = ear.sub(pivot).normalize()
      .applyQuaternion(temple.parent.getWorldQuaternion(new THREE.Quaternion()).invert());
    temple.quaternion.setFromUnitVectors(target.normalize(), want);

    temple.traverse((o) => {
      if (o instanceof THREE.Mesh) o.material = templeMaterial(o.material as THREE.Material);
    });
  }
  return root;
}

/** In the temple's own (parent-space) axes, the highest vertex at `distanceMm` from the hinge. */
function topPointAtDistance(temple: THREE.Object3D, distanceMm: number): THREE.Vector3 | null {
  const worldScale = temple.getWorldScale(new THREE.Vector3()).x; // node units -> mm
  const want = distanceMm / worldScale;
  const tolerance = 3 / worldScale;
  const toTemple = new THREE.Matrix4().copy(temple.matrixWorld).invert();
  let best: THREE.Vector3 | null = null;
  const v = new THREE.Vector3();
  temple.traverse((o) => {
    if (!(o instanceof THREE.Mesh)) return;
    const toLocal = new THREE.Matrix4().multiplyMatrices(toTemple, o.matrixWorld);
    const pos = o.geometry.getAttribute('position');
    for (let i = 0; i < pos.count; i++) {
      v.fromBufferAttribute(pos, i).applyMatrix4(toLocal);
      if (Math.abs(v.length() - want) < tolerance && (!best || v.y > best.y)) best = v.clone();
    }
  });
  return best;
}
