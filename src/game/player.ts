import * as THREE from 'three';
import { getBannerMaterial, getLicensePlateMaterial } from './textures';
import { clamp, lerp, type CameraMode, type RunConfig } from './types';

export interface PlayerInput {
  left: boolean;
  right: boolean;
  gas: boolean;
  brake: boolean;
  boost: boolean;
}

export interface PlayerUpdate {
  speedKmh: number;
  boosting: boolean;
  lowBattery: boolean;
  batteryRatio: number;
}

export interface PlayerRoadContext {
  minX: number;
  maxX: number;
  alleySide: -1 | 0 | 1;
  junctionCenterZ: number | null;
}

const WHEEL_RADIUS = 0.33;
const MAX_REVERSE_SPEED = 3.8;
const REVERSE_ACCELERATION = 7.5;

function makeBox(w: number, h: number, d: number, material: THREE.Material, x: number, y: number, z: number): THREE.Mesh {
  const mesh = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), material);
  mesh.position.set(x, y, z);
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  return mesh;
}

function makeCylinder(radius: number, height: number, material: THREE.Material, radialSegments = 12): THREE.Mesh {
  const mesh = new THREE.Mesh(new THREE.CylinderGeometry(radius, radius, height, radialSegments), material);
  mesh.castShadow = true;
  return mesh;
}

export class DianjiPlayer {
  readonly root = new THREE.Group();
  readonly tiltGroup = new THREE.Group();
  readonly modelGroup = new THREE.Group();

  x = 0;
  z = 0;
  speed = 0;
  battery = 1;
  nitro = 1;
  steer = 0;
  lean = 0;
  boosting = false;
  lowBattery = false;
  speedKmh = 0;
  shake = 0;

  private config: RunConfig;
  private maxSpeed = 22.5;
  private acceleration = 10.8;
  private drainFactor = 1;
  private guardFactor = 1;
  private wobble = 0;
  private bob = 0;
  private alleyYaw = 0;
  private roadContext: PlayerRoadContext = { minX: -6.9, maxX: 6.9, alleySide: 0, junctionCenterZ: null };
  private readonly bodyMat = new THREE.MeshStandardMaterial({ color: '#ffd12a', roughness: 0.38, metalness: 0.22 });
  private readonly bodyAccentMat = new THREE.MeshStandardMaterial({ color: '#1a241d', roughness: 0.62, metalness: 0.12 });
  private readonly seatMat = new THREE.MeshStandardMaterial({ color: '#161c19', roughness: 0.9 });
  private readonly metalMat = new THREE.MeshStandardMaterial({ color: '#aab6b4', roughness: 0.28, metalness: 0.72 });
  private readonly tireMat = new THREE.MeshStandardMaterial({ color: '#121614', roughness: 0.94 });
  private readonly jacketMat = new THREE.MeshStandardMaterial({ color: '#1d2922', roughness: 0.82 });
  private readonly vestMat = new THREE.MeshStandardMaterial({ color: '#ffd12a', roughness: 0.72, emissive: '#8a6400', emissiveIntensity: 0.16 });
  private readonly skinMat = new THREE.MeshStandardMaterial({ color: '#e5ad7d', roughness: 0.84 });
  private readonly helmetMat = new THREE.MeshStandardMaterial({ color: '#202d25', roughness: 0.38, metalness: 0.22 });
  private readonly glassMat = new THREE.MeshStandardMaterial({ color: '#163540', roughness: 0.16, metalness: 0.45, emissive: '#102d37', emissiveIntensity: 0.3 });
  private readonly frontWheel = new THREE.Group();
  private readonly rearWheel = new THREE.Group();
  private readonly steerGroup = new THREE.Group();
  readonly riderGroup = new THREE.Group();
  private readonly shadow: THREE.Mesh;
  private readonly boostFlame: THREE.Mesh;
  readonly boostLight: THREE.PointLight;
  private readonly boxMat: THREE.MeshStandardMaterial;
  private readonly rimMat: THREE.MeshStandardMaterial;

