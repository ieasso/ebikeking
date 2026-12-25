import * as THREE from 'three';
import { getBannerMaterial } from './textures';
import { clamp, seededRandom } from './types';
import { SEGMENT_LENGTH, isJunctionSegment, type GuangzhouWorld, type JunctionInfo } from './world';

export type PedestrianKind = 'crosser' | 'edge' | 'sidewalk' | 'customer' | 'alley';

export interface PedestrianHit {
  id: number;
  kind: PedestrianKind;
  label: string;
  x: number;
  z: number;
}

interface PedestrianSpec {
  kind: PedestrianKind;
  label: string;
  x: number;
  z: number;
  vx?: number;
  vz?: number;
  minX?: number;
  maxX?: number;
  minZ?: number;
  maxZ?: number;
  facing?: number;
  shirt: string;
  pants: string;
}

interface Pedestrian {
  id: number;
  kind: PedestrianKind;
  label: string;
  root: THREE.Group;
  body: THREE.Group;
  legL: THREE.Group;
  legR: THREE.Group;
  armL: THREE.Group;
  armR: THREE.Group;
  x: number;
  z: number;
  vx: number;
  vz: number;
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
  facing: number;
  speed: number;
  phase: number;
  downTimer: number;
  invulnTimer: number;
  fallDir: number;
}

interface SteamState {
  mesh: THREE.Mesh;
  baseX: number;
  baseY: number;
  baseZ: number;
  phase: number;
}

interface LifeChunk {
  group: THREE.Group;
  segmentId: number;
  peds: Pedestrian[];
  steam: SteamState[];
  vendorCount: number;
}

interface StallStyle {
  label: string;
  canopy: string;
  counter: string;
  food: string;
}

const STALL_STYLES: StallStyle[] = [
  { label: '阿婆牛杂', canopy: '#b8322a', counter: '#7f2d25', food: '#c98735' },
  { label: '银记肠粉', canopy: '#f2c13e', counter: '#395f50', food: '#f0ead5' },
  { label: '广东凉茶', canopy: '#256b52', counter: '#173d37', food: '#6d9b62' },
  { label: '西关糖水', canopy: '#c84039', counter: '#f0b43b', food: '#f3d6a1' },
  { label: '鲜果切', canopy: '#278a6b', counter: '#2f5260', food: '#ed6a4d' },
  { label: '炭烧生蚝', canopy: '#b73b2d', counter: '#393b39', food: '#e5c189' },
  { label: '煲仔饭', canopy: '#d59b28', counter: '#8a3e2c', food: '#c97a45' },
  { label: '生滚靓粥', canopy: '#397b88', counter: '#6d4532', food: '#f2e9cf' },
];

const CANOPIES = ['#c7392f', '#e0aa2c', '#26735a', '#326a8f', '#a63d67', '#d66b37'];
const SHIRTS = ['#d54a3d', '#e0a535', '#329173', '#3c78a8', '#9d537f', '#e8dfcf', '#4c6a46', '#d87943'];
const PANTS = ['#1f2a32', '#313a40', '#4c453a', '#223746', '#5a4a4a'];
const SKINS = ['#e8b58b', '#d69b70', '#f0c6a1', '#bd805a'];
const HAIRS = ['#171a18', '#30251f', '#4a3529', '#242323'];
const LABELS = ['过路街坊', '买菜阿姐', '放学细路', '等车阿叔', '睇手机后生', '晨运阿姨', '排队街坊'];

export class StreetLife {
  readonly group = new THREE.Group();
  readonly chunks: LifeChunk[] = [];

  private readonly world: GuangzhouWorld;
  private readonly unitBox = new THREE.BoxGeometry(1, 1, 1);
  private readonly unitCylinder = new THREE.CylinderGeometry(0.5, 0.5, 1, 10);
  private readonly unitSphere = new THREE.SphereGeometry(0.5, 10, 7);
  private readonly unitIco = new THREE.IcosahedronGeometry(0.5, 1);
  private readonly bikeWheel = new THREE.TorusGeometry(0.29, 0.055, 6, 14);
  private readonly plane = new THREE.PlaneGeometry(1, 1);
  private readonly materials = new Map<string, THREE.MeshStandardMaterial>();
  private readonly banners = new Map<string, THREE.Material>();
  private readonly steamMaterial = new THREE.MeshBasicMaterial({
    color: '#fff9e8',
    transparent: true,
    opacity: 0.24,
    depthWrite: false,
  });
  private nextPedId = 1;

  constructor(scene: THREE.Scene, world: GuangzhouWorld) {
    this.world = world;
    scene.add(this.group);
    for (let i = 0; i < 12; i += 1) {
      const chunk: LifeChunk = {
        group: new THREE.Group(),
        segmentId: -1,
        peds: [],
        steam: [],
        vendorCount: 0,
      };
      chunk.group.visible = false;
      this.group.add(chunk.group);
      this.chunks.push(chunk);
    }
    this.reset(0);
  }

