import * as THREE from 'three';
import { FighterController, ProjectileInstance } from '../character/FighterController';
import { FighterConfig, MoveFrameData } from '../config/types';

export interface HitEvent {
  attacker: FighterController;
  defender: FighterController;
  move: MoveFrameData;
  position: THREE.Vector3;
  directionX: number;
  blocked: boolean;
  guardBroken: boolean;
  counterHit: boolean;
  damageDealt: number;
  comboCount: number;
  isFatal: boolean;
}

/**
 * Pure, testable Combat System:
 * - Bone-tracked hitbox vs capsule hurtbox intersection
 * - High/Mid/Low blocking rules (sweeps require crouch-block; air attacks require stand-block)
 * - Combo damage scaling & hit-stun decay (prevents infinite stun locks & broken loops)
 * - Counter-hit bonus, Guard Break stagger, Chip damage, Knockback & Launch physics
 * - Active projectile movement & collision
 */
export class CombatSystem {
  public projectiles: ProjectileInstance[] = [];

  public checkSphereVsCapsuleHurtbox(
    hitCenter: THREE.Vector3,
    hitRadius: number,
    hurtCenter: THREE.Vector3,
    hurtRadius: number,
    hurtHalfHeight: number
  ): boolean {
    const dx = Math.abs(hitCenter.x - hurtCenter.x);
    if (dx > hitRadius + hurtRadius + 0.15) return false;

    const segment = Math.max(0, hurtHalfHeight - hurtRadius);
    const minY = hurtCenter.y - segment;
    const maxY = hurtCenter.y + segment;
    const clampedY = THREE.MathUtils.clamp(hitCenter.y, minY, maxY);
    const dy = hitCenter.y - clampedY;
    const dz = hitCenter.z - hurtCenter.z;
    const distSq = dx * dx + dy * dy + dz * dz;
    const combinedR = hitRadius + hurtRadius;
    return distSq <= combinedR * combinedR;
  }

  /**
   * Computes scaled damage with combo proration & anti-spam scaling.
   */
  public calculateDamage(
    baseDamage: number,
    comboHits: number,
    isCounter: boolean,
    sameMoveRepeats: number
  ): number {
    // Combo scaling: 100%, 88%, 76%, 64%, 52%, floor 35%
    const comboScale = Math.max(0.35, 1.0 - Math.max(0, comboHits - 1) * 0.12);
    // Anti-spam scaling if repeating identical attack consecutively
    const spamScale = sameMoveRepeats >= 2 ? Math.max(0.45, 1 - (sameMoveRepeats - 1) * 0.2) : 1.0;
    const counterMult = isCounter ? 1.2 : 1.0;
    return Math.max(1, Math.round(baseDamage * comboScale * spamScale * counterMult));
  }

  public isBlocked(defender: FighterController, move: MoveFrameData): boolean {
    if (!defender.isBlocking || defender.isStaggered || defender.guardMeter <= 0) return false;
    // Low attacks (sweeps) bypass standing block; must crouch-block
    if (move.hitHeight === 'low' && !defender.isCrouching) return false;
    // Overhead/air attacks bypass crouch block; must stand-block
    if (move.id === 'air_attack' && defender.isCrouching) return false;
    return true;
  }

  public evaluateMeleeHit(
    attacker: FighterController,
    defender: FighterController
  ): HitEvent | null {
    if (!attacker.isAttackInActiveFrames() || !attacker.activeAttack) return null;
    if (defender.isInvulnerable || defender.isKO) return null;

    const move = attacker.activeAttack.move;
    const hitPos = attacker.getAttackHitboxWorldPosition();
    const hurt = defender.getHurtbox();

    const connected = this.checkSphereVsCapsuleHurtbox(
      hitPos,
      move.hitboxRadius,
      hurt.center,
      hurt.radius,
      hurt.halfHeight
    );

    if (!connected) return null;

    attacker.activeAttack.hasHit = true;
    const contactPos = hitPos.clone();
    const segment = Math.max(0, hurt.halfHeight - hurt.radius);
    const axis = hurt.center.clone();
    axis.y = THREE.MathUtils.clamp(hitPos.y, axis.y - segment, axis.y + segment);
    contactPos.sub(axis).clampLength(0, hurt.radius).add(axis);
    return this.resolveHit(attacker, defender, move, contactPos, attacker.facing);
  }

  public updateProjectiles(
    dt: number,
    fighters: [FighterController, FighterController],
    boundsX: number,
    onHit: (event: HitEvent) => void,
    onRemove: (proj: ProjectileInstance) => void
  ): void {
    for (let i = this.projectiles.length - 1; i >= 0; i--) {
      const p = this.projectiles[i];
      if (!p.active) {
        onRemove(p);
        this.projectiles.splice(i, 1);
        continue;
      }

      p.lifetime -= dt;
      p.position.x += p.velocityX * dt;
      p.mesh.position.copy(p.position);
      p.mesh.rotation.z += dt * 9;

      const target = fighters[p.ownerIndex === 0 ? 1 : 0];
      const owner = fighters[p.ownerIndex];
      const hurt = target.getHurtbox();

      if (
        !target.isInvulnerable &&
        !target.isKO &&
        this.checkSphereVsCapsuleHurtbox(p.position, p.radius, hurt.center, hurt.radius, hurt.halfHeight)
      ) {
        const dir = p.velocityX >= 0 ? 1 : -1;
        const ev = this.resolveHit(owner, target, p.move, p.position.clone(), dir);
        onHit(ev);
        p.active = false;
      }

      if (p.lifetime <= 0 || Math.abs(p.position.x) > boundsX + 2.5 || !p.active) {
        onRemove(p);
        this.projectiles.splice(i, 1);
      }
    }
  }

