import * as THREE from 'three';
import { AIController } from '../ai/AIController';
import { ArenaSystem } from '../arena/ArenaSystem';
import { AudioSystem } from '../audio/AudioSystem';
import { BuiltCharacter, CharacterBuilder } from '../character/CharacterBuilder';
import { FighterController } from '../character/FighterController';
import { CombatSystem, HitEvent } from '../combat/CombatSystem';
import { ARENAS } from '../config/arenas';
import { FIGHTERS, FIGHTER_LIST } from '../config/fighters';
import { SettingsManager } from '../config/settings';
import {
  ArenaId,
  FighterId,
  GameMode,
  MatchHUDState,
  MatchPhase,
  ScreenState,
} from '../config/types';
import { createEmptyInput, InputManager } from '../input/InputManager';
import { VFXSystem } from '../vfx/VFXSystem';
import { AssetManager } from './AssetManager';
import { CameraSystem } from './CameraSystem';
import { PhysicsSystem } from './PhysicsSystem';
import { RenderPipeline } from './RenderPipeline';

/**
 * Core SHADOW REIGN Game Engine:
 * - Fixed-timestep (60 Hz) physics & combat loop independent of display refresh rate
 * - Full match state machine: Intro -> Round Announce -> Fighting -> Finish Them -> Finisher -> Victory
 * - Supports Vs AI, Local 2P, Arcade Ladder, and Training Mode
 * - Live 3D rotating fighter preview during Character Select
 */
export class GameEngine {
  public readonly settings: SettingsManager;
  public readonly assets: AssetManager;
  public readonly physics: PhysicsSystem;
  public readonly cameraSystem: CameraSystem;
  public readonly renderPipeline: RenderPipeline;
  public readonly arenaSystem: ArenaSystem;
  public readonly vfx: VFXSystem;
  public readonly audio: AudioSystem;
  public readonly input: InputManager;
  public readonly combat: CombatSystem;
  public readonly ai: AIController;
  private characterBuilder: CharacterBuilder;

  private screen: ScreenState = 'loading';
  private gameMode: GameMode = 'vs_ai';
  private selectedP1: FighterId = 'frost';
  private selectedP2: FighterId = 'inferno';
  private selectedArena: ArenaId = 'temple';

  // Arcade ladder state
  private arcadeOpponents: FighterId[] = [];
  private arcadeStage = 0;

  // Active match fighters
  private fighters: [FighterController, FighterController] | null = null;
  private previewCharacter: BuiltCharacter | null = null;
  private previewFighterId: FighterId | null = null;

  // Match flow state
  private matchPhase: MatchPhase = 'intro';
  private phaseTimer = 0;
  private roundNumber = 1;
  private roundsWon: [number, number] = [0, 0];
  private roundTimer = 99;
  private bannerText = '';
  private bannerSubtext = '';
  private winnerIndex: 0 | 1 | -1 = -1;
  private isPaused = false;

  // Hit-stop & slow-motion
  private hitStopTimer = 0;
  private timeScale = 1.0;
  private slowMoTimer = 0;
  private finisherImpactTriggered = false;

  // Loop timing
  private rafId = 0;
  private lastTime = 0;
  private elapsed = 0;
  private accumulator = 0;
  private readonly fixedDt = 1 / 60;

  // Callbacks to UI
  public onHUDUpdate?: (hud: MatchHUDState) => void;
  public onScreenChange?: (screen: ScreenState) => void;
  public onVictory?: (winnerIndex: 0 | 1, winnerName: string, isArcadeNext: boolean, arcadeStage: number) => void;

