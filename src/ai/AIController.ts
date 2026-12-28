import { FighterController } from '../character/FighterController';
import { AIDifficulty, InputActionState } from '../config/types';
import { createEmptyInput } from '../input/InputManager';

interface DifficultyProfile {
  thinkIntervalMin: number;
  thinkIntervalMax: number;
  blockChance: number;
  dodgeChance: number;
  comboFollowupChance: number;
  specialChance: number;
  ultimateChance: number;
  whiffPunishChance: number;
  mistakeChance: number;
}

const DIFFICULTY_PROFILES: Record<AIDifficulty, DifficultyProfile> = {
  easy: {
    thinkIntervalMin: 0.34,
    thinkIntervalMax: 0.56,
    blockChance: 0.22,
    dodgeChance: 0.08,
    comboFollowupChance: 0.2,
    specialChance: 0.16,
    ultimateChance: 0.25,
    whiffPunishChance: 0.15,
    mistakeChance: 0.26,
  },
  normal: {
    thinkIntervalMin: 0.2,
    thinkIntervalMax: 0.36,
    blockChance: 0.45,
    dodgeChance: 0.18,
    comboFollowupChance: 0.46,
    specialChance: 0.3,
    ultimateChance: 0.5,
    whiffPunishChance: 0.38,
    mistakeChance: 0.14,
  },
  hard: {
    thinkIntervalMin: 0.11,
    thinkIntervalMax: 0.22,
    blockChance: 0.68,
    dodgeChance: 0.3,
    comboFollowupChance: 0.72,
    specialChance: 0.48,
    ultimateChance: 0.78,
    whiffPunishChance: 0.65,
    mistakeChance: 0.06,
  },
  expert: {
    thinkIntervalMin: 0.06,
    thinkIntervalMax: 0.13,
    blockChance: 0.82,
    dodgeChance: 0.42,
    comboFollowupChance: 0.88,
    specialChance: 0.62,
    ultimateChance: 0.92,
    whiffPunishChance: 0.84,
    mistakeChance: 0.02,
  },
};

type AIIntent = 'approach' | 'retreat' | 'block' | 'crouch_block' | 'idle' | 'pressure';

/**
 * Tactical Enemy AI:
 * - Evaluates spacing, opponent attack state, energy, and health
 * - Performs combos, specials, ultimates, blocking, dodging, and whiff-punishing
 * - Higher difficulties improve decision speed & tactical choices without unfair damage cheats
 */
export class AIController {
  private difficulty: AIDifficulty;
  private thinkTimer = 0.2;
  private currentIntent: AIIntent = 'approach';
  private comboQueue: Array<'punch' | 'kick' | 'special' | 'ultimate' | 'uppercut' | 'sweep'> = [];
  private comboDelay = 0;

  constructor(difficulty: AIDifficulty = 'normal') {
    this.difficulty = difficulty;
  }

  public setDifficulty(difficulty: AIDifficulty): void {
    this.difficulty = difficulty;
  }

  public reset(): void {
    this.thinkTimer = 0.25;
    this.currentIntent = 'approach';
    this.comboQueue = [];
    this.comboDelay = 0;
  }

  public computeInput(
    dt: number,
    self: FighterController,
    opponent: FighterController
  ): InputActionState {
    const input = createEmptyInput();
    const profile = DIFFICULTY_PROFILES[this.difficulty];

    const dx = opponent.body.x - self.body.x;
    const dist = Math.abs(dx);
    const towardRight = dx > 0;

    // Execute queued combo follow-ups smoothly
    if (this.comboQueue.length > 0) {
      this.comboDelay -= dt;
      if (this.comboDelay <= 0) {
        const next = this.comboQueue.shift()!;
        this.applyMoveToInput(next, input, towardRight);
        this.comboDelay = 0.16;
        return input;
      }
    }

    // Immediate reactive defense when opponent is attacking at close range
    if (opponent.activeAttack && dist < 2.6 && this.thinkTimer < 0.08) {
      const oppMove = opponent.activeAttack.move;
      if (Math.random() < profile.blockChance) {
        this.currentIntent = oppMove.hitHeight === 'low' ? 'crouch_block' : 'block';
        this.thinkTimer = 0.22;
      } else if (Math.random() < profile.dodgeChance) {
        input.dashPressed = true;
        input.dash = true;
        this.thinkTimer = 0.28;
        return input;
      }
    }

    this.thinkTimer -= dt;
    if (this.thinkTimer <= 0) {
      this.thinkTimer =
        profile.thinkIntervalMin +
        Math.random() * (profile.thinkIntervalMax - profile.thinkIntervalMin);

      // Natural human-like hesitation/mistake chance
      if (Math.random() < profile.mistakeChance) {
        this.currentIntent = Math.random() < 0.5 ? 'idle' : 'retreat';
      } else {
        this.chooseTacticalAction(self, opponent, dist, towardRight, profile, input);
      }
    }

    // Apply sustained movement/blocking intent
    switch (this.currentIntent) {
      case 'approach':
      case 'pressure':
        if (dist > 1.35) {
          if (towardRight) input.right = true;
          else input.left = true;
        }
        break;
      case 'retreat':
        if (dist < 5.2) {
          if (towardRight) input.left = true;
          else input.right = true;
        }
        break;
      case 'block':
        input.block = true;
        break;
      case 'crouch_block':
        input.block = true;
        input.crouch = true;
        break;
      case 'idle':
        break;
    }

    return input;
  }

