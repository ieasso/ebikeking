import * as THREE from 'three';
import { DianjiPlayer, type PlayerInput } from './player';
import { TrafficSystem, type TrafficVehicle } from './traffic';
import { GuangzhouWorld, LANE_CENTERS } from './world';
import { StreetLife, type PedestrianHit } from './streetlife';
import {
  DEFAULT_PROFILE,
  ZONE_SUBTITLES,
  ZONES,
  clamp,
  formatMoney,
  lerp,
  type CameraMode,
  type GameCallbacks,
  type HudState,
  type ImpactEvent,
  type RunConfig,
  type RunResult,
  type VehicleKind,
} from './types';

type EngineState = 'attract' | 'playing' | 'paused' | 'over';

class ArcadeAudio {
  private context: AudioContext | null = null;
  private master: GainNode | null = null;
  private muted: boolean;

  constructor(muted: boolean) {
    this.muted = muted;
  }

  unlock(): void {
    if (this.context) {
      void this.context.resume();
      return;
    }
    const AudioCtor = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtor) return;
    try {
      this.context = new AudioCtor();
      this.master = this.context.createGain();
      this.master.gain.value = this.muted ? 0 : 0.24;
      this.master.connect(this.context.destination);
    } catch {
      this.context = null;
      this.master = null;
    }
  }

  setMuted(muted: boolean): void {
    this.muted = muted;
    if (this.master && this.context) {
      this.master.gain.cancelScheduledValues(this.context.currentTime);
      this.master.gain.setTargetAtTime(muted ? 0 : 0.24, this.context.currentTime, 0.025);
    }
  }

  private tone(frequency: number, duration: number, type: OscillatorType, volume: number, slideTo?: number, delay = 0): void {
    if (!this.context || !this.master || this.muted) return;
    const ctx = this.context;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    const start = ctx.currentTime + delay;
    osc.type = type;
    osc.frequency.setValueAtTime(frequency, start);
    if (slideTo) osc.frequency.exponentialRampToValueAtTime(Math.max(20, slideTo), start + duration);
    gain.gain.setValueAtTime(0.0001, start);
    gain.gain.exponentialRampToValueAtTime(Math.max(0.0001, volume), start + Math.min(0.018, duration * 0.25));
    gain.gain.exponentialRampToValueAtTime(0.0001, start + duration);
    osc.connect(gain);
    gain.connect(this.master);
    osc.start(start);
    osc.stop(start + duration + 0.02);
  }

  private noise(duration: number, volume: number, filterFrequency: number, delay = 0): void {
    if (!this.context || !this.master || this.muted) return;
    const ctx = this.context;
    const start = ctx.currentTime + delay;
    const length = Math.max(1, Math.floor(ctx.sampleRate * duration));
    const buffer = ctx.createBuffer(1, length, ctx.sampleRate);
    const data = buffer.getChannelData(0);
    for (let i = 0; i < length; i += 1) data[i] = (Math.random() * 2 - 1) * (1 - i / length);
    const source = ctx.createBufferSource();
    source.buffer = buffer;
    const filter = ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.setValueAtTime(filterFrequency, start);
    filter.frequency.exponentialRampToValueAtTime(180, start + duration);
    const gain = ctx.createGain();
    gain.gain.setValueAtTime(volume, start);
    gain.gain.exponentialRampToValueAtTime(0.0001, start + duration);
    source.connect(filter);
    filter.connect(gain);
    gain.connect(this.master);
    source.start(start);
  }

  horn(): void {
    this.unlock();
    this.tone(415, 0.2, 'square', 0.24);
    this.tone(523, 0.26, 'square', 0.2, 500, 0.025);
  }

  bomb(): void {
    this.unlock();
    this.noise(0.7, 0.6, 1700);
    this.tone(130, 0.72, 'sawtooth', 0.26, 42);
    this.tone(880, 0.22, 'square', 0.11, 280, 0.04);
  }

  impact(big = false): void {
    this.unlock();
    this.noise(big ? 0.62 : 0.3, big ? 0.72 : 0.46, big ? 1100 : 760);
    this.tone(big ? 92 : 128, big ? 0.5 : 0.24, 'square', big ? 0.34 : 0.22, big ? 38 : 58);
  }

  beatdown(final = false): void {
    this.unlock();
    const hits = final ? 6 : 4;
    const step = final ? 0.19 : 0.24;
    for (let i = 0; i < hits; i += 1) {
      const delay = i * step;
      this.noise(final ? 0.2 : 0.16, final ? 0.62 : 0.5, 900, delay);
      this.tone(final ? 108 : 128, 0.15, 'square', final ? 0.32 : 0.26, 46, delay);
    }
  }

  nearMiss(): void {
    this.unlock();
    this.tone(660, 0.11, 'triangle', 0.13, 920);
    this.tone(920, 0.18, 'sine', 0.13, 1320, 0.1);
  }

  charge(): void {
    this.unlock();
    this.tone(520, 0.11, 'sine', 0.14, 780);
    this.tone(780, 0.14, 'sine', 0.13, 1120, 0.1);
    this.tone(1120, 0.2, 'sine', 0.11, 1420, 0.2);
  }

  ui(): void {
    this.unlock();
    this.tone(720, 0.055, 'sine', 0.08, 880);
  }
}

const CAMERA_LABELS: Record<CameraMode, string> = {
  chase: '追尾镜头',
  far: '航拍广角',
  first: '第一视角',
};

const VEHICLE_LABELS: Record<VehicleKind, string> = {
  sedan: '街坊私家车',
  taxi: '广州的士',
  van: '闪电搬家货车',
  bus: 'B2 公交',
  truck: '广州泥头车',
  vip: '珠江新城豪车',
};

export class GameEngine {
  readonly scene = new THREE.Scene();
  readonly camera = new THREE.PerspectiveCamera(60, 1, 0.08, 720);
  readonly renderer: THREE.WebGLRenderer;
  readonly world: GuangzhouWorld;
  readonly player: DianjiPlayer;
  readonly traffic: TrafficSystem;
  readonly streetLife: StreetLife;

