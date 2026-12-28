import { Howl, Howler } from 'howler';
import { ArenaId, FighterConfig, GameSettings } from '../config/types';

export type SFXKey =
  | 'hit_light'
  | 'hit_heavy'
  | 'block'
  | 'guard_break'
  | 'whoosh_light'
  | 'whoosh_heavy'
  | 'footstep'
  | 'special_ice'
  | 'special_fire'
  | 'special_shadow'
  | 'special_earth'
  | 'ultimate'
  | 'ko_boom'
  | 'ui_hover'
  | 'ui_click'
  | 'round_gong'
  | 'victory_fanfare';

/**
 * Encodes a Float32 mono PCM buffer into a playable WAV Blob URL for Howler.js.
 */
function encodeWavDataUrl(samples: Float32Array, sampleRate = 22050): string {
  const buffer = new ArrayBuffer(44 + samples.length * 2);
  const view = new DataView(buffer);

  const writeStr = (offset: number, str: string) => {
    for (let i = 0; i < str.length; i++) view.setUint8(offset + i, str.charCodeAt(i));
  };

  writeStr(0, 'RIFF');
  view.setUint32(4, 36 + samples.length * 2, true);
  writeStr(8, 'WAVE');
  writeStr(12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true); // PCM
  view.setUint16(22, 1, true); // mono
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  writeStr(36, 'data');
  view.setUint32(40, samples.length * 2, true);

  let offset = 44;
  for (let i = 0; i < samples.length; i++) {
    const s = Math.max(-1, Math.min(1, samples[i]));
    view.setInt16(offset, s < 0 ? s * 0x8000 : s * 0x7fff, true);
    offset += 2;
  }

  const blob = new Blob([buffer], { type: 'audio/wav' });
  return URL.createObjectURL(blob);
}

function synthSound(
  durationSec: number,
  fn: (t: number, progress: number) => number,
  sampleRate = 22050
): string {
  const len = Math.floor(durationSec * sampleRate);
  const data = new Float32Array(len);
  for (let i = 0; i < len; i++) {
    const t = i / sampleRate;
    data[i] = Math.max(-1, Math.min(1, fn(t, i / len)));
  }
  return encodeWavDataUrl(data, sampleRate);
}

/**
 * Immersive Howler.js Audio System:
 * - Synthesizes crisp, punchy WAV sound effects & cinematic dark combat music loops locally
 * - Zero broken external URLs; synchronized with animation impact frames
 * - Independent Master, Music, and SFX volume controls
 */
export class AudioSystem {
  private sfx = new Map<SFXKey, Howl>();
  private musicLoop: Howl | null = null;
  private ambientLoop: Howl | null = null;
  private blobUrls: string[] = [];

  private masterVolume = 0.85;
  private musicVolume = 0.55;
  private sfxVolume = 0.9;
  private initialized = false;