  constructor(scene: THREE.Scene, initialConfig?: Partial<RunConfig>) {
    this.config = {
      name: initialConfig?.name ?? '无名车神',
      paint: initialConfig?.paint ?? 'yellow',
      upgrades: initialConfig?.upgrades ?? { motor: 0, battery: 0, guard: 0 },
      muted: initialConfig?.muted ?? false,
    };

    this.root.add(this.tiltGroup);
    this.tiltGroup.add(this.modelGroup);
    this.boxMat = new THREE.MeshStandardMaterial({ color: '#ffd12a', roughness: 0.58, metalness: 0.12 });
    this.rimMat = new THREE.MeshStandardMaterial({ color: '#f0f4ed', roughness: 0.36, metalness: 0.58 });
    this.buildScooter();
    this.buildRider();

    const shadowMat = new THREE.MeshBasicMaterial({ color: '#07100c', transparent: true, opacity: 0.27, depthWrite: false });
    this.shadow = new THREE.Mesh(new THREE.CircleGeometry(1, 20), shadowMat);
    this.shadow.rotation.x = -Math.PI / 2;
    this.shadow.position.y = 0.045;
    this.shadow.scale.set(0.9, 2.0, 1);
    this.root.add(this.shadow);

    this.boostFlame = new THREE.Mesh(
      new THREE.ConeGeometry(0.2, 1.15, 8, 1, true),
      new THREE.MeshBasicMaterial({ color: '#ff7a4c', transparent: true, opacity: 0.86, blending: THREE.AdditiveBlending, depthWrite: false }),
    );
    this.boostFlame.rotation.x = Math.PI / 2;
    this.boostFlame.position.set(0, 0.52, 1.25);
    this.boostFlame.visible = false;
    this.tiltGroup.add(this.boostFlame);

    this.boostLight = new THREE.PointLight('#ff6a3d', 0, 7, 2);
    this.boostLight.position.set(0, 0.6, 1.0);
    this.tiltGroup.add(this.boostLight);

    scene.add(this.root);
    this.configure(this.config);
    this.reset();
  }

  configure(config: RunConfig): void {
    this.config = { ...config, upgrades: { ...config.upgrades } };
    this.maxSpeed = 22.5 + config.upgrades.motor * 2.05;
    this.acceleration = 10.8 + config.upgrades.motor * 1.35;
    this.drainFactor = 1 - config.upgrades.battery * 0.115;
    this.guardFactor = 1 - config.upgrades.guard * 0.12;
    this.bodyMat.color.set(config.paint);
    // The insulated delivery box keeps its recognisable 美饿外卖 yellow.
    this.boxMat.color.set('#ffd12a');
    this.vestMat.color.set(config.paint);
    this.rimMat.color.set(config.paint).offsetHSL(0.02, -0.12, 0.35);
  }

  setRoadContext(context: PlayerRoadContext): void {
    this.roadContext = context;
  }

  reset(): void {
    this.x = 0;
    this.z = 0;
    this.speed = 5.2;
    this.battery = 1;
    this.nitro = 1;
    this.steer = 0;
    this.lean = 0;
    this.boosting = false;
    this.lowBattery = false;
    this.speedKmh = Math.abs(5.2) * 3.6;
    this.shake = 0;
    this.wobble = 0;
    this.bob = 0;
    this.alleyYaw = 0;
    this.roadContext = { minX: -6.9, maxX: 6.9, alleySide: 0, junctionCenterZ: null };
    this.root.position.set(this.x, 0, this.z);
    this.root.rotation.set(0, 0, 0);
    this.tiltGroup.rotation.set(0, 0, 0);
    this.modelGroup.position.y = 0;
  }

