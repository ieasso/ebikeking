import * as THREE from 'three';
import { createVehicleModel, vehicleBaseValue, type VehicleModel } from './models';
import { getHumanLabelTexture } from './textures';
import { clamp, lerp, type VehicleKind } from './types';
import { LANE_CENTERS, ROAD_HALF_WIDTH } from './world';

export interface TrafficVehicle {
  id: number;
  kind: VehicleKind;
  variant: number;
  model: VehicleModel;
  x: number;
  z: number;
  targetX: number;
  speed: number;
  cruiseSpeed: number;
  lane: number;
  value: number;
  active: boolean;
  hit: boolean;
  passed: boolean;
  wobble: number;
  alertTimer: number;
  alertDir: number;
  respawnDelay: number;
  laneTimer: number;
  fatal: boolean;
  ring: THREE.Mesh | null;
}

export interface TrafficEvents {
  nearMisses: TrafficVehicle[];
}

interface CrowdChaser {
  root: THREE.Group;
  body: THREE.Group;
  legL: THREE.Group;
  legR: THREE.Group;
  armL: THREE.Group;
  armR: THREE.Group;
  label: THREE.Sprite;
  x: number;
  z: number;
  speed: number;
  phase: number;
  active: boolean;
  escapeTimer: number;
  attackTimer: number;
}

const VEHICLE_COLORS = ['#f1ead6', '#b7c0bf', '#2d4657', '#91443d', '#d1ae55', '#e8e8e2', '#3e604b', '#8d5e95'];
const KIND_SEQUENCE: VehicleKind[] = [
  'sedan', 'taxi', 'sedan', 'van', 'bus', 'sedan', 'truck', 'sedan', 'vip', 'taxi',
  'sedan', 'truck', 'bus', 'van', 'sedan', 'sedan', 'taxi', 'truck', 'sedan', 'bus',
  'vip', 'sedan', 'van', 'truck', 'sedan', 'taxi', 'bus', 'sedan', 'truck', 'bus',
];
const CHASER_LIMIT_X = 36.5;

function kindSpeed(kind: VehicleKind): [number, number] {
  switch (kind) {
    case 'bus': return [10.2, 12.2];
    case 'truck': return [9.3, 11.2];
    case 'van': return [12.2, 15.8];
    case 'taxi': return [14.8, 18.4];
    case 'vip': return [16.2, 19.8];
    default: return [12.8, 17.2];
  }
}

function box(w: number, h: number, d: number, color: string, x: number, y: number, z: number, roughness = 0.8): THREE.Mesh {
  const mesh = new THREE.Mesh(
    new THREE.BoxGeometry(w, h, d),
    new THREE.MeshStandardMaterial({ color, roughness, metalness: 0.05 }),
  );
  mesh.position.set(x, y, z);
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  return mesh;
}

export class TrafficSystem {
  readonly vehicles: TrafficVehicle[] = [];
  readonly chasers: CrowdChaser[] = [];
  private lastPlayerZ = 0;
  private elapsed = 0;
  private grabGrace = 0;