  private readonly canvas: HTMLCanvasElement;
  private readonly callbacks: GameCallbacks;
  private readonly audio: ArcadeAudio;
  private readonly sun: THREE.DirectionalLight;
  private readonly pressedKeys = new Set<string>();
  private readonly touchActions = new Set<string>();
  private readonly boundTouchCleanup: Array<() => void> = [];
  private raf = 0;
  private lastFrame = 0;
  private elapsed = 0;
  private runTime = 0;
  private hudTimer = 0;
  private state: EngineState = 'attract';
  private cameraMode: CameraMode = 'chase';
  private previewConfig: RunConfig = {
    name: DEFAULT_PROFILE.playerName,
    paint: DEFAULT_PROFILE.paint,
    upgrades: { ...DEFAULT_PROFILE.upgrades },
    muted: DEFAULT_PROFILE.muted,
  };
  private loss = 0;
  private distance = 0;
  private collisions = 0;
  private maxSpeed = 0;
  private comboStreak = 1;
  private maxStreak = 1;
  private comboTimer = 0;
  private comboCool = 0;
  private bombs = 3;
  private crowdGrabbed = 0;
  private pedestrianHitCooldown = 0;
  private hornCooldown = 0;
  private bombCooldown = 0;
  private lastZoneIndex = 0;
  private lastJunctionName = '';
  private lastAlleySide: -1 | 0 | 1 = 0;
  private wasBeingChased = false;
  private debugInvulnerable = false;
  private nearestFatal: { vehicle: TrafficVehicle; distance: number } | null = null;
  private lastHud: HudState | null = null;
  private beatdownTimer = 0;
  private beatdownFinal = false;
  private sunAnchorZ = Number.NaN;