  reset(playerZ = 0): void {
    const current = Math.max(0, Math.floor(-playerZ / SEGMENT_LENGTH));
    const start = Math.max(0, current - 2);
    for (let i = 0; i < this.chunks.length; i += 1) {
      const chunk = this.chunks[i];
      chunk.group.clear();
      chunk.peds = [];
      chunk.steam = [];
      chunk.vendorCount = 0;
      this.rebuildChunk(chunk, start + i);
    }
  }

  update(playerZ: number, elapsed: number, dt: number): void {
    const current = Math.max(0, Math.floor(-playerZ / SEGMENT_LENGTH));
    const desiredStart = Math.max(0, current - 2);
    const desiredEnd = desiredStart + this.chunks.length - 1;
    const present = new Set(this.chunks.map((chunk) => chunk.segmentId));

    for (const chunk of this.chunks) {
      if (chunk.segmentId >= desiredStart && chunk.segmentId <= desiredEnd) continue;
      let nextId = desiredEnd;
      while (nextId >= desiredStart && present.has(nextId)) nextId -= 1;
      if (nextId < desiredStart) continue;
      present.delete(chunk.segmentId);
      present.add(nextId);
      this.rebuildChunk(chunk, nextId);
    }

    for (const chunk of this.chunks) {
      if (!chunk.group.visible) continue;
      for (const ped of chunk.peds) this.updatePedestrian(ped, elapsed, dt);
      for (const steam of chunk.steam) {
        const cycle = (elapsed * 0.52 + steam.phase) % 1;
        steam.mesh.visible = cycle < 0.94;
        steam.mesh.position.x = steam.baseX + Math.sin(elapsed * 2.1 + steam.phase * 9) * 0.1 * (0.3 + cycle);
        steam.mesh.position.y = steam.baseY + cycle * 1.5;
        steam.mesh.position.z = steam.baseZ + Math.cos(elapsed * 1.7 + steam.phase * 7) * 0.08;
        const scale = 0.2 + cycle * 0.52;
        steam.mesh.scale.set(scale, scale * 1.15, scale);
      }
    }
  }

  checkPedestrianHits(playerX: number, playerZ: number, halfWidth: number, halfLength: number): PedestrianHit[] {
    const hits: PedestrianHit[] = [];
    for (const chunk of this.chunks) {
      if (!chunk.group.visible) continue;
      const centerZ = chunk.group.position.z;
      for (const ped of chunk.peds) {
        if (ped.downTimer > 0 || ped.invulnTimer > 0) continue;
        const worldZ = centerZ + ped.z;
        const overlapX = halfWidth + 0.43;
        const overlapZ = halfLength + 0.42;
        if (Math.abs(playerX - ped.x) > overlapX || Math.abs(playerZ - worldZ) > overlapZ) continue;
        ped.downTimer = 3.3;
        ped.invulnTimer = 5.1;
        ped.fallDir = playerX <= ped.x ? 1 : -1;
        hits.push({ id: ped.id, kind: ped.kind, label: ped.label, x: ped.x, z: worldZ });
      }
    }
    return hits;
  }

  getActivePedestrianCount(): number {
    return this.chunks.reduce((total, chunk) => total + (chunk.group.visible ? chunk.peds.length : 0), 0);
  }

  getActiveVendorCount(): number {
    return this.chunks.reduce((total, chunk) => total + (chunk.group.visible ? chunk.vendorCount : 0), 0);
  }

  private rebuildChunk(chunk: LifeChunk, segmentId: number): void {
    chunk.group.clear();
    chunk.segmentId = segmentId;
    chunk.peds = [];
    chunk.steam = [];
    chunk.vendorCount = 0;
    chunk.group.visible = true;
    chunk.group.position.set(0, 0, -(segmentId + 0.5) * SEGMENT_LENGTH);

    const rand = seededRandom(segmentId * 6151 + 97);
    if (isJunctionSegment(segmentId)) {
      this.buildJunctionLife(chunk, segmentId, rand);
    } else {
      this.buildStreetLife(chunk, segmentId, rand);
    }
  }