  update(dt: number, input: PlayerInput): PlayerUpdate {
    const batteryRatio = clamp(this.battery, 0, 1);
    this.lowBattery = batteryRatio < 0.18;
    const speedRatio = clamp(Math.abs(this.speed) / this.maxSpeed, 0, 1.35);
    const batteryLimit = this.lowBattery ? lerp(0.38, 0.7, clamp(batteryRatio / 0.18, 0, 1)) : 1;
    const throttleAllowed = input.gas && this.battery > 0.002;
    const wantBoost = input.boost && throttleAllowed && this.nitro > 0.015 && this.speed > 1.4;
    this.boosting = wantBoost;
    const boostMax = this.boosting ? 1.34 : 1;
    const targetMax = this.maxSpeed * batteryLimit * boostMax;

    if (throttleAllowed) {
      if (this.speed < targetMax) {
        const force = this.acceleration * (this.boosting ? 1.72 : 1) * (this.lowBattery ? 0.56 : 1);
        const taper = 1 - clamp(Math.max(0, this.speed) / targetMax, 0, 1) * 0.44;
        this.speed += force * taper * dt;
      } else {
        this.speed = Math.max(targetMax, this.speed - 7.5 * dt);
      }
    } else if (input.brake) {
      // S first scrubs speed, then keeps holding S to back the scooter out.
      if (this.speed > 0.25) {
        this.speed = Math.max(0, this.speed - 25 * dt);
      } else {
        this.speed = Math.max(-MAX_REVERSE_SPEED, this.speed - REVERSE_ACCELERATION * dt);
      }
    } else {
      const rolling = (3.2 + Math.abs(this.speed) * 0.055) * dt;
      if (this.speed > 0) this.speed = Math.max(0, this.speed - rolling);
      else if (this.speed < 0) this.speed = Math.min(0, this.speed + rolling);
    }
    if (this.speed > targetMax && !this.boosting) this.speed -= 9 * dt;
    this.speed = clamp(this.speed, -MAX_REVERSE_SPEED, this.maxSpeed * 1.47);

    const steerInput = (input.right ? 1 : 0) - (input.left ? 1 : 0);
    const steerAlpha = 1 - Math.exp(-dt * (steerInput === 0 ? 8 : 11));
    this.steer = lerp(this.steer, steerInput, steerAlpha);
    const lateralSpeed = (5.9 + speedRatio * 4.3) * (this.lowBattery ? 0.78 : 1) * (this.roadContext.junctionCenterZ !== null ? 1.18 : 1);
    const alleySide = this.roadContext.alleySide;
    if (alleySide !== 0 && this.roadContext.junctionCenterZ !== null) {
      // The cross street becomes a side alley: gas carries the scooter down the lane,
      // while steering lets the rider dive in or pull back out to the main road.
      const alleyPull = this.boosting ? 0.34 : 0.26;
      let pull = 0;
      if (input.gas && this.speed > 0) pull = alleySide * Math.min(this.speed, 16) * alleyPull;
      else if (input.brake && this.speed < -0.05) pull = alleySide * Math.max(this.speed, -MAX_REVERSE_SPEED) * 0.38;
      this.x += (pull + this.steer * (9.4 + speedRatio * 4.2)) * dt;
      const laneZ = this.roadContext.junctionCenterZ + this.steer * 1.35;
      this.z = lerp(this.z, laneZ, 1 - Math.exp(-dt * 4.8));
    } else {
      this.x += this.steer * lateralSpeed * dt;
      this.z -= this.speed * dt;
    }
    if (this.x < this.roadContext.minX || this.x > this.roadContext.maxX) {
      this.x = clamp(this.x, this.roadContext.minX, this.roadContext.maxX);
      this.speed *= 0.985;
      this.wobble = Math.max(this.wobble, 0.28);
    }
    this.bob += dt * (5.5 + speedRatio * 10);
    const targetLean = this.steer * clamp(Math.abs(this.speed) / this.maxSpeed, 0, 1.2) * (this.boosting ? 0.52 : 0.42);
    this.lean = lerp(this.lean, targetLean, 1 - Math.exp(-dt * 8));
    this.wobble = Math.max(0, this.wobble - dt * 2.2);
    this.shake = Math.max(0, this.shake - dt * 2.5);

    const wheelSpin = this.speed * dt / WHEEL_RADIUS;
    this.frontWheel.rotation.x -= wheelSpin;
    this.rearWheel.rotation.x -= wheelSpin;

    const wobbleSwing = Math.sin(this.bob * 2.8) * this.wobble * 0.16;
    const targetAlleyYaw = alleySide === 0 ? 0 : -alleySide * Math.PI / 2;
    this.alleyYaw = lerp(this.alleyYaw, targetAlleyYaw, 1 - Math.exp(-dt * 7.5));
    this.root.position.set(this.x, 0, this.z);
    this.root.rotation.y = this.alleyYaw + (-this.steer * 0.13 + wobbleSwing * 0.3) * (alleySide === 0 ? 1 : 0.42);
    this.tiltGroup.rotation.z = -this.lean + wobbleSwing;
    const pitchInput = throttleAllowed ? -0.022 : input.brake && this.speed < -0.05 ? 0.026 : 0.018;
    this.tiltGroup.rotation.x = clamp(pitchInput + this.wobble * Math.sin(this.bob * 3.2) * 0.04, -0.07, 0.07);
    this.modelGroup.position.y = Math.sin(this.bob) * (0.008 + speedRatio * 0.009);
    this.steerGroup.rotation.y = -this.steer * 0.42;
    this.riderGroup.rotation.z = -this.steer * 0.1;
    this.riderGroup.rotation.x = 0.06 + clamp(Math.abs(this.speed) / this.maxSpeed, 0, 1) * 0.09;

    this.boostFlame.visible = this.boosting;
    if (this.boosting) {
      const flicker = 0.82 + Math.sin(this.bob * 5.2) * 0.18;
      this.boostFlame.scale.set(flicker, 1.05 + Math.random() * 0.4, flicker);
      this.boostFlame.position.x = Math.sin(this.bob * 7.4) * 0.08;
      this.boostLight.intensity = 2.6 + Math.sin(this.bob * 6) * 0.7;
      this.nitro = Math.max(0, this.nitro - dt * 0.23);
    } else {
      this.boostLight.intensity = 0;
      this.nitro = Math.min(1, this.nitro + dt * 0.062);
    }

    const baseDrain = 0.0102 + (throttleAllowed ? 0.0065 : 0) + (this.boosting ? 0.028 : 0);
    this.battery = Math.max(0, this.battery - baseDrain * this.drainFactor * dt);
    this.speedKmh = Math.abs(this.speed) * 3.6;

    return { speedKmh: this.speedKmh, boosting: this.boosting, lowBattery: this.lowBattery, batteryRatio: this.battery };
  }

