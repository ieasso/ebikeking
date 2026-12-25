import * as THREE from 'three';
import { getBannerMaterial, getLicensePlateMaterial } from './textures';
import type { VehicleKind } from './types';

export interface VehicleModel {
  root: THREE.Group;
  width: number;
  length: number;
  height: number;
  wheels: THREE.Mesh[];
  marker: THREE.Mesh | null;
}

const materials = new Map<string, THREE.MeshStandardMaterial>();

function mat(color: string, roughness = 0.68, metalness = 0.08, emissive = '#000000', emissiveIntensity = 0): THREE.MeshStandardMaterial {
  const key = `${color}-${roughness}-${metalness}-${emissive}-${emissiveIntensity}`;
  const existing = materials.get(key);
  if (existing) return existing;
  const material = new THREE.MeshStandardMaterial({ color, roughness, metalness, emissive, emissiveIntensity });
  materials.set(key, material);
  return material;
}

function box(
  width: number,
  height: number,
  depth: number,
  material: THREE.Material,
  x = 0,
  y = 0,
  z = 0,
): THREE.Mesh {
  const mesh = new THREE.Mesh(new THREE.BoxGeometry(width, height, depth), material);
  mesh.position.set(x, y, z);
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  return mesh;
}

function cylinder(
  radius: number,
  height: number,
  material: THREE.Material,
  x = 0,
  y = 0,
  z = 0,
  axis: 'x' | 'y' | 'z' = 'y',
  radialSegments = 10,
): THREE.Mesh {
  const mesh = new THREE.Mesh(new THREE.CylinderGeometry(radius, radius, height, radialSegments), material);
  if (axis === 'x') mesh.rotation.z = Math.PI / 2;
  if (axis === 'z') mesh.rotation.x = Math.PI / 2;
  mesh.position.set(x, y, z);
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  return mesh;
}

function wheel(radius: number, width: number, x: number, z: number): THREE.Mesh {
  const tire = new THREE.Mesh(new THREE.CylinderGeometry(radius, radius, width, 12), mat('#151917', 0.92, 0.02));
  tire.rotation.z = Math.PI / 2;
  tire.position.set(x, radius, z);
  tire.castShadow = true;
  const hub = new THREE.Mesh(new THREE.CylinderGeometry(radius * 0.48, radius * 0.48, width + 0.03, 10), mat('#aeb8b5', 0.35, 0.65));
  hub.rotation.z = Math.PI / 2;
  tire.add(hub);
  return tire;
}

function addWindowBox(
  group: THREE.Group,
  width: number,
  height: number,
  depth: number,
  x: number,
  y: number,
  z: number,
): void {
  group.add(box(width, height, depth, mat('#112a35', 0.18, 0.28, '#10252d', 0.25), x, y, z));
}

function addLights(group: THREE.Group, width: number, length: number, y: number): void {
  const frontZ = -length / 2 - 0.025;
  const rearZ = length / 2 + 0.025;
  const headMat = mat('#fff3bd', 0.25, 0.05, '#ffe38a', 2.2);
  const tailMat = mat('#ff382e', 0.3, 0.05, '#ff1f18', 1.8);
  group.add(box(width * 0.24, 0.16, 0.06, headMat, -width * 0.3, y, frontZ));
  group.add(box(width * 0.24, 0.16, 0.06, headMat, width * 0.3, y, frontZ));
  group.add(box(width * 0.22, 0.14, 0.06, tailMat, -width * 0.3, y, rearZ));
  group.add(box(width * 0.22, 0.14, 0.06, tailMat, width * 0.3, y, rearZ));
}