  constructor(canvas: HTMLCanvasElement) {
    this.settings = new SettingsManager();
    this.assets = new AssetManager();
    this.physics = new PhysicsSystem();
    this.cameraSystem = new CameraSystem();
    this.renderPipeline = new RenderPipeline(canvas, this.cameraSystem.camera, this.settings.get());
    this.arenaSystem = new ArenaSystem(this.renderPipeline.scene, this.assets);
    this.vfx = new VFXSystem(this.renderPipeline.scene, this.settings.get().bloodIntensity);
    this.audio = new AudioSystem();
    this.input = new InputManager();
    this.combat = new CombatSystem();
    this.ai = new AIController(this.settings.get().difficulty);
    this.characterBuilder = new CharacterBuilder(this.assets);

    this.settings.subscribe((s) => {
      this.renderPipeline.applySettings(s);
      this.arenaSystem.updateShadowQuality(s.shadowQuality, this.renderPipeline.getShadowMapSize(s.shadowQuality));
      this.vfx.setBloodIntensity(s.bloodIntensity);
      if (s.bloodIntensity === 'off') this.fighters?.forEach(f => f.character.damage.reset());
      this.audio.applySettings(s);
      this.ai.setDifficulty(s.difficulty);
    });

    this.input.onPausePressed = () => {
      if (this.screen === 'fighting') {
        this.setPaused(true);
      } else if (this.screen === 'paused') {
        this.setPaused(false);
      }
    };

    window.addEventListener('resize', this.handleResize);
  }

  public async init(onProgress?: (pct: number, text: string) => void): Promise<void> {
    onProgress?.(0.1, 'Initializing Rapier3D Physics Engine...');
    await this.physics.init();

    onProgress?.(0.25, 'Synthesizing Audio Engine...');
    this.audio.init(this.settings.get());

    await this.assets.preloadCoreModels((p, label) => {
      onProgress?.(0.3 + p * 0.6, label);
    });

    onProgress?.(0.95, 'Constructing Arena...');
    const shadowSize = this.renderPipeline.getShadowMapSize(this.settings.get().shadowQuality);
    this.arenaSystem.loadArena('temple', shadowSize);
    this.cameraSystem.setMode('menu');

    onProgress?.(1.0, 'Enter the Shadow Reign');

    this.lastTime = performance.now();
    this.rafId = requestAnimationFrame(this.loop);
  }

  private handleResize = (): void => {
    this.cameraSystem.setAspect(window.innerWidth, window.innerHeight);
    this.renderPipeline.resize(window.innerWidth, window.innerHeight);
  };

  public setScreen(screen: ScreenState): void {
    this.screen = screen;
    this.input.setGameplayActive(screen === 'fighting');

    if (screen === 'main_menu') {
      this.clearFighters();
      this.clearPreviewCharacter();
      this.isPaused = false;
      this.cameraSystem.setMode('menu');
      this.renderPipeline.setDesaturation(0);
    } else if (screen === 'character_select') {
      this.clearFighters();
      this.cameraSystem.setMode('select');
      void this.showPreviewFighter(this.selectedP1);
    } else if (screen === 'arena_select') {
      this.clearPreviewCharacter();
      this.cameraSystem.setMode('menu');
    }

    this.onScreenChange?.(screen);
  }

  public setGameMode(mode: GameMode): void {
    this.gameMode = mode;
  }

  public getGameMode(): GameMode {
    return this.gameMode;
  }

  public setSelection(p1: FighterId, p2: FighterId, arena: ArenaId): void {
    this.selectedP1 = p1;
    this.selectedP2 = p2;
    this.selectedArena = arena;
  }

  public getSelection(): { p1: FighterId; p2: FighterId; arena: ArenaId } {
    return { p1: this.selectedP1, p2: this.selectedP2, arena: this.selectedArena };
  }

  public async previewArena(arenaId: ArenaId): Promise<void> {
    this.selectedArena = arenaId;
    const shadowSize = this.renderPipeline.getShadowMapSize(this.settings.get().shadowQuality);
    this.arenaSystem.loadArena(arenaId, shadowSize);
  }

  public async showPreviewFighter(fighterId: FighterId): Promise<void> {
    if (this.previewFighterId === fighterId && this.previewCharacter) return;
    this.clearPreviewCharacter();
    this.previewFighterId = fighterId;

    const built = await this.characterBuilder.build(FIGHTERS[fighterId]);
    if (this.screen !== 'character_select' || this.previewFighterId !== fighterId) {
      built.animSM.dispose();
      this.assets.disposeObject(built.root);
      return;
    }
    built.root.position.set(0.35, 0, 0);
    built.animSM.play('idle', 0.1, true);
    this.renderPipeline.scene.add(built.root);
    this.previewCharacter = built;
  }