  constructor(scene: THREE.Scene) {
    const ringGeometry = new THREE.RingGeometry(2.0, 2.55, 52);
    const ringMaterials = new Map<string, THREE.MeshBasicMaterial>();

    KIND_SEQUENCE.forEach((kind, index) => {
      const variant = index;
      const color = kind === 'taxi' ? '#e6b23c' : VEHICLE_COLORS[index % VEHICLE_COLORS.length];
      const model = createVehicleModel(kind, color, variant);
      model.root.visible = false;
      scene.add(model.root);

      let ring: THREE.Mesh | null = null;
      if (kind === 'bus' || kind === 'truck') {
        const key = kind;
        let material = ringMaterials.get(key);
        if (!material) {
          material = new THREE.MeshBasicMaterial({
            color: kind === 'truck' ? '#ff3b2e' : '#ff572f',
            transparent: true,
            opacity: 0.62,
            side: THREE.DoubleSide,
            depthWrite: false,
            blending: THREE.AdditiveBlending,
          });
          ringMaterials.set(key, material);
        }
        ring = new THREE.Mesh(ringGeometry, material);
        ring.rotation.x = -Math.PI / 2;
        ring.position.y = 0.075;
        ring.scale.set(kind === 'truck' ? 1.72 : 1.55, kind === 'truck' ? 4.3 : 4.2, 1);
        model.root.add(ring);
      }

      const [minSpeed, maxSpeed] = kindSpeed(kind);
      const cruiseSpeed = lerp(minSpeed, maxSpeed, ((index * 37) % 100) / 100);
      this.vehicles.push({
        id: index,
        kind,
        variant,
        model,
        x: 0,
        z: 0,
        targetX: 0,
        speed: cruiseSpeed,
        cruiseSpeed,
        lane: 0,
        value: vehicleBaseValue(kind, variant),
        active: false,
        hit: false,
        passed: false,
        wobble: 0,
        alertTimer: 0,
        alertDir: 1,
        respawnDelay: 0,
        laneTimer: 2 + (index % 7),
        fatal: kind === 'bus' || kind === 'truck',
        ring,
      });
    });

    const chaserColors = ['#b93a2f', '#d18e2d', '#2c8460'];
    for (let i = 0; i < 3; i += 1) this.chasers.push(this.createChaser(scene, i, chaserColors[i]));
  }

  reset(playerZ = 0, attract = false): void {
    this.lastPlayerZ = playerZ;
    this.elapsed = 0;
    this.grabGrace = 0;
    for (const vehicle of this.vehicles) {
      vehicle.active = false;
      vehicle.hit = false;
      vehicle.passed = false;
      vehicle.alertTimer = 0;
      vehicle.respawnDelay = 0;
      vehicle.model.root.visible = false;
      vehicle.model.root.rotation.set(0, 0, 0);
      vehicle.model.root.position.set(0, 0, 0);
      const body = vehicle.model.root.userData.bodyGroup as THREE.Group | undefined;
      if (body) body.rotation.set(0, 0, 0);
    }
    for (const chaser of this.chasers) {
      chaser.active = false;
      chaser.x = 0;
      chaser.z = 0;
      chaser.speed = 0;
      chaser.phase = 0;
      chaser.escapeTimer = 0;
      chaser.attackTimer = 0;
      this.resetChaserPose(chaser);
      chaser.root.visible = false;
      chaser.label.visible = false;
    }
    this.populateInitial(playerZ, attract);
  }

  populateInitial(playerZ: number, attract: boolean): void {
    const laneCursor = [0, 0, 0, 0];
    const fatalPositions: number[] = [];
    const maxCount = attract ? 17 : this.vehicles.length;
    for (let i = 0; i < maxCount; i += 1) {
      const v = this.vehicles[i];
      let lane: number;
      if (v.fatal) lane = i % 2 === 0 ? 0 : 3;
      else lane = (i * 3 + (i % 2)) % 4;
      let z = playerZ - (attract ? 30 : 58) - laneCursor[lane] * (attract ? 24 : 26) - ((i * 17) % 13);
      laneCursor[lane] += 1;
      if (v.fatal) {
        while (fatalPositions.some((other) => Math.abs(other - z) < 18)) z -= 24;
        fatalPositions.push(z);
      }
      const speedMul = v.fatal ? 1 : 0.86 + ((i * 13) % 24) / 100;
      this.activate(v, lane, z, v.cruiseSpeed * speedMul);
      if (attract && i >= 11) {
        v.x += (v.lane % 2 === 0 ? -1 : 1) * 0.45;
        v.targetX = clamp(v.x, -6.25, 6.25);
      }
    }
  }

