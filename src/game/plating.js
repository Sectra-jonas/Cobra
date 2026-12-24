// Scale plating for the elite gang members: three rows of overlapping snake scales over chest
// and back, a shingled pauldron on each shoulder and a collar, dark steel with a hot seam that
// shows at a glance who needs a different approach. Sets are pooled and warmed with the level;
// wearing one is only a matter of hanging it on the rig's joints.
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

let geos = null, plateMat = null, seamMat = null;
const free = [];

// One scale: a pointed shield, slightly domed, hanging down from its top edge.
function scale(w, h) {
  const s = new THREE.Shape();
  s.moveTo(-w / 2, 0);
  s.lineTo(-w / 2, -h * 0.55);
  s.quadraticCurveTo(-w * 0.36, -h * 0.86, 0, -h);
  s.quadraticCurveTo(w * 0.36, -h * 0.86, w / 2, -h * 0.55);
  s.lineTo(w / 2, 0);
  const g = new THREE.ExtrudeGeometry(s, { depth: 0.008, bevelEnabled: true, bevelThickness: 0.006, bevelSize: 0.006, bevelSegments: 1, curveSegments: 4 });
  const p = g.attributes.position;
  for (let i = 0; i < p.count; i++) p.setZ(i, p.getZ(i) + 0.02 * (1 - (p.getX(i) / (w / 2)) ** 2));
  g.computeVertexNormals();
  return g;
}

function build() {
  if (geos) return geos;
  const plates = [], seams = [];
  // wrapped around the torso: rows at falling height, every other one offset by half a scale
  const rx = 0.205, rz = 0.145;
  for (let row = 0; row < 3; row++) {
    const n = 11, y = 0.2 - row * 0.095, grow = 1.02 - row * 0.025;
    for (let i = 0; i < n; i++) {
      const a = (i + (row % 2) / 2) / n * Math.PI * 2;
      const g = scale(0.125, 0.135);
      g.rotateX(-0.16);
      g.rotateY(a);
      g.translate(Math.sin(a) * rx * grow, y, Math.cos(a) * rz * grow);
      plates.push(g);
    }
  }
  const collar = new THREE.TorusGeometry(0.115, 0.016, 6, 22).rotateX(Math.PI / 2).scale(1.12, 1, 0.95).translate(0, 0.225, 0);
  seams.push(collar);
  const belt = new THREE.TorusGeometry(1, 0.06, 5, 30).rotateX(Math.PI / 2).scale(rx * 1.0, 0.16, rz * 1.02).translate(0, -0.115, 0);
  seams.push(belt);
  // pauldron: three shingles stepping down the upper arm
  const pad = [], padSeam = [];
  for (let i = 0; i < 3; i++) {
    const g = new THREE.SphereGeometry(0.105 - i * 0.008, 12, 6, 0, Math.PI * 2, 0, Math.PI * 0.46).scale(1, 0.8, 1.02).translate(0, 0.012 - i * 0.055, 0);
    pad.push(g);
  }
  padSeam.push(new THREE.TorusGeometry(0.098, 0.008, 5, 20).rotateX(Math.PI / 2).translate(0, -0.095, 0));
  const join = (l) => { const g = mergeGeometries(l.map((x) => (x.index ? x.toNonIndexed() : x)), false); g.userData.shared = true; return g; };
  geos = { chest: join(plates), chestSeam: join(seams), pad: join(pad), padSeam: join(padSeam) };
  plateMat = new THREE.MeshStandardMaterial({ color: '#4c4a55', roughness: 0.34, metalness: 0.55, side: THREE.DoubleSide });
  seamMat = new THREE.MeshBasicMaterial({ color: new THREE.Color(4.2, 0.95, 0.12) });
  return geos;
}

function make() {
  const G = build();
  const part = (a, b) => {
    const g = new THREE.Group();
    const m = new THREE.Mesh(a, plateMat);
    m.castShadow = true;
    g.add(m, new THREE.Mesh(b, seamMat));
    return g;
  };
  return { chest: part(G.chest, G.chestSeam), shL: part(G.pad, G.padSeam), shR: part(G.pad, G.padSeam) };
}

export function takePlating(rig) {
  const set = free.pop();
  if (!set) return null;      // never built during play: without a free set he comes unarmoured
  const S = rig.scale || 1;
  for (const k in set) { set[k].scale.setScalar(S); set[k].visible = true; rig.j[k].add(set[k]); }
  return set;
}

export function givePlating(set) {
  for (const k in set) set[k].removeFromParent();
  free.push(set);
}

/** Makes sure `n` sets are free and returns them in a group for Game.warmGpu. */
export function platingWarmSet(n) {
  while (free.length < n) free.push(make());
  const g = new THREE.Group();
  for (const set of free) for (const k in set) g.add(set[k]);
  return g;
}