  private clearPreviewCharacter(): void {
    if (this.previewCharacter) {
      this.previewCharacter.animSM.dispose();
      this.renderPipeline.scene.remove(this.previewCharacter.root);
      this.assets.disposeObject(this.previewCharacter.root);
      this.previewCharacter = null;
      this.previewFighterId = null;
    }
  }

  public async startMatch(resetArcade = true): Promise<void> {
    this.clearPreviewCharacter();
    this.clearFighters();
    this.vfx.clearBloodDecals();
    this.isPaused = false;
    this.winnerIndex = -1;
    this.hitStopTimer = 0;
    this.slowMoTimer = 0;
    this.timeScale = 1.0;
    this.renderPipeline.setDesaturation(0);
    this.accumulator = 0;

    // Setup Arcade ladder if starting fresh Arcade run
    if (this.gameMode === 'arcade' && resetArcade) {
      this.arcadeStage = 0;
      this.arcadeOpponents = FIGHTER_LIST.map((f) => f.id).filter((id) => id !== this.selectedP1);
      this.selectedP2 = this.arcadeOpponents[0] || 'inferno';
      this.ai.setDifficulty('normal');
    } else if (this.gameMode === 'arcade') {
      const diffs = ['normal', 'hard', 'expert'] as const;
      this.ai.setDifficulty(diffs[Math.min(this.arcadeStage, 2)]);
    } else {
      this.ai.setDifficulty(this.settings.get().difficulty);
    }

    const arenaCfg = ARENAS[this.selectedArena];
    const shadowSize = this.renderPipeline.getShadowMapSize(this.settings.get().shadowQuality);
    if (this.arenaSystem.getCurrentArenaId() !== this.selectedArena) {
      this.arenaSystem.loadArena(this.selectedArena, shadowSize);
    }

    this.physics.createWorld(arenaCfg.boundsX);

    const p1Cfg = FIGHTERS[this.selectedP1];
    const p2Cfg = FIGHTERS[this.selectedP2];

    const [c1, c2] = await Promise.all([
      this.characterBuilder.build(p1Cfg),
      this.characterBuilder.build(p2Cfg),
    ]);

    this.renderPipeline.scene.add(c1.root);
    this.renderPipeline.scene.add(c2.root);

    const b1 = this.physics.createFighterBody(0, -2.4, 0.42 * p1Cfg.bodyBuild.shoulderWidth);
    const b2 = this.physics.createFighterBody(1, 2.4, 0.42 * p2Cfg.bodyBuild.shoulderWidth);

    const f1 = new FighterController(0, p1Cfg, c1, b1);
    const f2 = new FighterController(1, p2Cfg, c2, b2);

    this.bindFighterCallbacks(f1);
    this.bindFighterCallbacks(f2);

    this.fighters = [f1, f2];
    this.roundNumber = 1;
    this.roundsWon = [0, 0];

    this.audio.startMusic(this.selectedArena);
    this.setScreen('fighting');
    this.beginRound(true);
  }

  public async nextArcadeStage(): Promise<void> {
    this.arcadeStage++;
    const arenas: ArenaId[] = ['temple', 'church', 'hell', 'cyber', 'frozen'];
    this.selectedP2 = this.arcadeOpponents[this.arcadeStage] || 'titan';
    this.selectedArena = arenas[this.arcadeStage % arenas.length];
    await this.startMatch(false);
  }

  private bindFighterCallbacks(fighter: FighterController): void {
    fighter.onFootstep = () => {
      this.audio.play('footstep', fighter.body.x);
      this.vfx.spawnDust(fighter.getWorldPosition(), 5);
    };
    fighter.onWhoosh = (heavy) => {
      this.audio.play(heavy ? 'whoosh_heavy' : 'whoosh_light');
    };
    fighter.onSpawnProjectile = (ownerIndex, origin, dir, move) => {
      const cfg = fighter.config;
      const mesh = this.combat.createProjectileMesh(cfg.element, cfg.colors.accent, cfg.colors.emissive);
      mesh.position.copy(origin);
      this.renderPipeline.scene.add(mesh);
      this.combat.projectiles.push({
        ownerIndex,
        mesh,
        position: origin.clone(),
        velocityX: dir * 12.5,
        radius: 0.48,
        move,
        element: cfg.element,
        lifetime: 2.2,
        active: true,
      });
      this.audio.playElementalSpecial(cfg.element);
      this.vfx.spawnElementalBurst(origin, cfg.element, 16);
    };
    fighter.onTeleportFX = (from, to, element) => {
      this.vfx.spawnElementalBurst(from, element, 22);
      this.vfx.spawnElementalBurst(to, element, 22);
      this.audio.playElementalSpecial(element);
    };
    fighter.onGroundSlamFX = (pos, element) => {
      this.vfx.spawnShockwave(pos, fighter.config.colors.emissive, 5.2, true);
      this.vfx.spawnElementalBurst(pos, element, 30);
      this.cameraSystem.addShake(0.45);
      this.audio.playElementalSpecial(element);
    };
  }