  update(
    dt: number,
    playerX: number,
    playerZ: number,
    playerSpeed: number,
    boosting: boolean,
    attract = false,
    alleySide: -1 | 0 | 1 = 0,
  ): TrafficEvents {
    this.elapsed += dt;
    this.grabGrace = Math.max(0, this.grabGrace - dt);
    const nearMisses: TrafficVehicle[] = [];
    const previousPlayerZ = this.lastPlayerZ;

    for (const v of this.vehicles) {
      if (!v.active) {
        if (!attract && v.respawnDelay > 0) {
          v.respawnDelay -= dt;
          if (v.respawnDelay <= 0) this.respawn(v, playerZ);
        }
        continue;
      }

      const previousVehicleZ = v.z;
      if (v.alertTimer > 0) v.alertTimer -= dt;
      v.laneTimer -= dt;

      // Simple car-following keeps the four-lane river of traffic from overlapping too visibly.
      if (!attract && !v.hit) {
        let aheadSpeed = Infinity;
        for (const other of this.vehicles) {
          if (other === v || !other.active) continue;
          if (Math.abs(other.x - v.x) > 1.45) continue;
          const gap = v.z - other.z;
          if (gap > 0.5 && gap < 12.5) aheadSpeed = Math.min(aheadSpeed, other.speed * 0.94 + 0.35);
        }
        if (aheadSpeed < Infinity && aheadSpeed < v.speed) v.speed = lerp(v.speed, aheadSpeed, 1 - Math.exp(-dt * 3.5));
      }

      // Gentle ambient lane changes.
      if (!attract && !v.fatal && !v.hit && v.laneTimer <= 0 && v.z < playerZ - 65) {
        v.laneTimer = 5 + ((v.id * 7 + Math.floor(this.elapsed)) % 8);
        if (Math.random() < 0.46) {
          const dir = Math.random() < 0.5 ? -1 : 1;
          const nextLane = clamp(v.lane + dir, 0, LANE_CENTERS.length - 1);
          if (nextLane !== v.lane && !this.laneOccupied(nextLane, v.z, 13, v.id)) {
            v.lane = nextLane;
            v.targetX = LANE_CENTERS[nextLane];
          }
        }
      }

      v.z -= v.speed * dt;
      if (v.wobble > 0.005) v.wobble *= Math.exp(-dt * 2.8);
      else v.wobble = 0;

      const laneAlpha = 1 - Math.exp(-dt * (v.hit ? 2.2 : 1.65));
      if (v.alertTimer > 0) {
        v.speed = lerp(v.speed, v.cruiseSpeed * 0.82, 1 - Math.exp(-dt * 5));
      }
      v.x = lerp(v.x, v.targetX, laneAlpha);
      v.x = clamp(v.x, -ROAD_HALF_WIDTH + 1.5, ROAD_HALF_WIDTH - 1.5);

      const body = v.model.root.userData.bodyGroup as THREE.Group | undefined;
      if (body) {
        body.rotation.z = Math.sin(this.elapsed * 10 + v.id) * v.wobble * 0.16 + (v.hit ? Math.sign(v.x - playerX || 1) * -0.055 : 0);
        body.position.y = Math.sin(this.elapsed * 6 + v.id * 1.7) * (v.hit ? 0.045 : 0.008);
      }
      const yawTarget = clamp((v.targetX - v.x) * 0.08, -0.11, 0.11);
      v.model.root.position.set(v.x, 0, v.z);
      v.model.root.rotation.y = yawTarget;
      for (const wheel of v.model.wheels) wheel.rotation.x -= v.speed * dt / (v.kind === 'bus' || v.kind === 'truck' ? 0.52 : 0.38);

      if (v.model.marker) {
        v.model.marker.rotation.y += dt * 2.4;
        v.model.marker.position.y = 3.35 + Math.sin(this.elapsed * 3.2 + v.id) * 0.15;
      }
      if (v.ring) {
        const pulse = 1 + Math.sin(this.elapsed * 4.6 + v.id) * 0.055;
        v.ring.scale.set((v.kind === 'truck' ? 1.72 : 1.55) * pulse, (v.kind === 'truck' ? 4.3 : 4.2) * pulse, 1);
        (v.ring.material as THREE.MeshBasicMaterial).opacity = 0.5 + Math.sin(this.elapsed * 4.6 + v.id) * 0.17;
      }

      if (!attract && !v.passed && !v.hit) {
        const previousRelative = previousVehicleZ - previousPlayerZ;
        const currentRelative = v.z - playerZ;
        if (previousRelative < 0 && currentRelative >= 0) {
          v.passed = true;
          const lateral = Math.abs(v.x - playerX);
          if (lateral < 3.35 && playerSpeed > v.speed + 0.8) nearMisses.push(v);
        }
      }

      if (v.z > playerZ + 36 || v.z < playerZ - 410) {
        if (attract) {
          v.z = playerZ - 330 - Math.random() * 60;
        } else {
          v.active = false;
          v.model.root.visible = false;
          v.respawnDelay = 0.35 + Math.random() * 1.4;
        }
      }
    }

    this.updateChasers(dt, playerX, playerZ, playerSpeed, boosting, alleySide);
    this.lastPlayerZ = playerZ;
    return { nearMisses };
  }