  applyImpact(direction = 1): void {
    this.speed *= 0.58 + 0.1 * this.guardFactor;
    this.wobble = 1;
    this.shake = 1;
    this.x = clamp(this.x + Math.sign(direction || 1) * 0.38, this.roadContext.minX, this.roadContext.maxX);
  }

  applyCrowdGrab(): void {
    this.speed *= 0.42;
    this.wobble = 1.2;
    this.shake = 1.35;
  }

  applyBeatdownShake(intensity = 0.8): void {
    this.wobble = Math.max(this.wobble, intensity);
    this.shake = Math.max(this.shake, intensity * 1.15);
  }

  charge(amount = 0.27): void {
    this.battery = clamp(this.battery + amount, 0, 1);
  }

  updateCamera(camera: THREE.PerspectiveCamera, mode: CameraMode, dt: number, attractTime: number): void {
    if (mode === 'first') {
      const targetX = this.x + this.steer * 2.6;
      const cameraY = 1.72 + Math.sin(this.bob) * 0.015;
      camera.position.lerp(new THREE.Vector3(this.x, cameraY, this.z - 0.08), 1 - Math.exp(-dt * 24));
      camera.lookAt(targetX, 1.42, this.z - 12);
      camera.rotation.z = -this.lean * 0.34 + (Math.random() - 0.5) * this.shake * 0.035;
      camera.fov = 70 + (this.boosting ? 6 : 0);
      camera.updateProjectionMatrix();
      this.riderGroup.visible = false;
      return;
    }

    this.riderGroup.visible = true;
    const ratio = clamp(Math.abs(this.speed) / this.maxSpeed, 0, 1.2);
    const far = mode === 'far';
    const back = far ? 11.8 + ratio * 1.4 : 6.6 + ratio * 1.15;
    const height = far ? 5.0 + ratio * 0.4 : 2.95 + ratio * 0.3;
    const sway = Math.sin(attractTime * 0.75) * 0.16;
    const desired = new THREE.Vector3(
      this.x - this.steer * (far ? 0.5 : 0.95) + sway * 0.3,
      height,
      this.z + back,
    );
    const alpha = 1 - Math.exp(-dt * (far ? 4.5 : 6.8));
    camera.position.lerp(desired, alpha);
    const lookTarget = new THREE.Vector3(this.x + this.steer * 1.15, far ? 0.72 : 1.06, this.z - (far ? 10.5 : 8.8));
    camera.lookAt(lookTarget);
    camera.rotation.z += -this.lean * 0.16 + (Math.random() - 0.5) * this.shake * 0.028;
    camera.fov = lerp(camera.fov, (far ? 56 : 60) + (this.boosting ? 6 : 0), 1 - Math.exp(-dt * 6));
    camera.updateProjectionMatrix();
  }

  getCollisionHalfWidth(): number {
    return 0.58;
  }

  getCollisionHalfLength(): number {
    return 1.2;
  }

