import * as THREE from 'three';
import {
  getBannerMaterial,
  getBillboardMaterial,
  getCrosswalkTexture,
  getFacadeMaterial,
  getGantryMaterial,
  getPadTexture,
  getRoadTexture,
  getSidewalkTexture,
  getVerticalSignMaterial,
} from './textures';
import { ZONE_SUBTITLES, ZONES, clamp, seededRandom } from './types';

export const ROAD_HALF_WIDTH = 8;
export const LANE_CENTERS = [-5.75, -2.05, 2.05, 5.75] as const;
export const SEGMENT_LENGTH = 40;
const ZONE_SEGMENTS = 10;
const CHUNK_COUNT = 12;
const JUNCTION_INTERVAL = 6;
const ALLEY_MAX_X = 37.2;
const ALLEY_HALF_LENGTH = 7.35;
const CROSS_HALF_LENGTH = 11.5;
const ALLEY_ENTER_X = 6.65;

export interface JunctionInfo {
  segmentId: number;
  name: string;
  centerZ: number;
  alleyMinX: number;
  alleyMaxX: number;
  alleyHalfLength: number;
  crossHalfLength: number;
}

export interface RoadContext {
  minX: number;
  maxX: number;
  alleySide: -1 | 0 | 1;
  junctionCenterZ: number | null;
  inJunction: boolean;
  junctionName: string;
}

export function isJunctionSegment(segmentId: number): boolean {
  return segmentId % JUNCTION_INTERVAL === 1;
}

const JUNCTION_NAMES = ['北京路步行巷', '海珠里', '东山口横巷', '花城汇连廊', '琶洲里', '西关大屋巷', '沙面横街', '广州塔艺廊'];

export interface ChargePadInfo {
  id: string;
  x: number;
  z: number;
  consumed: boolean;
}

interface Chunk {
  group: THREE.Group;
  decoration: THREE.Group;
  segmentId: number;
  pad: Omit<ChargePadInfo, 'consumed'> | null;
  padBeam: THREE.Mesh | null;
}

interface ZoneLook {
  base: string[];
  accent: string[];
  styles: Array<'qilou' | 'modern' | 'market' | 'mall'>;
  signs: string[];
  minHeight: number;
  maxHeight: number;
}

const ZONE_LOOKS: ZoneLook[] = [
  {
    base: ['#d8bd91', '#c88f72', '#e3cfaa', '#b96c55'],
    accent: ['#b63326', '#1f7453', '#d69a25', '#284d73'],
    styles: ['qilou', 'market', 'qilou', 'mall'],
    signs: ['陈添记鱼皮', '银记肠粉', '王老吉', '新华书店', '莲香楼', '北京路百货'],
    minHeight: 12,
    maxHeight: 19,
  },
  {
    base: ['#d8c7a8', '#a9b5a3', '#d6aa79', '#c2b8a7'],
    accent: ['#bd392d', '#23735b', '#e1a126', '#38638b'],
    styles: ['market', 'mall', 'qilou', 'modern'],
    signs: ['一德路海味', '海珠广场', '广州宾馆', '解放鞋城', '海珠桥', '万菱广场'],
    minHeight: 14,
    maxHeight: 25,
  },
  {
    base: ['#b85f4c', '#d6b887', '#a8b29a', '#dbcdb4'],
    accent: ['#8c2c25', '#1d6855', '#d39627', '#4a5f8d'],
    styles: ['qilou', 'qilou', 'modern', 'market'],
    signs: ['东山口咖啡', '庙前冰室', '逵园艺术馆', '红砖洋楼', '东山百货', '春园'],
    minHeight: 10,
    maxHeight: 18,
  },
  {
    base: ['#274b61', '#4e7f91', '#8c9da5', '#345f74'],
    accent: ['#e7bd53', '#49b8c4', '#f17e55', '#8789e8'],
    styles: ['modern', 'mall', 'modern', 'modern'],
    signs: ['广州IFC', '周大福金融中心', '花城汇', '珠江新城', '天环广场', '高德置地'],
    minHeight: 25,
    maxHeight: 43,
  },
  {
    base: ['#4a7385', '#708f98', '#c4b18b', '#3e6076'],
    accent: ['#f0b83e', '#29a486', '#ed7653', '#7582e4'],
    styles: ['mall', 'modern', 'mall', 'modern'],
    signs: ['广交会展馆', '琶洲会展', '会展东路', '保利世贸', '琶洲天地', '香格里拉'],
    minHeight: 17,
    maxHeight: 31,
  },
  {
    base: ['#d6b581', '#c57e63', '#d6c6a2', '#ad6857'],
    accent: ['#a92623', '#146849', '#dd941e', '#2a4f7a'],
    styles: ['qilou', 'market', 'qilou', 'market'],
    signs: ['陶陶居', '莲香楼', '广州酒家', '皇上皇', '平安大戏院', '上下九'],
    minHeight: 11,
    maxHeight: 18,
  },
  {
    base: ['#dfd5bd', '#d7b486', '#b8c6ae', '#c6a9a2'],
    accent: ['#a83e35', '#286d55', '#ddad3c', '#546b91'],
    styles: ['qilou', 'mall', 'qilou', 'modern'],
    signs: ['沙面岛', '白天鹅宾馆', '沙面大街', '露德圣母堂', '侨美食家', '欧陆风情'],
    minHeight: 10,
    maxHeight: 20,
  },
  {
    base: ['#37687d', '#4b7f8f', '#758f99', '#31566e'],
    accent: ['#f8b94d', '#f05d70', '#52c9c5', '#ff8656'],
    styles: ['modern', 'mall', 'modern', 'modern'],
    signs: ['广州塔', '海心沙', '珠江夜游', '琶醍', '小蛮腰', '阅江西路'],
    minHeight: 23,
    maxHeight: 38,
  },
];

const SHOP_COLORS = ['#b92722', '#16694a', '#d18b18', '#21547f', '#722d65', '#131c17'];

export class GuangzhouWorld {
  readonly group = new THREE.Group();
  readonly chunks: Chunk[] = [];
  readonly consumedPads = new Set<string>();