  private buildStreetLife(chunk: LifeChunk, segmentId: number, rand: () => number): void {
    const parent = chunk.group;
    const customerSide = segmentId % 2 === 0 ? 1 : -1;
    let customerZ = 0;

    for (const side of [-1, 1] as const) {
      const stallZ = side > 0 ? -10 + rand() * 17 : 4 + rand() * 12;
      const style = STALL_STYLES[(segmentId * 3 + (side > 0 ? 1 : 4)) % STALL_STYLES.length];
      this.addStall(chunk, style, side * 8.85, stallZ, -side * Math.PI / 2, side > 0 ? -0.115 : 0.115);
      if (side === customerSide) customerZ = stallZ;

      const binX = side * 8.78;
      const binZ = side > 0 ? 15.8 : -16.2;
      this.addBin(parent, binX, binZ, side > 0 ? '#2d7451' : '#2c6690');
      this.addPowerBox(parent, side * 12.05, side > 0 ? -15.7 : 15.9, side);
      this.addPlant(parent, side * 11.85, side > 0 ? 6.7 : -5.4, segmentId + side);

      const bikeZ = side > 0 ? 11.4 : -11.2;
      this.addBike(parent, side * 10.72, bikeZ, 0.05 * side, CANOPIES[(segmentId + (side > 0 ? 1 : 4)) % CANOPIES.length]);
      this.addBike(parent, side * 10.15, bikeZ + 1.05, 0.14 * side, CANOPIES[(segmentId + (side > 0 ? 3 : 0)) % CANOPIES.length]);
    }

    this.addParkedScooter(parent, customerSide * 9.15, customerSide > 0 ? 13.0 : -13.6, customerSide > 0 ? 0.08 : Math.PI - 0.08, segmentId);

    // A small seated/standing customer at the kerb is close enough to the scooter lane
    // to make the street feel real and to be hit if the rider swerves toward the stall.
    this.addPedestrian(chunk, {
      kind: 'customer',
      label: '排队街坊',
      x: customerSide * 6.12,
      z: customerZ + 0.55,
      facing: customerSide > 0 ? Math.PI / 2 : -Math.PI / 2,
      shirt: SHIRTS[(segmentId + 2) % SHIRTS.length],
      pants: PANTS[segmentId % PANTS.length],
    });

    const crossDir = segmentId % 2 === 0 ? 1 : -1;
    this.addPedestrian(chunk, {
      kind: 'crosser',
      label: '横穿马路街坊',
      x: crossDir > 0 ? -6.25 : 6.25,
      z: -12.5 + rand() * 9.0,
      vx: crossDir * (1.05 + rand() * 0.6),
      minX: -6.75,
      maxX: 6.75,
      facing: crossDir > 0 ? Math.PI / 2 : -Math.PI / 2,
      shirt: SHIRTS[(segmentId * 2 + 4) % SHIRTS.length],
      pants: PANTS[(segmentId + 1) % PANTS.length],
    });

    const edgeSide = customerSide === 1 ? -1 : 1;
    const edgeDir = segmentId % 3 === 0 ? 1 : -1;
    this.addPedestrian(chunk, {
      kind: 'edge',
      label: LABELS[(segmentId + 1) % LABELS.length],
      x: edgeSide * (6.0 + rand() * 0.35),
      z: -13 + rand() * 20,
      vz: edgeDir * (0.72 + rand() * 0.44),
      minZ: -17.5,
      maxZ: 17.5,
      facing: edgeDir > 0 ? 0 : Math.PI,
      shirt: SHIRTS[(segmentId + 5) % SHIRTS.length],
      pants: PANTS[(segmentId + 3) % PANTS.length],
    });

    const sidewalkDir = segmentId % 2 === 0 ? -1 : 1;
    this.addPedestrian(chunk, {
      kind: 'sidewalk',
      label: LABELS[(segmentId + 4) % LABELS.length],
      x: customerSide * (10.25 + rand() * 0.85),
      z: -14 + rand() * 24,
      vz: sidewalkDir * (0.68 + rand() * 0.34),
      minZ: -18,
      maxZ: 18,
      facing: sidewalkDir > 0 ? 0 : Math.PI,
      shirt: SHIRTS[(segmentId + 6) % SHIRTS.length],
      pants: PANTS[(segmentId + 2) % PANTS.length],
    });
  }

  private buildJunctionLife(chunk: LifeChunk, segmentId: number, rand: () => number): void {
    const parent = chunk.group;
    const junction = this.world.getJunctionInfo(segmentId);
    if (!junction) return;

    for (const xSide of [-1, 1] as const) {
      const zSide = ((segmentId + (xSide > 0 ? 1 : 0)) % 2 === 0 ? 1 : -1) as -1 | 1;
      const stallX = xSide * (21.5 + rand() * 2.2);
      const stallZ = zSide * 8.55;
      const style = STALL_STYLES[(segmentId * 2 + (xSide > 0 ? 2 : 5)) % STALL_STYLES.length];
      this.addStall(chunk, style, stallX, stallZ, zSide > 0 ? Math.PI : 0, zSide > 0 ? 0.12 : -0.12);

      const walkDir = (segmentId + (xSide > 0 ? 1 : 0)) % 2 === 0 ? 1 : -1;
      this.addPedestrian(chunk, {
        kind: 'alley',
        label: '巷口街坊',
        x: xSide * (23 + rand() * 5),
        z: -zSide * 5.55,
        vx: walkDir * (0.66 + rand() * 0.36),
        minX: xSide > 0 ? 14.5 : -35.0,
        maxX: xSide > 0 ? 35.0 : -14.5,
        facing: walkDir > 0 ? Math.PI / 2 : -Math.PI / 2,
        shirt: SHIRTS[(segmentId + (xSide > 0 ? 1 : 5)) % SHIRTS.length],
        pants: PANTS[(segmentId + (xSide > 0 ? 2 : 0)) % PANTS.length],
      });

      this.addPedestrian(chunk, {
        kind: 'alley',
        label: '等开档街坊',
        x: stallX - xSide * 0.7,
        z: zSide * 6.05,
        facing: zSide > 0 ? Math.PI : 0,
        shirt: SHIRTS[(segmentId + (xSide > 0 ? 4 : 7)) % SHIRTS.length],
        pants: PANTS[(segmentId + (xSide > 0 ? 0 : 3)) % PANTS.length],
      });
    }

    // Overhead power lines, drying laundry and red lanterns give the side lanes a lived-in feel.
    this.addLaundryLine(parent, -29.5, ['#c8403c', '#f1d9a5', '#316f83', '#d79a32']);
    this.addLaundryLine(parent, 31.0, ['#e5dbc2', '#b93d38', '#427b58', '#6c5a8e']);
    this.addWireBundle(parent, -21.5);
    this.addWireBundle(parent, 24.5);

    for (const xSide of [-1, 1] as const) {
      for (const zSide of [-1, 1] as const) {
        this.addLantern(parent, xSide * 15.9, zSide * 7.0);
      }
      this.addBin(parent, xSide * 14.5, ((segmentId + (xSide > 0 ? 1 : 0)) % 2 === 0 ? 1 : -1) * 8.7, xSide > 0 ? '#2d7451' : '#2c6690');
      this.addBike(parent, xSide * 29.5, ((segmentId + (xSide > 0 ? 1 : 0)) % 2 === 0 ? 1 : -1) * 7.95, Math.PI / 2, CANOPIES[(segmentId + (xSide > 0 ? 1 : 4)) % CANOPIES.length]);
    }

    this.addJunctionNameSign(parent, junction);
  }