  private chooseTacticalAction(
    self: FighterController,
    opponent: FighterController,
    dist: number,
    towardRight: boolean,
    profile: DifficultyProfile,
    input: InputActionState
  ): void {
    // Ultimate opportunity at close-mid range
    if (self.energy >= 100 && dist < 3.0 && !opponent.isInvulnerable && Math.random() < profile.ultimateChance) {
      input.ultimatePressed = true;
      input.ultimate = true;
      this.currentIntent = 'pressure';
      return;
    }

    // Close range combat (< 2.15m)
    if (dist < 2.15) {
      // Opponent recovering from whiff -> punish!
      if (opponent.activeAttack && opponent.activeAttack.frame > opponent.activeAttack.move.startupFrames + opponent.activeAttack.move.activeFrames) {
        if (Math.random() < profile.whiffPunishChance) {
          this.queueCombo(self, profile, input, towardRight);
          return;
        }
      }

      const roll = Math.random();
      if (roll < 0.44) {
        this.queueCombo(self, profile, input, towardRight);
      } else if (roll < 0.62) {
        // Low sweep mixup
        input.crouch = true;
        input.kickPressed = true;
        input.kick = true;
      } else if (roll < 0.76) {
        // Uppercut launcher
        input.crouch = true;
        input.punchPressed = true;
        input.punch = true;
      } else if (roll < 0.88) {
        this.currentIntent = 'block';
      } else {
        this.currentIntent = 'retreat';
      }
      return;
    }

    // Mid range (2.15m - 4.8m)
    if (dist < 4.8) {
      if (self.energy >= 30 && Math.random() < profile.specialChance) {
        input.specialPressed = true;
        input.special = true;
        this.currentIntent = 'approach';
        return;
      }
      const roll = Math.random();
      if (roll < 0.32) {
        // Dash in aggressively
        if (towardRight) input.right = true;
        else input.left = true;
        input.dashPressed = true;
        input.dash = true;
        this.currentIntent = 'pressure';
      } else if (roll < 0.45) {
        // Jump-in attack
        if (towardRight) input.right = true;
        else input.left = true;
        input.jumpPressed = true;
        input.jump = true;
        this.comboQueue = ['kick'];
        this.comboDelay = 0.24;
      } else if (roll < 0.82) {
        this.currentIntent = 'approach';
      } else {
        this.currentIntent = 'retreat';
      }
      return;
    }

    // Far range (> 4.8m)
    if (self.energy >= 30 && Math.random() < profile.specialChance * 1.1) {
      input.specialPressed = true;
      input.special = true;
      this.currentIntent = 'approach';
      return;
    }

    if (Math.random() < 0.45) {
      if (towardRight) input.right = true;
      else input.left = true;
      input.dashPressed = true;
      input.dash = true;
    }
    this.currentIntent = 'approach';
  }

  private queueCombo(
    self: FighterController,
    profile: DifficultyProfile,
    input: InputActionState,
    towardRight: boolean
  ): void {
    // Open with fast jab or snap kick
    if (Math.random() < 0.6) {
      input.punchPressed = true;
      input.punch = true;
    } else {
      input.kickPressed = true;
      input.kick = true;
    }

    this.comboQueue = [];
    if (Math.random() < profile.comboFollowupChance) {
      this.comboQueue.push('kick');
      if (Math.random() < profile.comboFollowupChance * 0.75) {
        if (self.energy >= 30 && Math.random() < 0.5) {
          this.comboQueue.push('special');
        } else {
          this.comboQueue.push(Math.random() < 0.5 ? 'uppercut' : 'sweep');
        }
      }
      this.comboDelay = 0.14;
    }
    this.currentIntent = 'pressure';
    // Slight forward bias on heavy follow-up
    if (towardRight) input.right = Math.random() < 0.35;
    else input.left = Math.random() < 0.35;
  }

  private applyMoveToInput(
    move: 'punch' | 'kick' | 'special' | 'ultimate' | 'uppercut' | 'sweep',
    input: InputActionState,
    towardRight: boolean
  ): void {
    switch (move) {
      case 'punch':
        input.punchPressed = true;
        input.punch = true;
        if (towardRight) input.right = true;
        else input.left = true;
        break;
      case 'kick':
        input.kickPressed = true;
        input.kick = true;
        if (towardRight) input.right = true;
        else input.left = true;
        break;
      case 'uppercut':
        input.crouch = true;
        input.punchPressed = true;
        input.punch = true;
        break;
      case 'sweep':
        input.crouch = true;
        input.kickPressed = true;
        input.kick = true;
        break;
      case 'special':
        input.specialPressed = true;
        input.special = true;
        break;
      case 'ultimate':
        input.ultimatePressed = true;
        input.ultimate = true;
        break;
    }
  }
}