  private beginRound(playIntro: boolean): void {
    if (!this.fighters) return;
    const [f1, f2] = this.fighters;

    this.combat.clearProjectiles((p) => {
      this.renderPipeline.scene.remove(p.mesh);
      this.assets.disposeObject(p.mesh);
    });

    f1.resetForRound(-2.4, 1);
    f2.resetForRound(2.4, -1);
    this.ai.reset();
    this.roundTimer = this.settings.get().roundTimeSeconds;
    this.timeScale = 1.0;
    this.slowMoTimer = 0;
    this.renderPipeline.setDesaturation(0);
    this.cameraSystem.snapToFight(f1.body.x, f2.body.x);

    if (this.gameMode === 'training') {
      f1.energy = 100;
      f2.energy = 100;
      this.matchPhase = 'fighting';
      this.bannerText = '';
      this.bannerSubtext = '';
      this.cameraSystem.setMode('fight');
      return;
    }

    if (playIntro) {
      this.matchPhase = 'intro';
      this.phaseTimer = 1.65;
      this.bannerText = `ROUND ${this.roundNumber}`;
      this.bannerSubtext = `${f1.config.name} VS ${f2.config.name}`;
      f1.character.animSM.play('intro', 0.08, true);
      f2.character.animSM.play('intro', 0.08, true);
      this.cameraSystem.setMode('intro');
      this.audio.play('round_gong');
    } else {
      this.matchPhase = 'round_announce';
      this.phaseTimer = 1.3;
      this.bannerText = `ROUND ${this.roundNumber}`;
      this.bannerSubtext = 'READY...';
      this.cameraSystem.setMode('fight');
      this.audio.play('round_gong');
    }
  }

  public setPaused(paused: boolean): void {
    if (this.screen !== 'fighting' && this.screen !== 'paused') return;
    this.isPaused = paused;
    this.setScreen(paused ? 'paused' : 'fighting');
  }

  private clearFighters(): void {
    this.combat.clearProjectiles((p) => {
      this.renderPipeline.scene.remove(p.mesh);
      this.assets.disposeObject(p.mesh);
    });
    if (this.fighters) {
      for (const f of this.fighters) {
        f.character.animSM.dispose();
        this.renderPipeline.scene.remove(f.character.root);
        this.assets.disposeObject(f.character.root);
      }
      this.fighters = null;
    }
  }