  checkPlayerCollisions(playerX: number, playerZ: number, halfWidth: number, halfLength: number): TrafficVehicle[] {
    const hits: TrafficVehicle[] = [];
    for (const v of this.vehicles) {
      if (!v.active || v.passed) continue;
      const overlapX = halfWidth + v.model.width * 0.5 - 0.08;
      const overlapZ = halfLength + v.model.length * 0.5 - 0.12;
      if (Math.abs(v.x - playerX) < overlapX && Math.abs(v.z - playerZ) < overlapZ) hits.push(v);
    }
    return hits;
  }

  markCollision(v: TrafficVehicle, playerX: number): void {
    if (v.hit) return;
    v.hit = true;
    v.passed = true;
    v.wobble = 1;
    v.speed *= 0.76;
    const pushDir = v.x >= playerX ? 1 : -1;
    v.targetX = clamp(v.x + pushDir * 1.05, -ROAD_HALF_WIDTH + 1.5, ROAD_HALF_WIDTH - 1.5);
  }

  triggerHorn(playerX: number, playerZ: number): number {
    let count = 0;
    for (const v of this.vehicles) {
      if (!v.active || v.hit || v.fatal) continue;
      const relative = v.z - playerZ;
      if (relative > -4 || relative < -58 || Math.abs(v.x - playerX) > 5.0) continue;
      v.alertTimer = 2.6;
      v.alertDir = v.x >= playerX ? 1 : -1;
      const desired = v.x + v.alertDir * 1.85;
      v.targetX = clamp(desired, -ROAD_HALF_WIDTH + 1.45, ROAD_HALF_WIDTH - 1.45);
      v.speed *= 0.92;
      count += 1;
    }
    return count;
  }

  triggerBomb(playerX: number, playerZ: number): number {
    let count = 0;
    for (const v of this.vehicles) {
      if (!v.active) continue;
      const relative = v.z - playerZ;
      if (relative > -3 || relative < -62 || Math.abs(v.x - playerX) > 8.2) continue;
      v.active = false;
      v.model.root.visible = false;
      v.respawnDelay = 1.2 + Math.random() * 2.2;
      v.alertTimer = 0;
      count += 1;
    }
    return count;
  }

  spawnCrowd(playerX: number, playerZ: number, playerSpeed: number, alleySide: -1 | 0 | 1 = 0): boolean {
    const chaser = this.chasers.find((item) => !item.active);
    if (!chaser) return false;
    const activeCount = this.chasers.reduce((total, item) => total + (item.active ? 1 : 0), 0);
    const side = activeCount % 2 === 0 ? -1 : 1;
    chaser.active = true;
    chaser.escapeTimer = 0;
    if (alleySide !== 0) {
      chaser.x = clamp(playerX - alleySide * (4.2 + activeCount * 0.8), -CHASER_LIMIT_X, CHASER_LIMIT_X);
      chaser.z = playerZ + side * (1.45 + activeCount * 0.35);
    } else {
      chaser.x = clamp(playerX + side * (2.15 + Math.random() * 0.45), -CHASER_LIMIT_X, CHASER_LIMIT_X);
      chaser.z = playerZ + 4.9 + activeCount * 0.8;
    }
    chaser.speed = clamp(playerSpeed * 0.82, 6.4, 12);
    chaser.phase = Math.random() * Math.PI * 2;
    chaser.attackTimer = 0;
    this.resetChaserPose(chaser);
    chaser.root.rotation.y = Math.atan2(playerX - chaser.x, playerZ - chaser.z);
    chaser.root.visible = true;
    chaser.label.visible = true;
    return true;
  }

