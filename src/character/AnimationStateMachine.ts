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

const CLAMP_STATES = new Set<FighterAnimState>(['ko', 'knockdown', 'victory']);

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
        action.clampWhenFinished = CLAMP_STATES.has(state);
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
      this.currentAction.crossFadeTo(nextAction, fadeDuration, true);
    } else {
      nextAction.play();
    }

    this.currentAction = nextAction;
    this.currentState = nextState;
  }

  public update(dt: number): void {
    this.mixer.update(dt);
  }

  public dispose(): void {
    this.mixer.stopAllAction();
  }
}