  private buildScooter(): void {
    const m = this.modelGroup;

    // Rear wheel and drivetrain.
    this.rearWheel.position.set(0, WHEEL_RADIUS, 0.72);
    this.rearWheel.add(this.createWheel(0.17));
    m.add(this.rearWheel);
    m.add(makeBox(0.16, 0.16, 0.64, this.metalMat, 0, 0.5, 0.45));

    // Front fork, mudguard and wheel sit inside the steering assembly.
    this.steerGroup.position.set(0, 0, -0.68);
    this.steerGroup.add(makeBox(0.12, 0.82, 0.12, this.metalMat, 0, 0.68, 0));
    this.steerGroup.add(makeBox(0.64, 0.5, 0.22, this.bodyMat, 0, 0.91, 0.04));
    const shield = makeBox(0.66, 0.74, 0.2, this.bodyMat, 0, 0.92, -0.01);
    shield.rotation.x = -0.14;
    this.steerGroup.add(shield);
    this.steerGroup.add(makeBox(0.92, 0.07, 0.07, this.metalMat, 0, 1.27, 0.02));
    this.steerGroup.add(makeBox(0.13, 0.2, 0.12, this.bodyAccentMat, -0.46, 1.27, 0.02));
    this.steerGroup.add(makeBox(0.13, 0.2, 0.12, this.bodyAccentMat, 0.46, 1.27, 0.02));
    const headlight = makeBox(0.38, 0.22, 0.08, new THREE.MeshStandardMaterial({ color: '#fff4bd', roughness: 0.2, emissive: '#ffe694', emissiveIntensity: 2.4 }), 0, 1.02, -0.14);
    this.steerGroup.add(headlight);
    const dash = makeBox(0.36, 0.25, 0.06, this.glassMat, 0, 1.38, -0.01);
    dash.rotation.x = -0.3;
    this.steerGroup.add(dash);
    this.frontWheel.position.set(0, WHEEL_RADIUS, 0);
    this.frontWheel.add(this.createWheel(0.16));
    this.steerGroup.add(this.frontWheel);
    const mudguard = makeBox(0.28, 0.08, 0.72, this.bodyMat, 0, 0.63, 0.02);
    mudguard.rotation.x = 0.05;
    this.steerGroup.add(mudguard);
    m.add(this.steerGroup);

    // Main scooter frame and body panels.
    m.add(makeBox(0.56, 0.12, 1.28, this.bodyAccentMat, 0, 0.4, 0.06));
    m.add(makeBox(0.58, 0.12, 1.16, this.bodyMat, 0, 0.48, 0.08));
    m.add(makeBox(0.62, 0.5, 0.82, this.bodyMat, 0, 0.69, 0.5));
    m.add(makeBox(0.6, 0.16, 0.76, this.seatMat, 0, 0.98, 0.46));
    m.add(makeBox(0.52, 0.16, 0.62, this.bodyMat, 0, 0.83, 0.86));
    m.add(makeBox(0.68, 0.07, 0.06, this.metalMat, 0, 1.04, 0.83));
    m.add(makeBox(0.28, 0.1, 0.06, new THREE.MeshStandardMaterial({ color: '#ff3b30', emissive: '#ff1e17', emissiveIntensity: 2.1 }), 0, 0.77, 1.17));
    m.add(makeBox(0.46, 0.15, 0.035, new THREE.MeshStandardMaterial({ color: '#e5f0dd', roughness: 0.5, emissive: '#9ab78d', emissiveIntensity: 0.2 }), 0, 0.52, 1.19));

    // 美饿外卖 insulated delivery box. Every label faces outward on a FrontSide plane.
    const box = makeBox(0.78, 0.64, 0.7, this.boxMat, 0, 1.36, 0.88);
    m.add(box);
    m.add(makeBox(0.82, 0.08, 0.74, this.bodyAccentMat, 0, 1.69, 0.88));
    const label = getBannerMaterial('美饿外卖', '#ffd12a', '#172018');
    const backLabel = new THREE.Mesh(new THREE.PlaneGeometry(0.66, 0.42), label);
    backLabel.position.set(0, 1.38, 1.255);
    m.add(backLabel);
    const leftLabel = new THREE.Mesh(new THREE.PlaneGeometry(0.58, 0.38), label);
    leftLabel.position.set(-0.414, 1.38, 0.88);
    leftLabel.rotation.y = -Math.PI / 2;
    m.add(leftLabel);
    const rightLabel = new THREE.Mesh(new THREE.PlaneGeometry(0.58, 0.38), label);
    rightLabel.position.set(0.414, 1.38, 0.88);
    rightLabel.rotation.y = Math.PI / 2;
    m.add(rightLabel);
    const plate = new THREE.Mesh(new THREE.PlaneGeometry(0.42, 0.16), getLicensePlateMaterial('粤A·DJ888'));
    plate.position.set(0, 0.76, 1.255);
    m.add(plate);

    // Mirrors.
    for (const side of [-1, 1]) {
      const stalk = makeBox(0.035, 0.32, 0.035, this.metalMat, side * 0.41, 1.47, 0.01);
      stalk.rotation.z = side * -0.32;
      this.steerGroup.add(stalk);
      const mirror = makeBox(0.25, 0.15, 0.07, this.bodyAccentMat, side * 0.52, 1.63, 0.0);
      this.steerGroup.add(mirror);
    }
  }