  getCrowdCount(): number {
    return this.chasers.reduce((total, chaser) => total + (chaser.active ? 1 : 0), 0);
  }

  // After a grab, line the neighbours up behind the scooter so the rider gets a real chance to bolt.
  breakCrowd(playerX: number, playerZ: number, alleySide: -1 | 0 | 1 = 0): void {
    this.grabGrace = 3.1;
    let index = 0;
    for (const chaser of this.chasers) {
      if (!chaser.active) continue;
      const side = index % 2 === 0 ? -1 : 1;
      if (alleySide !== 0) {
        // Leave the rider real breathing room after a grab so a hit-and-run down the alley is playable.
        chaser.x = clamp(playerX - alleySide * (13.8 + index * 1.2), -CHASER_LIMIT_X, CHASER_LIMIT_X);
        chaser.z = playerZ + side * (1.05 + index * 0.35);
      } else {
        chaser.x = clamp(playerX + side * 2.3, -CHASER_LIMIT_X, CHASER_LIMIT_X);
        chaser.z = playerZ + 8.0 + index * 1.5;
      }
      chaser.speed = Math.min(chaser.speed, 5.5);
      chaser.escapeTimer = 0;
      chaser.attackTimer = 0;
      chaser.root.visible = true;
      chaser.label.visible = true;
      this.resetChaserPose(chaser);
      chaser.root.rotation.y = Math.atan2(playerX - chaser.x, playerZ - chaser.z);
      index += 1;
    }
  }

  startBeatdown(playerX: number, playerZ: number, final: boolean): void {
    let guard = 0;
    while (this.getCrowdCount() < 2 && guard < 3) {
      if (!this.spawnCrowd(playerX, playerZ, 0)) break;
      guard += 1;
    }
    const attackers = this.chasers.filter((chaser) => chaser.active).slice(0, 3);
    const count = attackers.length;
    attackers.forEach((chaser, index) => {
      const angle = count <= 1 ? 0 : -0.85 + index * (1.7 / (count - 1));
      const radius = 1.06;
      chaser.attackTimer = final ? 1.6 : 1.25;
      chaser.escapeTimer = 0;
      chaser.speed = 0;
      chaser.phase = index * 1.7;
      chaser.x = clamp(playerX + Math.sin(angle) * radius, -CHASER_LIMIT_X, CHASER_LIMIT_X);
      chaser.z = playerZ - Math.cos(angle) * radius + 0.12;
      chaser.root.position.set(chaser.x, 0, chaser.z);
      chaser.root.rotation.y = Math.atan2(playerX - chaser.x, playerZ - chaser.z);
      chaser.root.visible = true;
      chaser.label.visible = true;
      chaser.body.rotation.x = 0.18;
      chaser.armL.rotation.x = -1.25;
      chaser.armR.rotation.x = -1.25;
    });
  }

  getVisibleChaserLabelCount(): number {
    return this.chasers.reduce(
      (total, chaser) => total + (chaser.active && chaser.root.visible && chaser.label.visible ? 1 : 0),
      0,
    );
  }

  endChase(): void {
    this.grabGrace = 0;
    for (const chaser of this.chasers) {
      chaser.active = false;
      chaser.attackTimer = 0;
      chaser.escapeTimer = 0;
      chaser.x = 0;
      chaser.z = 0;
      this.resetChaserPose(chaser);
      chaser.root.visible = false;
      chaser.label.visible = false;
    }
  }

