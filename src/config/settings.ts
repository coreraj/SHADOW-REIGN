import { GameSettings, GraphicsPreset, PlayerKeyBindings } from './types';

const STORAGE_KEY = 'shadow_reign_settings_v1';

export const DEFAULT_P1_CONTROLS: PlayerKeyBindings = {
  left: 'KeyA',
  right: 'KeyD',
  jump: 'KeyW',
  crouch: 'KeyS',
  punch: 'KeyJ',
  kick: 'KeyK',
  block: 'KeyL',
  special: 'KeyU',
  ultimate: 'KeyI',
  dash: 'Space',
};

export const DEFAULT_P2_CONTROLS: PlayerKeyBindings = {
  left: 'ArrowLeft',
  right: 'ArrowRight',
  jump: 'ArrowUp',
  crouch: 'ArrowDown',
  punch: 'Numpad1',
  kick: 'Numpad2',
  block: 'Numpad3',
  special: 'Numpad4',
  ultimate: 'Numpad5',
  dash: 'Numpad0',
};

export const DEFAULT_SETTINGS: GameSettings = {
  graphicsPreset: 'high',
  shadowQuality: 'medium',
  renderScale: 1.0,
  postProcessing: true,
  showFps: false,
  bloodIntensity: 'high',
  masterVolume: 0.85,
  musicVolume: 0.55,
  sfxVolume: 0.9,
  difficulty: 'normal',
  roundsToWin: 2,
  roundTimeSeconds: 99,
  p1Controls: { ...DEFAULT_P1_CONTROLS },
  p2Controls: { ...DEFAULT_P2_CONTROLS },
};

export class SettingsManager {
  private settings: GameSettings;
  private listeners: Array<(settings: GameSettings) => void> = [];

  constructor() {
    this.settings = this.load();
  }

  private load(): GameSettings {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (!raw) return this.cloneDefault();
      const parsed = JSON.parse(raw);
      return {
        ...this.cloneDefault(),
        ...parsed,
        p1Controls: { ...DEFAULT_P1_CONTROLS, ...(parsed.p1Controls || {}) },
        p2Controls: { ...DEFAULT_P2_CONTROLS, ...(parsed.p2Controls || {}) },
      };
    } catch {
      return this.cloneDefault();
    }
  }

  private cloneDefault(): GameSettings {
    return {
      ...DEFAULT_SETTINGS,
      p1Controls: { ...DEFAULT_P1_CONTROLS },
      p2Controls: { ...DEFAULT_P2_CONTROLS },
    };
  }

  public get(): GameSettings {
    return this.settings;
  }

  public update(partial: Partial<GameSettings>): void {
    this.settings = { ...this.settings, ...partial };
    this.save();
    this.notify();
  }

  public applyGraphicsPreset(preset: GraphicsPreset): void {
    switch (preset) {
      case 'low':
        this.update({
          graphicsPreset: 'low',
          shadowQuality: 'off',
          renderScale: 0.65,
          postProcessing: false,
        });
        break;
      case 'medium':
        this.update({
          graphicsPreset: 'medium',
          shadowQuality: 'low',
          renderScale: 0.85,
          postProcessing: true,
        });
        break;
      case 'high':
        this.update({
          graphicsPreset: 'high',
          shadowQuality: 'medium',
          renderScale: 1.0,
          postProcessing: true,
        });
        break;
      case 'ultra':
        this.update({
          graphicsPreset: 'ultra',
          shadowQuality: 'high',
          renderScale: 1.0,
          postProcessing: true,
        });
        break;
    }
  }

  public resetControls(): void {
    this.update({
      p1Controls: { ...DEFAULT_P1_CONTROLS },
      p2Controls: { ...DEFAULT_P2_CONTROLS },
    });
  }

  public subscribe(fn: (settings: GameSettings) => void): () => void {
    this.listeners.push(fn);
    return () => {
      this.listeners = this.listeners.filter((l) => l !== fn);
    };
  }

  private save(): void {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(this.settings));
    } catch {
      // Ignore storage quota errors
    }
  }

  private notify(): void {
    for (const listener of this.listeners) {
      listener(this.settings);
    }
  }
}

export function formatKeyCode(code: string): string {
  if (code.startsWith('Key')) return code.slice(3);
  if (code.startsWith('Digit')) return code.slice(5);
  if (code.startsWith('Numpad')) return 'NUM ' + code.slice(6);
  if (code.startsWith('Arrow')) return code.slice(5).toUpperCase();
  if (code === 'Space') return 'SPACE';
  return code.toUpperCase();
}
