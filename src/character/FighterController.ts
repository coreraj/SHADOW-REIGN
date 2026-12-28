import * as THREE from 'three';
import {
  AttackType,
  FighterConfig,
  InputActionState,
  MoveFrameData,
} from '../config/types';
import { FighterPhysicsBody } from '../engine/PhysicsSystem';
import { BuiltCharacter } from './CharacterBuilder';

export interface ActiveAttackState {
  move: MoveFrameData;
  frame: number; // current frame in 60fps ticks
  hasHit: boolean;
  projectileSpawned: boolean;
  teleportExecuted: boolean;
}

export interface ProjectileInstance {
  ownerIndex: 0 | 1;
  mesh: THREE.Group;
  position: THREE.Vector3;
  velocityX: number;
  radius: number;
  move: MoveFrameData;
  element: FighterConfig['element'];
  lifetime: number;
  active: boolean;
}

/**
 * Controls a single fighter's gameplay state, physics velocity, animation state machine,
 * combat frames, input buffer, bone-tracked hitboxes & hurtboxes, energy, guard, and anti-spam decay.
 */
export class FighterController {
  public readonly index: 0 | 1;
  public readonly config: FighterConfig;
  public readonly character: BuiltCharacter;
  public readonly body: FighterPhysicsBody;

  // Combat & vitals
  public health: number;
  public maxHealth: number;
  public energy = 25; // 0..100
  public guardMeter = 100; // 0..100
  public facing: 1 | -1 = 1; // 1 = facing right (+X), -1 = facing left (-X)

  // States
  public isCrouching = false;
  public isBlocking = false;
  public isKO = false;
  public isStaggered = false; // Guard broken or FINISH HIM state
  public isInvulnerable = false;

  // Frame timers (at 60Hz fixed step)
  public hitStunFrames = 0;
  public blockStunFrames = 0;
  public knockdownFrames = 0;
  public getupFrames = 0;
  public dashFrames = 0;
  public dashDir = 0;
  public dodgeFrames = 0;
  public freezeTintTimer = 0;
  public landRecoveryFrames = 0;
  private wasGrounded = true;

  // Active attack & combo tracking
  public activeAttack: ActiveAttackState | null = null;
  public bufferedAttack: AttackType | null = null;
  public bufferTimerFrames = 0;
  public comboCount = 0;
  public comboDamage = 0;
  public comboResetTimer = 0;
  public recentSameMoveCount = 0;
  private lastAttackId: AttackType | null = null;

  // Reusable world vectors (zero GC in loop)
  private tempVec = new THREE.Vector3();
  private hurtboxCenter = new THREE.Vector3();
  private hitboxPos = new THREE.Vector3();

  // Footstep timer
  private footstepAccum = 0;
  public onFootstep?: () => void;
  public onWhoosh?: (heavy: boolean) => void;
  public onSpawnProjectile?: (ownerIndex: 0 | 1, origin: THREE.Vector3, dir: number, move: MoveFrameData) => void;
  public onTeleportFX?: (from: THREE.Vector3, to: THREE.Vector3, element: FighterConfig['element']) => void;
  public onGroundSlamFX?: (pos: THREE.Vector3, element: FighterConfig['element']) => void;

  constructor(
    index: 0 | 1,
    config: FighterConfig,
    character: BuiltCharacter,
    body: FighterPhysicsBody
  ) {
    this.index = index;
    this.config = config;
    this.character = character;
    this.body = body;
    this.maxHealth = config.maxHealth;
    this.health = config.maxHealth;
    this.facing = index === 0 ? 1 : -1;
    this.syncVisualTransform();
  }

  public resetForRound(startX: number, facing: 1 | -1): void {
    this.health = this.maxHealth;
    this.guardMeter = 100;
    this.energy = Math.max(25, Math.min(100, this.energy)); // carry over some meter
    this.facing = facing;
    this.body.x = startX;
    this.body.y = 0;
    this.body.vx = 0;
    this.body.vy = 0;
    this.body.grounded = true;
    this.wasGrounded = true;
    this.isCrouching = false;
    this.isBlocking = false;
    this.isKO = false;
    this.isStaggered = false;
    this.isInvulnerable = false;
    this.hitStunFrames = 0;
    this.blockStunFrames = 0;
    this.knockdownFrames = 0;
    this.getupFrames = 0;
    this.dashFrames = 0;
    this.dodgeFrames = 0;
    this.landRecoveryFrames = 0;
    this.activeAttack = null;
    this.bufferedAttack = null;
    this.bufferTimerFrames = 0;
    this.comboCount = 0;
    this.comboDamage = 0;
    this.comboResetTimer = 0;
    this.character.damage.reset();
    this.character.animSM.play('idle', 0.08, true);
    this.syncVisualTransform();
  }