  public init(settings: GameSettings): void {
    if (this.initialized) return;
    this.initialized = true;
    this.applySettings(settings);

    const register = (key: SFXKey, url: string, vol = 0.8) => {
      this.blobUrls.push(url);
      this.sfx.set(
        key,
        new Howl({
          src: [url],
          format: ['wav'],
          volume: vol * this.sfxVolume,
        })
      );
    };

    // Light impact punch/kick
    register(
      'hit_light',
      synthSound(0.16, (t, p) => {
        const env = Math.pow(1 - p, 2.4);
        const thud = Math.sin(2 * Math.PI * (160 - 110 * p) * t);
        const snap = (Math.random() * 2 - 1) * Math.exp(-t * 45);
        return (thud * 0.7 + snap * 0.55) * env;
      }),
      0.85
    );

    // Heavy impact + visceral crunch
    register(
      'hit_heavy',
      synthSound(0.32, (t, p) => {
        const env = Math.pow(1 - p, 1.8);
        const sub = Math.sin(2 * Math.PI * (120 - 85 * p) * t);
        const crunch = (Math.random() * 2 - 1) * Math.exp(-t * 22);
        const crack = Math.sin(2 * Math.PI * 520 * t) * Math.exp(-t * 50);
        return (sub * 0.85 + crunch * 0.65 + crack * 0.35) * env;
      }),
      0.95
    );

    // Metallic armor block
    register(
      'block',
      synthSound(0.22, (t, p) => {
        const env = Math.pow(1 - p, 2.6);
        const ring =
          Math.sin(2 * Math.PI * 640 * t) * 0.4 +
          Math.sin(2 * Math.PI * 1020 * t) * 0.35 +
          Math.sin(2 * Math.PI * 1490 * t) * 0.25;
        const hit = (Math.random() * 2 - 1) * Math.exp(-t * 60);
        return (ring * 0.7 + hit * 0.4) * env;
      }),
      0.8
    );

    // Guard Break shatter
    register(
      'guard_break',
      synthSound(0.45, (t, p) => {
        const env = Math.pow(1 - p, 1.4);
        const noise = (Math.random() * 2 - 1) * 0.6;
        const chime = Math.sin(2 * Math.PI * (1200 - 700 * p) * t) * 0.5;
        const bass = Math.sin(2 * Math.PI * 80 * t) * 0.6;
        return (noise + chime + bass) * env * 0.7;
      }),
      0.95
    );

    // Light & Heavy Whooshes
    register(
      'whoosh_light',
      synthSound(0.14, (t, p) => {
        const env = Math.sin(Math.PI * p);
        return (Math.random() * 2 - 1) * env * 0.22;
      }),
      0.55
    );

    register(
      'whoosh_heavy',
      synthSound(0.24, (t, p) => {
        const env = Math.sin(Math.PI * p);
        const tone = Math.sin(2 * Math.PI * (240 - 140 * p) * t) * 0.25;
        return ((Math.random() * 2 - 1) * 0.35 + tone) * env;
      }),
      0.65
    );

    // Footstep
    register(
      'footstep',
      synthSound(0.08, (t, p) => {
        const env = Math.pow(1 - p, 3.0);
        return (Math.sin(2 * Math.PI * 95 * t) * 0.5 + (Math.random() * 2 - 1) * 0.3) * env;
      }),
      0.38
    );

    // Ice Special (crystalline shimmer + shatter)
    register(
      'special_ice',
      synthSound(0.45, (t, p) => {
        const env = Math.pow(1 - p, 1.4);
        const crystal =
          Math.sin(2 * Math.PI * (1450 + 400 * Math.sin(t * 45)) * t) * 0.35 +
          Math.sin(2 * Math.PI * 2180 * t) * 0.25;
        const wind = (Math.random() * 2 - 1) * 0.35 * env;
        return (crystal + wind) * env;
      }),
      0.8
    );

    // Fire Special (roaring flame burst)
    register(
      'special_fire',
      synthSound(0.5, (t, p) => {
        const env = Math.sin(Math.PI * Math.pow(p, 0.5));
        const roar = (Math.random() * 2 - 1) * 0.55;
        const low = Math.sin(2 * Math.PI * (110 - 50 * p) * t) * 0.6;
        return (roar + low) * env * 0.8;
      }),
      0.85
    );

    // Shadow / Lightning Special
    register(
      'special_shadow',
      synthSound(0.42, (t, p) => {
        const env = Math.pow(1 - p, 1.5);
        const zap = Math.sign(Math.sin(2 * Math.PI * (420 - 280 * p + Math.sin(t * 90) * 120) * t)) * 0.32;
        const crackle = (Math.random() * 2 - 1) * 0.45;
        return (zap + crackle) * env;
      }),
      0.8
    );

    // Earth Slam Special
    register(
      'special_earth',
      synthSound(0.58, (t, p) => {
        const env = Math.pow(1 - p, 1.2);
        const rumble = Math.sin(2 * Math.PI * (65 - 30 * p) * t) * 0.85;
        const debris = (Math.random() * 2 - 1) * 0.45 * Math.exp(-t * 6);
        return (rumble + debris) * env;
      }),
      0.95
    );

    // Ultimate activation dramatic brass/sub drop
    register(
      'ultimate',
      synthSound(0.85, (t, p) => {
        const env = Math.pow(1 - p, 0.85);
        const sub = Math.sin(2 * Math.PI * (90 - 52 * p) * t) * 0.7;
        const horn = Math.sin(2 * Math.PI * 146.8 * t) * 0.35 + Math.sin(2 * Math.PI * 220 * t) * 0.25;
        return (sub + horn) * env * 0.85;
      }),
      0.95
    );

    // KO Boom
    register(
      'ko_boom',
      synthSound(1.1, (t, p) => {
        const env = Math.pow(1 - p, 1.1);
        const boom = Math.sin(2 * Math.PI * (78 - 48 * p) * t) * 0.9;
        const crash = (Math.random() * 2 - 1) * Math.exp(-t * 5) * 0.5;
        return (boom + crash) * env;
      }),
      1.0
    );

    // Round Gong
    register(
      'round_gong',
      synthSound(1.3, (t, p) => {
        const env = Math.pow(1 - p, 1.3);
        const g =
          Math.sin(2 * Math.PI * 130.8 * t) * 0.5 +
          Math.sin(2 * Math.PI * 196.0 * t) * 0.32 +
          Math.sin(2 * Math.PI * 311.1 * t) * 0.18 +
          Math.sin(2 * Math.PI * 523.2 * t) * 0.12 * Math.exp(-t * 4);
        return g * env * 0.85;
      }),
      0.85
    );

    // Victory Fanfare
    register(
      'victory_fanfare',
      synthSound(1.4, (t, p) => {
        const env = Math.pow(1 - p, 0.9);
        const freq = t < 0.28 ? 220 : t < 0.56 ? 261.63 : 329.63;
        const chord =
          Math.sin(2 * Math.PI * freq * t) * 0.45 +
          Math.sin(2 * Math.PI * freq * 1.5 * t) * 0.3 +
          Math.sin(2 * Math.PI * freq * 0.5 * t) * 0.35;
        return chord * env * 0.75;
      }),
      0.85
    );

    // UI Hover & Click
    register(
      'ui_hover',
      synthSound(0.05, (t, p) => Math.sin(2 * Math.PI * 680 * t) * (1 - p) * 0.22),
      0.45
    );
    register(
      'ui_click',
      synthSound(0.11, (t, p) => {
        const env = Math.pow(1 - p, 2.2);
        return (Math.sin(2 * Math.PI * 420 * t) * 0.5 + Math.sin(2 * Math.PI * 840 * t) * 0.3) * env;
      }),
      0.6
    );

    // Dark Cinematic Combat Music Loop (4-second seamless bar in D minor)
    const musicUrl = synthSound(4.0, (t) => {
      const beat = t % 0.5;
      const bar = Math.floor(t / 1.0);
      const bassFreqs = [73.42, 73.42, 58.27, 65.41]; // D2, D2, Bb1, C2
      const f = bassFreqs[bar % 4];
      const kick = Math.sin(2 * Math.PI * (95 - 65 * Math.min(1, beat * 6)) * beat) * Math.exp(-beat * 14) * 0.52;
      const pulse = Math.sin(2 * Math.PI * f * t) * 0.34 + Math.sin(2 * Math.PI * f * 2 * t) * 0.14;
      const tension = Math.sin(2 * Math.PI * (f * 3) * t) * 0.08 * (0.5 + 0.5 * Math.sin(t * Math.PI));
      const hat = (t % 0.25 < 0.03 ? (Math.random() * 2 - 1) * 0.08 : 0);
      return (kick + pulse + tension + hat) * 0.65;
    });
    this.blobUrls.push(musicUrl);
    this.musicLoop = new Howl({
      src: [musicUrl],
      format: ['wav'],
      loop: true,
      volume: this.musicVolume * 0.55,
    });

    // Subtle dark atmospheric arena wind/ambience loop
    const ambUrl = synthSound(3.0, (t) => {
      const swell = 0.5 + 0.5 * Math.sin((t / 3.0) * Math.PI * 2);
      const drone = Math.sin(2 * Math.PI * 55 * t) * 0.15;
      const air = (Math.random() * 2 - 1) * 0.06 * swell;
      return drone + air;
    });
    this.blobUrls.push(ambUrl);
    this.ambientLoop = new Howl({
      src: [ambUrl],
      format: ['wav'],
      loop: true,
      volume: this.musicVolume * 0.28,
    });
  }