function createSedan(color: string, taxi: boolean, vip: boolean): VehicleModel {
  const root = new THREE.Group();
  const bodyGroup = new THREE.Group();
  root.add(bodyGroup);
  const width = vip ? 2.12 : 1.92;
  const length = vip ? 5.2 : 4.35;
  const height = vip ? 1.55 : 1.46;
  const paint = mat(color, vip ? 0.25 : 0.42, vip ? 0.55 : 0.24);

  bodyGroup.add(box(width, 0.62, length, paint, 0, 0.64, 0));
  bodyGroup.add(box(width * 0.94, 0.28, length * 0.28, paint, 0, 0.99, -length * 0.31));
  bodyGroup.add(box(width * 0.94, 0.26, length * 0.2, paint, 0, 0.97, length * 0.34));
  bodyGroup.add(box(width * 0.8, 0.62, length * 0.5, paint, 0, 1.18, 0.04));
  bodyGroup.add(box(width * 0.72, 0.07, length * 0.42, mat(vip ? '#e7c873' : color, 0.3, 0.35), 0, 1.52, 0.04));

  // windows
  addWindowBox(bodyGroup, width * 0.82, 0.38, 0.06, 0, 1.24, -length * 0.245);
  addWindowBox(bodyGroup, width * 0.82, 0.34, 0.06, 0, 1.24, length * 0.275);
  addWindowBox(bodyGroup, 0.045, 0.36, length * 0.21, -width * 0.405, 1.24, -length * 0.05);
  addWindowBox(bodyGroup, 0.045, 0.36, length * 0.21, width * 0.405, 1.24, -length * 0.05);
  addWindowBox(bodyGroup, 0.06, 0.37, length * 0.38, -width * 0.8, 1.24, 0.08);
  addWindowBox(bodyGroup, 0.06, 0.37, length * 0.38, width * 0.8, 1.24, 0.08);

  // trim, bumpers and lights
  bodyGroup.add(box(width + 0.03, 0.13, 0.16, mat('#1e2422', 0.75, 0.1), 0, 0.42, -length / 2 + 0.06));
  bodyGroup.add(box(width + 0.03, 0.13, 0.16, mat('#1e2422', 0.75, 0.1), 0, 0.42, length / 2 - 0.06));
  addLights(bodyGroup, width, length, 0.72);

  if (vip) {
    bodyGroup.add(box(0.13, 0.12, length * 0.88, mat('#ffd34d', 0.25, 0.7, '#ffd34d', 0.3), 0, 0.94, 0));
    bodyGroup.add(box(0.42, 0.18, 0.08, mat('#fff2af', 0.2, 0.05, '#ffe47a', 2.5), 0, 0.79, -length / 2 - 0.09));
  }
  if (taxi) {
    const signMat = getBannerMaterial('广州的士', '#f7eee0', '#182119');
    const sign = new THREE.Mesh(new THREE.BoxGeometry(0.78, 0.29, 0.3), mat('#f7eee0', 0.55, 0.08));
    sign.position.set(0, 1.72, 0.02);
    sign.castShadow = true;
    bodyGroup.add(sign);
    const frontLabel = new THREE.Mesh(new THREE.PlaneGeometry(0.7, 0.21), signMat);
    frontLabel.position.set(0, 1.72, 0.205);
    bodyGroup.add(frontLabel);
    const rearLabel = new THREE.Mesh(new THREE.PlaneGeometry(0.7, 0.21), signMat);
    rearLabel.position.set(0, 1.72, -0.165);
    rearLabel.rotation.y = Math.PI;
    bodyGroup.add(rearLabel);
    bodyGroup.add(box(width + 0.01, 0.2, length * 0.84, mat('#f5f0df', 0.6, 0.12), 0, 0.68, 0));
    bodyGroup.add(box(0.46, 0.15, 0.045, getLicensePlateMaterial('粤A·D6T88'), 0, 0.55, length / 2 + 0.025));
  }

  const wheels = [
    wheel(0.36, 0.24, -width / 2 + 0.08, -length * 0.3),
    wheel(0.36, 0.24, width / 2 - 0.08, -length * 0.3),
    wheel(0.36, 0.24, -width / 2 + 0.08, length * 0.3),
    wheel(0.36, 0.24, width / 2 - 0.08, length * 0.3),
  ];
  wheels.forEach((item) => root.add(item));

  let marker: THREE.Mesh | null = null;
  if (vip) {
    marker = new THREE.Mesh(
      new THREE.ConeGeometry(0.36, 0.7, 5),
      mat('#ffd12a', 0.3, 0.2, '#ffd12a', 1.6),
    );
    marker.position.set(0, 3.35, 0);
    marker.rotation.z = Math.PI;
    root.add(marker);
  }

  root.userData.bodyGroup = bodyGroup;
  return { root, width, length, height: 1.62, wheels, marker };
}