  private loop = (now: number): void => {
    this.rafId = requestAnimationFrame(this.loop);

    const frameTime = (now - this.lastTime) / 1000;
    const rawDt = Math.min(0.05, frameTime);
    this.lastTime = now;
    this.elapsed += rawDt;

    if (this.isPaused) {
      this.renderPipeline.render(this.cameraSystem.camera, frameTime, this.elapsed);
      return;
    }

    // Rotate 3D character preview smoothly on Character Select screen
    if (this.screen === 'character_select' && this.previewCharacter) {
      this.previewCharacter.root.rotation.y = Math.sin(this.elapsed * 0.7) * 0.55;
      this.previewCharacter.animSM.update(rawDt);
      this.previewCharacter.feet.update(true, false);
    }

    // Slow-motion timer decay
    if (this.slowMoTimer > 0) {
      this.slowMoTimer -= rawDt;
      if (this.slowMoTimer <= 0 && this.matchPhase === 'fighting') {
        this.timeScale = 1.0;
        this.renderPipeline.setDesaturation(0);
      }
    }

    // Hit-stop freeze frames (visual punch on heavy hits)
    if (this.hitStopTimer > 0) {
      this.hitStopTimer -= rawDt;
      this.vfx.update(rawDt * 0.25);
      this.renderPipeline.render(this.cameraSystem.camera, frameTime, this.elapsed);
      return;
    }

    const scaledDt = rawDt * this.timeScale;
    this.arenaSystem.update(scaledDt, this.elapsed);
    this.vfx.update(scaledDt);

    if (this.fighters && (this.screen === 'fighting' || this.screen === 'victory')) {
      this.accumulator += scaledDt;
      let steps = 0;
      while (this.accumulator >= this.fixedDt && steps < 4) {
        this.stepSimulation(this.fixedDt);
        this.accumulator -= this.fixedDt;
        steps++;
        if (this.hitStopTimer > 0) {
          this.accumulator = 0;
          break;
        }
      }

      const [f1, f2] = this.fighters;

      const arenaCfg = ARENAS[this.selectedArena];
      this.cameraSystem.update(
        rawDt,
        this.elapsed,
        f1.getWorldPosition(),
        f2.getWorldPosition(),
        arenaCfg.boundsX
      );

      this.emitHUDState();
    } else {
      this.cameraSystem.update(
        rawDt,
        this.elapsed,
        new THREE.Vector3(-2, 0, 0),
        new THREE.Vector3(2, 0, 0),
        7.5
      );
    }

    this.renderPipeline.render(this.cameraSystem.camera, frameTime, this.elapsed);
  };