  private resetChaserPose(chaser: CrowdChaser): void {
    chaser.root.position.set(chaser.x, 0, chaser.z);
    chaser.root.rotation.set(0, 0, 0);
    chaser.body.rotation.set(0, 0, 0);
    chaser.legL.rotation.set(0, 0, 0);
    chaser.legR.rotation.set(0, 0, 0);
    chaser.armL.rotation.set(0, 0, 0);
    chaser.armR.rotation.set(0, 0, 0);
  }

  getNearestFatal(playerX: number, playerZ: number): { vehicle: TrafficVehicle; distance: number } | null {
    let best: TrafficVehicle | null = null;
    let bestDistance = Infinity;
    for (const v of this.vehicles) {
      if (!v.active || !v.fatal) continue;
      const rel = playerZ - v.z;
      if (rel < -1 || rel > 95) continue;
      const laneOffset = Math.abs(v.x - playerX) / 5.8;
      const score = rel + laneOffset * 13;
      if (score < bestDistance) {
        bestDistance = score;
        best = v;
      }
    }
    if (!best) return null;
    return { vehicle: best, distance: Math.max(0, playerZ - best.z) };
  }

  private updateChasers(
    dt: number,
    playerX: number,
    playerZ: number,
    playerSpeed: number,
    boosting: boolean,
    alleySide: -1 | 0 | 1 = 0,
  ): void {
    const attackers = this.chasers.filter((chaser) => chaser.active && chaser.attackTimer > 0);
    for (const chaser of this.chasers) {
      if (!chaser.active) {
        chaser.label.visible = false;
        continue;
      }

      if (chaser.attackTimer > 0) {
        chaser.attackTimer = Math.max(0, chaser.attackTimer - dt);
        const index = attackers.indexOf(chaser);
        const count = attackers.length;
        const angle = count <= 1 ? 0 : -0.85 + index * (1.7 / (count - 1));
        const radius = 1.06;
        const targetX = clamp(playerX + Math.sin(angle) * radius, -CHASER_LIMIT_X, CHASER_LIMIT_X);
        const targetZ = playerZ - Math.cos(angle) * radius + 0.12;
        const settle = 1 - Math.exp(-dt * 12);
        chaser.x = lerp(chaser.x, targetX, settle);
        chaser.z = lerp(chaser.z, targetZ, settle);
        chaser.phase += dt * 16;
        chaser.root.position.set(chaser.x, Math.abs(Math.sin(chaser.phase * 1.4)) * 0.08, chaser.z);
        chaser.root.rotation.y = Math.atan2(playerX - chaser.x, playerZ - chaser.z);
        chaser.body.rotation.x = 0.16 + Math.sin(chaser.phase) * 0.06;
        chaser.body.rotation.z = Math.sin(chaser.phase * 0.5 + index) * 0.08;
        chaser.legL.rotation.x = Math.sin(chaser.phase * 1.35 + index) * 0.32;
        chaser.legR.rotation.x = -Math.sin(chaser.phase * 1.35 + index) * 0.32;
        chaser.armL.rotation.x = -1.35 + Math.sin(chaser.phase * 2 + index * 2.2) * 0.78;
        chaser.armR.rotation.x = -1.35 + Math.cos(chaser.phase * 1.9 + index * 1.4) * 0.78;
        chaser.root.visible = true;
        chaser.label.visible = true;
        continue;
      }

      let desiredSpeed: number;
      if (alleySide !== 0) {
        // Side lanes are the scooter's home turf: neighbours can only jog after it,
        // which makes ducking into an alley the reliable way to shake a crowd.
        desiredSpeed = 3.2 + clamp(playerSpeed / 32, 0, 1) * 0.4;
      } else if (boosting) desiredSpeed = Math.max(6.5, playerSpeed * 0.62);
      else if (playerSpeed > 19.5) desiredSpeed = Math.max(6.5, playerSpeed - 2.8);
      else if (playerSpeed > 10.5) desiredSpeed = playerSpeed + 0.45;
      else desiredSpeed = Math.max(6.5, playerSpeed + 3.8);
      chaser.speed = lerp(chaser.speed, desiredSpeed, 1 - Math.exp(-dt * 2.8));

      const dx = playerX - chaser.x;
      const dz = playerZ - chaser.z;
      const distance = Math.hypot(dx, dz);
      if (alleySide !== 0) {
        // In the alley the chase runs along X while neighbours drift onto the lane in Z.
        chaser.x = clamp(chaser.x + clamp(dx, -chaser.speed * dt, chaser.speed * dt), -CHASER_LIMIT_X, CHASER_LIMIT_X);
        chaser.z += clamp(dz, -1.2 * dt, 1.2 * dt);
      } else if (distance > 0.0001) {
        const step = Math.min(distance, chaser.speed * dt);
        chaser.x = clamp(chaser.x + (dx / distance) * step, -CHASER_LIMIT_X, CHASER_LIMIT_X);
        chaser.z += (dz / distance) * step;
      }

      chaser.phase += dt * (alleySide !== 0 ? 7.5 + chaser.speed * 0.6 : 6.5 + chaser.speed * 0.38);
      chaser.root.position.set(chaser.x, Math.abs(Math.sin(chaser.phase)) * 0.075, chaser.z);
      if (distance > 0.05) chaser.root.rotation.y = Math.atan2(dx, dz);

      const swing = Math.sin(chaser.phase) * 0.8;
      chaser.legL.rotation.x = swing;
      chaser.legR.rotation.x = -swing;
      chaser.armL.rotation.x = -swing * 0.72;
      chaser.armR.rotation.x = swing * 0.72;
      chaser.body.rotation.x = 0;
      chaser.body.rotation.z = Math.sin(chaser.phase * 0.5) * 0.07;
      chaser.root.visible = true;
      chaser.label.visible = true;

      const separation = Math.hypot(playerX - chaser.x, playerZ - chaser.z);
      // Distance in any direction counts: a fast boost or a dash down the side alley can shake them.
      // The rider has to actually open the throttle: being placed far behind after a grab
      // must not count as escaping while the scooter is still parked.
      const breakingAway = alleySide !== 0
        ? separation > 11.5 && playerSpeed > 9.5 && (boosting || playerSpeed > 15.5)
        : separation > 13.5 && ((boosting && playerSpeed > 8.5) || playerSpeed > 18.5 || Math.abs(dx) > 11.5);
      if (breakingAway) chaser.escapeTimer += dt;
      else chaser.escapeTimer = Math.max(0, chaser.escapeTimer - dt * 0.6);
      if (chaser.escapeTimer > (alleySide !== 0 ? 0.8 : 1.05)) {
        chaser.active = false;
        chaser.attackTimer = 0;
        this.resetChaserPose(chaser);
        chaser.root.visible = false;
        chaser.label.visible = false;
      }
    }
  }