function createVan(color: string, variant: number): VehicleModel {
  const root = new THREE.Group();
  const bodyGroup = new THREE.Group();
  root.add(bodyGroup);
  const width = 2.16;
  const length = 5.2;
  const paint = mat(color, 0.58, 0.18);
  bodyGroup.add(box(width, 2.1, length * 0.72, paint, 0, 1.35, length * 0.12));
  bodyGroup.add(box(width * 0.94, 1.42, length * 0.31, paint, 0, 1.05, -length * 0.34));
  addWindowBox(bodyGroup, width * 0.82, 0.54, 0.06, 0, 1.46, -length * 0.49);
  addWindowBox(bodyGroup, 0.055, 0.5, length * 0.14, -width * 0.47, 1.43, -length * 0.34);
  addWindowBox(bodyGroup, 0.055, 0.5, length * 0.14, width * 0.47, 1.43, -length * 0.34);
  bodyGroup.add(box(width + 0.04, 0.16, 0.18, mat('#222927', 0.76, 0.08), 0, 0.47, -length / 2 + 0.05));
  addLights(bodyGroup, width, length, 0.78);
  const banner = getBannerMaterial(variant % 2 === 0 ? '闪电搬家' : '顺风快送', variant % 2 === 0 ? '#2f80e8' : '#25a66d', '#fff8e7');
  const sideA = new THREE.Mesh(new THREE.PlaneGeometry(3.1, 0.78), banner);
  sideA.position.set(-width / 2 - 0.035, 1.6, 0.58);
  sideA.rotation.y = -Math.PI / 2;
  bodyGroup.add(sideA);
  const sideB = sideA.clone();
  sideB.position.x = width / 2 + 0.035;
  sideB.rotation.y = Math.PI / 2;
  bodyGroup.add(sideB);
  bodyGroup.add(box(0.46, 0.15, 0.045, getLicensePlateMaterial(variant % 2 === 0 ? '粤A·C56N8' : '粤A·D92K1'), 0, 0.62, length * 0.48 + 0.03));
  const wheels = [
    wheel(0.39, 0.25, -width / 2 + 0.08, -length * 0.32),
    wheel(0.39, 0.25, width / 2 - 0.08, -length * 0.32),
    wheel(0.39, 0.25, -width / 2 + 0.08, length * 0.32),
    wheel(0.39, 0.25, width / 2 - 0.08, length * 0.32),
  ];
  wheels.forEach((item) => root.add(item));
  root.userData.bodyGroup = bodyGroup;
  return { root, width, length, height: 2.5, wheels, marker: null };
}

