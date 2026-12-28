import * as THREE from 'three';
import { BloodIntensity, FighterConfig } from '../config/types';
import { createShockwaveMaterial } from './Shaders';

interface PooledParticle {
  active: boolean;
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  gravity: number;
  scale: number;
  age: number;
  maxAge: number;
  color: THREE.Color;
  isBlood: boolean;
}

interface FloorDecal {
  mesh: THREE.Mesh;
  age: number;
  maxAge: number;
  active: boolean;
}

interface ShockwaveRing {
  mesh: THREE.Mesh;
  mat: THREE.ShaderMaterial;
  age: number;
  maxAge: number;
  maxScale: number;
}

/**
 * Pooled GPU-Instanced VFX & Blood System:
 * - Zero runtime allocation for combat particles (600-particle InstancedMesh pool)
 * - Directional blood splashes with gravity + automatic floor blood splatter decals
 * - Respects Blood Intensity settings (Off / Low / Medium / High)
 * - Impact sparks, dust clouds, elemental ice/fire/shadow/earth bursts, and GLSL shockwave rings
 */
export class VFXSystem {
  private readonly maxParticles = 650;
  private particles: PooledParticle[] = [];
  private instancedMesh: THREE.InstancedMesh;
  private dummy = new THREE.Object3D();

  // Floor blood decal pool
  private readonly maxDecals = 32;
  private decals: FloorDecal[] = [];
  private decalCursor = 0;
  private bloodDecalTexture: THREE.CanvasTexture;

  // Shockwaves
  private shockwaves: ShockwaveRing[] = [];
  private shockwaveGeo = new THREE.PlaneGeometry(1, 1);

  private bloodIntensity: BloodIntensity = 'high';
  private scene: THREE.Scene;