  private addJunctionNameSign(parent: THREE.Group, junction: JunctionInfo): void {
    const label = junction.name.length > 6 ? junction.name.slice(0, 6) : junction.name;
    const signMat = this.banner(label, '#7f2b25', '#ffe7ad');
    const sign = new THREE.Mesh(this.plane, signMat);
    sign.position.set(0, 4.85, 6.80);
    sign.scale.set(5.2, 0.9, 1);
    parent.add(sign);
    const back = new THREE.Mesh(this.plane, signMat);
    back.position.set(0, 4.85, 6.76);
    back.rotation.y = Math.PI;
    back.scale.set(5.2, 0.9, 1);
    parent.add(back);
  }

  private addStall(
    chunk: LifeChunk,
    style: StallStyle,
    x: number,
    z: number,
    rotationY: number,
    canopyTilt: number,
  ): void {
    const parent = chunk.group;
    const root = new THREE.Group();
    root.position.set(x, 0.1, z);
    root.rotation.y = rotationY;
    parent.add(root);

    this.addBox(root, 2.72, 1.05, 1.06, this.color(style.counter), 0, 0.84, 0);
    this.addBox(root, 2.98, 0.13, 1.28, this.color('#e6d4aa', 0.72), 0, 1.42, 0);
    this.addBox(root, 2.35, 0.56, 0.08, this.color('#b6372d', 0.76), 0, 0.78, 0.57);
    this.addBox(root, 1.38, 0.1, 1.15, this.color('#f7e8c3', 0.66), 0, 1.52, 0.02);

    for (const wx of [-0.92, 0.92]) {
      const wheel = new THREE.Mesh(this.unitCylinder, this.color('#242a27', 0.95));
      wheel.position.set(wx, 0.34, 0.28);
      wheel.rotation.x = Math.PI / 2;
      wheel.scale.set(0.68, 0.1, 0.68);
      wheel.castShadow = true;
      root.add(wheel);
    }

    const poleMat = this.color('#4c514b', 0.55, 0.45);
    for (const px of [-1.35, 1.35]) {
      for (const pz of [-0.56, 0.56]) {
        this.addCylinder(root, 0.035, 1.35, poleMat, px, 2.05, pz);
      }
    }

    const canopy = this.addBox(root, 3.25, 0.11, 1.75, this.color(style.canopy, 0.85), 0, 2.74, 0);
    canopy.rotation.x = canopyTilt;
    this.addBox(root, 3.28, 0.38, 0.07, this.color(style.canopy, 0.82), 0, 2.5, 0.89);
    this.addBox(root, 3.26, 0.07, 0.08, this.color('#f4e2a3', 0.75), 0, 2.42, 0.9);

    const sign = new THREE.Mesh(this.plane, this.banner(style.label, style.canopy, '#fff7db'));
    sign.position.set(0, 2.4, 0.97);
    sign.scale.set(2.72, 0.54, 1);
    root.add(sign);

    // Pots, trays, fruit crates and bar stools turn each stall into a recognizable shop.
    const potMat = this.color('#303834', 0.5, 0.35);
    for (const px of [-0.68, 0.45]) {
      this.addCylinder(root, 0.34, 0.25, potMat, px, 1.68, 0.05);
      this.addCylinder(root, 0.27, 0.08, this.color(style.food, 0.72), px, 1.83, 0.05);
      for (let i = 0; i < 3; i += 1) {
        const steam = new THREE.Mesh(this.unitSphere, this.steamMaterial);
        steam.position.set(px, 1.98, 0.05);
        steam.scale.set(0.24, 0.28, 0.24);
        root.add(steam);
        chunk.steam.push({
          mesh: steam,
          baseX: px,
          baseY: 1.96 + i * 0.08,
          baseZ: 0.05,
          phase: (chunk.vendorCount * 0.27 + i * 0.31 + Math.abs(px) * 0.2) % 1,
        });
      }
    }

    this.addBox(root, 0.62, 0.43, 0.78, this.color('#cfa75f', 0.92), -1.88, 0.25, 0.22);
    this.addBox(root, 0.57, 0.4, 0.72, this.color('#d6b571', 0.92), 1.88, 0.23, 0.18);
    for (let i = 0; i < 3; i += 1) {
      const fruit = new THREE.Mesh(this.unitIco, this.color(style.food, 0.86));
      fruit.position.set(-2.06 + i * 0.18, 0.54, 0.18 + (i % 2) * 0.18);
      fruit.scale.set(0.26, 0.24, 0.26);
      fruit.castShadow = true;
      root.add(fruit);
    }
    for (const sx of [-2.0, -1.5]) {
      this.addStool(root, sx, 1.16, 0.3);
    }

    // The stall owner stands behind the counter, facing the street (+Z in stall space).
    const vendorIndex = chunk.vendorCount;
    const vendor = new THREE.Group();
    vendor.position.set(0.3, 0, -0.48);
    vendor.scale.setScalar(1);
    root.add(vendor);
    const vendorShirt = this.color(style.canopy, 0.9);
    const vendorApron = this.color('#f1e6cf', 0.9);
    const vendorSkin = this.color(SKINS[vendorIndex % SKINS.length], 0.88);
    const vendorHair = this.color(HAIRS[vendorIndex % HAIRS.length], 0.94);
    const vendorPants = this.color(PANTS[vendorIndex % PANTS.length], 0.92);
    const vendorShoe = this.color('#f1ebdd', 0.9);
    const vendorCap = this.color(style.canopy, 0.82);
    this.addBox(vendor, 0.2, 0.7, 0.23, vendorPants, -0.15, 0.37, 0);
    this.addBox(vendor, 0.2, 0.7, 0.23, vendorPants, 0.15, 0.37, 0);
    this.addBox(vendor, 0.23, 0.14, 0.35, vendorShoe, -0.15, 0.07, 0.05);
    this.addBox(vendor, 0.23, 0.14, 0.35, vendorShoe, 0.15, 0.07, 0.05);
    this.addBox(vendor, 0.52, 0.64, 0.32, vendorShirt, 0, 1.05, 0);
    this.addBox(vendor, 0.46, 0.52, 0.34, vendorApron, 0, 0.95, 0.01);
    this.addBox(vendor, 0.18, 0.58, 0.19, vendorShirt, -0.34, 1.08, 0.02);
    this.addBox(vendor, 0.18, 0.18, 0.19, vendorSkin, -0.34, 0.73, 0.02);
    const vendorArm = new THREE.Group();
    vendorArm.position.set(0.34, 1.31, 0.03);
    vendorArm.rotation.x = -2.0;
    this.addBox(vendorArm, 0.18, 0.56, 0.19, vendorShirt, 0, -0.24, 0);
    this.addBox(vendorArm, 0.18, 0.18, 0.19, vendorSkin, 0, -0.58, 0);
    vendor.add(vendorArm);
    this.addBox(vendor, 0.41, 0.4, 0.37, vendorSkin, 0, 1.58, 0.01);
    this.addBox(vendor, 0.44, 0.14, 0.4, vendorHair, 0, 1.82, 0);
    this.addCylinder(vendor, 0.31, 0.09, vendorCap, 0, 1.92, 0.02);
    this.addBox(vendor, 0.34, 0.035, 0.2, vendorCap, 0, 1.9, 0.22);

    chunk.vendorCount += 1;
  }