function createBus(variant: number): VehicleModel {
  const root = new THREE.Group();
  const bodyGroup = new THREE.Group();
  root.add(bodyGroup);
  const width = 2.68;
  const length = 10.4;
  const height = 3.25;
  const primary = variant % 2 === 0 ? '#d54032' : '#246bae';
  const paint = mat(primary, 0.5, 0.18);
  const cream = mat('#f1e4c7', 0.62, 0.08);
  bodyGroup.add(box(width, 1.45, length, paint, 0, 1.05, 0));
  bodyGroup.add(box(width, 1.0, length, cream, 0, 2.25, 0));
  bodyGroup.add(box(width * 0.94, 0.12, length * 0.95, mat('#d9d7cb', 0.72, 0.12), 0, 2.94, 0));
  bodyGroup.add(box(width * 0.94, 0.16, length * 0.55, mat('#38423f', 0.8, 0.05), 0, 3.1, 0.1));

  // long window band
  addWindowBox(bodyGroup, width + 0.025, 0.82, length * 0.84, 0, 2.24, 0.25);
  for (let i = 0; i < 8; i += 1) {
    bodyGroup.add(box(0.07, 0.86, 0.11, cream, -width / 2 - 0.02, 2.24, -3.8 + i * 1.08));
    bodyGroup.add(box(0.07, 0.86, 0.11, cream, width / 2 + 0.02, 2.24, -3.8 + i * 1.08));
  }
  addWindowBox(bodyGroup, width * 0.8, 0.95, 0.07, 0, 2.22, -length / 2 - 0.04);
  addWindowBox(bodyGroup, width * 0.72, 0.62, 0.07, 0, 2.38, length / 2 + 0.04);
  const routeMat = getBannerMaterial(variant % 2 === 0 ? 'B2 · 广州公交' : '夜7 · 珠江新城', '#17231d', '#ffd12a');
  const routeFront = new THREE.Mesh(new THREE.PlaneGeometry(1.72, 0.42), routeMat);
  routeFront.position.set(0, 2.86, -length / 2 - 0.10);
  routeFront.rotation.y = Math.PI;
  bodyGroup.add(routeFront);
  const routeSideA = new THREE.Mesh(new THREE.PlaneGeometry(3.2, 0.6), getBannerMaterial(variant % 2 === 0 ? 'B2 广州公交' : '夜7 珠江新城', primary, '#fff8e7'));
  routeSideA.position.set(-width / 2 - 0.09, 1.3, 1.2);
  routeSideA.rotation.y = -Math.PI / 2;
  bodyGroup.add(routeSideA);
  const routeSideB = routeSideA.clone();
  routeSideB.position.x = width / 2 + 0.09;
  routeSideB.rotation.y = Math.PI / 2;
  bodyGroup.add(routeSideB);

  // doors
  addWindowBox(bodyGroup, 0.06, 2.0, 1.15, -width / 2 - 0.03, 1.6, -2.6);
  addWindowBox(bodyGroup, 0.06, 2.0, 1.15, width / 2 + 0.03, 1.6, 2.55);
  bodyGroup.add(box(width + 0.04, 0.18, 0.2, mat('#2e3432', 0.72, 0.1), 0, 0.5, -length / 2 + 0.06));
  addLights(bodyGroup, width, length, 0.86);
  const wheels = [
    wheel(0.49, 0.28, -width / 2 + 0.1, -length * 0.31),
    wheel(0.49, 0.28, width / 2 - 0.1, -length * 0.31),
    wheel(0.49, 0.28, -width / 2 + 0.1, length * 0.31),
    wheel(0.49, 0.28, width / 2 - 0.1, length * 0.31),
  ];
  wheels.forEach((item) => root.add(item));
  root.userData.bodyGroup = bodyGroup;
  return { root, width, length, height, wheels, marker: null };
}