  public resolveHit(
    attacker: FighterController,
    defender: FighterController,
    move: MoveFrameData,
    contactPos: THREE.Vector3,
    directionX: number
  ): HitEvent {
    const blocked = this.isBlocked(defender, move);
    const counterHit = !blocked && defender.activeAttack !== null;

    if (blocked) {
      defender.guardMeter = Math.max(0, defender.guardMeter - move.guardDamage);
      const guardBroken = defender.guardMeter <= 0;

      const chip = Math.min(Math.max(0, defender.health - 1), move.chipDamage);
      defender.health -= chip;
      defender.body.vx = directionX * move.knockbackX * 0.55;
      attacker.energy = Math.min(100, attacker.energy + Math.round(move.energyGain * 0.5));
      defender.energy = Math.min(100, defender.energy + 6);

      if (guardBroken) {
        defender.isBlocking = false;
        defender.hitStunFrames = 44;
        defender.guardMeter = 45;
        defender.character.animSM.play('stagger', 0.06, true);
      } else {
        defender.blockStunFrames = move.blockStunFrames;
      }

      return {
        attacker,
        defender,
        move,
        position: contactPos,
        directionX,
        blocked: true,
        guardBroken,
        counterHit: false,
        damageDealt: chip,
        comboCount: 0,
        isFatal: false,
      };
    }

    // Clean hit!
    const continuingCombo = defender.hitStunFrames > 0 || !defender.body.grounded;
    attacker.comboCount = continuingCombo ? attacker.comboCount + 1 : 1;
    attacker.comboResetTimer = 1.6;

    const damageDealt = this.calculateDamage(
      move.damage,
      attacker.comboCount,
      counterHit,
      attacker.recentSameMoveCount
    );
    attacker.comboDamage = continuingCombo ? attacker.comboDamage + damageDealt : damageDealt;

    defender.health = Math.max(0, defender.health - damageDealt);
    defender.activeAttack = null;
    defender.isBlocking = false;
    defender.dashFrames = 0;
    defender.dodgeFrames = 0;
    defender.isCrouching = false;

    // Energy gains
    attacker.energy = Math.min(100, attacker.energy + move.energyGain);
    defender.energy = Math.min(100, defender.energy + Math.round(damageDealt * 0.09));

    // Anti-infinite stun decay: after 5 hits in one combo, force knockdown pushback
    const forceDrop = attacker.comboCount >= 6;
    const stunDecay = Math.max(0.55, 1.0 - (attacker.comboCount - 1) * 0.09);
    const appliedStun = Math.max(8, Math.round(move.hitStunFrames * stunDecay));

    const weightScale = 1.0 / defender.config.weight;
    defender.body.vx = directionX * (forceDrop ? move.knockbackX * 1.45 : move.knockbackX) * weightScale;

    // Frost freeze visual tint
    if (attacker.config.element === 'ice' && move.id === 'special') {
      defender.freezeTintTimer = 0.7;
    }

    const isFatal = defender.health <= 0;

    if (isFatal) {
      defender.hitStunFrames = 0;
      defender.knockdownFrames = 0;
    } else if (move.causesLaunch) {
      defender.body.vy = move.knockbackY * weightScale;
      defender.body.grounded = false;
      defender.hitStunFrames = appliedStun + 8;
      defender.character.animSM.play('hit_heavy', 0.05, true);
    } else if (move.causesKnockdown || forceDrop) {
      defender.knockdownFrames = 42;
      defender.body.vy = Math.max(2.2, move.knockbackY * weightScale);
      defender.body.grounded = false;
      defender.character.animSM.play('knockdown', 0.06, true, 0.55);
    } else {
      defender.hitStunFrames = appliedStun;
      const height = (contactPos.y - defender.body.y) / defender.config.bodyBuild.heightScale;
      const anim = height < 0.78 ? 'hit_low' : height < 1.32 ? 'hit_body'
        : move.damage >= 85 || counterHit ? 'hit_heavy' : 'hit_light';
      defender.character.animSM.play(anim, 0.04, true, appliedStun / 60);
    }

    return {
      attacker,
      defender,
      move,
      position: contactPos,
      directionX,
      blocked: false,
      guardBroken: false,
      counterHit,
      damageDealt,
      comboCount: attacker.comboCount,
      isFatal,
    };
  }

  public clearProjectiles(onRemove: (proj: ProjectileInstance) => void): void {
    for (const p of this.projectiles) {
      onRemove(p);
    }
    this.projectiles = [];
  }

  public createProjectileMesh(element: FighterConfig['element'], color: number, emissive: number): THREE.Group {
    const group = new THREE.Group();
    const coreMat = new THREE.MeshStandardMaterial({
      color,
      emissive,
      emissiveIntensity: 2.2,
      roughness: 0.15,
      metalness: 0.2,
    });

    if (element === 'ice') {
      const shard = new THREE.Mesh(new THREE.OctahedronGeometry(0.28, 0), coreMat);
      shard.scale.set(1.8, 0.65, 0.65);
      group.add(shard);
    } else if (element === 'fire') {
      const orb = new THREE.Mesh(new THREE.IcosahedronGeometry(0.3, 1), coreMat);
      group.add(orb);
    } else if (element === 'shadow') {
      const bolt = new THREE.Mesh(new THREE.TorusKnotGeometry(0.2, 0.06, 24, 6), coreMat);
      group.add(bolt);
    } else {
      const boulder = new THREE.Mesh(new THREE.DodecahedronGeometry(0.34, 0), coreMat);
      group.add(boulder);
    }

    const light = new THREE.PointLight(emissive, 2.5, 4.5);
    group.add(light);
    return group;
  }
}