  private addStool(parent: THREE.Object3D, x: number, z: number, scale = 1): void {
    const plastic = this.color('#d94d3f', 0.82);
    this.addBox(parent, 0.42 * scale, 0.07 * scale, 0.42 * scale, plastic, x, 0.54 * scale, z);
    for (const lx of [-0.15, 0.15]) {
      for (const lz of [-0.15, 0.15]) {
        this.addBox(parent, 0.055 * scale, 0.55 * scale, 0.055 * scale, plastic, x + lx * scale, 0.275 * scale, z + lz * scale);
      }
    }
  }

  private addBin(parent: THREE.Object3D, x: number, z: number, color: string): void {
    this.addBox(parent, 0.66, 0.9, 0.66, this.color(color, 0.72), x, 0.55, z);
    this.addBox(parent, 0.75, 0.13, 0.75, this.color('#25352f', 0.6), x, 1.06, z);
    this.addBox(parent, 0.5, 0.18, 0.05, this.color('#e8ddba', 0.74), x, 0.68, z - 0.35);
    this.addCylinder(parent, 0.055, 0.66, this.color('#1e2925', 0.8), x, 1.4, z, 4);
    this.addBox(parent, 0.42, 0.25, 0.42, this.color('#314139', 0.8), x, 1.78, z);
  }