  public canAct(): boolean {
    return (
      !this.isKO &&
      !this.isStaggered &&
      this.hitStunFrames <= 0 &&
      this.blockStunFrames <= 0 &&
      this.knockdownFrames <= 0 &&
      this.getupFrames <= 0 &&
      this.dodgeFrames <= 0 &&
      this.landRecoveryFrames <= 0 &&
      this.activeAttack === null
    );
  }

  public stepFixed(
    dt: number,
    input: InputActionState,
    opponent: FighterController,
    allowControl: boolean
  ): void {
    // Decay combo display counter
    if (this.comboResetTimer > 0) {
      this.comboResetTimer -= dt;
      if (this.comboResetTimer <= 0) {
        this.comboCount = 0;
        this.comboDamage = 0;
      }
    }

    if (this.freezeTintTimer > 0) {
      this.freezeTintTimer = Math.max(0, this.freezeTintTimer - dt);
    }

    // Passive guard regeneration when not blocking or stunned
    if (!this.isBlocking && this.blockStunFrames <= 0 && !this.isStaggered) {
      this.guardMeter = Math.min(100, this.guardMeter + 12 * dt);
    }

    // Input buffering (8-frame window)
    if (allowControl && !this.isKO && !this.isStaggered) {
      const requested = this.detectRequestedAttack(input);
      if (requested) {
        this.bufferedAttack = requested;
        this.bufferTimerFrames = 8;
      } else if (this.bufferTimerFrames > 0) {
        this.bufferTimerFrames--;
        if (this.bufferTimerFrames <= 0) this.bufferedAttack = null;
      }
    }

    // Landing transition detection
    if (!this.wasGrounded && this.body.grounded) {
      if (this.activeAttack && this.activeAttack.move.id === 'air_attack') {
        this.activeAttack = null;
      }
      if (!this.isKO && this.knockdownFrames <= 0 && this.hitStunFrames <= 0) {
        this.landRecoveryFrames = 5;
        this.character.animSM.play('land', 0.04, true, 0.14);
        this.onFootstep?.();
      }
    }
    this.wasGrounded = this.body.grounded;

    // Auto-face opponent when grounded & idle/moving
    if (this.body.grounded && this.canAct() && this.dashFrames <= 0) {
      const dx = opponent.body.x - this.body.x;
      if (Math.abs(dx) > 0.12) {
        this.facing = dx >= 0 ? 1 : -1;
      }
    }

    // KO state
    if (this.isKO) {
      this.body.vx *= 0.85;
      this.character.animSM.play('ko', 0.12);
      return;
    }

    // Staggered (Guard Break / Finish Him)
    if (this.isStaggered) {
      this.body.vx *= 0.82;
      this.character.animSM.play('stagger', 0.12);
      return;
    }

    // Knockdown & Getup
    if (this.knockdownFrames > 0) {
      this.knockdownFrames--;
      this.body.vx *= 0.88;
      if (this.knockdownFrames === 0) {
        this.getupFrames = 26;
        this.isInvulnerable = true;
        this.character.animSM.play('getup', 0.08, true, 26 / 60);
      }
      return;
    }

    if (this.getupFrames > 0) {
      this.getupFrames--;
      this.body.vx *= 0.82;
      if (this.getupFrames === 0) {
        this.isInvulnerable = false;
        this.character.animSM.play('idle', 0.1);
      }
      return;
    }

    // Hit Stun
    if (this.hitStunFrames > 0) {
      this.hitStunFrames--;
      this.body.vx *= 0.86;
      if (this.hitStunFrames === 0 && this.body.grounded) {
        this.character.animSM.play('idle', 0.1);
      }
      return;
    }

    // Block Stun
    if (this.blockStunFrames > 0) {
      this.blockStunFrames--;
      this.body.vx *= 0.82;
      return;
    }

    // Dodge
    if (this.dodgeFrames > 0) {
      this.dodgeFrames--;
      this.isInvulnerable = this.dodgeFrames > 4;
      this.body.vx *= 0.9;
      if (this.dodgeFrames === 0) {
        this.isInvulnerable = false;
        this.character.animSM.play('idle', 0.08);
      }
      return;
    }

    // Landing recovery
    if (this.landRecoveryFrames > 0) {
      this.landRecoveryFrames--;
      this.body.vx *= 0.72;
      return;
    }

    // Active Attack Progression
    if (this.activeAttack) {
      this.stepActiveAttack(opponent);
      return;
    }

    // Not allowed to control (intro / round end)
    if (!allowControl) {
      this.body.vx *= 0.8;
      this.isBlocking = false;
      this.isCrouching = false;
      return;
    }

    // Trigger buffered attack if ready
    if (this.bufferedAttack) {
      const started = this.tryStartAttack(this.bufferedAttack);
      if (started) {
        this.bufferedAttack = null;
        this.bufferTimerFrames = 0;
        return;
      }
    }

    // Dash movement
    if (this.dashFrames > 0) {
      this.dashFrames--;
      this.body.vx = this.dashDir * this.config.dashSpeed;
      if (this.dashFrames === 0) {
        this.body.vx *= 0.4;
      }
      return;
    }

    // Blocking (L key)
    if (input.block && this.body.grounded) {
      this.isBlocking = true;
      this.isCrouching = input.crouch;
      this.body.vx *= 0.75;
      this.character.animSM.play(this.isCrouching ? 'block_crouch' : 'block', 0.07);
      return;
    } else {
      this.isBlocking = false;
    }

    // Dash / Dodge (Space)
    if (input.dashPressed && this.body.grounded) {
      this.isCrouching = false;
      const moveDir = (input.right ? 1 : 0) - (input.left ? 1 : 0);
      if (moveDir === 0) {
        // Neutral space = quick evasive back-dodge with brief i-frames
        this.dodgeFrames = 18;
        this.isInvulnerable = true;
        this.body.vx = -this.facing * this.config.dashSpeed * 0.78;
        this.character.animSM.play('dodge', 0.05, true, 18 / 60);
      } else {
        this.dashFrames = 13;
        this.dashDir = moveDir;
        const isForward = moveDir === this.facing;
        this.character.animSM.play(isForward ? 'dash_forward' : 'dash_backward', 0.05, true, 0.28);
        this.onFootstep?.();
      }
      return;
    }

    // Jump
    if (input.jumpPressed && this.body.grounded) {
      this.body.vy = this.config.jumpForce;
      this.body.grounded = false;
      this.isCrouching = false;
      const moveDir = (input.right ? 1 : 0) - (input.left ? 1 : 0);
      this.body.vx = moveDir * this.config.walkSpeed * 1.08;
      this.character.animSM.play('jump', 0.05, true);
      this.onFootstep?.();
      return;
    }

    // Airborne motion
    if (!this.body.grounded) {
      if (this.body.vy < -1.0) {
        this.character.animSM.play('fall', 0.1);
      }
      return;
    }

    // Crouch
    if (input.crouch) {
      this.isCrouching = true;
      this.body.vx *= 0.72;
      this.character.animSM.play('crouch', 0.08);
      return;
    } else {
      this.isCrouching = false;
    }

    // Horizontal Walk
    const moveDir = (input.right ? 1 : 0) - (input.left ? 1 : 0);
    if (moveDir !== 0) {
      const isForward = moveDir === this.facing;
      const speed = isForward ? this.config.walkSpeed : this.config.backWalkSpeed;
      this.body.vx = THREE.MathUtils.damp(this.body.vx, moveDir * speed, 22, dt);
      this.character.animSM.play(isForward ? 'walk_forward' : 'walk_backward', 0.1);

      this.footstepAccum += dt * speed / 3.6;
      if (this.footstepAccum >= 0.34) {
        this.footstepAccum = 0;
        this.onFootstep?.();
      }
    } else {
      this.body.vx *= 0.65;
      if (Math.abs(this.body.vx) < 0.05) this.body.vx = 0;
      this.character.animSM.play('idle', 0.12);
    }
  }