  private readonly sky: THREE.Mesh;
  private readonly backdrop: THREE.Group;
  private readonly unitBox = new THREE.BoxGeometry(1, 1, 1);
  private readonly unitPlane = new THREE.PlaneGeometry(1, 1);
  private readonly unitCylinder = new THREE.CylinderGeometry(0.5, 0.5, 1, 10);
  private readonly unitCone = new THREE.ConeGeometry(0.5, 1, 8);
  private readonly unitIco = new THREE.IcosahedronGeometry(0.5, 1);
  private readonly materialCache = new Map<string, THREE.MeshStandardMaterial>();
  private readonly roadMaterial: THREE.MeshStandardMaterial;
  private readonly sidewalkMaterial: THREE.MeshStandardMaterial;
  private readonly padMaterial: THREE.MeshBasicMaterial;
  private elapsed = 0;

  constructor(scene: THREE.Scene) {
    const roadTexture = getRoadTexture();
    roadTexture.repeat.set(1, 1);
    this.roadMaterial = new THREE.MeshStandardMaterial({
      map: roadTexture,
      color: '#ffffff',
      roughness: 0.93,
      metalness: 0.02,
    });
    const sidewalkTexture = getSidewalkTexture();
    sidewalkTexture.repeat.set(1, 4);
    this.sidewalkMaterial = new THREE.MeshStandardMaterial({
      map: sidewalkTexture,
      color: '#fff7e6',
      roughness: 0.95,
    });
    this.padMaterial = new THREE.MeshBasicMaterial({
      map: getPadTexture(),
      transparent: true,
      opacity: 0.92,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      side: THREE.DoubleSide,
    });

    this.sky = this.createSky();
    scene.add(this.sky);

    this.backdrop = this.createBackdrop();
    this.group.add(this.backdrop);
    scene.add(this.group);

    for (let i = 0; i < CHUNK_COUNT; i += 1) {
      const group = new THREE.Group();
      const decoration = new THREE.Group();
      group.add(decoration);
      this.group.add(group);
      const chunk: Chunk = { group, decoration, segmentId: -1, pad: null, padBeam: null };
      this.chunks.push(chunk);
      this.rebuildChunk(chunk, i);
    }
  }

  reset(): void {
    this.consumedPads.clear();
    for (let i = 0; i < this.chunks.length; i += 1) this.rebuildChunk(this.chunks[i], i);
    this.update(0, 0);
  }

  update(playerZ: number, elapsed: number): void {
    this.elapsed = elapsed;
    const currentSegment = Math.max(0, Math.floor(-playerZ / SEGMENT_LENGTH));
    const desiredStart = Math.max(0, currentSegment - 2);
    const desiredEnd = desiredStart + CHUNK_COUNT - 1;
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
      if (chunk.padBeam) {
        const pulse = 0.92 + Math.sin(elapsed * 4 + chunk.segmentId) * 0.08;
        chunk.padBeam.scale.y = pulse;
        chunk.padBeam.rotation.y = elapsed * 0.8;
      }
    }