  public applySettings(settings: GameSettings): void {
    this.masterVolume = settings.masterVolume;
    this.musicVolume = settings.musicVolume;
    this.sfxVolume = settings.sfxVolume;

    Howler.volume(this.masterVolume);
    if (this.musicLoop) this.musicLoop.volume(this.musicVolume * 0.55);
    if (this.ambientLoop) this.ambientLoop.volume(this.musicVolume * 0.28);
    for (const howl of this.sfx.values()) {
      howl.volume(this.sfxVolume * 0.85);
    }
  }

  public play(key: SFXKey, x = 0, pitch = 1): void {
    const howl = this.sfx.get(key);
    if (!howl) return;
    const id = howl.play();
    howl.stereo(Math.max(-0.75, Math.min(0.75, x / 8)), id);
    howl.rate(pitch * (0.94 + Math.random() * 0.12), id);
  }

  public playElementalSpecial(element: FighterConfig['element']): void {
    const map: Record<FighterConfig['element'], SFXKey> = {
      ice: 'special_ice',
      fire: 'special_fire',
      shadow: 'special_shadow',
      earth: 'special_earth',
    };
    this.play(map[element]);
  }

  public startMusic(_arena?: ArenaId): void {
    if (this.musicLoop && !this.musicLoop.playing()) {
      this.musicLoop.play();
    }
    if (this.ambientLoop && !this.ambientLoop.playing()) {
      this.ambientLoop.play();
    }
  }

  public stopMusic(): void {
    this.musicLoop?.stop();
    this.ambientLoop?.stop();
  }

  public dispose(): void {
    this.stopMusic();
    for (const h of this.sfx.values()) h.unload();
    this.musicLoop?.unload();
    this.ambientLoop?.unload();
    for (const url of this.blobUrls) URL.revokeObjectURL(url);
    this.blobUrls = [];
  }
}