  private addPowerBox(parent: THREE.Object3D, x: number, z: number, side: number): void {
    this.addBox(parent, 0.85, 1.75, 0.55, this.color('#70837f', 0.64, 0.3), x, 1.04, z);
    this.addBox(parent, 0.72, 0.48, 0.05, this.color('#ccb34a', 0.62), x - side * 0.1, 1.24, z - side * 0.3);
    this.addBox(parent, 0.9, 0.14, 0.66, this.color('#34443f', 0.64, 0.3), x, 1.99, z);
    this.addCylinder(parent, 0.045, 2.15, this.color('#3b4642', 0.55, 0.35), x + side * 0.48, 1.15, z, 6);
  }

  private addPlant(parent: THREE.Object3D, x: number, z: number, seed: number): void {
    this.addCylinder(parent, 0.38, 0.46, this.color('#a75d40', 0.92), x, 0.32, z);
    const leaf = new THREE.Mesh(this.unitIco, this.color(seed % 2 === 0 ? '#317b4f' : '#438b52', 0.95));
    leaf.position.set(x, 1.0, z);
    leaf.scale.set(0.95, 1.35, 0.95);
    leaf.castShadow = true;
    parent.add(leaf);
    const leaf2 = new THREE.Mesh(this.unitIco, this.color('#286744', 0.95));
    leaf2.position.set(x + 0.22, 1.25, z - 0.1);
    leaf2.scale.set(0.62, 0.8, 0.62);
    parent.add(leaf2);
  }

  private addBike(parent: THREE.Object3D, x: number, z: number, rotationY: number, color: string): void {
    const bike = new THREE.Group();
    bike.position.set(x, 0.23, z);
    bike.rotation.y = rotationY;
    parent.add(bike);

    const frameMat = this.color(color, 0.5, 0.25);
    const dark = this.color('#202725', 0.85);
    for (const wz of [-0.52, 0.52]) {
      const wheel = new THREE.Mesh(this.bikeWheel, dark);
      wheel.position.set(0, 0.34, wz);
      wheel.rotation.y = Math.PI / 2;
      wheel.castShadow = true;
      bike.add(wheel);
    }
    this.addBox(bike, 0.07, 0.07, 0.98, frameMat, 0, 0.62, 0);
    const diagonal = this.addBox(bike, 0.065, 0.065, 0.86, frameMat, 0, 0.72, -0.08);
    diagonal.rotation.x = -0.42;
    this.addBox(bike, 0.06, 0.52, 0.06, frameMat, 0, 0.82, -0.28);
    this.addBox(bike, 0.54, 0.055, 0.055, dark, 0, 1.03, 0.38);
    this.addBox(bike, 0.34, 0.09, 0.42, this.color('#c7a45a', 0.82), 0, 0.87, 0.55);
    this.addBox(bike, 0.28, 0.09, 0.42, dark, 0, 1.06, -0.28);
    this.addBox(bike, 0.28, 0.32, 0.38, frameMat, 0, 0.91, 0.58);
  }

  private addParkedScooter(parent: THREE.Object3D, x: number, z: number, rotationY: number, seed: number): void {
    const scooter = new THREE.Group();
    scooter.position.set(x, 0.15, z);
    scooter.rotation.y = rotationY;
    parent.add(scooter);
    const bodyColor = CANOPIES[seed % CANOPIES.length];
    const dark = this.color('#202624', 0.92);
    for (const wz of [-0.56, 0.56]) {
      const wheel = new THREE.Mesh(this.bikeWheel, dark);
      wheel.position.set(0, 0.33, wz);
      wheel.rotation.y = Math.PI / 2;
      wheel.scale.set(0.86, 0.86, 0.86);
      scooter.add(wheel);
    }
    this.addBox(scooter, 0.48, 0.28, 1.28, this.color(bodyColor, 0.48, 0.25), 0, 0.68, 0);
    this.addBox(scooter, 0.4, 0.13, 0.62, dark, 0, 0.95, -0.2);
    this.addBox(scooter, 0.1, 0.82, 0.1, this.color('#9aa5a0', 0.35, 0.62), 0, 1.05, 0.46);
    this.addBox(scooter, 0.58, 0.07, 0.08, dark, 0, 1.47, 0.46);
    this.addBox(scooter, 0.54, 0.55, 0.54, this.color('#e1b839', 0.7), 0, 1.25, -0.68);
  }

  private addLaundryLine(parent: THREE.Object3D, x: number, colors: string[]): void {
    const lineMat = this.color('#222b29', 0.75, 0.25);
    this.addBox(parent, 0.045, 0.045, 13.5, lineMat, x, 5.85, 0);
    colors.forEach((color, index) => {
      const z = -4.8 + index * 2.75;
      this.addBox(parent, 0.055, 1.2 + (index % 2) * 0.35, 1.15, this.color(color, 0.94), x, 5.18, z);
      this.addBox(parent, 0.065, 0.06, 1.32, this.color('#d7c69d', 0.85), x, 5.82, z);
    });
  }