  private stepSimulation(dt: number): void {
    if (!this.fighters) return;
    const [f1, f2] = this.fighters;
    const s = this.settings.get();

    // Update match phase state machine
    if (this.matchPhase === 'intro') {
      this.phaseTimer -= dt;
      if (this.phaseTimer <= 0) {
        this.matchPhase = 'round_announce';
        this.phaseTimer = 0.85;
        this.bannerText = 'FIGHT!';
        this.bannerSubtext = '';
        this.cameraSystem.setMode('fight');
      }
    } else if (this.matchPhase === 'round_announce') {
      this.phaseTimer -= dt;
      if (this.phaseTimer <= 0) {
        this.matchPhase = 'fighting';
        this.bannerText = '';
        this.bannerSubtext = '';
      }
    } else if (this.matchPhase === 'fighting') {
      if (this.gameMode !== 'training') {
        this.roundTimer = Math.max(0, this.roundTimer - dt);
        if (this.roundTimer <= 0) {
          // Time over: fighter with higher HP percentage wins round
          const p1Pct = f1.health / f1.maxHealth;
          const p2Pct = f2.health / f2.maxHealth;
          if (p1Pct === p2Pct) {
            this.matchPhase = 'round_end';
            this.phaseTimer = 2.4;
            this.bannerText = 'DRAW';
            this.bannerSubtext = '';
          } else {
            this.handleRoundWin(p1Pct > p2Pct ? 0 : 1, false);
          }
        }
      } else {
        // Training mode auto-regeneration when idle
        if (f2.hitStunFrames <= 0 && f2.knockdownFrames <= 0) {
          f2.health = Math.min(f2.maxHealth, f2.health + 180 * dt);
        }
        f1.health = Math.min(f1.maxHealth, f1.health + 180 * dt);
        f1.energy = Math.min(100, f1.energy + 35 * dt);
      }
    } else if (this.matchPhase === 'finish_him') {
      this.phaseTimer -= dt;
      const winner = this.fighters[this.winnerIndex as 0 | 1];
      const loser = this.fighters[this.winnerIndex === 0 ? 1 : 0];
      loser.isStaggered = true;

      const winInput =
        this.winnerIndex === 0
          ? this.input.readPlayerInput(0, s.p1Controls)
          : this.gameMode === 'local_2p'
          ? this.input.readPlayerInput(1, s.p2Controls)
          : createEmptyInput();

      // Trigger cinematic finisher on U (special) or I (ultimate) press, or AI auto-trigger
      const aiTrigger = this.winnerIndex === 1 && this.gameMode !== 'local_2p' && this.phaseTimer < 3.4;
      if (winInput.specialPressed || winInput.ultimatePressed || aiTrigger) {
        this.startCinematicFinisher(winner, loser);
      } else if (this.phaseTimer <= 0) {
        // Time expired without finisher -> standard KO
        loser.isStaggered = false;
        loser.isKO = true;
        this.finalizeMatchVictory(winner);
      }
    } else if (this.matchPhase === 'finisher') {
      this.phaseTimer -= dt;
      const winner = this.fighters[this.winnerIndex as 0 | 1];
      const loser = this.fighters[this.winnerIndex === 0 ? 1 : 0];

      // Synchronized mid-finisher devastating impact moment
      if (!this.finisherImpactTriggered && this.phaseTimer <= 1.35) {
        this.finisherImpactTriggered = true;
        const hitPos = loser.getWorldPosition().clone().add(new THREE.Vector3(0, 1.15, 0));
        this.vfx.spawnBloodBurst(hitPos, winner.facing, true);
        this.vfx.spawnElementalBurst(hitPos, winner.config.element, 55);
        this.vfx.spawnShockwave(hitPos, winner.config.colors.emissive, 7.5, true);
        this.cameraSystem.addShake(0.75);
        this.renderPipeline.triggerImpactFX(0.12, winner.config.colors.emissive, 0.08);
        this.audio.play('ko_boom');
        this.audio.playElementalSpecial(winner.config.element);

        loser.isStaggered = false;
        loser.isKO = true;
        loser.health = 0;
        loser.body.vx = winner.facing * 7.5;
        loser.body.vy = 4.2;
        loser.body.grounded = false;
        loser.character.animSM.play('ko', 0.05, true);
      }

      if (this.phaseTimer <= 0) {
        this.finalizeMatchVictory(winner);
      }
    } else if (this.matchPhase === 'round_end') {
      this.phaseTimer -= dt;
      if (this.phaseTimer <= 0) {
        this.roundNumber++;
        this.beginRound(false);
      }
    }

    // Gather inputs
    const allowControl = this.matchPhase === 'fighting';
    const p1Input = allowControl ? this.input.readPlayerInput(0, s.p1Controls) : createEmptyInput();
    let p2Input = createEmptyInput();
    if (allowControl) {
      if (this.gameMode === 'local_2p') {
        p2Input = this.input.readPlayerInput(1, s.p2Controls);
      } else if (this.gameMode === 'training') {
        p2Input = createEmptyInput(); // Training dummy stands ready
      } else {
        p2Input = this.ai.computeInput(dt, f2, f1);
      }
    }

    // Check ultimate activation for brief dramatic camera & audio flourish
    const prevF1Ult = f1.activeAttack?.move.id === 'ultimate';
    const prevF2Ult = f2.activeAttack?.move.id === 'ultimate';

    f1.stepFixed(dt, p1Input, f2, allowControl);
    f2.stepFixed(dt, p2Input, f1, allowControl);

    if (!prevF1Ult && f1.activeAttack?.move.id === 'ultimate') {
      this.onUltimateStarted(f1);
    }
    if (!prevF2Ult && f2.activeAttack?.move.id === 'ultimate') {
      this.onUltimateStarted(f2);
    }

    this.physics.step(dt);
    f1.updateAnimation(dt);
    f2.updateAnimation(dt);

    // Evaluate melee hits & projectiles during fighting phase
    if (this.matchPhase === 'fighting') {
      const h1 = this.combat.evaluateMeleeHit(f1, f2);
      if (h1) this.handleHitEvent(h1);

      const h2 = this.matchPhase === 'fighting' ? this.combat.evaluateMeleeHit(f2, f1) : null;
      if (h2) this.handleHitEvent(h2);

      const arenaCfg = ARENAS[this.selectedArena];
      if (this.matchPhase === 'fighting') this.combat.updateProjectiles(
        dt,
        this.fighters,
        arenaCfg.boundsX,
        (ev) => this.handleHitEvent(ev),
        (proj) => {
          this.renderPipeline.scene.remove(proj.mesh);
          this.assets.disposeObject(proj.mesh);
        }
      );
    }

    this.input.clearFramePresses();
  }

