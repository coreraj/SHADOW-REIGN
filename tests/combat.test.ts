import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { CombatSystem } from '../src/combat/CombatSystem';
import { AnimationStateMachine } from '../src/character/AnimationStateMachine';
import { buildFightingAnimationClips, extractBoneRigMap } from '../src/character/ProceduralAnimations';
import { FIGHTERS, FIGHTER_LIST } from '../src/config/fighters';
import { ARENAS, ARENA_LIST } from '../src/config/arenas';
import { DEFAULT_P1_CONTROLS, DEFAULT_P2_CONTROLS, formatKeyCode, SettingsManager } from '../src/config/settings';
import { AIController } from '../src/ai/AIController';
import { AIDifficulty } from '../src/config/types';

describe('SHADOW REIGN â€” Core Combat & Config Integrity', () => {
  const combat = new CombatSystem();

  it('defines all 4 original fighters with complete move sets and frame data', () => {
    expect(FIGHTER_LIST).toHaveLength(4);
    for (const f of FIGHTER_LIST) {
      expect(f.maxHealth).toBeGreaterThanOrEqual(900);
      expect(f.moves.punch_light.startupFrames).toBeGreaterThan(0);
      expect(f.moves.punch_light.activeFrames).toBeGreaterThan(0);
      expect(f.moves.punch_light.recoveryFrames).toBeGreaterThan(0);
      expect(f.moves.ultimate.energyCost).toBe(100);
      expect(f.moves.special.energyCost).toBeGreaterThan(0);
    }
  });

  it('defines all 5 fighting arenas including Abandoned Church horror arena', () => {
    expect(ARENA_LIST).toHaveLength(5);
    expect(ARENAS.temple.boundsX).toBeGreaterThan(5);
    expect(ARENAS.church.boundsX).toBeGreaterThan(5);
    expect(ARENAS.hell.boundsX).toBeGreaterThan(5);
    expect(ARENAS.cyber.boundsX).toBeGreaterThan(5);
    expect(ARENAS.frozen.boundsX).toBeGreaterThan(5);
  });

  it('accurately detects sphere hitbox vs capsule hurtbox intersections', () => {
    const hurtCenter = new THREE.Vector3(1.0, 0.86, 0);
    // Direct hit on torso
    expect(
      combat.checkSphereVsCapsuleHurtbox(new THREE.Vector3(0.6, 1.1, 0), 0.5, hurtCenter, 0.44, 0.86)
    ).toBe(true);
    // Out of range miss
    expect(
      combat.checkSphereVsCapsuleHurtbox(new THREE.Vector3(-1.5, 1.1, 0), 0.5, hurtCenter, 0.44, 0.86)
    ).toBe(false);
    // Way too high miss
    expect(
      combat.checkSphereVsCapsuleHurtbox(new THREE.Vector3(1.0, 3.5, 0), 0.4, hurtCenter, 0.44, 0.86)
    ).toBe(false);
  });

  it('rejects strikes outside the capsule depth and above its top cap', () => {
    const center = new THREE.Vector3(0, 0.9, 0);
    expect(combat.checkSphereVsCapsuleHurtbox(new THREE.Vector3(0, 0.9, 0.5), 0.14, center, 0.29, 0.9)).toBe(false);
    expect(combat.checkSphereVsCapsuleHurtbox(new THREE.Vector3(0, 2, 0), 0.14, center, 0.29, 0.9)).toBe(false);
  });

  it('samples the punch contact pose at startup even when move timings change', () => {
    const root = new THREE.Group();
    const arm = new THREE.Bone();
    arm.name = 'RightArm';
    root.add(arm);
    const clips = buildFightingAnimationClips(extractBoneRigMap(root));
    const machine = new AnimationStateMachine(root, clips);
    const track = clips.punch_light.tracks.find(t => t.name === 'RightArm.quaternion')!;
    const peak = new THREE.Quaternion().fromArray(track.values, 4);
    for (const startup of [5, 11]) {
      machine.play('punch_light', 0, true);
      machine.setAttackFrame(startup, startup, 28);
      machine.update(1 / 60);
      expect(arm.quaternion.angleTo(peak)).toBeLessThan(0.001);
    }
    machine.dispose();
  });

  it('applies combo proration, counter-hit bonus, and anti-spam scaling', () => {
    const hit1 = combat.calculateDamage(100, 1, false, 0);
    const hit2 = combat.calculateDamage(100, 2, false, 0);
    const hit5 = combat.calculateDamage(100, 5, false, 0);
    const counter = combat.calculateDamage(100, 1, true, 0);
    const spammed = combat.calculateDamage(100, 1, false, 4);

    expect(hit1).toBe(100);
    expect(hit2).toBeLessThan(hit1);
    expect(hit5).toBeLessThan(hit2);
    expect(hit5).toBeGreaterThanOrEqual(35);
    expect(counter).toBe(120);
    expect(spammed).toBeLessThan(hit1);
  });

  it('has valid default Player 1 and Player 2 control bindings', () => {
    expect(DEFAULT_P1_CONTROLS.left).toBe('KeyA');
    expect(DEFAULT_P1_CONTROLS.right).toBe('KeyD');
    expect(DEFAULT_P1_CONTROLS.punch).toBe('KeyJ');
    expect(DEFAULT_P1_CONTROLS.kick).toBe('KeyK');
    expect(DEFAULT_P1_CONTROLS.block).toBe('KeyL');
    expect(DEFAULT_P1_CONTROLS.special).toBe('KeyU');
    expect(DEFAULT_P1_CONTROLS.ultimate).toBe('KeyI');
    expect(DEFAULT_P1_CONTROLS.dash).toBe('Space');
    expect(DEFAULT_P2_CONTROLS.left).toBe('ArrowLeft');
    expect(formatKeyCode('KeyJ')).toBe('J');
    expect(formatKeyCode('Space')).toBe('SPACE');
  });

  it('has distinct fighter specializations (Nyx teleport, Titan slam, Frost/Inferno projectiles)', () => {
    expect(FIGHTERS.frost.moves.special.isProjectile).toBe(true);
    expect(FIGHTERS.inferno.moves.special.isProjectile).toBe(true);
    expect(FIGHTERS.nyx.moves.special.isTeleport).toBe(true);
    expect(FIGHTERS.titan.moves.special.isGroundSlam).toBe(true);
  });

  it('applies graphics presets cleanly via SettingsManager', () => {
    const sm = new SettingsManager();
    sm.applyGraphicsPreset('low');
    expect(sm.get().shadowQuality).toBe('off');
    expect(sm.get().postProcessing).toBe(false);
    expect(sm.get().renderScale).toBe(0.65);

    sm.applyGraphicsPreset('ultra');
    expect(sm.get().shadowQuality).toBe('high');
    expect(sm.get().postProcessing).toBe(true);
    expect(sm.get().renderScale).toBe(1.0);
  });

  it('produces valid tactical AI inputs across all 4 difficulty levels', () => {
    const diffs: AIDifficulty[] = ['easy', 'normal', 'hard', 'expert'];
    const mockSelf = {
      body: { x: 2.5, y: 0, vx: 0, vy: 0, grounded: true },
      energy: 100,
      activeAttack: null,
      isInvulnerable: false,
    } as any;
    const mockOpp = {
      body: { x: -1.5, y: 0, vx: 0, vy: 0, grounded: true },
      energy: 50,
      activeAttack: null,
      isInvulnerable: false,
    } as any;

    for (const d of diffs) {
      const ai = new AIController(d);
      const input = ai.computeInput(0.25, mockSelf, mockOpp);
      expect(typeof input.left).toBe('boolean');
      expect(typeof input.punchPressed).toBe('boolean');
      expect(typeof input.specialPressed).toBe('boolean');
    }
  });
});