  private addWireBundle(parent: THREE.Object3D, x: number): void {
    const wire = this.color('#252c2b', 0.7, 0.28);
    for (let i = 0; i < 3; i += 1) {
      this.addBox(parent, 0.035, 0.035, 14.2 - i * 0.35, wire, x + i * 0.11, 6.65 - i * 0.09, 0);
    }
    this.addBox(parent, 3.6, 0.035, 0.035, wire, x + 1.6, 6.55, -2.8);
  }

  private addLantern(parent: THREE.Object3D, x: number, z: number): void {
    const lantern = new THREE.Mesh(this.unitSphere, this.color('#e83d30', 0.45, 0.02, '#b7241d', 1.1));
    lantern.position.set(x, 5.36, z);
    lantern.scale.set(0.55, 0.68, 0.55);
    parent.add(lantern);
    this.addCylinder(parent, 0.025, 0.65, this.color('#302a23', 0.7), x, 6.04, z, 5);
    this.addBox(parent, 0.08, 0.28, 0.08, this.color('#f2be3b', 0.58), x, 4.91, z);
  }

  private addPedestrian(chunk: LifeChunk, spec: PedestrianSpec): void {
    const root = new THREE.Group();
    const body = new THREE.Group();
    root.add(body);
    chunk.group.add(root);
    const id = this.nextPedId;
    this.nextPedId += 1;
    const index = id;

    const shirt = this.color(spec.shirt, 0.9);
    const pants = this.color(spec.pants, 0.92);
    const skin = this.color(SKINS[index % SKINS.length], 0.88);
    const hair = this.color(HAIRS[index % HAIRS.length], 0.94);

    this.addBox(body, 0.52, 0.66, 0.32, shirt, 0, 1.18, 0);
    this.addBox(body, 0.41, 0.4, 0.37, skin, 0, 1.72, 0);
    this.addBox(body, 0.44, 0.14, 0.4, hair, 0, 1.97, -0.01);
    if (index % 5 === 0) {
      this.addCylinder(body, 0.31, 0.09, this.color('#d6b252', 0.82), 0, 2.08, 0, 10);
      this.addCylinder(body, 0.22, 0.17, this.color('#c59a3d', 0.82), 0, 2.18, 0, 10);
    }

    const legL = new THREE.Group();
    const legR = new THREE.Group();
    legL.position.set(-0.16, 0.84, 0);
    legR.position.set(0.16, 0.84, 0);
    this.addBox(legL, 0.2, 0.73, 0.23, pants, 0, -0.37, 0);
    this.addBox(legR, 0.2, 0.73, 0.23, pants, 0, -0.37, 0);
    this.addBox(legL, 0.23, 0.15, 0.36, this.color('#f1ebdd', 0.9), 0, -0.77, -0.07);
    this.addBox(legR, 0.23, 0.15, 0.36, this.color('#f1ebdd', 0.9), 0, -0.77, -0.07);
    body.add(legL, legR);

    const armL = new THREE.Group();
    const armR = new THREE.Group();
    armL.position.set(-0.34, 1.42, 0);
    armR.position.set(0.34, 1.42, 0);
    this.addBox(armL, 0.18, 0.64, 0.19, shirt, 0, -0.25, 0);
    this.addBox(armR, 0.18, 0.64, 0.19, shirt, 0, -0.25, 0);
    this.addBox(armL, 0.18, 0.18, 0.19, skin, 0, -0.61, 0);
    this.addBox(armR, 0.18, 0.18, 0.19, skin, 0, -0.61, 0);
    body.add(armL, armR);

    if (spec.kind === 'edge' || spec.kind === 'sidewalk') {
      this.addBox(body, 0.32, 0.38, 0.18, this.color('#d69b3c', 0.9), 0.43, 0.7, 0.03);
      this.addBox(body, 0.05, 0.34, 0.05, this.color('#d69b3c', 0.9), 0.33, 0.98, -0.02);
    }
    if (spec.kind === 'customer') {
      this.addBox(body, 0.18, 0.28, 0.045, this.color('#18292e', 0.35), 0, 1.39, 0.26);
    }

    root.position.set(spec.x, 0, spec.z);
    root.rotation.y = spec.facing ?? 0;
    const scale = 0.92 + ((index * 17) % 10) * 0.012;
    root.scale.setScalar(scale);

    const ped: Pedestrian = {
      id,
      kind: spec.kind,
      label: spec.label,
      root,
      body,
      legL,
      legR,
      armL,
      armR,
      x: spec.x,
      z: spec.z,
      vx: spec.vx ?? 0,
      vz: spec.vz ?? 0,
      minX: spec.minX ?? -6.8,
      maxX: spec.maxX ?? 6.8,
      minZ: spec.minZ ?? -18,
      maxZ: spec.maxZ ?? 18,
      facing: spec.facing ?? 0,
      speed: Math.hypot(spec.vx ?? 0, spec.vz ?? 0),
      phase: (index * 1.79) % (Math.PI * 2),
      downTimer: 0,
      invulnTimer: 0,
      fallDir: 1,
    };
    chunk.peds.push(ped);
  }

