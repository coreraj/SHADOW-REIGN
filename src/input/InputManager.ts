import { InputActionState, PlayerKeyBindings } from '../config/types';

export function createEmptyInput(): InputActionState {
  return {
    left: false,
    right: false,
    jump: false,
    crouch: false,
    punch: false,
    kick: false,
    block: false,
    special: false,
    ultimate: false,
    dash: false,
    jumpPressed: false,
    punchPressed: false,
    kickPressed: false,
    specialPressed: false,
    ultimatePressed: false,
    dashPressed: false,
  };
}

const PREVENT_SCROLL_KEYS = new Set([
  'Space',
  'ArrowUp',
  'ArrowDown',
  'ArrowLeft',
  'ArrowRight',
]);

/**
 * Unified Keyboard (Player 1 & Player 2) + Gamepad Input Manager.
 * - Prevents browser scrolling and unwanted key behavior during gameplay
 * - Tracks exact edge-triggered "Pressed" states per fixed physics tick
 * - Supports live key remapping
 */
export class InputManager {
  private heldKeys = new Set<string>();
  private justPressedKeys = new Set<string>();
  private prevGamepadButtons: boolean[][] = [[], []];
  private gameplayActive = false;

  public onPausePressed?: () => void;
  private keyCaptureCallback: ((code: string) => void) | null = null;

  private boundKeyDown: (e: KeyboardEvent) => void;
  private boundKeyUp: (e: KeyboardEvent) => void;
  private boundBlur: () => void;

  constructor() {
    this.boundKeyDown = this.handleKeyDown.bind(this);
    this.boundKeyUp = this.handleKeyUp.bind(this);
    this.boundBlur = this.handleBlur.bind(this);

    window.addEventListener('keydown', this.boundKeyDown, { passive: false });
    window.addEventListener('keyup', this.boundKeyUp);
    window.addEventListener('blur', this.boundBlur);
  }

  public setGameplayActive(active: boolean): void {
    this.gameplayActive = active;
    if (!active) {
      this.justPressedKeys.clear();
    }
  }

  public captureNextKey(cb: (code: string) => void): void {
    this.keyCaptureCallback = cb;
  }

  public cancelCapture(): void {
    this.keyCaptureCallback = null;
  }

  private handleKeyDown(e: KeyboardEvent): void {
    if (this.keyCaptureCallback) {
      e.preventDefault();
      if (e.code !== 'Escape') {
        const cb = this.keyCaptureCallback;
        this.keyCaptureCallback = null;
        cb(e.code);
      } else {
        this.keyCaptureCallback = null;
      }
      return;
    }

    if (this.gameplayActive && PREVENT_SCROLL_KEYS.has(e.code)) {
      e.preventDefault();
    }

    if (e.code === 'Escape' && !e.repeat) {
      this.onPausePressed?.();
      return;
    }

    if (!this.heldKeys.has(e.code)) {
      this.justPressedKeys.add(e.code);
    }
    this.heldKeys.add(e.code);
  }

  private handleKeyUp(e: KeyboardEvent): void {
    this.heldKeys.delete(e.code);
  }

  private handleBlur(): void {
    this.heldKeys.clear();
    this.justPressedKeys.clear();
  }

  public readPlayerInput(playerIndex: 0 | 1, bindings: PlayerKeyBindings): InputActionState {
    const state = createEmptyInput();

    state.left = this.heldKeys.has(bindings.left);
    state.right = this.heldKeys.has(bindings.right);
    state.jump = this.heldKeys.has(bindings.jump);
    state.crouch = this.heldKeys.has(bindings.crouch);
    state.punch = this.heldKeys.has(bindings.punch);
    state.kick = this.heldKeys.has(bindings.kick);
    state.block = this.heldKeys.has(bindings.block);
    state.special = this.heldKeys.has(bindings.special);
    state.ultimate = this.heldKeys.has(bindings.ultimate);
    state.dash = this.heldKeys.has(bindings.dash);

    state.jumpPressed = this.justPressedKeys.has(bindings.jump);
    state.punchPressed = this.justPressedKeys.has(bindings.punch);
    state.kickPressed = this.justPressedKeys.has(bindings.kick);
    state.specialPressed = this.justPressedKeys.has(bindings.special);
    state.ultimatePressed = this.justPressedKeys.has(bindings.ultimate);
    state.dashPressed = this.justPressedKeys.has(bindings.dash);

    // Gamepad API overlay (if connected)
    const pads = navigator.getGamepads ? navigator.getGamepads() : [];
    const pad = pads[playerIndex];
    if (pad) {
      const prev = this.prevGamepadButtons[playerIndex] || [];
      const btn = (idx: number) => Boolean(pad.buttons[idx]?.pressed);
      const just = (idx: number) => btn(idx) && !prev[idx];

      const axisX = pad.axes[0] ?? 0;
      const axisY = pad.axes[1] ?? 0;

      if (axisX < -0.35 || btn(14)) state.left = true;
      if (axisX > 0.35 || btn(15)) state.right = true;
      if (axisY < -0.5 || btn(12)) {
        state.jump = true;
        if (!prev[12] && btn(12)) state.jumpPressed = true;
      }
      if (axisY > 0.45 || btn(13)) state.crouch = true;

      if (btn(2)) state.punch = true;
      if (just(2)) state.punchPressed = true;
      if (btn(0)) state.kick = true;
      if (just(0)) state.kickPressed = true;
      if (btn(4) || btn(6)) state.block = true;
      if (btn(3)) state.special = true;
      if (just(3)) state.specialPressed = true;
      if (btn(5) || btn(7)) state.ultimate = true;
      if (just(5) || just(7)) state.ultimatePressed = true;
      if (btn(1)) state.dash = true;
      if (just(1)) state.dashPressed = true;

      this.prevGamepadButtons[playerIndex] = pad.buttons.map((b) => b.pressed);
    }

    return state;
  }

  /**
   * Call once at the end of each fixed simulation tick to clear edge triggers.
   */
  public clearFramePresses(): void {
    this.justPressedKeys.clear();
  }

  public dispose(): void {
    window.removeEventListener('keydown', this.boundKeyDown);
    window.removeEventListener('keyup', this.boundKeyUp);
    window.removeEventListener('blur', this.boundBlur);
  }
}