  constructor(canvas: HTMLCanvasElement, callbacks: GameCallbacks) {
    this.canvas = canvas;
    this.callbacks = callbacks;
    this.audio = new ArcadeAudio(false);

    this.renderer = new THREE.WebGLRenderer({
      canvas,
      antialias: true,
      powerPreference: 'high-performance',
      alpha: false,
    });
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.18;
    const coarse = window.matchMedia('(pointer: coarse)').matches || window.innerWidth <= 760;
    const lowPower = coarse || (navigator.hardwareConcurrency ?? 8) <= 4;
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, lowPower ? 1.25 : 1.8));
    this.renderer.shadowMap.enabled = !lowPower;
    this.renderer.shadowMap.type = THREE.PCFShadowMap;

    this.scene.background = new THREE.Color('#90b8cb');
    this.scene.fog = new THREE.Fog('#b8c8c3', 82, 275);

    const hemi = new THREE.HemisphereLight('#e5f2ff', '#6d6a4e', 2.25);
    this.scene.add(hemi);
    const ambient = new THREE.AmbientLight('#fff0d2', 0.62);
    this.scene.add(ambient);

    this.sun = new THREE.DirectionalLight('#ffe1b5', 3.15);
    this.sun.position.set(-34, 54, 22);
    this.sun.target.position.set(0, 0, -36);
    this.sun.castShadow = !lowPower;
    this.sun.shadow.mapSize.set(1024, 1024);
    this.sun.shadow.camera.left = -42;
    this.sun.shadow.camera.right = 42;
    this.sun.shadow.camera.top = 42;
    this.sun.shadow.camera.bottom = -32;
    this.sun.shadow.camera.near = 2;
    this.sun.shadow.camera.far = 150;
    this.sun.shadow.bias = -0.00025;
    this.sun.shadow.normalBias = 0.035;
    this.scene.add(this.sun, this.sun.target);

    this.world = new GuangzhouWorld(this.scene);
    this.streetLife = new StreetLife(this.scene, this.world);
    this.player = new DianjiPlayer(this.scene, this.previewConfig);
    this.traffic = new TrafficSystem(this.scene);

    this.bindKeyboard();
    this.bindTouchControls();
    window.addEventListener('resize', this.handleResize);
    this.handleResize();
    this.lastFrame = performance.now();
    this.startAttract(this.previewConfig);
    this.lastFrame = performance.now();
    this.raf = requestAnimationFrame(this.tick);
  }

  setPreviewConfig(config: RunConfig): void {
    this.previewConfig = { ...config, upgrades: { ...config.upgrades } };
    this.player.configure(this.previewConfig);
  }

  setMuted(muted: boolean): void {
    this.previewConfig.muted = muted;
    this.audio.setMuted(muted);
  }

  startAttract(config?: RunConfig): void {
    if (config) this.setPreviewConfig(config);
    this.state = 'attract';
    this.activeInputsClear();
    this.crowdGrabbed = 0;
    this.beatdownTimer = 0;
    this.beatdownFinal = false;
    this.callbacks.onBeatdown(false, 0, false);
    this.sunAnchorZ = Number.NaN;
    this.lastFrame = performance.now();
    this.player.configure(this.previewConfig);
    this.player.reset();
    this.player.x = LANE_CENTERS[2];
    this.player.z = 0;
    this.player.speed = 0;
    this.player.root.position.set(this.player.x, 0, 0);
    this.player.root.rotation.y = -0.04;
    this.player.riderGroup.visible = true;
    this.world.reset();
    this.traffic.reset(0, true);
    this.streetLife.reset(0);
    this.lastJunctionName = '';
    this.lastAlleySide = 0;
    this.wasBeingChased = false;
    this.pedestrianHitCooldown = 0;

    // Keep the hero lane clear in the attract scene so traffic frames the scooter instead of driving through it.
    let moved = 0;
    for (const vehicle of this.traffic.vehicles) {
      if (vehicle.active && Math.abs(vehicle.x - this.player.x) < 2.2) {
        const targetLane = moved % 2 === 0 ? LANE_CENTERS[1] - 0.25 : LANE_CENTERS[3] + 0.12;
        vehicle.x = targetLane;
        vehicle.targetX = targetLane;
        moved += 1;
      }
    }
    this.camera.position.set(6.6, 3.25, 7.9);
    this.camera.lookAt(-1.6, 1.35, -11);
    this.camera.fov = 58;
    this.camera.updateProjectionMatrix();
    this.emitHud();
  }

  startRun(config: RunConfig): void {
    this.setPreviewConfig(config);
    this.audio.unlock();
    this.audio.setMuted(config.muted);
    this.state = 'playing';
    this.runTime = 0;
    this.elapsed = 0;
    this.loss = 0;
    this.distance = 0;
    this.collisions = 0;
    this.maxSpeed = 0;
    this.comboStreak = 1;
    this.maxStreak = 1;
    this.comboTimer = 0;
    this.comboCool = 0;
    this.bombs = 3;
    this.crowdGrabbed = 0;
    this.debugInvulnerable = false;
    this.pedestrianHitCooldown = 0;
    this.hornCooldown = 0;
    this.bombCooldown = 0;
    this.lastZoneIndex = 0;
    this.nearestFatal = null;
    this.hudTimer = 0;
    this.activeInputsClear();
    this.cameraMode = 'chase';
    this.player.configure(config);
    this.player.reset();
    this.world.reset();
    this.traffic.reset(0, false);
    this.streetLife.reset(0);
    this.lastJunctionName = '';
    this.lastAlleySide = 0;
    this.wasBeingChased = false;
    this.beatdownTimer = 0;
    this.beatdownFinal = false;
    this.sunAnchorZ = Number.NaN;
    this.lastFrame = performance.now();
    this.callbacks.onBeatdown(false, 0, false);
    this.camera.position.set(0, 3.3, 6.9);
    this.camera.lookAt(0, 1.0, -8.5);
    this.camera.fov = 60;
    this.camera.updateProjectionMatrix();
    this.emitHud();
  }

  pause(): void {
    if (this.state !== 'playing') return;
    this.state = 'paused';
    this.activeInputsClear();
  }

  resume(): void {
    if (this.state !== 'paused') return;
    this.state = 'playing';
    this.lastFrame = performance.now();
  }

  stop(): void {
    this.startAttract();
  }

  cycleCamera(): CameraMode {
    const order: CameraMode[] = ['chase', 'far', 'first'];
    const nextIndex = (order.indexOf(this.cameraMode) + 1) % order.length;
    this.cameraMode = order[nextIndex];
    this.audio.ui();
    if (this.state === 'playing' || this.state === 'paused') {
      this.callbacks.onNotify(`🎥 ${CAMERA_LABELS[this.cameraMode]}`);
    }
    return this.cameraMode;
  }

  triggerHorn(): void {
    if (this.state !== 'playing' || this.hornCooldown > 0) return;
    this.hornCooldown = 0.5;
    this.audio.horn();
    const count = this.traffic.triggerHorn(this.player.x, this.player.z);
    if (count > 0) {
      this.callbacks.onNotify(`📣 喇叭一响，${count} 部车即时弹开！`, 'good');
    } else {
      this.callbacks.onNotify('📣 喇叭响彻北京路，前面无车理你', 'normal');
    }
  }

  triggerBomb(): void {
    if (this.state !== 'playing' || this.bombCooldown > 0) return;
    if (this.bombs <= 0) {
      this.callbacks.onNotify('📢 大声公已经用晒，留返下次啦', 'danger');
      return;
    }
    this.bombCooldown = 0.7;
    this.bombs -= 1;
    this.audio.bomb();
    const count = this.traffic.triggerBomb(this.player.x, this.player.z);
    this.callbacks.onFlash('hit');
    this.callbacks.onNotify(count > 0 ? `📢 大声公清场！${count} 部车即刻让路` : '📢 声震珠江，可惜前边无车', count > 0 ? 'good' : 'normal');
    this.emitHud(true);
  }

  getState(): EngineState {
    return this.state;
  }

  getCameraMode(): CameraMode {
    return this.cameraMode;
  }

  getLastHud(): HudState | null {
    return this.lastHud;
  }

  debugSetInvulnerable(enabled: boolean): void {
    this.debugInvulnerable = enabled;
  }

  debugTriggerCollision(kind: 'car' | 'bus' | 'truck' | 'crowd' | 'pedestrian' | 'junction' = 'car'): void {
    if (this.state !== 'playing') return;
    if (kind === 'bus' || kind === 'truck') {
      this.finishRun(kind);
      return;
    }
    if (kind === 'crowd') {
      this.crowdGrabbed = 2;
      this.crowdCollision();
      return;
    }
    if (kind === 'pedestrian') {
      this.handlePedestrianHit({
        id: -1,
        kind: 'crosser',
        label: '过路街坊',
        x: this.player.x,
        z: this.player.z,
      });
      return;
    }
    if (kind === 'junction') {
      // Start just before the crossroad centre from a standstill so the rider has the full alley window to lean in.
      const junctionZ = -54;
      this.player.x = 0;
      this.player.z = junctionZ;
      this.player.speed = 0;
      this.pedestrianHitCooldown = 0;
      this.player.battery = 1;
      this.player.nitro = 1;
      this.player.root.position.set(0, 0, junctionZ);
      this.camera.position.set(0, 3.3, junctionZ + 7);
      this.traffic.reset(junctionZ, false);
      this.streetLife.reset(junctionZ);
      this.lastJunctionName = '';
      this.lastAlleySide = 0;
      this.wasBeingChased = false;
      this.world.update(junctionZ, this.elapsed);
      this.emitHud(true);
      return;
    }
    const pseudo: TrafficVehicle = {
      id: -1,
      kind: 'sedan',
      variant: 0,
      model: { root: new THREE.Group(), width: 1.92, length: 4.35, height: 1.46, wheels: [], marker: null },
      x: this.player.x + 1.1,
      z: this.player.z - 0.5,
      targetX: 0,
      speed: 0,
      cruiseSpeed: 0,
      lane: 2,
      value: 1280,
      active: true,
      hit: false,
      passed: false,
      wobble: 0,
      alertTimer: 0,
      alertDir: 1,
      respawnDelay: 0,
      laneTimer: 0,
      fatal: false,
      ring: null,
    };
    this.handleCarCollision(pseudo);
  }

  debugSnapshot(): Record<string, unknown> {
    const road = this.world.getRoadContext(this.player.z, this.player.x);
    return {
      state: this.state,
      loss: this.loss,
      distance: Math.round(this.distance),
      speedKmh: Math.round(this.player.speedKmh),
      signedSpeedKmh: Math.round(this.player.speed * 3.6),
      reversing: this.player.speed < -0.25,
      x: Number(this.player.x.toFixed(2)),
      z: Number(this.player.z.toFixed(2)),
      cameraX: Number(this.camera.position.x.toFixed(2)),
      cameraY: Number(this.camera.position.y.toFixed(2)),
      cameraZ: Number(this.camera.position.z.toFixed(2)),
      cameraFollowOffset: Number((this.camera.position.z - this.player.z).toFixed(2)),
      battery: Number(this.player.battery.toFixed(3)),
      zoneIndex: this.lastZoneIndex,
      zone: ZONES[this.lastZoneIndex],
      comboStreak: this.comboStreak,
      crowd: this.traffic.getCrowdCount(),
      crowdGrabbed: this.crowdGrabbed,
      pedestrians: this.streetLife.getActivePedestrianCount(),
      vendors: this.streetLife.getActiveVendorCount(),
      junction: road.junctionName,
      inJunction: road.inJunction,
      alleySide: road.alleySide,
      bombs: this.bombs,
      cameraMode: this.cameraMode,
      activeVehicles: this.traffic.vehicles.filter((vehicle) => vehicle.active).length,
      beatdown: this.beatdownTimer > 0,
      beatdownTimer: Number(this.beatdownTimer.toFixed(3)),
      beatdownFinal: this.beatdownFinal,
      chaserLabelsVisible: this.traffic.getVisibleChaserLabelCount(),
    };
  }

  dispose(): void {
    cancelAnimationFrame(this.raf);
    window.removeEventListener('resize', this.handleResize);
    window.removeEventListener('keydown', this.handleKeyDown);
    window.removeEventListener('keyup', this.handleKeyUp);
    window.removeEventListener('blur', this.handleBlur);
    this.boundTouchCleanup.forEach((cleanup) => cleanup());
    this.renderer.dispose();
  }
  private tick = (now: number): void => {
    this.raf = requestAnimationFrame(this.tick);
    // Catch up in short simulation steps so game speed follows real time even on slow devices.
    const frameDt = clamp((now - this.lastFrame) / 1000 || 1 / 60, 0.001, 0.5);
    this.lastFrame = now;

    if (this.state === 'attract') {
      const dt = Math.min(frameDt, 0.05);
      this.elapsed += dt;
      this.updateAttract(dt);
    } else if (this.state === 'playing') {
      let remaining = frameDt;
      while (remaining > 0.0001 && this.state === 'playing') {
        const dt = Math.min(remaining, 0.05);
        this.elapsed += dt;
        this.updatePlaying(dt);
        remaining -= dt;
      }
    } else if (this.state === 'over') {
      const dt = Math.min(frameDt, 0.05);
      this.elapsed += dt * 0.35;
      this.updateOver(dt);
    }

    // Move the sun and its shadow frustum in coarse anchors instead of every frame; per-frame
    // shadow-map shifts made the entire street shimmer while riding.
    const anchorZ = Math.round(this.player.z / 16) * 16;
    if (anchorZ !== this.sunAnchorZ) {
      this.sunAnchorZ = anchorZ;
      this.sun.position.set(-34, 54, anchorZ + 22);
      this.sun.target.position.set(0, 0, anchorZ - 36);
      this.sun.target.updateMatrixWorld();
    }
    this.renderer.render(this.scene, this.camera);
  };

  private updateAttract(dt: number): void {
    this.world.update(0, this.elapsed);
    this.streetLife.update(0, this.elapsed, dt);
    this.traffic.update(dt, this.player.x, 0, 0, false, true, 0);

    this.player.root.position.set(this.player.x, 0, 0);
    this.player.root.rotation.y = -0.045 + Math.sin(this.elapsed * 0.42) * 0.025;
    this.player.tiltGroup.rotation.z = 0.035 + Math.sin(this.elapsed * 0.8) * 0.012;
    this.player.tiltGroup.rotation.x = 0;
    this.player.modelGroup.position.y = Math.sin(this.elapsed * 1.8) * 0.008;

    const orbit = this.elapsed * 0.19;
    const target = new THREE.Vector3(
      6.45 + Math.sin(orbit) * 1.18,
      3.12 + Math.sin(orbit * 0.72) * 0.18,
      7.85 + Math.cos(orbit) * 0.82,
    );
    this.camera.position.lerp(target, 1 - Math.exp(-dt * 1.8));
    this.camera.lookAt(-1.25 + Math.sin(orbit * 0.8) * 0.38, 1.32, -11.5);
    this.camera.fov = 58;
    this.camera.updateProjectionMatrix();
  }

  private updatePlaying(dt: number): void {
    this.runTime += dt;
    this.hornCooldown = Math.max(0, this.hornCooldown - dt);
    this.bombCooldown = Math.max(0, this.bombCooldown - dt);
    this.comboCool = Math.max(0, this.comboCool - dt);
    this.pedestrianHitCooldown = Math.max(0, this.pedestrianHitCooldown - dt);

    if (this.beatdownTimer > 0) {
      this.beatdownTimer = Math.max(0, this.beatdownTimer - dt);
      const final = this.beatdownFinal;
      this.player.speed *= Math.exp(-dt * 10);
      const locked: PlayerInput = { left: false, right: false, gas: false, brake: false, boost: false };
      const approachRoad = this.world.getRoadContext(this.player.z, this.player.x);
      this.player.setRoadContext(approachRoad);
      const update = this.player.update(dt, locked);
      this.player.applyBeatdownShake(final ? 1 : 0.78);
      const roadContext = this.world.getRoadContext(this.player.z, this.player.x);
      this.updateDrivingCamera(dt, roadContext.alleySide);
      this.distance = Math.max(this.distance, -this.player.z);
      this.maxSpeed = Math.max(this.maxSpeed, update.speedKmh);
      this.world.update(this.player.z, this.elapsed);
      this.streetLife.update(this.player.z, this.elapsed, dt);
      this.traffic.update(dt, this.player.x, this.player.z, 0, false, false, roadContext.alleySide);
      this.hudTimer -= dt;
      if (this.hudTimer <= 0) this.emitHud();

      if (this.beatdownTimer <= 0) {
        this.beatdownTimer = 0;
        this.beatdownFinal = false;
        this.callbacks.onBeatdown(false, this.crowdGrabbed, false);
        if (final) {
          this.finishRun('crowd-grab');
          return;
        }
        const alleySide = this.world.getRoadContext(this.player.z, this.player.x).alleySide;
        this.traffic.breakCrowd(this.player.x, this.player.z, alleySide);
        this.wasBeingChased = this.traffic.getCrowdCount() > 0;
        const remaining = Math.max(0, 3 - this.crowdGrabbed);
        this.callbacks.onNotify(`😤 被街坊教训完，仲差 ${remaining} 次就埋单，快啲扭电门走人！`, 'danger');
        this.emitHud(true);
      }
      return;
    }

    // Feed the current junction state into the scooter before integrating movement.
    const approachRoad = this.world.getRoadContext(this.player.z, this.player.x);
    this.player.setRoadContext(approachRoad);
    const input = this.readInput();
    const update = this.player.update(dt, input);
    const roadContext = this.world.getRoadContext(this.player.z, this.player.x);
    this.updateDrivingCamera(dt, roadContext.alleySide);
    this.distance = Math.max(this.distance, -this.player.z);
    this.maxSpeed = Math.max(this.maxSpeed, update.speedKmh);
    this.world.update(this.player.z, this.elapsed);
    this.streetLife.update(this.player.z, this.elapsed, dt);

    if (roadContext.junctionName && roadContext.junctionName !== this.lastJunctionName) {
      this.lastJunctionName = roadContext.junctionName;
      this.callbacks.onNotify(`🛣️ ${roadContext.junctionName}：左右扭车头，可以拐入巷口！`, 'normal');
    } else if (!roadContext.junctionName && this.lastJunctionName) {
      this.lastJunctionName = '';
    }
    if (roadContext.alleySide !== this.lastAlleySide) {
      if (roadContext.alleySide !== 0) {
        this.callbacks.onNotify(`🛵 拐入${roadContext.junctionName}！巷入面有摊档同街坊，小心驾驶`, 'good');
      } else if (this.lastAlleySide !== 0) {
        this.callbacks.onNotify('↩️ 已经返回主路，继续扭电门！', 'normal');
      }
      this.lastAlleySide = roadContext.alleySide;
    }

    const pad = this.world.getPadAt(this.player.z, this.player.x);
    if (pad) {
      this.world.consumePad(pad.id);
      const before = this.player.battery;
      this.player.charge(0.28);
      this.player.nitro = clamp(this.player.nitro + 0.28, 0, 1);
      const restored = Math.round((this.player.battery - before) * 100);
      this.audio.charge();
      this.callbacks.onImpact({
        amount: 0,
        label: `街边换电成功 · 电量 +${restored}%`,
        combo: this.comboStreak,
        wrongSide: false,
        nearMiss: true,
        big: false,
      });
      this.callbacks.onNotify('⚡ 换电完成！又够电继续闯广州', 'good');
    }

    let pedHits: PedestrianHit[] = [];
    if (!this.debugInvulnerable && this.pedestrianHitCooldown <= 0) {
      pedHits = this.streetLife.checkPedestrianHits(
        this.player.x,
        this.player.z,
        this.player.getCollisionHalfWidth(),
        this.player.getCollisionHalfLength(),
      );
    }
    if (pedHits.length > 0) {
      this.handlePedestrianHit(pedHits[0]);
      if (this.state !== 'playing') return;
    }

    const trafficEvents = this.traffic.update(
      dt,
      this.player.x,
      this.player.z,
      this.player.speed,
      update.boosting,
      false,
      roadContext.alleySide,
    );

    const collisions = this.debugInvulnerable ? [] : this.traffic.checkPlayerCollisions(
      this.player.x,
      this.player.z,
      this.player.getCollisionHalfWidth(),
      this.player.getCollisionHalfLength(),
    );
    for (const vehicle of collisions) {
      if (vehicle.fatal) {
        this.audio.impact(true);
        this.callbacks.onFlash('danger');
        this.finishRun(vehicle.kind === 'truck' ? 'truck' : 'bus');
        return;
      }
      if (vehicle.hit) continue;
      this.traffic.markCollision(vehicle, this.player.x);
      this.handleCarCollision(vehicle);
      if (this.state !== 'playing') return;
    }

    for (const vehicle of trafficEvents.nearMisses) {
      if (!vehicle.hit) this.handleNearMiss(vehicle);
    }

    const grabbed = this.debugInvulnerable ? 0 : this.traffic.consumeChasers(this.player.x, this.player.z);
    if (grabbed > 0) {
      this.crowdCollision();
      if (this.state !== 'playing') return;
    }

    const chasingNow = this.traffic.getCrowdCount();
    if (grabbed === 0 && this.wasBeingChased && chasingNow === 0 && this.crowdGrabbed < 3) {
      this.audio.nearMiss();
      this.callbacks.onNotify('✅ 成功甩开街坊！电门够狠，巷口够熟路', 'good');
    }
    this.wasBeingChased = chasingNow > 0;

    if (this.comboTimer > 0) {
      this.comboTimer = Math.max(0, this.comboTimer - dt);
      if (this.comboTimer === 0) this.comboStreak = 1;
    }

    const zoneIndex = this.world.zoneForZ(this.player.z);
    if (zoneIndex !== this.lastZoneIndex) {
      this.lastZoneIndex = zoneIndex;
      this.callbacks.onZoneChange(ZONES[zoneIndex], zoneIndex);
      this.callbacks.onNotify(`📍 进入 ${ZONES[zoneIndex]} · ${ZONE_SUBTITLES[ZONES[zoneIndex]]}`, 'normal');
    }

    this.nearestFatal = this.traffic.getNearestFatal(this.player.x, this.player.z);
    this.hudTimer -= dt;
    if (this.hudTimer <= 0) this.emitHud();
  }

  private updateDrivingCamera(dt: number, alleySide: -1 | 0 | 1 = 0): void {
    const px = this.player.x;
    const pz = this.player.z;
    const speedRatio = clamp(Math.abs(this.player.speed) / 22.5, 0, 1.35);
    const shake = this.player.shake;
    const shakeX = shake > 0 ? Math.sin(this.elapsed * 91) * shake * 0.06 : 0;
    const shakeY = shake > 0 ? Math.sin(this.elapsed * 73 + 1.2) * shake * 0.05 : 0;
    const smooth = (rate: number): number => 1 - Math.exp(-dt * rate);

    if (this.cameraMode === 'first') {
      // First-person view sits over the handlebars and turns down the alley with the scooter.
      this.player.riderGroup.visible = false;
      if (alleySide !== 0) {
        this.camera.position.x = lerp(this.camera.position.x, px + alleySide * 0.18 + shakeX, smooth(18));
        this.camera.position.y = lerp(this.camera.position.y, 2.36 + shakeY, smooth(18));
        this.camera.position.z = lerp(this.camera.position.z, pz + this.player.steer * 0.18, smooth(18));
        this.camera.lookAt(px + alleySide * 18, 2.08, pz);
      } else {
        this.camera.position.x = lerp(this.camera.position.x, px + this.player.steer * 0.16 + shakeX, smooth(18));
        this.camera.position.y = lerp(this.camera.position.y, 2.36 + shakeY, smooth(18));
        this.camera.position.z = pz + 0.22;
        this.camera.lookAt(px + this.player.steer * 2.2, 2.08, pz - 18);
      }
      this.camera.fov = 71 + speedRatio * 3.5;
    } else if (this.cameraMode === 'far') {
      // Elevated wide-angle view keeps the scooter and the lane ahead in frame.
      this.player.riderGroup.visible = true;
      if (alleySide !== 0) {
        const back = 12.4 + speedRatio * 1.3;
        this.camera.position.x = lerp(this.camera.position.x, px - alleySide * back + shakeX, smooth(5));
        this.camera.position.y = lerp(this.camera.position.y, 6.8 + shakeY, smooth(5));
        this.camera.position.z = lerp(this.camera.position.z, pz + 4.7, smooth(5));
        this.camera.lookAt(px + alleySide * 9.5, 0.75, pz);
      } else {
        this.camera.position.x = lerp(this.camera.position.x, px * 0.58 + shakeX, smooth(5));
        this.camera.position.y = lerp(this.camera.position.y, 7.45 + shakeY, smooth(5));
        this.camera.position.z = pz + 13.4;
        this.camera.lookAt(px * 0.82, 0.55, pz - 22);
      }
      this.camera.fov = 65;
    } else if (alleySide !== 0) {
      // In a side alley, swing the chase camera behind the scooter's new direction of travel.
      this.player.riderGroup.visible = true;
      const back = 6.75 + speedRatio * 1.05;
      this.camera.position.x = lerp(this.camera.position.x, px - alleySide * back + shakeX, smooth(5.5));
      this.camera.position.y = lerp(this.camera.position.y, 3.25 + speedRatio * 0.12 + shakeY, smooth(7));
      this.camera.position.z = lerp(this.camera.position.z, pz + 1.35 + speedRatio * 0.25, smooth(5.5));
      this.camera.lookAt(px + alleySide * 10.5, 1.05, pz);
      this.camera.fov = 60 + speedRatio * 5 + (this.player.boosting ? 1.8 : 0);
    } else {
      // Chase camera is anchored to the scooter in Z so the world visibly travels past it.
      this.player.riderGroup.visible = true;
      this.camera.position.x = lerp(this.camera.position.x, px * 0.8 + this.player.steer * 0.36 + shakeX, smooth(7));
      this.camera.position.y = lerp(this.camera.position.y, 3.35 + speedRatio * 0.14 + shakeY, smooth(7));
      this.camera.position.z = pz + 7.15 + speedRatio * 1.05;
      this.camera.lookAt(px * 0.92, 1.08, pz - 10.5);
      this.camera.fov = 60 + speedRatio * 5 + (this.player.boosting ? 1.8 : 0);
    }
    this.camera.updateProjectionMatrix();
  }

  private updateOver(dt: number): void {
    this.world.update(this.player.z, this.elapsed);
    this.streetLife.update(this.player.z, this.elapsed, dt);
    const orbit = this.elapsed * 0.2;
    const target = new THREE.Vector3(
      this.player.x + Math.sin(orbit) * 4.4,
      3.9 + Math.sin(orbit * 0.7) * 0.25,
      this.player.z + 7.8 + Math.cos(orbit) * 1.2,
    );
    this.camera.position.lerp(target, 1 - Math.exp(-dt * 1.2));
    this.camera.lookAt(this.player.x, 1.05, this.player.z - 5.5);
    this.player.riderGroup.visible = true;
  }
  private handleCarCollision(vehicle: TrafficVehicle): void {
    this.comboCool = 0.35;
    this.comboStreak = this.comboTimer > 0 ? Math.min(9, this.comboStreak + 1) : 1;
    this.comboTimer = 4.8;
    this.maxStreak = Math.max(this.maxStreak, this.comboStreak);
    const multiplier = 1 + (this.comboStreak - 1) * 0.5;
    const amount = Math.max(100, Math.round((vehicle.value * multiplier) / 10) * 10);
    this.loss += amount;
    this.collisions += 1;

    const direction = this.player.x - vehicle.x || 1;
    this.player.applyImpact(direction);
    this.audio.impact(false);
    this.callbacks.onFlash('hit');
    this.callbacks.onImpact({
      amount,
      label: VEHICLE_LABELS[vehicle.kind],
      combo: this.comboStreak,
      wrongSide: false,
      nearMiss: false,
      big: vehicle.kind === 'vip' || this.comboStreak >= 3,
    });
    this.emitHud(true);
  }

  private handlePedestrianHit(hit: PedestrianHit): void {
    this.comboStreak = 1;
    this.comboTimer = 0;
    const amount = 600;
    this.loss += amount;
    this.collisions += 1;

    const direction = this.player.x - hit.x || 1;
    this.player.applyImpact(direction);
    this.audio.impact(false);
    this.callbacks.onFlash('hit');
    this.callbacks.onImpact({
      amount,
      label: `撞倒${hit.label}`,
      combo: this.comboStreak,
      wrongSide: false,
      nearMiss: false,
      big: false,
    });

    this.pedestrianHitCooldown = 1.1;
    const alleySide = this.world.getRoadContext(this.player.z, this.player.x).alleySide;
    const slots = Math.max(0, 3 - this.traffic.getCrowdCount());
    const toSpawn = Math.min(2, slots);
    let spawned = 0;
    for (let i = 0; i < toSpawn; i += 1) {
      if (this.traffic.spawnCrowd(this.player.x, this.player.z, this.player.speed, alleySide)) spawned += 1;
    }
    this.wasBeingChased = this.traffic.getCrowdCount() > 0;
    if (spawned > 0) {
      this.callbacks.onNotify(`🏃 撞倒${hit.label}！${spawned} 名街坊追紧嚟，扭电门甩开佢！`, 'danger');
    } else {
      this.callbacks.onNotify(`🏃 撞倒${hit.label}！街坊追紧嚟，快啲甩开佢！`, 'danger');
    }
    this.emitHud(true);
  }

  private handleNearMiss(vehicle: TrafficVehicle): void {
    const multiplier = 1 + Math.max(0, this.comboStreak - 1) * 0.35;
    const amount = Math.max(100, Math.round((188 * multiplier) / 10) * 10);
    this.loss += amount;
    this.comboTimer = Math.max(this.comboTimer, 2.6);
    this.audio.nearMiss();
    this.callbacks.onImpact({
      amount,
      label: `险过剃头 · ${VEHICLE_LABELS[vehicle.kind]}`,
      combo: this.comboStreak,
      wrongSide: false,
      nearMiss: true,
      big: false,
    });
  }

  private crowdCollision(): void {
    if (this.state !== 'playing' || this.beatdownTimer > 0) return;
    this.crowdGrabbed = Math.min(3, this.crowdGrabbed + 1);
    this.comboStreak = 1;
    this.comboTimer = 0;
    const final = this.crowdGrabbed >= 3;
    this.player.applyCrowdGrab();
    this.audio.impact(false);
    this.audio.beatdown(final);
    this.callbacks.onFlash('hit');
    this.beatdownTimer = final ? 1.6 : 1.25;
    this.beatdownFinal = final;
    this.traffic.startBeatdown(this.player.x, this.player.z, final);
    this.wasBeingChased = true;
    this.callbacks.onBeatdown(true, this.crowdGrabbed, final);
    this.callbacks.onNotify(
      final
        ? '🧍 第三次被街坊捉到，当街暴打！'
        : `🧍 被街坊按低暴打！仲差 ${3 - this.crowdGrabbed} 次就埋单，快啲甩身走人`,
      'danger',
    );
    this.emitHud(true);
  }
  private finishRun(reason: RunResult['reason']): void {
    if (this.state !== 'playing') return;
    this.state = 'over';
    this.activeInputsClear();
    this.beatdownTimer = 0;
    this.beatdownFinal = false;
    this.wasBeingChased = false;
    this.callbacks.onBeatdown(false, this.crowdGrabbed, false);
    this.traffic.endChase();
    this.player.boostLight.intensity = 0;
    if (this.comboTimer > 0) this.comboStreak = Math.max(1, this.comboStreak);

    const zone = ZONES[this.lastZoneIndex] ?? ZONES[0];
    let reasonLabel = '';
    let headline = '';
    let subhead = '';
    if (reason === 'bus') {
      reasonLabel = '公交一碰即收工';
      headline = `电鸡硬撼 ${zone} 公交，晚高峰提早收工`;
      subhead = `人无事，车有事。${zone}街坊目击全过程，司机落车第一句：你部电鸡几型喔。`;
    } else if (reason === 'truck') {
      reasonLabel = '泥头车死亡半径';
      headline = `泥头车面前，广州电鸡终于识让路`;
      subhead = `红圈警戒线不是装饰。${zone}路口一声巨响，电鸡王今日提前交班。`;
    } else if (reason === 'crowd') {
      reasonLabel = '街坊围追堵截';
      headline = `撞倒行人惹街坊，电鸡王被围到埋单`;
      subhead = `撞倒行人容易，甩开街坊难。${zone}街坊用脚步证明：广州人讲理，但更讲速度。`;
    } else {
      reasonLabel = '被街坊当街教训三次';
      headline = `被街坊当街教训三次，电鸡王当场埋单`;
      subhead = `撞倒行人容易，甩开街坊难。第三次被追到，${zone}街坊已经收工，电鸡王下次记得扭尽电门。`;
    }

    const distanceMeters = Math.max(0, Math.round(this.distance));
    const roundedLoss = Math.max(0, Math.round(this.loss));
    const walletEarned = Math.max(8, Math.floor(roundedLoss / 140) + Math.floor(distanceMeters / 75) + 6);
    let rating = '合格电鸡仔';
    let ratingNote = '识得避开泥头车，已经赢咗半个广州。';
    if (roundedLoss >= 60000) {
      rating = '羊城传说';
      ratingNote = '一晚蒸发六万蚊，珠江新城啲灯都系你整熄嘅。';
    } else if (roundedLoss >= 30000) {
      rating = '电鸡车神';
      ratingNote = '连撞够狠、走位够飘，街坊见到你都掉头。';
    } else if (roundedLoss >= 12000) {
      rating = '西关快枪手';
      ratingNote = '又敢撞又敢走，晚高峰最怕见到你。';
    } else if (roundedLoss >= 4000) {
      rating = '晚高峰悍将';
      ratingNote = '损失可控，节目效果拉满，下一局可以再放胆啲。';
    }

    const result: RunResult = {
      reason,
      reasonLabel,
      headline,
      subhead,
      loss: roundedLoss,
      distance: distanceMeters,
      maxSpeed: Math.round(this.maxSpeed),
      collisions: this.collisions,
      maxCombo: this.maxStreak,
      walletEarned,
      rating,
      ratingNote,
      zone,
      isNewBest: false,
      name: this.previewConfig.name,
    };
    this.callbacks.onGameOver(result);
  }

  private emitHud(force = false): void {
    if (!force && this.hudTimer > 0) return;
    this.hudTimer = 0.055;
    const pad = this.world.getNextPad(this.player.z);
    const padDistance = pad ? Math.max(0, Math.round(this.player.z - pad.z)) : 0;
    const padAngle = pad
      ? clamp(Math.atan2(pad.x - this.player.x, Math.max(8, padDistance)) * 180 / Math.PI, -55, 55)
      : 0;

    const fatal = this.traffic.getNearestFatal(this.player.x, this.player.z);
    let dangerText = '';
    let dangerLevel: HudState['dangerLevel'] = 'none';
    if (fatal && fatal.distance <= 86) {
      const dangerName = fatal.vehicle.kind === 'truck' ? '泥头车' : '公交';
      if (fatal.distance <= 31) {
        dangerText = `${dangerName}杀到！即刻让开`;
        dangerLevel = 'danger';
      } else {
        dangerText = `${dangerName}在前方 ${Math.round(fatal.distance)} m`;
        dangerLevel = 'warn';
      }
    }

    const minutesTotal = 17 * 60 + 30 + Math.floor(this.runTime * 0.62);
    const hours = Math.floor(minutesTotal / 60) % 24;
    const minutes = minutesTotal % 60;
    const time = `${String(hours).padStart(2, '0')}:${String(minutes).padStart(2, '0')}`;
    const crowd = this.traffic.getCrowdCount();
    const hud: HudState = {
      loss: Math.round(this.loss),
      combo: this.comboStreak,
      comboRatio: clamp(this.comboTimer / 4.8, 0, 1),
      speedKmh: Math.round(this.player.speedKmh),
      reversing: this.player.speed < -0.25,
      batteryRatio: clamp(this.player.battery, 0, 1),
      batteryPercent: Math.round(this.player.battery * 100),
      boosting: this.player.boosting,
      lowBattery: this.player.lowBattery,
      distance: Math.round(this.distance),
      zone: ZONES[this.lastZoneIndex] ?? ZONES[0],
      zoneIndex: this.lastZoneIndex,
      time,
      crowd,
      crowdLimit: 3,
      crowdGrabbed: this.crowdGrabbed,
      bombs: this.bombs,
      targetName: pad ? '换电柜' : '前方换电柜',
      targetDistance: padDistance,
      targetAngle: padAngle,
      dangerText,
      dangerLevel,
    };
    this.lastHud = hud;
    this.callbacks.onHud(hud);
  }

  private readInput(): PlayerInput {
    const held = (action: 'left' | 'right' | 'gas' | 'brake' | 'boost'): boolean => {
      if (this.touchActions.has(action)) return true;
      if (action === 'left') return this.pressedKeys.has('KeyA') || this.pressedKeys.has('ArrowLeft');
      if (action === 'right') return this.pressedKeys.has('KeyD') || this.pressedKeys.has('ArrowRight');
      if (action === 'gas') return this.pressedKeys.has('KeyW') || this.pressedKeys.has('ArrowUp');
      if (action === 'brake') return this.pressedKeys.has('KeyS') || this.pressedKeys.has('ArrowDown');
      return this.pressedKeys.has('Space') || this.pressedKeys.has('ShiftLeft') || this.pressedKeys.has('ShiftRight');
    };
    return {
      left: held('left'),
      right: held('right'),
      gas: held('gas'),
      brake: held('brake'),
      boost: held('boost'),
    };
  }

  private isEditableTarget(target: EventTarget | null): boolean {
    if (!(target instanceof HTMLElement)) return false;
    const tag = target.tagName;
    return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || target.isContentEditable;
  }

  private handleKeyDown = (event: KeyboardEvent): void => {
    if (this.isEditableTarget(event.target)) return;
    const drivingCodes = new Set(['KeyW', 'KeyA', 'KeyS', 'KeyD', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Space', 'ShiftLeft', 'ShiftRight']);
    if (drivingCodes.has(event.code)) {
      event.preventDefault();
      if (this.state === 'playing') this.pressedKeys.add(event.code);
      return;
    }
    if (event.repeat) return;
    if (event.code === 'KeyH') {
      event.preventDefault();
      this.triggerHorn();
    } else if (event.code === 'KeyE') {
      event.preventDefault();
      this.triggerBomb();
    } else if (event.code === 'KeyC') {
      event.preventDefault();
      if (this.state === 'playing' || this.state === 'paused') this.cycleCamera();
    } else if (event.code === 'KeyP' || event.code === 'Escape') {
      if (this.state === 'playing') {
        event.preventDefault();
        this.callbacks.onPauseRequest();
      }
    }
  };

  private handleKeyUp = (event: KeyboardEvent): void => {
    this.pressedKeys.delete(event.code);
  };

  private handleBlur = (): void => {
    this.pressedKeys.clear();
    this.touchActions.clear();
    this.canvas.ownerDocument.querySelectorAll('.touch-btn.is-pressed').forEach((node) => node.classList.remove('is-pressed'));
  };

  private bindKeyboard(): void {
    window.addEventListener('keydown', this.handleKeyDown);
    window.addEventListener('keyup', this.handleKeyUp);
    window.addEventListener('blur', this.handleBlur);
  }

  private bindTouchControls(): void {
    const buttons = Array.from(this.canvas.ownerDocument.querySelectorAll<HTMLElement>('[data-action]'));
    for (const button of buttons) {
      const action = button.dataset.action ?? '';
      const down = (event: PointerEvent): void => {
        event.preventDefault();
        if (this.state !== 'playing') return;
        button.classList.add('is-pressed');
        try {
          button.setPointerCapture(event.pointerId);
        } catch {
          // Synthetic events may not have an active pointer to capture.
        }
        if (action === 'horn') this.triggerHorn();
        else if (action === 'bomb') this.triggerBomb();
        else this.touchActions.add(action);
      };
      const up = (event: PointerEvent): void => {
        event.preventDefault();
        button.classList.remove('is-pressed');
        this.touchActions.delete(action);
      };
      const cancel = (): void => {
        button.classList.remove('is-pressed');
        this.touchActions.delete(action);
      };
      button.addEventListener('pointerdown', down);
      button.addEventListener('pointerup', up);
      button.addEventListener('pointercancel', cancel);
      button.addEventListener('lostpointercapture', cancel);
      button.addEventListener('contextmenu', (event) => event.preventDefault());
      this.boundTouchCleanup.push(() => {
        button.removeEventListener('pointerdown', down);
        button.removeEventListener('pointerup', up);
        button.removeEventListener('pointercancel', cancel);
        button.removeEventListener('lostpointercapture', cancel);
      });
    }
  }

  private activeInputsClear(): void {
    this.pressedKeys.clear();
    this.touchActions.clear();
    this.canvas.ownerDocument.querySelectorAll('.touch-btn.is-pressed').forEach((node) => node.classList.remove('is-pressed'));
  }

  private handleResize = (): void => {
    const width = Math.max(1, window.innerWidth);
    const height = Math.max(1, window.innerHeight);
    this.renderer.setSize(width, height, false);
    this.camera.aspect = width / height;
    this.camera.updateProjectionMatrix();
  };
}