  private updatePedestrian(ped: Pedestrian, elapsed: number, dt: number): void {
    const moving = Math.abs(ped.vx) + Math.abs(ped.vz) > 0.05;
    const invulnerable = ped.invulnTimer > 0;
    if (ped.invulnTimer > 0) ped.invulnTimer = Math.max(0, ped.invulnTimer - dt);

    if (ped.downTimer > 0) {
      ped.downTimer = Math.max(0, ped.downTimer - dt);
      ped.body.rotation.z = THREE.MathUtils.lerp(ped.body.rotation.z, ped.fallDir * 1.38, 1 - Math.exp(-dt * 12));
      ped.body.rotation.x = THREE.MathUtils.lerp(ped.body.rotation.x, 0.08, 1 - Math.exp(-dt * 8));
      ped.root.position.set(ped.x, THREE.MathUtils.lerp(ped.root.position.y, 0.08, 1 - Math.exp(-dt * 10)), ped.z);
      ped.armL.rotation.x = -0.55;
      ped.armR.rotation.x = 0.42;
      ped.legL.rotation.x = 0.28;
      ped.legR.rotation.x = -0.2;
      if (ped.downTimer === 0) {
        ped.body.rotation.z = 0;
        ped.body.rotation.x = 0;
      }
      return;
    }

    if (ped.kind === 'crosser' || ped.kind === 'alley') {
      ped.x += ped.vx * dt;
      if (ped.x > ped.maxX) {
        ped.x = ped.maxX;
        ped.vx = -Math.abs(ped.vx);
      } else if (ped.x < ped.minX) {
        ped.x = ped.minX;
        ped.vx = Math.abs(ped.vx);
      }
      ped.root.rotation.y = ped.vx >= 0 ? Math.PI / 2 : -Math.PI / 2;
    } else if (ped.kind === 'edge' || ped.kind === 'sidewalk') {
      ped.z += ped.vz * dt;
      if (ped.z > ped.maxZ) {
        ped.z = ped.maxZ;
        ped.vz = -Math.abs(ped.vz);
      } else if (ped.z < ped.minZ) {
        ped.z = ped.minZ;
        ped.vz = Math.abs(ped.vz);
      }
      ped.root.rotation.y = ped.vz >= 0 ? 0 : Math.PI;
    } else {
      ped.root.rotation.y = ped.facing;
    }

    ped.phase += dt * (moving ? 5.4 + ped.speed * 1.7 : 0);
    const swing = moving ? Math.sin(ped.phase) * 0.62 : Math.sin(elapsed * 1.6 + ped.id) * 0.06;
    ped.legL.rotation.x = swing;
    ped.legR.rotation.x = -swing;
    ped.armL.rotation.x = -swing * 0.72;
    ped.armR.rotation.x = swing * 0.72;
    ped.body.rotation.x = moving ? 0.045 : 0;
    ped.body.rotation.z = THREE.MathUtils.lerp(ped.body.rotation.z, Math.sin(ped.phase * 0.5) * (moving ? 0.035 : 0), 1 - Math.exp(-dt * 6));
    const bob = moving ? Math.abs(Math.sin(ped.phase)) * 0.045 : Math.sin(elapsed * 1.8 + ped.id * 0.7) * 0.012;
    ped.root.position.set(ped.x, bob, ped.z);
    ped.root.visible = !invulnerable || Math.floor(elapsed * 14 + ped.id) % 2 === 0 || ped.downTimer > 0;
  }

  private addBox(
    parent: THREE.Object3D,
    w: number,
    h: number,
    d: number,
    material: THREE.Material,
    x: number,
    y: number,
    z: number,
  ): THREE.Mesh {
    const mesh = new THREE.Mesh(this.unitBox, material);
    mesh.position.set(x, y, z);
    mesh.scale.set(w, h, d);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    parent.add(mesh);
    return mesh;
  }

  private addCylinder(
    parent: THREE.Object3D,
    radius: number,
    height: number,
    material: THREE.Material,
    x: number,
    y: number,
    z: number,
    segments = 10,
  ): THREE.Mesh {
    const geometry = segments === 10 ? this.unitCylinder : new THREE.CylinderGeometry(0.5, 0.5, 1, segments);
    const mesh = new THREE.Mesh(geometry, material);
    mesh.position.set(x, y, z);
    mesh.scale.set(radius * 2, height, radius * 2);
    mesh.castShadow = true;
    parent.add(mesh);
    return mesh;
  }

  private color(color: string, roughness = 0.84, metalness = 0.03, emissive = '#000000', intensity = 0): THREE.MeshStandardMaterial {
    const key = `${color}-${roughness}-${metalness}-${emissive}-${intensity}`;
    const cached = this.materials.get(key);
    if (cached) return cached;
    const material = new THREE.MeshStandardMaterial({ color, roughness, metalness, emissive, emissiveIntensity: intensity });
    this.materials.set(key, material);
    return material;
  }

  private banner(text: string, background: string, foreground: string): THREE.Material {
    const key = `${text}-${background}-${foreground}`;
    const cached = this.banners.get(key);
    if (cached) return cached;
    const material = getBannerMaterial(text, background, foreground);
    this.banners.set(key, material);
    return material;
  }
}