  constructor(scene: THREE.Scene, bloodIntensity: BloodIntensity = 'high') {
    this.scene = scene;
    this.bloodIntensity = bloodIntensity;

    const geo = new THREE.IcosahedronGeometry(0.055, 0);
    const mat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      roughness: 0.35,
      metalness: 0.25,
    });

    this.instancedMesh = new THREE.InstancedMesh(geo, mat, this.maxParticles);
    this.instancedMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.instancedMesh.frustumCulled = false;

    const white = new THREE.Color(0xffffff);
    for (let i = 0; i < this.maxParticles; i++) {
      this.particles.push({
        active: false,
        x: 0,
        y: -100,
        z: 0,
        vx: 0,
        vy: 0,
        vz: 0,
        gravity: -16,
        scale: 0,
        age: 0,
        maxAge: 1,
        color: new THREE.Color(),
        isBlood: false,
      });
      this.dummy.position.set(0, -100, 0);
      this.dummy.scale.setScalar(0);
      this.dummy.updateMatrix();
      this.instancedMesh.setMatrixAt(i, this.dummy.matrix);
      this.instancedMesh.setColorAt(i, white);
    }
    this.instancedMesh.instanceMatrix.needsUpdate = true;
    if (this.instancedMesh.instanceColor) this.instancedMesh.instanceColor.needsUpdate = true;
    scene.add(this.instancedMesh);

    // Procedural organic blood splatter decal texture
    this.bloodDecalTexture = this.createBloodSplatterTexture();
    const decalGeo = new THREE.PlaneGeometry(1, 1);
    for (let i = 0; i < this.maxDecals; i++) {
      const decalMat = new THREE.MeshBasicMaterial({
        map: this.bloodDecalTexture,
        transparent: true,
        opacity: 0,
        depthWrite: false,
        polygonOffset: true,
        polygonOffsetFactor: -1,
      });
      const mesh = new THREE.Mesh(decalGeo, decalMat);
      mesh.rotation.x = -Math.PI / 2;
      mesh.visible = false;
      scene.add(mesh);
      this.decals.push({ mesh, age: 0, maxAge: 14, active: false });
    }
  }

  private createBloodSplatterTexture(): THREE.CanvasTexture {
    const size = 128;
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = size;
    const ctx = canvas.getContext('2d')!;

    // Central dark crimson pool
    const grad = ctx.createRadialGradient(64, 64, 4, 64, 64, 42);
    grad.addColorStop(0, 'rgba(95, 4, 8, 0.92)');
    grad.addColorStop(0.55, 'rgba(130, 8, 12, 0.72)');
    grad.addColorStop(1, 'rgba(70, 2, 4, 0)');
    ctx.fillStyle = grad;
    ctx.beginPath();
    ctx.arc(64, 64, 44, 0, Math.PI * 2);
    ctx.fill();

    // Directional splatter droplets
    let seed = 42;
    const rand = () => {
      seed = (seed * 16807) % 2147483647;
      return (seed - 1) / 2147483646;
    };
    ctx.fillStyle = 'rgba(115, 6, 10, 0.85)';
    for (let i = 0; i < 24; i++) {
      const ang = rand() * Math.PI * 2;
      const dist = 16 + rand() * 40;
      const r = 2 + rand() * 7;
      ctx.beginPath();
      ctx.ellipse(
        64 + Math.cos(ang) * dist,
        64 + Math.sin(ang) * dist,
        r * 1.4,
        r * 0.8,
        ang,
        0,
        Math.PI * 2
      );
      ctx.fill();
    }

    const tex = new THREE.CanvasTexture(canvas);
    tex.colorSpace = THREE.SRGBColorSpace;
    return tex;
  }

  public setBloodIntensity(intensity: BloodIntensity): void {
    this.bloodIntensity = intensity;
    if (intensity === 'off') {
      this.clearBloodDecals();
    }
  }

  public clearBloodDecals(): void {
    for (const d of this.decals) {
      d.active = false;
      d.mesh.visible = false;
    }
  }

  private getBloodMultiplier(): number {
    switch (this.bloodIntensity) {
      case 'off':
        return 0;
      case 'low':
        return 0.35;
      case 'medium':
        return 0.7;
      case 'high':
        return 1.0;
    }
  }

  private spawnParticle(
    x: number,
    y: number,
    z: number,
    vx: number,
    vy: number,
    vz: number,
    gravity: number,
    scale: number,
    maxAge: number,
    colorHex: number,
    isBlood = false
  ): void {
    for (let i = 0; i < this.maxParticles; i++) {
      const p = this.particles[i];
      if (!p.active) {
        p.active = true;
        p.x = x;
        p.y = y;
        p.z = z;
        p.vx = vx;
        p.vy = vy;
        p.vz = vz;
        p.gravity = gravity;
        p.scale = scale;
        p.age = 0;
        p.maxAge = maxAge;
        p.color.setHex(colorHex);
        p.isBlood = isBlood;
        return;
      }
    }
  }

  public spawnBloodBurst(pos: THREE.Vector3, dirX: number, heavy: boolean): void {
    const mult = this.getBloodMultiplier();
    if (mult <= 0) return;

    const count = Math.round((heavy ? 36 : 16) * mult);
    for (let i = 0; i < count; i++) {
      const speed = (heavy ? 3.5 : 2.2) + Math.random() * (heavy ? 5.5 : 3.2);
      const spreadY = (Math.random() - 0.25) * 4.5;
      const spreadZ = (Math.random() - 0.5) * 2.8;
      const shade = Math.random() < 0.5 ? 0x8b080d : Math.random() < 0.5 ? 0x5c0407 : 0xb31217;
      this.spawnParticle(
        pos.x + (Math.random() - 0.5) * 0.14,
        pos.y + (Math.random() - 0.5) * 0.18,
        pos.z + (Math.random() - 0.5) * 0.14,
        dirX * speed * (0.6 + Math.random() * 0.7),
        spreadY + (heavy ? 2.2 : 1.0),
        spreadZ,
        -19.5,
        (heavy ? 0.85 : 0.55) + Math.random() * 0.75,
        0.45 + Math.random() * 0.45,
        shade,
        true
      );
    }

    if (heavy) {
      this.spawnFloorBloodDecal(pos.x + dirX * (0.55 + Math.random() * 0.75), (Math.random() - 0.5) * 0.65, 0.75 + Math.random() * 0.65);
    }
  }

  private spawnFloorBloodDecal(x: number, z: number, size: number): void {
    if (this.bloodIntensity === 'off') return;
    const decal = this.decals[this.decalCursor];
    this.decalCursor = (this.decalCursor + 1) % this.maxDecals;

    decal.active = true;
    decal.age = 0;
    decal.maxAge = 16;
    decal.mesh.visible = true;
    decal.mesh.position.set(x, 0.022 + this.decalCursor * 0.0002, z);
    decal.mesh.rotation.z = Math.random() * Math.PI * 2;
    decal.mesh.scale.setScalar(size);
    (decal.mesh.material as THREE.MeshBasicMaterial).opacity = 0.82;
  }

  public spawnImpactSparks(pos: THREE.Vector3, dirX: number, blocked: boolean): void {
    const count = blocked ? 18 : 14;
    const col1 = blocked ? 0x60a5fa : 0xfbbf24;
    const col2 = blocked ? 0xe0f2fe : 0xffedd5;
    for (let i = 0; i < count; i++) {
      this.spawnParticle(
        pos.x,
        pos.y,
        pos.z,
        (dirX * 2.5 + (Math.random() - 0.5) * 5.5),
        1.2 + Math.random() * 4.5,
        (Math.random() - 0.5) * 4.0,
        -14,
        0.35 + Math.random() * 0.4,
        0.22 + Math.random() * 0.25,
        Math.random() < 0.5 ? col1 : col2,
        false
      );
    }
  }

  public spawnElementalBurst(pos: THREE.Vector3, element: FighterConfig['element'], count = 26): void {
    const palette: Record<FighterConfig['element'], [number, number]> = {
      ice: [0x38bdf8, 0xe0f2fe],
      fire: [0xff4500, 0xfbbf24],
      shadow: [0xa855f7, 0x3b0764],
      earth: [0xd97706, 0x78716c],
    };
    const [c1, c2] = palette[element];
    for (let i = 0; i < count; i++) {
      const ang = Math.random() * Math.PI * 2;
      const spd = 2.0 + Math.random() * 5.5;
      this.spawnParticle(
        pos.x,
        pos.y,
        pos.z,
        Math.cos(ang) * spd,
        1.0 + Math.random() * 4.8,
        Math.sin(ang) * spd,
        element === 'fire' || element === 'shadow' ? -4 : -15,
        0.6 + Math.random() * 0.9,
        0.38 + Math.random() * 0.45,
        Math.random() < 0.55 ? c1 : c2,
        false
      );
    }
  }

  public spawnDust(pos: THREE.Vector3, count = 8): void {
    for (let i = 0; i < count; i++) {
      this.spawnParticle(
        pos.x + (Math.random() - 0.5) * 0.35,
        0.08,
        (Math.random() - 0.5) * 0.35,
        (Math.random() - 0.5) * 1.8,
        0.6 + Math.random() * 1.4,
        (Math.random() - 0.5) * 1.4,
        -2.5,
        0.6 + Math.random() * 0.7,
        0.35 + Math.random() * 0.3,
        0x78746e,
        false
      );
    }
  }

  public spawnShockwave(pos: THREE.Vector3, colorHex: number, maxScale = 4.2, horizontal = true): void {
    const mat = createShockwaveMaterial(colorHex);
    const mesh = new THREE.Mesh(this.shockwaveGeo, mat);
    mesh.position.copy(pos);
    if (horizontal) {
      mesh.rotation.x = -Math.PI / 2;
      mesh.position.y = Math.max(0.05, mesh.position.y);
    }
    mesh.scale.setScalar(0.2);
    this.scene.add(mesh);
    this.shockwaves.push({
      mesh,
      mat,
      age: 0,
      maxAge: 0.48,
      maxScale,
    });
  }

  public update(dt: number): void {
    let anyDirty = false;

    for (let i = 0; i < this.maxParticles; i++) {
      const p = this.particles[i];
      if (!p.active) continue;

      anyDirty = true;
      p.age += dt;
      if (p.age >= p.maxAge) {
        p.active = false;
        this.dummy.position.set(0, -100, 0);
        this.dummy.scale.setScalar(0);
        this.dummy.updateMatrix();
        this.instancedMesh.setMatrixAt(i, this.dummy.matrix);
        continue;
      }

      p.vy += p.gravity * dt;
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.z += p.vz * dt;

      // Ground bounce / blood splat
      if (p.y <= 0.03) {
        p.y = 0.03;
        if (p.isBlood) {
          if (Math.random() < 0.22) {
            this.spawnFloorBloodDecal(p.x, p.z, 0.38 + Math.random() * 0.36);
          }
          p.active = false;
          this.dummy.scale.setScalar(0);
          this.dummy.updateMatrix();
          this.instancedMesh.setMatrixAt(i, this.dummy.matrix);
          continue;
        } else {
          p.vy = -p.vy * 0.35;
          p.vx *= 0.7;
        }
      }

      const lifeRatio = 1 - p.age / p.maxAge;
      this.dummy.position.set(p.x, p.y, p.z);
      this.dummy.scale.setScalar(p.scale * lifeRatio);
      this.dummy.rotation.set(p.age * 6, p.age * 4, 0);
      this.dummy.updateMatrix();
      this.instancedMesh.setMatrixAt(i, this.dummy.matrix);
      this.instancedMesh.setColorAt(i, p.color);
    }

    if (anyDirty) {
      this.instancedMesh.instanceMatrix.needsUpdate = true;
      if (this.instancedMesh.instanceColor) this.instancedMesh.instanceColor.needsUpdate = true;
    }

    // Update floor decals fade-out
    for (const d of this.decals) {
      if (!d.active) continue;
      d.age += dt;
      if (d.age >= d.maxAge) {
        d.active = false;
        d.mesh.visible = false;
      } else if (d.age > d.maxAge - 3) {
        const fade = (d.maxAge - d.age) / 3;
        (d.mesh.material as THREE.MeshBasicMaterial).opacity = 0.82 * fade;
      }
    }

    // Update shockwave rings
    for (let i = this.shockwaves.length - 1; i >= 0; i--) {
      const s = this.shockwaves[i];
      s.age += dt;
      const t = Math.min(1, s.age / s.maxAge);
      s.mat.uniforms.uProgress.value = t;
      s.mesh.scale.setScalar(0.3 + t * s.maxScale);
      if (s.age >= s.maxAge) {
        this.scene.remove(s.mesh);
        s.mat.dispose();
        this.shockwaves.splice(i, 1);
      }
    }
  }

  public dispose(): void {
    this.scene.remove(this.instancedMesh);
    this.instancedMesh.geometry.dispose();
    (this.instancedMesh.material as THREE.Material).dispose();
    this.bloodDecalTexture.dispose();
    for (const d of this.decals) {
      this.scene.remove(d.mesh);
      d.mesh.geometry.dispose();
      (d.mesh.material as THREE.Material).dispose();
    }
    for (const s of this.shockwaves) {
      this.scene.remove(s.mesh);
      s.mat.dispose();
    }
    this.shockwaveGeo.dispose();
  }
}
