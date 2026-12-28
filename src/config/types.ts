export type FighterId = 'frost' | 'inferno' | 'nyx' | 'titan';
export type ArenaId = 'temple' | 'hell' | 'cyber' | 'frozen' | 'church';
export type GameMode = 'vs_ai' | 'local_2p' | 'arcade' | 'training';
export type AIDifficulty = 'easy' | 'normal' | 'hard' | 'expert';
export type GraphicsPreset = 'low' | 'medium' | 'high' | 'ultra';
export type ShadowQuality = 'off' | 'low' | 'medium' | 'high';
export type BloodIntensity = 'off' | 'low' | 'medium' | 'high';

export type ScreenState =
  | 'loading'
  | 'main_menu'
  | 'character_select'
  | 'arena_select'
  | 'fighting'
  | 'paused'
  | 'settings'
  | 'controls'
  | 'victory';

export type MatchPhase =
  | 'intro'
  | 'round_announce'
  | 'fighting'
  | 'finish_him'
  | 'finisher'
  | 'round_end'
  | 'match_end';

export type FighterAnimState =
  | 'idle'
  | 'walk_forward'
  | 'walk_backward'
  | 'dash_forward'
  | 'dash_backward'
  | 'jump'
  | 'fall'
  | 'land'
  | 'crouch'
  | 'punch_light'
  | 'punch_heavy'
  | 'kick_light'
  | 'kick_heavy'
  | 'uppercut'
  | 'sweep'
  | 'air_attack'
  | 'block'
  | 'block_crouch'
  | 'dodge'
  | 'special'
  | 'ultimate'
  | 'hit_light'
  | 'hit_heavy'
  | 'hit_body'
  | 'hit_low'
  | 'stagger'
  | 'knockdown'
  | 'getup'
  | 'ko'
  | 'intro'
  | 'victory';

export type AttackType =
  | 'punch_light'
  | 'punch_heavy'
  | 'kick_light'
  | 'kick_heavy'
  | 'uppercut'
  | 'sweep'
  | 'air_attack'
  | 'dash_attack'
  | 'special'
  | 'ultimate';

export type HitHeight = 'high' | 'mid' | 'low';

export interface MoveFrameData {
  id: AttackType;
  name: string;
  animState: FighterAnimState;
  startupFrames: number;   // frames before hitbox activates (at 60fps)
  activeFrames: number;    // frames hitbox is active
  recoveryFrames: number;  // frames after active before returning to idle
  damage: number;
  chipDamage: number;
  guardDamage: number;
  hitStunFrames: number;
  blockStunFrames: number;
  knockbackX: number;
  knockbackY: number;
  energyCost: number;
  energyGain: number;
  hitHeight: HitHeight;
  hitboxRadius: number;
  hitboxBone: 'rightHand' | 'leftHand' | 'rightFoot' | 'leftFoot' | 'chest' | 'projectile';
  hitboxOffsetZ: number;
  hitboxOffsetY: number;
  causesKnockdown?: boolean;
  causesLaunch?: boolean;
  isProjectile?: boolean;
  isTeleport?: boolean;
  isGroundSlam?: boolean;
  isHeavyBlood?: boolean;
  cancelInto?: AttackType[];
  hitStopFrames: number;
  cameraShake: number;
}

export interface FighterStats {
  power: number;      // 1-100
  speed: number;      // 1-100
  defense: number;    // 1-100
  range: number;      // 1-100
  special: number;    // 1-100
}

export interface FighterConfig {
  id: FighterId;
  name: string;
  title: string;
  lore: string;
  element: 'ice' | 'fire' | 'shadow' | 'earth';
  modelPath: string;
  fallbackModelPath: string;
  scale: number;
  bodyBuild: {
    shoulderWidth: number;
    torsoScale: number;
    armThickness: number;
    heightScale: number;
  };
  colors: {
    primary: number;
    secondary: number;
    accent: number;
    emissive: number;
    skin: number;
    uiHex: string;
    uiAccentHex: string;
  };
  walkSpeed: number;
  backWalkSpeed: number;
  dashSpeed: number;
  jumpForce: number;
  maxHealth: number;
  weight: number;
  stats: FighterStats;
  specialName: string;
  ultimateName: string;
  finisherName: string;
  moves: Record<AttackType, MoveFrameData>;
}

export interface ArenaConfig {
  id: ArenaId;
  name: string;
  subtitle: string;
  description: string;
  boundsX: number; // half-width of playable fighting stage
  ambientColor: number;
  fogColor: number;
  fogDensity: number;
  skyTopColor: string;
  skyBottomColor: string;
  accentHex: string;
}

export interface PlayerKeyBindings {
  left: string;
  right: string;
  jump: string;
  crouch: string;
  punch: string;
  kick: string;
  block: string;
  special: string;
  ultimate: string;
  dash: string;
}

export interface GameSettings {
  graphicsPreset: GraphicsPreset;
  shadowQuality: ShadowQuality;
  renderScale: number; // 0.5 to 1.0
  postProcessing: boolean;
  showFps: boolean;
  bloodIntensity: BloodIntensity;
  masterVolume: number; // 0-1
  musicVolume: number;  // 0-1
  sfxVolume: number;    // 0-1
  difficulty: AIDifficulty;
  roundsToWin: number;
  roundTimeSeconds: number;
  p1Controls: PlayerKeyBindings;
  p2Controls: PlayerKeyBindings;
}

export interface InputActionState {
  left: boolean;
  right: boolean;
  jump: boolean;
  crouch: boolean;
  punch: boolean;
  kick: boolean;
  block: boolean;
  special: boolean;
  ultimate: boolean;
  dash: boolean;
  // Just-pressed edge triggers
  jumpPressed: boolean;
  punchPressed: boolean;
  kickPressed: boolean;
  specialPressed: boolean;
  ultimatePressed: boolean;
  dashPressed: boolean;
}

export interface MatchHUDState {
  p1Name: string;
  p1Title: string;
  p1Health: number;
  p1MaxHealth: number;
  p1Energy: number;
  p1Guard: number;
  p1Rounds: number;
  p1Combo: number;
  p1ComboDamage: number;
  p2Name: string;
  p2Title: string;
  p2Health: number;
  p2MaxHealth: number;
  p2Energy: number;
  p2Guard: number;
  p2Rounds: number;
  p2Combo: number;
  p2ComboDamage: number;
  roundsToWin: number;
  timer: number;
  roundNumber: number;
  phase: MatchPhase;
  bannerText: string;
  bannerSubtext: string;
  isTraining: boolean;
  fps: number;
  canFinisher: boolean;
  winnerIndex: 0 | 1 | -1;
}