  private detectRequestedAttack(input: InputActionState): AttackType | null {
    if (!this.body.grounded) {
      if (input.punchPressed || input.kickPressed) return 'air_attack';
      return null;
    }

    if (input.ultimatePressed) return 'ultimate';
    if (input.specialPressed) return 'special';

    const holdingForward = (this.facing === 1 && input.right) || (this.facing === -1 && input.left);

    if (input.punchPressed) {
      if (input.crouch) return 'uppercut';
      if (this.dashFrames > 0) return 'dash_attack';
      if (holdingForward) return 'punch_heavy';
      return 'punch_light';
    }

    if (input.kickPressed) {
      if (input.crouch) return 'sweep';
      if (holdingForward) return 'kick_heavy';
      return 'kick_light';
    }

    return null;
  }

  public tryStartAttack(type: AttackType): boolean {
    const move = this.config.moves[type];
    if (!move) return false;
    if (this.energy < move.energyCost) return false;

    // Anti-spam check: prevent infinite loop of identical special/light
    if (this.lastAttackId === type) {
      this.recentSameMoveCount++;
    } else {
      this.recentSameMoveCount = 0;
      this.lastAttackId = type;
    }

    this.energy = Math.max(0, this.energy - move.energyCost);
    this.isBlocking = false;
    this.isCrouching = type === 'sweep';
    this.dashFrames = 0;

    // Slight forward momentum on heavy/dash strikes
    if (type === 'dash_attack') {
      this.body.vx = this.facing * 5.2;
    } else if (type === 'punch_heavy' || type === 'kick_heavy') {
      this.body.vx = this.facing * 1.6;
    } else if (this.body.grounded) {
      this.body.vx *= 0.35;
    }

    const totalFrames = move.startupFrames + move.activeFrames + move.recoveryFrames;
    this.activeAttack = {
      move,
      frame: 0,
      hasHit: false,
      projectileSpawned: false,
      teleportExecuted: false,
    };

    this.character.animSM.play(move.animState, Math.min(0.05, move.startupFrames / 60), true, totalFrames / 60);
    this.onWhoosh?.(move.damage >= 90);
    return true;
  }