  consumeChasers(playerX: number, playerZ: number): number {
    if (this.grabGrace > 0) return 0;
    let closest: CrowdChaser | null = null;
    let closestDistance = Infinity;
    for (const chaser of this.chasers) {
      if (!chaser.active || chaser.attackTimer > 0) continue;
      const distance = Math.hypot(chaser.x - playerX, chaser.z - playerZ);
      if (distance < 1.55 && distance < closestDistance) {
        closest = chaser;
        closestDistance = distance;
      }
    }
    if (!closest) return 0;
    // The pursuers stay active after a grab; the grace timer and breakCrowd reset keep
    // the next capture from firing immediately, allowing all three warnings to play out.
    return 1;
  }

  private laneOccupied(lane: number, z: number, clearance: number, ignoreId: number): boolean {
    return this.vehicles.some((other) => other.active && other.id !== ignoreId && other.lane === lane && Math.abs(other.z - z) < clearance);
  }

  private activate(v: TrafficVehicle, lane: number, z: number, speed: number): void {
    v.active = true;
    v.hit = false;
    v.passed = false;
    v.lane = lane;
    v.x = LANE_CENTERS[lane];
    v.targetX = v.x;
    v.z = z;
    v.speed = speed;
    v.cruiseSpeed = speed;
    v.wobble = 0;
    v.alertTimer = 0;
    v.respawnDelay = 0;
    v.laneTimer = 3 + ((v.id * 5) % 8);
    v.model.root.visible = true;
    v.model.root.position.set(v.x, 0, v.z);
    v.model.root.rotation.set(0, 0, 0);
    const body = v.model.root.userData.bodyGroup as THREE.Group | undefined;
    if (body) {
      body.rotation.set(0, 0, 0);
      body.position.y = 0;
    }
  }