  private onUltimateStarted(attacker: FighterController): void {
    this.audio.play('ultimate');
    this.vfx.spawnShockwave(attacker.getWorldPosition(), attacker.config.colors.emissive, 5.5, true);
    this.vfx.spawnElementalBurst(
      attacker.getWorldPosition().clone().add(new THREE.Vector3(0, 1.1, 0)),
      attacker.config.element,
      36
    );
    this.renderPipeline.triggerImpactFX(0.1, attacker.config.colors.emissive, 0.055);
    this.cameraSystem.setMode('ultimate', attacker.getWorldPosition(), attacker.facing);
    this.slowMoTimer = 0.45;
    this.timeScale = 0.45;
    setTimeout(() => {
      if (this.matchPhase === 'fighting') {
        this.cameraSystem.setMode('fight');
      }
    }, 680);
  }

  private handleHitEvent(ev: HitEvent): void {
    if (ev.blocked) {
      this.vfx.spawnImpactSparks(ev.position, ev.directionX, true);
      if (ev.guardBroken) {
        this.audio.play('guard_break');
        this.vfx.spawnShockwave(ev.position, 0xef4444, 3.2, false);
        this.cameraSystem.addShake(0.35);
        this.hitStopTimer = 0.12;
      } else {
        this.audio.play('block', ev.position.x);
        this.cameraSystem.addShake(0.025);
        this.hitStopTimer = 2 / 60;
      }
      return;
    }

    // Clean hit VFX & Audio
    const isHeavy = ev.move.isHeavyBlood || ev.move.damage >= 85 || ev.counterHit;
    if (isHeavy) this.vfx.spawnImpactSparks(ev.position, ev.directionX, false);
    this.vfx.spawnBloodBurst(ev.position, ev.directionX, Boolean(isHeavy));
    if (this.settings.get().bloodIntensity !== 'off') {
      ev.defender.character.damage.add(ev.position, isHeavy ? 0.82 : 0.48);
    }

    if (ev.move.id === 'special' || ev.move.id === 'ultimate') {
      this.vfx.spawnElementalBurst(ev.position, ev.attacker.config.element, 28);
    }

    const kick = ev.move.hitboxBone === 'rightFoot' || ev.move.hitboxBone === 'leftFoot';
    this.audio.play(isHeavy ? 'hit_heavy' : 'hit_light', ev.position.x, kick ? 0.84 : 1);
    this.cameraSystem.addShake(ev.move.cameraShake * 0.28);
    this.hitStopTimer = ev.move.hitStopFrames / 60;

    if (isHeavy) {
      this.renderPipeline.triggerImpactFX(0.08, 0xffddbd, 0.035);
    }

    if (ev.isFatal && this.gameMode !== 'training' && this.matchPhase === 'fighting') {
      this.handleRoundWin(ev.attacker.index, true);
    } else if (ev.isFatal && this.gameMode === 'training') {
      ev.defender.health = ev.defender.maxHealth;
    }
  }

  private handleRoundWin(winnerIdx: 0 | 1, allowFinisher: boolean): void {
    if (!this.fighters) return;
    const roundsToWin = this.settings.get().roundsToWin;
    this.roundsWon[winnerIdx]++;
    this.winnerIndex = winnerIdx;

    const winner = this.fighters[winnerIdx];
    const loser = this.fighters[winnerIdx === 0 ? 1 : 0];

    const isMatchWinningRound = this.roundsWon[winnerIdx] >= roundsToWin;

    if (isMatchWinningRound && allowFinisher) {
      // Trigger "FINISH THEM" cinematic opportunity!
      this.matchPhase = 'finish_him';
      this.phaseTimer = 4.6;
      this.bannerText = 'FINISH THEM!';
      this.bannerSubtext =
        winnerIdx === 0 || this.gameMode === 'local_2p'
          ? `PRESS [U] OR [I] FOR ${winner.config.finisherName}`
          : `${winner.config.name} PREPARES EXECUTION...`;
      loser.health = 1;
      loser.isStaggered = true;
      loser.body.vx = 0;
      this.timeScale = 0.55;
      this.renderPipeline.setDesaturation(0.32);
      this.audio.play('round_gong');
      return;
    }

    // Standard Round KO
    loser.isKO = true;
    this.audio.play('ko_boom');
    this.cameraSystem.addShake(0.5);
    this.timeScale = 0.35;
    this.slowMoTimer = 0.85;

    if (isMatchWinningRound) {
      this.finalizeMatchVictory(winner);
    } else {
      this.matchPhase = 'round_end';
      this.phaseTimer = 2.4;
      this.bannerText = `${winner.config.name} WINS ROUND ${this.roundNumber}`;
      this.bannerSubtext = `${this.roundsWon[0]} — ${this.roundsWon[1]}`;
      winner.character.animSM.play('victory', 0.12, true);
    }
  }