  private stepActiveAttack(opponent: FighterController): void {
    const atk = this.activeAttack;
    if (!atk) return;

    atk.frame++;
    const { move } = atk;
    if (this.body.grounded) {
      this.body.vx *= 0.84;
    }

    // Spawn projectile on first active frame
    if (move.isProjectile && !atk.projectileSpawned && atk.frame >= move.startupFrames) {
      atk.projectileSpawned = true;
      const origin = this.getAttackHitboxWorldPosition();
      this.onSpawnProjectile?.(this.index, origin.clone(), this.facing, move);
    }

    // Nyx Shadow Teleport behind opponent on startup completion
    if (move.isTeleport && !atk.teleportExecuted && atk.frame >= Math.max(2, move.startupFrames - 2)) {
      atk.teleportExecuted = true;
      const from = new THREE.Vector3(this.body.x, this.body.y + 1.0, 0);
      const behindX = opponent.body.x + opponent.facing * -1.35;
      this.body.x = THREE.MathUtils.clamp(behindX, -7.0, 7.0);
      this.facing = opponent.body.x >= this.body.x ? 1 : -1;
      const to = new THREE.Vector3(this.body.x, this.body.y + 1.0, 0);
      this.onTeleportFX?.(from, to, this.config.element);
    }

    // Ground slam shockwave FX on first active frame
    if (move.isGroundSlam && atk.frame === move.startupFrames) {
      this.onGroundSlamFX?.(new THREE.Vector3(this.body.x + this.facing * 0.9, 0.05, 0), this.config.element);
    }

    // Combo cancel window: if attack already connected and player buffered a valid cancel move
    if (
      atk.hasHit &&
      this.bufferedAttack &&
      move.cancelInto &&
      move.cancelInto.includes(this.bufferedAttack)
    ) {
      const next = this.bufferedAttack;
      this.bufferedAttack = null;
      this.bufferTimerFrames = 0;
      if (this.tryStartAttack(next)) return;
    }

    const totalFrames = move.startupFrames + move.activeFrames + move.recoveryFrames;
    if (atk.frame >= totalFrames) {
      this.activeAttack = null;
      if (this.body.grounded) {
        this.character.animSM.play('idle', 0.1);
      }
    }
  }