  private respawn(v: TrafficVehicle, playerZ: number): void {
    let lane: number;
    if (v.kind === 'bus' || v.kind === 'truck') lane = v.id % 2 === 0 ? 0 : 3;
    else lane = Math.floor(Math.random() * LANE_CENTERS.length);
    let z = playerZ - 120 - Math.random() * 190;
    for (let attempt = 0; attempt < 8; attempt += 1) {
      if (!this.laneOccupied(lane, z, 19, v.id)) break;
      z -= 23;
    }
    if (v.fatal) {
      while (this.vehicles.some((other) => other.active && other.fatal && other.id !== v.id && Math.abs(other.z - z) < 22)) z -= 31;
    }
    const [minSpeed, maxSpeed] = kindSpeed(v.kind);
    const speed = lerp(minSpeed, maxSpeed, Math.random());
    this.activate(v, lane, z, speed);
  }

  private createChaser(scene: THREE.Scene, index: number, color: string): CrowdChaser {
    const root = new THREE.Group();
    const body = new THREE.Group();
    root.add(body);
    const pants = '#1c2a31';
    const skin = '#e7b185';
    const torso = box(0.56, 0.7, 0.34, color, 0, 1.22, 0);
    torso.castShadow = true;
    body.add(torso);
    body.add(box(0.42, 0.42, 0.38, skin, 0, 1.83, 0));
    body.add(box(0.45, 0.12, 0.42, index === 1 ? '#5f352d' : '#202820', 0, 2.08, 0));

    const legL = new THREE.Group();
    const legR = new THREE.Group();
    legL.position.set(-0.17, 0.86, 0);
    legR.position.set(0.17, 0.86, 0);
    legL.add(box(0.22, 0.76, 0.24, pants, 0, -0.38, 0));
    legR.add(box(0.22, 0.76, 0.24, pants, 0, -0.38, 0));
    legL.add(box(0.24, 0.16, 0.38, '#f4eee0', 0, -0.78, -0.08));
    legR.add(box(0.24, 0.16, 0.38, '#f4eee0', 0, -0.78, -0.08));
    body.add(legL, legR);

    const armL = new THREE.Group();
    const armR = new THREE.Group();
    armL.position.set(-0.36, 1.48, 0);
    armR.position.set(0.36, 1.48, 0);
    armL.add(box(0.19, 0.68, 0.2, color, 0, -0.27, 0));
    armR.add(box(0.19, 0.68, 0.2, color, 0, -0.27, 0));
    armL.add(box(0.19, 0.19, 0.2, skin, 0, -0.64, 0));
    armR.add(box(0.19, 0.19, 0.2, skin, 0, -0.64, 0));
    body.add(armL, armR);

    const labels = ['街坊追紧嚟!', '咪走啊喂!', '捉住佢!'];
    const sprite = new THREE.Sprite(new THREE.SpriteMaterial({ map: getHumanLabelTexture(labels[index]), transparent: true, depthWrite: false }));
    sprite.position.set(0, 2.78, 0);
    sprite.scale.set(2.25, 0.72, 1);
    sprite.visible = false;
    root.add(sprite);
    root.visible = false;
    scene.add(root);

    return { root, body, legL, legR, armL, armR, label: sprite, x: 0, z: 0, speed: 0, phase: 0, active: false, escapeTimer: 0, attackTimer: 0 };
  }
}