    this.sky.position.set(0, 0, playerZ);
    this.backdrop.position.z = playerZ - 104;
    const towerGlow = this.backdrop.userData.towerGlow as THREE.Mesh[] | undefined;
    if (towerGlow) {
      towerGlow.forEach((mesh, index) => {
        const material = mesh.material as THREE.MeshBasicMaterial;
        material.opacity = 0.68 + Math.sin(elapsed * 1.8 + index * 1.3) * 0.22;
      });
    }
  }

  zoneForZ(z: number): number {
    const segmentId = Math.max(0, Math.floor(-z / SEGMENT_LENGTH));
    return Math.floor(segmentId / ZONE_SEGMENTS) % ZONES.length;
  }

  getJunctionInfo(segmentId: number): JunctionInfo | null {
    if (!isJunctionSegment(segmentId)) return null;
    const zoneIndex = Math.floor(segmentId / ZONE_SEGMENTS) % ZONES.length;
    return {
      segmentId,
      name: JUNCTION_NAMES[zoneIndex],
      centerZ: -(segmentId + 0.5) * SEGMENT_LENGTH,
      alleyMinX: 13,
      alleyMaxX: ALLEY_MAX_X,
      alleyHalfLength: ALLEY_HALF_LENGTH,
      crossHalfLength: CROSS_HALF_LENGTH,
    };
  }

  getJunctionAt(z: number): JunctionInfo | null {
    const segmentId = Math.max(0, Math.floor(-z / SEGMENT_LENGTH));
    const info = this.getJunctionInfo(segmentId);
    if (!info) return null;
    return Math.abs(z - info.centerZ) <= info.crossHalfLength + 3 ? info : null;
  }

  getRoadContext(z: number, x: number): RoadContext {
    const junction = this.getJunctionAt(z);
    if (junction) {
      const dz = Math.abs(z - junction.centerZ);
      if (dz <= junction.crossHalfLength) {
        // A small tolerance beyond the main-road kerb lets riders lean into an alley smoothly.
        const alleySide: -1 | 0 | 1 = dz <= junction.alleyHalfLength && Math.abs(x) > ALLEY_ENTER_X ? (x < 0 ? -1 : 1) : 0;
        return {
          minX: -junction.alleyMaxX,
          maxX: junction.alleyMaxX,
          alleySide,
          junctionCenterZ: junction.centerZ,
          inJunction: true,
          junctionName: junction.name,
        };
      }
    }
    return {
      minX: -6.9,
      maxX: 6.9,
      alleySide: 0,
      junctionCenterZ: null,
      inJunction: false,
      junctionName: '',
    };
  }

  getActivePads(): ChargePadInfo[] {
    const list: ChargePadInfo[] = [];
    for (const chunk of this.chunks) {
      if (!chunk.pad) continue;
      list.push({ ...chunk.pad, consumed: this.consumedPads.has(chunk.pad.id) });
    }
    return list;
  }

  getNextPad(playerZ: number): ChargePadInfo | null {
    let best: ChargePadInfo | null = null;
    let bestDistance = Infinity;
    for (const pad of this.getActivePads()) {
      if (pad.consumed) continue;
      const distance = playerZ - pad.z;
      if (distance < -3 || distance > 350) continue;
      if (distance < bestDistance) {
        best = pad;
        bestDistance = distance;
      }
    }
    return best;
  }

  getPadAt(playerZ: number, playerX: number): ChargePadInfo | null {
    for (const pad of this.getActivePads()) {
      if (pad.consumed) continue;
      if (Math.abs(pad.z - playerZ) < 2.7 && Math.abs(pad.x - playerX) < 2.5) return pad;
    }
    return null;
  }

  consumePad(id: string): void {
    this.consumedPads.add(id);
  }

  private createSky(): THREE.Mesh {
    const geometry = new THREE.SphereGeometry(520, 24, 12);
    const material = new THREE.ShaderMaterial({
      side: THREE.BackSide,
      depthWrite: false,
      fog: false,
      uniforms: {
        topColor: { value: new THREE.Color('#5e96b6') },
        midColor: { value: new THREE.Color('#b8d3d9') },
        bottomColor: { value: new THREE.Color('#f4c393') },
      },
      vertexShader: `varying vec3 vPosition; void main(){ vPosition = position; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
      fragmentShader: `varying vec3 vPosition; uniform vec3 topColor; uniform vec3 midColor; uniform vec3 bottomColor;
        void main(){ float h = normalize(vPosition).y; vec3 col = mix(bottomColor, midColor, smoothstep(-0.04, 0.22, h)); col = mix(col, topColor, smoothstep(0.2, 0.75, h)); gl_FragColor = vec4(col, 1.0); }`,
    });
    const mesh = new THREE.Mesh(geometry, material);
    mesh.renderOrder = -20;
    mesh.frustumCulled = false;
    return mesh;
  }

  private material(color: string, roughness = 0.8, metalness = 0.04, emissive = '#000000', intensity = 0): THREE.MeshStandardMaterial {
    const key = `${color}-${roughness}-${metalness}-${emissive}-${intensity}`;
    const existing = this.materialCache.get(key);
    if (existing) return existing;
    const material = new THREE.MeshStandardMaterial({ color, roughness, metalness, emissive, emissiveIntensity: intensity });
    this.materialCache.set(key, material);
    return material;
  }

  private facade(options: Parameters<typeof getFacadeMaterial>[0]): THREE.MeshStandardMaterial {
    const key = `f-${options.style}-${options.base}-${options.accent}-${options.label}-${options.seed % 13}-${options.floors}`;
    const existing = this.materialCache.get(key);
    if (existing) return existing;
    const material = getFacadeMaterial(options);
    this.materialCache.set(key, material);
    return material;
  }

  private makeBox(material: THREE.Material, w: number, h: number, d: number, x: number, y: number, z: number, parent: THREE.Object3D): THREE.Mesh {
    const mesh = new THREE.Mesh(this.unitBox, material);
    mesh.position.set(x, y, z);
    mesh.scale.set(w, h, d);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    parent.add(mesh);
    return mesh;
  }

  private makeCylinder(material: THREE.Material, radius: number, height: number, x: number, y: number, z: number, parent: THREE.Object3D): THREE.Mesh {
    const mesh = new THREE.Mesh(this.unitCylinder, material);
    mesh.position.set(x, y, z);
    mesh.scale.set(radius * 2, height, radius * 2);
    mesh.castShadow = true;
    parent.add(mesh);
    return mesh;
  }

  private makeSign(material: THREE.Material, w: number, h: number, x: number, y: number, z: number, rotationY: number, parent: THREE.Object3D): THREE.Mesh {
    const mesh = new THREE.Mesh(this.unitPlane, material);
    mesh.position.set(x, y, z);
    mesh.scale.set(w, h, 1);
    mesh.rotation.y = rotationY;
    parent.add(mesh);
    return mesh;
  }

  private rebuildChunk(chunk: Chunk, segmentId: number): void {
    chunk.decoration.clear();
    chunk.segmentId = segmentId;
    chunk.pad = null;
    chunk.padBeam = null;
    chunk.group.position.z = -(segmentId + 0.5) * SEGMENT_LENGTH;

    const deco = chunk.decoration;
    const zoneIndex = Math.floor(segmentId / ZONE_SEGMENTS) % ZONES.length;
    const localSegment = segmentId % ZONE_SEGMENTS;
    const look = ZONE_LOOKS[zoneIndex];
    const rand = seededRandom(segmentId * 7919 + 311);

    // Base ground and the four-lane Beijing Road carriageway.
    this.makeBox(this.material('#7a877b', 0.98), 130, 0.16, SEGMENT_LENGTH + 0.2, 0, -0.16, 0, deco);
    this.makeBox(this.roadMaterial, ROAD_HALF_WIDTH * 2, 0.08, SEGMENT_LENGTH + 0.08, 0, -0.04, 0, deco);
    const junction = this.getJunctionInfo(segmentId);

    if (junction) {
      this.buildJunction(deco, zoneIndex, segmentId, junction, look, rand);
      return;
    }

    this.makeBox(this.sidewalkMaterial, 5.25, 0.22, SEGMENT_LENGTH + 0.08, -10.62, 0.08, 0, deco);
    this.makeBox(this.sidewalkMaterial, 5.25, 0.22, SEGMENT_LENGTH + 0.08, 10.62, 0.08, 0, deco);
    this.makeBox(this.material('#d7cfbb', 0.9), 0.24, 0.3, SEGMENT_LENGTH + 0.08, -8.08, 0.1, 0, deco);
    this.makeBox(this.material('#d7cfbb', 0.9), 0.24, 0.3, SEGMENT_LENGTH + 0.08, 8.08, 0.1, 0, deco);

    if (segmentId % 3 === 0) {
      const crossMaterial = new THREE.MeshBasicMaterial({
        map: getCrosswalkTexture(),
        transparent: true,
        depthWrite: false,
        polygonOffset: true,
        polygonOffsetFactor: -3,
        polygonOffsetUnits: -3,
        side: THREE.DoubleSide,
      });
      const crosswalk = new THREE.Mesh(this.unitPlane, crossMaterial);
      crosswalk.position.set(0, 0.04, -18.85);
      crosswalk.rotation.x = -Math.PI / 2;
      crosswalk.scale.set(15.4, 3.6, 1);
      crosswalk.renderOrder = 2;
      deco.add(crosswalk);
    }

    // Buildings, shop boards and colonnades on both sides. Text-bearing facades are
    // separate FrontSide planes so nothing appears backwards on the opposite wall.
    for (const side of [-1, 1] as const) {
      for (let slot = 0; slot < 2; slot += 1) {
        const z = slot === 0 ? -10 : 10;
        const width = 6.6 + rand() * 1.8;
        const depth = 14.8 + rand() * 2.6;
        const floors = Math.floor(8 + rand() * 7);
        const height = look.minHeight + rand() * (look.maxHeight - look.minHeight);
        const base = look.base[Math.floor(rand() * look.base.length)];
        const accent = look.accent[Math.floor(rand() * look.accent.length)];
        const style = localSegment === 0 ? look.styles[0] : look.styles[Math.floor(rand() * look.styles.length)];
        const label = look.signs[Math.floor(rand() * look.signs.length)];
        const innerX = side * 13.1;
        const centerX = innerX + side * width * 0.5;
        const facadeMat = this.facade({ label, style, base, accent, seed: segmentId * 17 + slot * 13 + (side > 0 ? 5 : 0), floors });
        const frontX = side * 13.1;
        const faceRot = -side * Math.PI / 2;

        // Solid mass plus a single street-facing artwork plane.
        this.makeBox(this.material(base, 0.86, 0.02), width, height, depth, centerX, height * 0.5, z, deco);
        this.makeBox(this.material('#35423d', 0.86), width + 0.35, 0.5, depth + 0.35, centerX, height + 0.18, z, deco);
        this.makeSign(facadeMat, depth, height, frontX - side * 0.04, height * 0.5, z, faceRot, deco);

        const shopMat = getBannerMaterial(label, SHOP_COLORS[Math.floor(rand() * SHOP_COLORS.length)], '#fff7dc');
        this.makeSign(shopMat, 5.6, 1.02, frontX - side * 0.08, 4.05, z, faceRot, deco);

        const awningMat = this.material(accent, 0.8);
        this.makeBox(awningMat, 1.15, 0.16, 6.3, side * 12.55, 3.45, z, deco);
        this.makeBox(this.material('#fff2c7', 0.3, 0, '#ffd788', 0.8), 1.05, 0.09, 5.9, side * 12.55, 3.3, z, deco);

        // Shop windows and door, giving the pavement depth.
        this.makeBox(this.material('#18333b', 0.22, 0.22, '#17323a', 0.35), 0.08, 2.35, 4.7, frontX - side * 0.1, 1.55, z, deco);
        this.makeBox(this.material('#9e5e32', 0.7), 0.1, 2.25, 0.95, frontX - side * 0.1, 1.4, z - 0.8, deco);

        if (style === 'qilou' && localSegment !== 0) {
          const columnMat = this.material('#d7c8a8', 0.9);
          this.makeBox(columnMat, 0.42, 3.25, 0.42, side * 11.85, 1.7, z - 3.1, deco);
          this.makeBox(columnMat, 0.42, 3.25, 0.42, side * 11.85, 1.7, z + 3.1, deco);
          this.makeBox(awningMat, 1.7, 0.25, 7.0, side * 12.22, 3.52, z, deco);
        }

        if (rand() > 0.38) {
          const vsMat = getVerticalSignMaterial(label.slice(0, 6), SHOP_COLORS[Math.floor(rand() * SHOP_COLORS.length)], '#fff4c8');
          this.makeSign(vsMat, 1.15, 3.7, side * 12.86, 7.6 + rand() * 2.2, z + (rand() > 0.5 ? 4.1 : -4.1), faceRot, deco);
        }

        // Rooftop sign and AC silhouettes.
        if (height > 18 && rand() > 0.3) {
          const roofSignMat = getBillboardMaterial(label, 'GUANGZHOU', accent, '#fff8e7');
          this.makeSign(roofSignMat, 4.6, 2.2, centerX, height + 1.6, z + depth * 0.2, faceRot, deco);
        }
        for (let k = 0; k < 3; k += 1) {
          this.makeBox(this.material('#b9beb6', 0.7, 0.1), 0.75, 0.55, 0.42, frontX - side * 0.4, 6 + k * 2.8, z + 4.8, deco);
        }
      }

      // Street lamps and banyan trees.
      for (const z of [-15, 5]) {
        const poleMat = this.material('#26342f', 0.55, 0.48);
        this.makeCylinder(poleMat, 0.085, 5.3, side * 8.85, 2.72, z, deco);
        this.makeBox(poleMat, 1.15, 0.1, 0.1, side * 8.36, 5.35, z, deco);
        const lamp = this.makeBox(this.material('#fff4c2', 0.22, 0, '#ffe7a0', 2.1), 0.46, 0.14, 0.3, side * 7.86, 5.25, z, deco);
        lamp.castShadow = false;
      }
      for (const z of [-1, 17]) {
        const trunkMat = this.material('#70503a', 0.96);
        this.makeCylinder(trunkMat, 0.24, 2.6, side * 10.25, 1.42, z, deco);
        const leafMats = [this.material('#2c7248', 0.94), this.material('#3b8650', 0.94), this.material('#225c3d', 0.94)];
        const canopy = new THREE.Mesh(this.unitIco, leafMats[(segmentId + Math.round(z)) & 1]);
        canopy.position.set(side * 10.2, 3.75, z);
        canopy.scale.set(3.2, 2.7, 3.2);
        canopy.castShadow = true;
        deco.add(canopy);
        const canopy2 = new THREE.Mesh(this.unitIco, leafMats[2]);
        canopy2.position.set(side * 9.45, 3.25, z - 0.45);
        canopy2.scale.set(1.9, 1.7, 1.9);
        canopy2.castShadow = true;
        deco.add(canopy2);
      }
    }

    // Overhead district gantries appear regularly, and on every district entrance.
    if (localSegment === 0 || segmentId % 4 === 2) {
      this.addGantry(deco, ZONES[zoneIndex], ZONE_SUBTITLES[ZONES[zoneIndex]], localSegment === 0);
    }

    // Guangzhou-specific landmarks at the entrance of every district.
    if (localSegment === 0) this.addDistrictLandmark(deco, zoneIndex, rand);

    // A glowing battery-swap bay every fifth segment.
    if (segmentId % 5 === 3) this.addSwapBay(chunk, deco, segmentId);
  }

  private buildJunction(
    parent: THREE.Group,
    zoneIndex: number,
    segmentId: number,
    junction: JunctionInfo,
    look: ZoneLook,
    rand: () => number,
  ): void {
    // A full-width cross street: the central 14 m is roadway and the two arms run
    // from the main road to the end walls at x = +/-38 m.
    // Split at the main carriageway so the two road surfaces never overlap (z-fighting).
    this.makeBox(this.roadMaterial, 30.2, 0.08, 14.0, -23.1, -0.04, 0, parent);
    this.makeBox(this.roadMaterial, 30.2, 0.08, 14.0, 23.1, -0.04, 0, parent);
    const curbMat = this.material('#d7cfbb', 0.9);
    for (const zSide of [-1, 1] as const) {
      // Sidewalks on the four outer corners, meeting the normal street pavement.
      this.makeBox(this.sidewalkMaterial, 25.4, 0.22, 2.3, -25.5, 0.08, zSide * 8.35, parent);
      this.makeBox(this.sidewalkMaterial, 25.4, 0.22, 2.3, 25.5, 0.08, zSide * 8.35, parent);
      this.makeBox(curbMat, 25.4, 0.3, 0.24, -25.5, 0.1, zSide * 7.1, parent);
      this.makeBox(curbMat, 25.4, 0.3, 0.24, 25.5, 0.1, zSide * 7.1, parent);

      for (const xSide of [-1, 1] as const) {
        this.makeBox(this.sidewalkMaterial, 5.25, 0.22, 10.5, xSide * 10.62, 0.08, zSide * 14.75, parent);
        this.makeBox(curbMat, 0.24, 0.3, 10.5, xSide * 8.08, 0.1, zSide * 14.75, parent);
      }
    }

    // Broken yellow centre line and stop bars make the cross street read as a real turn.
    for (let x = -34; x <= 34; x += 6) {
      if (Math.abs(x) < 9) continue;
      this.makeBox(this.material('#e2bd45', 0.78), 2.2, 0.025, 0.13, x, 0.025, 0, parent);
    }
    for (const xSide of [-1, 1] as const) {
      this.makeBox(this.material('#efe8d3', 0.86), 1.25, 0.025, 12.8, xSide * 10.7, 0.026, 0, parent);
    }

    // Four corner blocks frame the alley while keeping its entire 14 m width open.
    const blockDepth = 11.6;
    const blockWidth = 22.2;
    const blockZ = 15.55;
    for (const xSide of [-1, 1] as const) {
      for (const zSide of [-1, 1] as const) {
        const centerX = xSide * 25.7;
        const centerZ = zSide * blockZ;
        const floors = Math.floor(7 + rand() * 5);
        const height = look.minHeight + 1 + rand() * Math.max(4, (look.maxHeight - look.minHeight) * 0.8);
        const base = look.base[(zoneIndex + segmentId + (xSide > 0 ? 1 : 0) + (zSide > 0 ? 2 : 0)) % look.base.length];
        const accent = look.accent[(zoneIndex + segmentId + (xSide > 0 ? 3 : 0) + (zSide > 0 ? 1 : 0)) % look.accent.length];
        const style = look.styles[(segmentId + (xSide > 0 ? 1 : 0) + (zSide > 0 ? 2 : 0)) % look.styles.length];
        const label = look.signs[(segmentId + (xSide > 0 ? 2 : 0) + (zSide > 0 ? 3 : 0)) % look.signs.length];
        const faceRot = zSide > 0 ? Math.PI : 0;
        const frontZ = zSide * 9.70;
        const facadeMat = this.facade({
          label,
          style,
          base,
          accent,
          seed: segmentId * 37 + (xSide > 0 ? 11 : 0) + (zSide > 0 ? 17 : 0),
          floors,
        });

        this.makeBox(this.material(base, 0.86, 0.02), blockWidth, height, blockDepth, centerX, height * 0.5, centerZ, parent);
        this.makeBox(this.material('#35423d', 0.86), blockWidth + 0.4, 0.52, blockDepth + 0.4, centerX, height + 0.18, centerZ, parent);
        this.makeSign(facadeMat, blockWidth, height, centerX, height * 0.5, frontZ, faceRot, parent);

        const shopMat = getBannerMaterial(label, SHOP_COLORS[(segmentId + (zSide > 0 ? 2 : 0)) % SHOP_COLORS.length], '#fff7dc');
        this.makeSign(shopMat, 7.0, 1.05, centerX, 4.05, zSide * 9.66, faceRot, parent);

        const awningMat = this.material(accent, 0.8);
        this.makeBox(awningMat, 7.5, 0.16, 1.3, centerX, 3.45, zSide * 8.9, parent);
        this.makeBox(this.material('#fff2c7', 0.3, 0, '#ffd788', 0.8), 7.0, 0.09, 1.1, centerX, 3.3, zSide * 8.9, parent);
        this.makeBox(this.material('#18333b', 0.22, 0.22, '#17323a', 0.35), 5.2, 2.35, 0.08, centerX, 1.55, zSide * 9.65, parent);
        this.makeBox(this.material('#9e5e32', 0.7), 1.05, 2.25, 0.1, centerX - xSide * 1.9, 1.4, zSide * 9.6, parent);

        if (style === 'qilou') {
          const columnMat = this.material('#d7c8a8', 0.9);
          for (const offset of [-7.0, 7.0]) {
            this.makeBox(columnMat, 0.42, 3.25, 0.42, centerX + offset, 1.7, zSide * 8.95, parent);
          }
        }

        const vsLabel = label.slice(0, 6);
        const vsMat = getVerticalSignMaterial(vsLabel, SHOP_COLORS[(segmentId + (xSide > 0 ? 1 : 0) + 2) % SHOP_COLORS.length], '#fff4c8');
        this.makeSign(vsMat, 1.15, 3.7, centerX + xSide * -5.8, 7.8 + rand() * 1.6, zSide * 9.52, faceRot, parent);
        for (let k = 0; k < 3; k += 1) {
          this.makeBox(this.material('#b9beb6', 0.7, 0.1), 0.85, 0.58, 0.44, centerX + xSide * 4.6, 6.6 + k * 2.8, zSide * 9.46, parent);
        }

        if (height > 18) {
          const roofSignMat = getBillboardMaterial(label, 'GUANGZHOU', accent, '#fff8e7');
          this.makeSign(roofSignMat, 5.2, 2.35, centerX, height + 1.55, zSide * 9.5, faceRot, parent);
        }
      }
    }

    // Cross-street lamps, one on either pavement of each arm.
    const poleMat = this.material('#26342f', 0.55, 0.48);
    const lampMat = this.material('#fff4c2', 0.22, 0, '#ffe7a0', 2.1);
    for (const x of [-34, -20, 20, 34]) {
      for (const zSide of [-1, 1] as const) {
        this.makeCylinder(poleMat, 0.085, 5.3, x, 2.72, zSide * 9.08, parent);
        this.makeBox(poleMat, 0.1, 0.1, 1.15, x, 5.35, zSide * 8.59, parent);
        const lamp = this.makeBox(lampMat, 0.3, 0.14, 0.46, x, 5.25, zSide * 8.08, parent);
        lamp.castShadow = false;
      }
    }

    // Named timber-style gates over both entry arms.
    const gateRed = this.material('#9d2b25', 0.68);
    const gateGold = this.material('#e4b447', 0.48, 0.25, '#b78013', 0.35);
    const alleyBanner = getBannerMaterial(junction.name, '#9e2924', '#ffe6a6');
    for (const xSide of [-1, 1] as const) {
      const gateX = xSide * 16.0;
      this.makeBox(gateRed, 0.44, 6.2, 0.44, gateX, 3.1, -7.18, parent);
      this.makeBox(gateRed, 0.44, 6.2, 0.44, gateX, 3.1, 7.18, parent);
      this.makeBox(gateRed, 0.46, 0.52, 14.8, gateX, 6.18, 0, parent);
      this.makeBox(gateGold, 0.52, 0.12, 14.9, gateX, 6.48, 0, parent);
      this.makeSign(alleyBanner, 5.8, 1.12, gateX - xSide * 0.30, 5.47, 0, -xSide * Math.PI / 2, parent);

      // Vertical street signs at the corner make the turn legible from the main road.
      const cornerSign = getVerticalSignMaterial(junction.name.slice(0, 6), '#7f2a25', '#ffe7ad');
      for (const zSide of [-1, 1] as const) {
        this.makeCylinder(poleMat, 0.07, 5.56, xSide * 13.28, 2.86, zSide * 8.72, parent);
        this.makeSign(cornerSign, 1.05, 3.65, xSide * 13.28, 7.35, zSide * 8.72, -xSide * Math.PI / 2, parent);
      }
    }

    // Closed, signed end walls keep the alley readable and stop the scooter at a believable boundary.
    const wallMat = this.material('#9e493e', 0.9);
    const wallTrim = this.material('#e2c995', 0.86);
    for (const xSide of [-1, 1] as const) {
      this.makeBox(wallMat, 1.0, 8.5, 14.2, xSide * 38.55, 4.25, 0, parent);
      this.makeBox(wallTrim, 0.48, 0.52, 14.8, xSide * 38.62, 8.55, 0, parent);
      this.makeBox(wallTrim, 0.7, 0.36, 2.4, xSide * 38.05, 2.8, 0, parent);
      this.makeSign(alleyBanner, 5.6, 1.12, xSide * 38.02, 5.55, 0, -xSide * Math.PI / 2, parent);
    }
  }
  private addGantry(parent: THREE.Group, title: string, subtitle: string, hero: boolean): void {
    const dark = this.material('#1c2c27', 0.5, 0.42);
    const yellow = this.material('#ffd12a', 0.45, 0.2, '#ffd12a', 0.3);
    this.makeBox(dark, 0.22, 7.4, 0.22, -8.45, 3.78, -17.1, parent);
    this.makeBox(dark, 0.22, 7.4, 0.22, 8.45, 3.78, -17.1, parent);
    this.makeBox(yellow, 17.15, 0.22, 0.24, 0, 7.42, -17.1, parent);
    const signMat = getGantryMaterial(title, subtitle);
    const sign = this.makeSign(signMat, hero ? 10.2 : 8.8, hero ? 2.65 : 2.25, 0, 7.7, -16.94, 0, parent);
    sign.castShadow = true;
    if (hero) {
      for (const x of [-5.6, 5.6]) {
        const lamp = this.makeBox(this.material('#fff1c1', 0.25, 0, '#ffe397', 2.2), 0.7, 0.16, 0.22, x, 6.25, -17.02, parent);
        lamp.castShadow = false;
      }
    }
  }

  private addDistrictLandmark(parent: THREE.Group, zoneIndex: number, rand: () => number): void {
    const side = zoneIndex % 2 === 0 ? 1 : -1;
    const accent = ZONE_LOOKS[zoneIndex].accent[0];
    if (zoneIndex === 0) {
      // Beijing Road arch and a pair of stone lions.
      const red = this.material('#a92924', 0.66);
      this.makeBox(red, 0.55, 8.2, 0.55, -8.65, 4.15, 16.5, parent);
      this.makeBox(red, 0.55, 8.2, 0.55, 8.65, 4.15, 16.5, parent);
      this.makeBox(red, 17.8, 0.5, 0.7, 0, 8.15, 16.5, parent);
      this.makeBox(red, 16.4, 0.35, 0.65, 0, 6.9, 16.5, parent);
      this.makeSign(getBannerMaterial('北京路 · 千年古道', '#a92924', '#ffe6a6'), 7.4, 1.15, 0, 7.55, 16.88, 0, parent);
      for (const x of [-3.5, 3.5]) {
        this.makeBox(this.material('#c7b792', 0.9), 0.9, 0.9, 1.45, x, 0.62, 16.5, parent);
        this.makeBox(this.material('#d8c9a7', 0.88), 0.68, 0.7, 0.85, x, 1.38, 16.45, parent);
      }
    } else if (zoneIndex === 3) {
      // Zhujiang New Town supertall tower.
      const glass = this.material('#315b70', 0.26, 0.52);
      const trim = this.material('#e7c86a', 0.3, 0.6, '#d6ae43', 0.5);
      const x = 26;
      this.makeBox(glass, 7.2, 52, 8.5, x, 26, 12, parent);
      this.makeBox(trim, 0.8, 52, 0.5, x - 3.65, 26, 7.72, parent);
      this.makeBox(trim, 0.8, 52, 0.5, x + 3.65, 26, 7.72, parent);
      this.makeBox(glass, 4.6, 11, 5.6, x, 57.2, 12, parent);
      this.makeBox(this.material('#f8e3a0', 0.2, 0.2, '#ffd76d', 2.1), 1.5, 2.2, 1.5, x, 64, 12, parent);
    } else if (zoneIndex === 4) {
      // Pazhou exhibition hall with a sweeping roofline.
      const hall = this.material('#e6e4d7', 0.58, 0.15);
      const roof = this.material('#d56a4e', 0.5, 0.12);
      this.makeBox(hall, 11, 9.5, 23, 20.5, 4.75, 0, parent);
      this.makeBox(roof, 13, 1.3, 25, 20.2, 10.2, 0, parent);
      for (let i = 0; i < 3; i += 1) this.makeBox(roof, 13.4, 0.36, 8.5, 20.0, 11.0 + i * 0.34, -8 + i * 8, parent);
      this.makeSign(getBillboardMaterial('广交会', 'CANTON FAIR', '#b94031', '#fff7e5'), 8.4, 2.8, 14.93, 7.4, 0, -Math.PI / 2, parent);
    } else if (zoneIndex === 5) {
      // Shangxiajiu ceremonial arcade.
      const arch = this.material('#c49538', 0.52, 0.25);
      const red = this.material('#9f2923', 0.68);
      this.makeBox(arch, 0.48, 6.4, 0.48, -8.7, 3.2, 16.2, parent);
      this.makeBox(arch, 0.48, 6.4, 0.48, 8.7, 3.2, 16.2, parent);
      this.makeBox(red, 17.7, 0.48, 0.62, 0, 6.25, 16.2, parent);
      this.makeSign(getBannerMaterial('上下九 · 西关风情', '#a62923', '#ffe5a1'), 7.5, 1.3, 0, 7.1, 16.54, 0, parent);
      for (const x of [-6.7, -5.5, 5.5, 6.7]) {
        const lantern = new THREE.Mesh(new THREE.SphereGeometry(0.3, 8, 6), this.material('#ef3f2e', 0.4, 0, '#e92f21', 1.5));
        lantern.scale.y = 1.25;
        lantern.position.set(x, 5.75, 15.82);
        parent.add(lantern);
      }
    } else if (zoneIndex === 6) {
      // Shamian European arch and spire.
      const cream = this.material('#eadfc6', 0.86);
      const x = 18;
      this.makeBox(cream, 8.5, 14, 17, x, 7, 4, parent);
      this.makeBox(this.material('#b54036', 0.8), 9.0, 0.6, 17.5, x, 14.2, 4, parent);
      this.makeBox(cream, 3.2, 8, 3.2, x, 18, -1, parent);
      const spire = new THREE.Mesh(this.unitCone, this.material('#5f746a', 0.62, 0.1));
      spire.position.set(x, 24.3, -1);
      spire.scale.set(4.0, 6.8, 4.0);
      parent.add(spire);
      this.makeSign(getBillboardMaterial('沙面', 'SHAMIAN ISLAND', '#1d6b57', '#fff5d8'), 7.4, 2.2, 13.7, 10.2, 4, -Math.PI / 2, parent);
    } else if (zoneIndex === 1) {
      // Haizhu Square monument column.
      const stone = this.material('#ddd4bd', 0.88);
      const x = 19;
      this.makeBox(stone, 2.8, 1.1, 2.8, x, 0.56, 8, parent);
      this.makeBox(stone, 1.9, 1.1, 1.9, x, 1.6, 8, parent);
      this.makeCylinder(stone, 0.68, 14, x, 9.1, 8, parent);
      const star = new THREE.Mesh(new THREE.OctahedronGeometry(0.9, 0), this.material('#f3c64d', 0.3, 0.5, '#e8b23c', 1.1));
      star.position.set(x, 16.6, 8);
      parent.add(star);
    } else if (zoneIndex === 2) {
      // Dongshankou red-brick villa and dormer.
      const brick = this.material('#a95243', 0.9);
      const cream = this.material('#e5d7bb', 0.88);
      const x = 18.5;
      this.makeBox(cream, 9.4, 6.8, 15.5, x, 3.5, 4, parent);
      this.makeBox(brick, 8.4, 4.4, 14.4, x, 9.0, 4, parent);
      const roof = new THREE.Mesh(this.unitCone, this.material('#744137', 0.86));
      roof.position.set(x, 13.4, 4);
      roof.rotation.y = Math.PI / 4;
      roof.scale.set(12.8, 5.1, 12.8);
      parent.add(roof);
      this.makeSign(getBillboardMaterial('东山口', 'DONGSHANKOU', '#7f312b', '#fff3d2'), 7.0, 2.0, 13.72, 6.2, 4, -Math.PI / 2, parent);
    } else {
      // Canton Tower district marker (the landmark skyline itself stays in view).
      const accentMat = this.material('#e8566a', 0.35, 0.2, '#ff526b', 1.6);
      this.makeBox(accentMat, 0.35, 12, 0.35, -side * 11.8, 6, 11, parent);
      this.makeSign(getBillboardMaterial('广州塔', 'CANTON TOWER', '#273e52', '#ffe385'), 7.4, 2.2, -side * 11.8 + side * 0.24, 8.5, 11, side * Math.PI / 2, parent);
      for (const offset of [-2.2, 2.2]) {
        this.makeCylinder(this.material('#2f4550', 0.55, 0.3), 0.11, 12, -side * 11.8 + offset, 6, 11, parent);
      }
    }
  }

  private addSwapBay(chunk: Chunk, parent: THREE.Group, segmentId: number): void {
    const laneIndex = (segmentId + 1) % LANE_CENTERS.length;
    const x = LANE_CENTERS[laneIndex];
    const id = `swap-${segmentId}`;
    chunk.pad = { id, x, z: -(segmentId + 0.5) * SEGMENT_LENGTH };
    const localZ = 0;
    const padMesh = new THREE.Mesh(this.unitPlane, this.padMaterial);
    padMesh.position.set(x, 0.06, localZ);
    padMesh.rotation.x = -Math.PI / 2;
    padMesh.scale.set(5.1, 5.1, 1);
    padMesh.renderOrder = 4;
    parent.add(padMesh);

    const beamMaterial = new THREE.MeshBasicMaterial({
      color: '#ffd12a',
      transparent: true,
      opacity: 0.14,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      side: THREE.DoubleSide,
    });
    const beam = new THREE.Mesh(new THREE.CylinderGeometry(2.0, 2.0, 0.18, 24, 1, true), beamMaterial);
    beam.position.set(x, 0.48, localZ);
    beam.renderOrder = 3;
    parent.add(beam);
    chunk.padBeam = beam;

    const side = x < 0 ? -1 : 1;
    const cabinetMat = this.material('#ffd12a', 0.45, 0.2, '#ffd12a', 0.35);
    const dark = this.material('#17241e', 0.55, 0.2);
    this.makeBox(cabinetMat, 0.95, 1.95, 0.72, side * 9.4, 1.15, localZ + 1.5, parent);
    this.makeBox(dark, 0.06, 2.04, 0.78, side * 9.4 - side * 0.455, 1.15, localZ + 1.5, parent);
    const signMat = getVerticalSignMaterial('换电', '#ffd12a', '#17241e');
    this.makeSign(signMat, 0.68, 1.85, side * 9.4 - side * 0.50, 1.15, localZ + 1.5, -side * Math.PI / 2, parent);
  }

  private createBackdrop(): THREE.Group {
    const group = new THREE.Group();
    group.position.z = -104;

    const tower = new THREE.Group();
    tower.position.set(31, 0, 0);
    const coreMat = new THREE.MeshStandardMaterial({ color: '#385f70', roughness: 0.38, metalness: 0.46, emissive: '#153a48', emissiveIntensity: 0.25 });
    const ringMat = new THREE.MeshBasicMaterial({ color: '#ff6275', transparent: true, opacity: 0.82, fog: false });
    const towerGlow: THREE.Mesh[] = [];

    const lower = new THREE.Mesh(new THREE.CylinderGeometry(6.8, 4.2, 34, 10, 1, true), coreMat);
    lower.position.y = 17;
    tower.add(lower);
    const neck = new THREE.Mesh(new THREE.CylinderGeometry(3.15, 5.8, 27, 10, 1, true), coreMat);
    neck.position.y = 47.5;
    tower.add(neck);
    const upper = new THREE.Mesh(new THREE.CylinderGeometry(1.2, 3.05, 21, 10, 1, true), coreMat);
    upper.position.y = 71.5;
    tower.add(upper);
    const antenna = new THREE.Mesh(new THREE.CylinderGeometry(0.16, 0.32, 23, 8), coreMat);
    antenna.position.y = 93;
    tower.add(antenna);

    for (let i = 0; i < 8; i += 1) {
      const t = i / 7;
      const radius = 6.25 - t * 4.5;
      const ring = new THREE.Mesh(new THREE.TorusGeometry(radius, 0.22, 6, 28), ringMat.clone());
      ring.rotation.x = Math.PI / 2;
      ring.position.y = 4 + i * 9.8;
      tower.add(ring);
      towerGlow.push(ring);
    }
    // Diagonal lattice braces.
    const braceMat = new THREE.MeshBasicMaterial({ color: '#b9d8df', transparent: true, opacity: 0.34, fog: false });
    for (let i = 0; i < 10; i += 1) {
      const brace = new THREE.Mesh(new THREE.BoxGeometry(0.16, 28, 0.16), braceMat);
      brace.position.set(Math.cos(i * 1.38) * 4.6, 22 + i * 5.3, Math.sin(i * 1.38) * 4.6);
      brace.rotation.z = (i % 2 === 0 ? 1 : -1) * 0.5;
      brace.rotation.y = i * 0.64;
      tower.add(brace);
    }
    group.add(tower);
    group.userData.towerGlow = towerGlow;

    // Layered skyline silhouettes under the tower.
    const skylineMat = new THREE.MeshBasicMaterial({ color: '#5b7d8d', fog: true });
    const skylineShade = new THREE.MeshBasicMaterial({ color: '#476c7e', fog: true });
    const skyline: Array<[number, number, number, number]> = [
      [-37, 16, 22, 17], [-25, 21, 24, 13], [-14, 30, 28, 11], [-3, 40, 20, 10],
      [8, 24, 20, 13], [19, 34, 24, 9], [43, 22, 19, 13], [55, 30, 26, 12],
    ];
    skyline.forEach(([x, h, y, w], index) => {
      const box = new THREE.Mesh(new THREE.BoxGeometry(w, h, 9), index % 2 === 0 ? skylineMat : skylineShade);
      box.position.set(x, y + h * 0.5, -6);
      group.add(box);
      const crown = new THREE.Mesh(new THREE.BoxGeometry(w * 0.55, 1.2, 9.1), ringMat.clone());
      (crown.material as THREE.MeshBasicMaterial).opacity = 0.55;
      crown.position.set(x, y + h + 0.5, -5.95);
      group.add(crown);
    });

    const sunMat = new THREE.MeshBasicMaterial({ color: '#ffe0a1', fog: false });
    const sun = new THREE.Mesh(new THREE.CircleGeometry(17, 32), sunMat);
    sun.position.set(-78, 94, -75);
    group.add(sun);

    return group;
  }
}