  public isAttackInActiveFrames(): boolean {
    if (!this.activeAttack) return false;
    const { move, frame, hasHit } = this.activeAttack;
    if (hasHit || move.isProjectile) return false;
    return frame >= move.startupFrames && frame < move.startupFrames + move.activeFrames;
  }

  /**
   * Computes exact world-space hitbox center bound to the fighter's actual skeletal limb bone.
   */
  public getAttackHitboxWorldPosition(): THREE.Vector3 {
    const move = this.activeAttack?.move;
    const boneKey = move?.hitboxBone;
    let bone: THREE.Bone | undefined;

    if (boneKey === 'rightHand') bone = this.character.rig.bones.rightHand;
    else if (boneKey === 'leftHand') bone = this.character.rig.bones.leftHand;
    else if (boneKey === 'rightFoot') bone = this.character.rig.bones.rightFoot;
    else if (boneKey === 'leftFoot') bone = this.character.rig.bones.leftFoot;
    else if (boneKey === 'chest') bone = this.character.rig.bones.spine2;

    if (bone) {
      bone.getWorldPosition(this.hitboxPos);
      if (boneKey === 'chest') {
        this.hitboxPos.x += this.facing * (move?.hitboxOffsetZ ?? 0);
        this.hitboxPos.y += move?.hitboxOffsetY ?? 0;
      } else if (boneKey === 'rightFoot' || boneKey === 'leftFoot') {
        const toe = bone.children.find(child => /toe/i.test(child.name));
        toe?.getWorldPosition(this.hitboxPos);
      } else {
        const elbow = bone.parent?.getWorldPosition(this.tempVec);
        if (elbow) this.hitboxPos.addScaledVector(elbow.sub(this.hitboxPos).normalize(), -0.075);
      }
      return this.hitboxPos;
    }

    this.hitboxPos.set(
      this.body.x + this.facing * (0.75 + (move?.hitboxOffsetZ ?? 0.2)),
      this.body.y + 1.15 + (move?.hitboxOffsetY ?? 0),
      0
    );
    return this.hitboxPos;
  }

  /**
   * Returns fighter hurtbox bounds (center + half-extents) adjusting dynamically for crouching/airborne.
   */
  public getHurtbox(): { center: THREE.Vector3; radius: number; halfHeight: number } {
    const h = (this.isCrouching ? 0.56 : 0.86) * this.config.bodyBuild.heightScale;
    this.hurtboxCenter.set(this.body.x, this.body.y + h, 0);
    return {
      center: this.hurtboxCenter,
      radius: 0.29 * this.config.bodyBuild.shoulderWidth,
      halfHeight: h,
    };
  }

  public syncVisualTransform(): void {
    this.character.root.position.set(this.body.x, this.body.y, 0);
    // Rotate fighter smoothly around Y to face +X (Math.PI/2) or -X (-Math.PI/2)
    const targetRotY = this.facing === 1 ? Math.PI * 0.5 : -Math.PI * 0.5;
    this.character.modelRoot.rotation.y =
      this.character.facingOffset + targetRotY;

    // Keep contact shadow anchored on the ground plane even when jumping!
    this.character.contactShadow.position.y = -this.body.y + 0.015;
    const shadowScale = Math.max(0.35, 1 - this.body.y * 0.22);
    this.character.contactShadow.scale.setScalar(shadowScale);

    // Elemental aura pulse (intensifies when energy is full for Ultimate!)
    const ultReady = this.energy >= 100;
    this.character.auraLight.intensity = ultReady ? 0.45 : this.freezeTintTimer > 0 ? 0.65 : 0.08;
  }

  public updateAnimation(dt: number): void {
    const { animSM, feet } = this.character;
    if (this.activeAttack) {
      const { move, frame } = this.activeAttack;
      animSM.setAttackFrame(frame, move.startupFrames, move.startupFrames + move.activeFrames + move.recoveryFrames);
    }
    animSM.update(dt, Math.abs(this.body.vx));
    this.syncVisualTransform();
    const state = animSM.getState();
    const walking = state === 'walk_forward' || state === 'walk_backward';
    feet.update(this.body.grounded && !this.isKO && state !== 'knockdown' && state !== 'getup', walking);
    this.character.damage.update();
  }

  public getWorldPosition(target = this.tempVec): THREE.Vector3 {
    return target.set(this.body.x, this.body.y, 0);
  }
}