  private startCinematicFinisher(winner: FighterController, loser: FighterController): void {
    this.matchPhase = 'finisher';
    this.phaseTimer = 2.4;
    this.finisherImpactTriggered = false;
    this.bannerText = winner.config.finisherName;
    this.bannerSubtext = 'SHADOW EXECUTION';

    // Position winner cleanly at striking distance
    const dir = loser.body.x >= winner.body.x ? 1 : -1;
    winner.facing = dir;
    winner.body.x = loser.body.x - dir * 1.55;
    winner.body.vx = 0;
    winner.character.animSM.play('ultimate', 0.08, true, 1.5);

    this.timeScale = 0.45;
    this.renderPipeline.setDesaturation(0.45);
    this.cameraSystem.setMode('finisher', loser.getWorldPosition(), dir);
    this.audio.play('ultimate');
    this.vfx.spawnElementalBurst(winner.getWorldPosition().clone().add(new THREE.Vector3(0, 1.2, 0)), winner.config.element, 40);
  }

  private finalizeMatchVictory(winner: FighterController): void {
    this.matchPhase = 'match_end';
    this.renderPipeline.triggerImpactFX(0, 0xffffff, 0);
    this.timeScale = 1.0;
    this.renderPipeline.setDesaturation(0);
    this.bannerText = `${winner.config.name} WINS`;
    this.bannerSubtext = 'SUPREME VICTORY';
    winner.character.animSM.play('victory', 0.14, true);
    this.cameraSystem.setMode('victory', winner.getWorldPosition(), winner.facing);
    this.audio.play('victory_fanfare');

    const hasNextArcade =
      this.gameMode === 'arcade' &&
      winner.index === 0 &&
      this.arcadeStage < this.arcadeOpponents.length - 1;

    setTimeout(() => {
      if (this.matchPhase === 'match_end') {
        this.setScreen('victory');
        this.onVictory?.(winner.index, winner.config.name, hasNextArcade, this.arcadeStage + 1);
      }
    }, 1600);
  }

  private emitHUDState(): void {
    if (!this.fighters || !this.onHUDUpdate) return;
    const [f1, f2] = this.fighters;
    this.onHUDUpdate({
      p1Name: f1.config.name,
      p1Title: f1.config.title,
      p1Health: f1.health,
      p1MaxHealth: f1.maxHealth,
      p1Energy: f1.energy,
      p1Guard: f1.guardMeter,
      p1Rounds: this.roundsWon[0],
      p1Combo: f1.comboCount,
      p1ComboDamage: f1.comboDamage,
      p2Name: f2.config.name,
      p2Title: f2.config.title,
      p2Health: f2.health,
      p2MaxHealth: f2.maxHealth,
      p2Energy: f2.energy,
      p2Guard: f2.guardMeter,
      p2Rounds: this.roundsWon[1],
      p2Combo: f2.comboCount,
      p2ComboDamage: f2.comboDamage,
      roundsToWin: this.settings.get().roundsToWin,
      timer: Math.ceil(this.roundTimer),
      roundNumber: this.roundNumber,
      phase: this.matchPhase,
      bannerText: this.bannerText,
      bannerSubtext: this.bannerSubtext,
      isTraining: this.gameMode === 'training',
      fps: this.renderPipeline.currentFps,
      canFinisher: this.matchPhase === 'finish_him',
      winnerIndex: this.winnerIndex,
    });
  }

  public dispose(): void {
    cancelAnimationFrame(this.rafId);
    window.removeEventListener('resize', this.handleResize);
    this.clearFighters();
    this.clearPreviewCharacter();
    this.arenaSystem.unload();
    this.vfx.dispose();
    this.audio.dispose();
    this.input.dispose();
    this.physics.dispose();
    this.renderPipeline.dispose();
    this.assets.disposeAll();
  }
}
