import * as THREE from 'three';
import { FighterAnimState } from '../config/types';

const LOOPING_STATES = new Set<FighterAnimState>([
  'idle',
  'walk_forward',
  'walk_backward',
  'crouch',
  'block',
  'block_crouch',
  'fall',
  'stagger',
]);


/**
 * Smooth skeletal Animation State Machine built on Three.js AnimationMixer.
 * - Crossfades smoothly between any two states without snapping
 * - Supports one-shot attacks with exact animation-driven duration scaling
 * - Clamps terminal poses (KO, Knockdown, Victory) cleanly on the final frame
 */
export class AnimationStateMachine {
  public readonly mixer: THREE.AnimationMixer;
  private actions = new Map<FighterAnimState, THREE.AnimationAction>();
  private currentState: FighterAnimState = 'idle';
  private currentAction: THREE.AnimationAction | null = null;

  constructor(
    root: THREE.Object3D,
    clips: Record<FighterAnimState, THREE.AnimationClip>
  ) {
    this.mixer = new THREE.AnimationMixer(root);

    for (const state of Object.keys(clips) as FighterAnimState[]) {
      const clip = clips[state];
      const action = this.mixer.clipAction(clip);
      if (LOOPING_STATES.has(state)) {
        action.setLoop(THREE.LoopRepeat, Infinity);
      } else {
        action.setLoop(THREE.LoopOnce, 1);
        action.clampWhenFinished = true;
      }
      this.actions.set(state, action);
    }

    const idleAction = this.actions.get('idle');
    if (idleAction) {
      idleAction.play();
      this.currentAction = idleAction;
      this.currentState = 'idle';
    }
  }

  public getState(): FighterAnimState {
    return this.currentState;
  }

  public play(
    nextState: FighterAnimState,
    fadeDuration = 0.1,
    forceRestart = false,
    targetDurationSec?: number
  ): void {
    if (nextState === this.currentState && !forceRestart) return;

    const nextAction = this.actions.get(nextState);
    if (!nextAction) return;

    nextAction.enabled = true;
    nextAction.reset();

    if (targetDurationSec && targetDurationSec > 0) {
      const clipDur = nextAction.getClip().duration;
      nextAction.setEffectiveTimeScale(clipDur / targetDurationSec);
    } else {
      nextAction.setEffectiveTimeScale(1.0);
    }

    nextAction.setEffectiveWeight(1.0);

    if (this.currentAction && this.currentAction !== nextAction) {
      nextAction.play();
      this.currentAction.crossFadeTo(nextAction, fadeDuration, false);
    } else {
      nextAction.play();
    }

    this.currentAction = nextAction;
    this.currentState = nextState;
  }

  public setAttackFrame(frame: number, startup: number, total: number): void {
    const action = this.currentAction;
    if (!action) return;
    const contact: Partial<Record<FighterAnimState, number>> = {
      punch_light: 0.25, punch_heavy: 0.46, kick_light: 0.3, kick_heavy: 0.42,
      uppercut: 0.39, sweep: 0.29, air_attack: 0.27,
    };
    const peak = contact[this.currentState] ?? startup / total;
    const phase = frame < startup
      ? peak * frame / startup
      : peak + (1 - peak) * (frame - startup) / (total - startup);
    action.time = phase * action.getClip().duration;
    action.setEffectiveTimeScale(0);
  }

  public update(dt: number, speed = 0): void {
    if (this.currentState === 'walk_forward' || this.currentState === 'walk_backward') {
      this.currentAction?.setEffectiveTimeScale(THREE.MathUtils.clamp(speed / 3.6, 0.5, 1.5));
    }
    this.mixer.update(dt);
  }

  public dispose(): void {
    this.mixer.stopAllAction();
  }
}
