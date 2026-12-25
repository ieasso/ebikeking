export type VehicleKind = 'sedan' | 'taxi' | 'van' | 'bus' | 'truck' | 'vip';

export type CameraMode = 'chase' | 'far' | 'first';

export interface UpgradeLevels {
  motor: number;
  battery: number;
  guard: number;
}

export interface ScoreEntry {
  name: string;
  loss: number;
  distance: number;
  date: string;
  rating: string;
}

export interface PlayerProfile {
  wallet: number;
  bestLoss: number;
  runs: number;
  upgrades: UpgradeLevels;
  paint: string;
  ownedPaints: string[];
  muted: boolean;
  playerName: string;
  scores: ScoreEntry[];
}

export interface RunConfig {
  name: string;
  paint: string;
  upgrades: UpgradeLevels;
  muted: boolean;
}

export interface HudState {
  loss: number;
  combo: number;
  comboRatio: number;
  speedKmh: number;
  reversing: boolean;
  batteryRatio: number;
  batteryPercent: number;
  boosting: boolean;
  lowBattery: boolean;
  distance: number;
  zone: string;
  zoneIndex: number;
  time: string;
  crowd: number;
  crowdLimit: number;
  crowdGrabbed: number;
  bombs: number;
  targetName: string;
  targetDistance: number;
  targetAngle: number;
  dangerText: string;
  dangerLevel: 'none' | 'warn' | 'danger';
}

export interface RunResult {
  reason: 'bus' | 'truck' | 'crowd' | 'crowd-grab';
  reasonLabel: string;
  headline: string;
  subhead: string;
  loss: number;
  distance: number;
  maxSpeed: number;
  collisions: number;
  maxCombo: number;
  walletEarned: number;
  rating: string;
  ratingNote: string;
  zone: string;
  isNewBest: boolean;
  name: string;
}

export interface ImpactEvent {
  amount: number;
  label: string;
  combo: number;
  wrongSide: boolean;
  nearMiss: boolean;
  big: boolean;
}

export interface GameCallbacks {
  onHud: (state: HudState) => void;
  onGameOver: (result: RunResult) => void;
  onImpact: (event: ImpactEvent) => void;
  onNotify: (text: string, kind?: 'normal' | 'good' | 'danger') => void;
  onPauseRequest: () => void;
  onZoneChange: (zone: string, index: number) => void;
  onFlash: (kind: 'hit' | 'danger') => void;
  onBeatdown: (active: boolean, grabs: number, final: boolean) => void;
}

export interface PaintOption {
  id: string;
  name: string;
  color: string;
  price: number;
}

export const PAINTS: PaintOption[] = [
  { id: 'yellow', name: '外卖黄', color: '#ffd12a', price: 0 },
  { id: 'mint', name: '薄荷绿', color: '#43d9a3', price: 30 },
  { id: 'ocean', name: '珠江蓝', color: '#39a8ff', price: 45 },
  { id: 'chili', name: '辣椒红', color: '#ff5142', price: 40 },
  { id: 'pink', name: '猛男粉', color: '#ff70ac', price: 60 },
];

export const UPGRADE_MAX = 3;
export const UPGRADE_COSTS: Record<keyof UpgradeLevels, number[]> = {
  motor: [60, 140, 260],
  battery: [50, 120, 240],
  guard: [55, 130, 250],
};

export const ZONES = [
  '北京路',
  '海珠广场',
  '东山口',
  '珠江新城',
  '琶洲会展',
  '上下九',
  '沙面岛',
  '广州塔',
];

export const ZONE_SUBTITLES: Record<string, string> = {
  北京路: '千年古道，人从众',
  海珠广场: '海珠桥脚，泥头车出没',
  东山口: '洋楼咖啡，街坊霸气',
  珠江新城: 'CBD 豪车浓度超标',
  琶洲会展: '会展散场，车流如鲫',
  上下九: '骑楼老铺，烟火最旺',
  沙面岛: '欧陆风情，游客打卡',
  广州塔: '小蛮腰下，全城焦点',
};

export const DEFAULT_PROFILE: PlayerProfile = {
  wallet: 30,
  bestLoss: 0,
  runs: 0,
  upgrades: { motor: 0, battery: 0, guard: 0 },
  paint: 'yellow',
  ownedPaints: ['yellow'],
  muted: false,
  playerName: '无名车神',
  scores: [],
};

export function formatMoney(value: number): string {
  return Math.round(value).toLocaleString('zh-CN');
}

export function paintById(id: string): PaintOption {
  return PAINTS.find((paint) => paint.id === id) ?? PAINTS[0];
}

export function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

export function lerp(from: number, to: number, alpha: number): number {
  return from + (to - from) * alpha;
}

export function seededRandom(seed: number): () => number {
  let value = seed | 0;
  return () => {
    value = (value + 0x6d2b79f5) | 0;
    let t = Math.imul(value ^ (value >>> 15), 1 | value);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function hashString(input: string): number {
  let hash = 2166136261;
  for (let i = 0; i < input.length; i += 1) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return hash >>> 0;
}