function createTruck(variant: number): VehicleModel {
  const root = new THREE.Group();
  const bodyGroup = new THREE.Group();
  root.add(bodyGroup);
  const width = 2.86;
  const length = 11.2;
  const height = 3.65;
  const cabColor = variant % 2 === 0 ? '#1f7b58' : '#e4a321';
  const cargoColor = variant % 2 === 0 ? '#d4d8ce' : '#d95b39';
  const cab = mat(cabColor, 0.48, 0.2);
  const cargo = mat(cargoColor, 0.72, 0.12);
  const dark = mat('#252f2b', 0.76, 0.1);

  // cab at front (-Z)
  bodyGroup.add(box(width * 0.9, 2.65, 2.9, cab, 0, 1.65, -length / 2 + 1.55));
  bodyGroup.add(box(width * 0.94, 0.26, 3.05, dark, 0, 0.72, -length / 2 + 1.55));
  addWindowBox(bodyGroup, width * 0.74, 0.86, 0.07, 0, 2.25, -length / 2 + 0.07);
  addWindowBox(bodyGroup, 0.07, 0.8, 1.25, -width * 0.46, 2.2, -length / 2 + 1.35);
  addWindowBox(bodyGroup, 0.07, 0.8, 1.25, width * 0.46, 2.2, -length / 2 + 1.35);
  bodyGroup.add(box(width * 0.96, 0.24, 0.32, dark, 0, 0.52, -length / 2 + 0.12));

  // dump cargo body
  bodyGroup.add(box(width, 2.58, 7.25, cargo, 0, 2.0, 1.72));
  bodyGroup.add(box(width + 0.12, 0.26, 7.45, mat(cargoColor, 0.68, 0.16), 0, 3.34, 1.72));
  bodyGroup.add(box(0.12, 2.25, 7.15, mat('#f4e8cc', 0.7, 0.06), -width / 2 - 0.02, 2.02, 1.72));
  bodyGroup.add(box(0.12, 2.25, 7.15, mat('#f4e8cc', 0.7, 0.06), width / 2 + 0.02, 2.02, 1.72));
  for (let i = 0; i < 7; i += 1) {
    const stripe = box(0.06, 0.55, 0.48, i % 2 === 0 ? mat('#ffd12a', 0.55, 0.08) : dark, -width / 2 - 0.125, 1.2, -1.1 + i * 0.9);
    bodyGroup.add(stripe);
    const stripeB = stripe.clone();
    stripeB.position.x = width / 2 + 0.125;
    bodyGroup.add(stripeB);
  }
  const textMat = getBannerMaterial(variant % 2 === 0 ? '广州渣土 · 安全运输' : '城建土方 · 泥头车', '#18221d', '#ffd12a');
  const sideText = new THREE.Mesh(new THREE.PlaneGeometry(5.2, 0.82), textMat);
  sideText.position.set(-width / 2 - 0.17, 2.2, 1.7);
  sideText.rotation.y = -Math.PI / 2;
  bodyGroup.add(sideText);
  const rearText = new THREE.Mesh(new THREE.PlaneGeometry(2.25, 0.55), textMat);
  rearText.position.set(0, 2.15, 5.38);
  bodyGroup.add(rearText);

  // warning light and smoke stack
  bodyGroup.add(box(0.56, 0.18, 0.32, mat('#ff9d16', 0.3, 0.1, '#ff8610', 2.2), 0, 3.17, -length / 2 + 1.5));
  bodyGroup.add(cylinder(0.09, 1.2, dark, width * 0.34, 3.45, -length / 2 + 2.9));
  addLights(bodyGroup, width, length, 0.82);

  const wheels = [
    wheel(0.56, 0.32, -width / 2 + 0.12, -length * 0.32),
    wheel(0.56, 0.32, width / 2 - 0.12, -length * 0.32),
    wheel(0.56, 0.32, -width / 2 + 0.12, length * 0.16),
    wheel(0.56, 0.32, width / 2 - 0.12, length * 0.16),
    wheel(0.56, 0.32, -width / 2 + 0.12, length * 0.33),
    wheel(0.56, 0.32, width / 2 - 0.12, length * 0.33),
  ];
  wheels.forEach((item) => root.add(item));
  root.userData.bodyGroup = bodyGroup;
  return { root, width, length, height, wheels, marker: null };
}

export function createVehicleModel(kind: VehicleKind, color: string, variant: number): VehicleModel {
  if (kind === 'bus') return createBus(variant);
  if (kind === 'truck') return createTruck(variant);
  if (kind === 'van') return createVan(color, variant);
  if (kind === 'vip') return createSedan('#161b19', false, true);
  if (kind === 'taxi') return createSedan(color, true, false);
  return createSedan(color, false, false);
}

export function vehicleBaseValue(kind: VehicleKind, variant: number): number {
  switch (kind) {
    case 'vip':
      return 8888;
    case 'taxi':
      return 1280;
    case 'van':
      return 1680;
    case 'sedan':
      return 880 + (variant % 4) * 260;
    case 'bus':
      return 0;
    case 'truck':
      return 0;
  }
}