  private createWheel(width: number): THREE.Group {
    const group = new THREE.Group();
    const tire = makeCylinder(WHEEL_RADIUS, width, this.tireMat, 18);
    tire.rotation.z = Math.PI / 2;
    group.add(tire);
    const rim = makeCylinder(WHEEL_RADIUS * 0.58, width + 0.012, this.rimMat, 14);
    rim.rotation.z = Math.PI / 2;
    group.add(rim);
    const hub = makeCylinder(WHEEL_RADIUS * 0.22, width + 0.025, this.metalMat, 10);
    hub.rotation.z = Math.PI / 2;
    group.add(hub);
    for (let i = 0; i < 5; i += 1) {
      const spoke = makeBox(0.035, 0.44, 0.035, this.metalMat, 0, 0, 0);
      spoke.rotation.x = (i / 5) * Math.PI;
      group.add(spoke);
    }
    return group;
  }

  private buildRider(): void {
    const r = this.riderGroup;
    r.position.set(0, 0, 0.25);
    this.modelGroup.add(r);

    const torso = makeBox(0.62, 0.74, 0.38, this.jacketMat, 0, 1.42, 0.08);
    torso.rotation.x = 0.13;
    r.add(torso);
    const vest = makeBox(0.7, 0.5, 0.54, this.vestMat, 0, 1.42, 0.08);
    vest.rotation.x = 0.13;
    r.add(vest);
    r.add(makeBox(0.6, 0.17, 0.45, this.jacketMat, 0, 1.02, 0.02));
    r.add(makeBox(0.46, 0.2, 0.34, this.skinMat, 0, 1.87, -0.03));

    // Open-face helmet and visor.
    const helmet = new THREE.Mesh(new THREE.SphereGeometry(0.31, 12, 8, 0, Math.PI * 2, 0, Math.PI * 0.72), this.helmetMat);
    helmet.position.set(0, 1.99, -0.05);
    helmet.scale.set(1, 1.04, 1.08);
    helmet.castShadow = true;
    r.add(helmet);
    r.add(makeBox(0.44, 0.13, 0.06, this.glassMat, 0, 2.0, -0.395));

    // Legs straddle the seat.
    for (const side of [-1, 1]) {
      const thigh = makeBox(0.22, 0.24, 0.66, this.jacketMat, side * 0.25, 1.03, -0.25);
      thigh.rotation.x = -0.33;
      r.add(thigh);
      const shin = makeBox(0.2, 0.63, 0.22, this.jacketMat, side * 0.3, 0.67, -0.48);
      shin.rotation.x = 0.13;
      r.add(shin);
      r.add(makeBox(0.27, 0.17, 0.46, this.seatMat, side * 0.3, 0.45, -0.6));
    }

    // Arms reach to the bars.
    for (const side of [-1, 1]) {
      const upper = makeBox(0.2, 0.22, 0.58, this.jacketMat, side * 0.4, 1.5, -0.19);
      upper.rotation.x = 0.18;
      upper.rotation.y = side * 0.18;
      r.add(upper);
      const forearm = makeBox(0.17, 0.17, 0.54, this.jacketMat, side * 0.48, 1.34, -0.63);
      forearm.rotation.x = -0.3;
      forearm.rotation.y = side * 0.12;
      r.add(forearm);
      r.add(makeBox(0.2, 0.18, 0.22, this.skinMat, side * 0.48, 1.27, -0.92));
    }
  }
}
