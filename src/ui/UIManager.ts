import { ARENA_LIST } from '../config/arenas';
import { FIGHTERS, FIGHTER_LIST } from '../config/fighters';
import { formatKeyCode } from '../config/settings';
import {
  AIDifficulty,
  ArenaId,
  BloodIntensity,
  FighterId,
  GameMode,
  GraphicsPreset,
  MatchHUDState,
  PlayerKeyBindings,
  ScreenState,
  ShadowQuality,
} from '../config/types';
import { GameEngine } from '../engine/GameEngine';

/**
 * Premium AAA Game Interface Manager:
 * - Cinematic Loading Screen
 * - Animated Main Menu
 * - Character Selection with Live 3D Preview & Fighter Stats
 * - Arena Selection with Live 3D Backdrop Switch
 * - In-Match Fighting HUD (Health + Damage Trail, Energy, Guard, Rounds, Timer, Combo, Finish Them)
 * - Pause Menu, Settings Menu, Control Remapper, Victory & Rematch Screen
 */
export class UIManager {
  private root: HTMLElement;
  private engine: GameEngine;
  private prevScreenBeforeSettings: ScreenState = 'main_menu';

  // Character select state
  private selectingSlot: 'p1' | 'p2' = 'p1';
  private p1Choice: FighterId = 'frost';
  private p2Choice: FighterId = 'inferno';
  private arenaChoice: ArenaId = 'temple';

  // Victory info
  private lastWinnerName = '';
  private lastHasArcadeNext = false;
  private lastArcadeStage = 1;

  // Cached HUD DOM elements for zero-GC 60fps updates
  private hudEls: Record<string, HTMLElement | null> = {};
  private fpsEl: HTMLElement | null = null;

  constructor(root: HTMLElement, engine: GameEngine) {
    this.root = root;
    this.engine = engine;

    this.fpsEl = document.createElement('div');
    this.fpsEl.className = 'fps-badge';
    this.fpsEl.style.display = 'none';
    document.body.appendChild(this.fpsEl);

    engine.onScreenChange = (screen) => this.renderScreen(screen);
    engine.onHUDUpdate = (hud) => this.updateHUD(hud);
    engine.onVictory = (_idx, name, hasArcadeNext, stage) => {
      this.lastWinnerName = name;
      this.lastHasArcadeNext = hasArcadeNext;
      this.lastArcadeStage = stage;
      this.renderScreen('victory');
    };
  }

  public showLoading(progress: number, label: string): void {
    if (!this.root.querySelector('.loading-screen')) {
      this.root.innerHTML = `
        <div class="screen loading-screen">
          <div class="game-logo">SHADOW REIGN</div>
          <div class="game-subtitle">CHRONICLES OF THE ECLIPSE</div>
          <div class="loading-bar-wrap"><div class="loading-bar-fill" id="load-fill"></div></div>
          <div class="loading-label" id="load-label">${label}</div>
        </div>
      `;
    }
    const fill = this.root.querySelector('#load-fill') as HTMLElement | null;
    const lbl = this.root.querySelector('#load-label') as HTMLElement | null;
    if (fill) fill.style.width = `${Math.round(progress * 100)}%`;
    if (lbl) lbl.textContent = label;
  }

  private playClick(): void {
    this.engine.audio.play('ui_click');
  }

  private playHover(): void {
    this.engine.audio.play('ui_hover');
  }

  private bindButtonSounds(container: HTMLElement): void {
    container.querySelectorAll('button').forEach((btn) => {
      btn.addEventListener('mouseenter', () => this.playHover());
    });
  }

  public renderScreen(screen: ScreenState): void {
    this.hudEls = {};
    switch (screen) {
      case 'main_menu':
        this.renderMainMenu();
        break;
      case 'character_select':
        this.renderCharacterSelect();
        break;
      case 'arena_select':
        this.renderArenaSelect();
        break;
      case 'fighting':
        this.renderFightingHUD();
        break;
      case 'paused':
        this.renderPauseMenu();
        break;
      case 'settings':
        this.renderSettingsMenu();
        break;
      case 'controls':
        this.renderControlsMenu();
        break;
      case 'victory':
        this.renderVictoryScreen();
        break;
    }
  }

  private renderMainMenu(): void {
    this.root.innerHTML = `
      <div class="screen main-menu">
        <div class="menu-header">
          <div class="game-subtitle">3D CINEMATIC COMBAT</div>
          <div class="game-logo">SHADOW REIGN</div>
        </div>

        <nav class="menu-nav">
          <button class="btn-aaa primary" data-mode="vs_ai">Player vs AI</button>
          <button class="btn-aaa" data-mode="arcade">Arcade Ladder</button>
          <button class="btn-aaa" data-mode="local_2p">Local Two Player</button>
          <button class="btn-aaa" data-mode="training">Training Mode</button>
          <button class="btn-aaa" id="btn-controls">Controls</button>
          <button class="btn-aaa" id="btn-settings">Settings</button>
        </nav>

        <div class="menu-footer">
          <span>A/D MOVE · W JUMP · S CROUCH · J PUNCH · K KICK · L BLOCK · U SPECIAL · I ULTIMATE · SPACE DASH</span>
          <span>v1.0 — THREE.JS · RAPIER3D · HOWLER</span>
        </div>
      </div>
    `;

    this.root.querySelectorAll<HTMLButtonElement>('[data-mode]').forEach((btn) => {
      btn.addEventListener('click', () => {
        this.playClick();
        const mode = btn.dataset.mode as GameMode;
        this.engine.setGameMode(mode);
        this.selectingSlot = 'p1';
        this.engine.setScreen('character_select');
      });
    });

    this.root.querySelector('#btn-settings')?.addEventListener('click', () => {
      this.playClick();
      this.prevScreenBeforeSettings = 'main_menu';
      this.engine.setScreen('settings');
    });

    this.root.querySelector('#btn-controls')?.addEventListener('click', () => {
      this.playClick();
      this.prevScreenBeforeSettings = 'main_menu';
      this.engine.setScreen('controls');
    });

    this.bindButtonSounds(this.root);
  }

  private renderCharacterSelect(): void {
    const mode = this.engine.getGameMode();
    const activeId = this.selectingSlot === 'p1' ? this.p1Choice : this.p2Choice;
    const activeFighter = FIGHTERS[activeId];

    const modeLabels: Record<GameMode, string> = {
      vs_ai: 'PLAYER VS AI',
      local_2p: 'LOCAL TWO PLAYER',
      arcade: 'ARCADE LADDER',
      training: 'TRAINING MODE',
    };

    const cardsHtml = FIGHTER_LIST.map((f) => {
      const classes = ['fighter-card'];
      if (this.p1Choice === f.id) classes.push('selected-p1');
      if (this.p2Choice === f.id && mode !== 'arcade') classes.push('selected-p2');
      const badges = [
        this.p1Choice === f.id ? '<span style="color:#f3d27a;font-weight:700">P1</span>' : '',
        this.p2Choice === f.id && mode !== 'arcade'
          ? `<span style="color:#ef4444;font-weight:700">${mode === 'local_2p' ? 'P2' : 'CPU'}</span>`
          : '',
      ]
        .filter(Boolean)
        .join(' · ');

      return `
        <div class="${classes.join(' ')}" data-fighter="${f.id}">
          <div style="display:flex;justify-content:space-between;align-items:center">
            <span class="fighter-card-name" style="color:${f.colors.uiHex}">${f.name}</span>
            <span style="font-size:0.75rem">${badges}</span>
          </div>
          <div class="fighter-card-title">${f.title}</div>
        </div>
      `;
    }).join('');

    const statBar = (label: string, val: number) => `
      <div class="stat-row">
        <div class="stat-label-row"><span>${label}</span><span>${val}</span></div>
        <div class="stat-bar"><div class="stat-bar-fill" style="width:${val}%"></div></div>
      </div>
    `;

    this.root.innerHTML = `
      <div class="screen select-screen">
        <div class="screen-top-bar">
          <div>
            <div class="game-subtitle">${modeLabels[mode]}</div>
            <div class="screen-title">SELECT YOUR FIGHTER</div>
          </div>
          <div style="display:flex;gap:10px">
            <button class="btn-aaa ${this.selectingSlot === 'p1' ? 'primary' : ''}" id="slot-p1" style="padding:8px 16px;font-size:0.85rem">P1: ${FIGHTERS[this.p1Choice].name}</button>
            ${
              mode !== 'arcade'
                ? `<button class="btn-aaa ${this.selectingSlot === 'p2' ? 'primary' : ''}" id="slot-p2" style="padding:8px 16px;font-size:0.85rem">${mode === 'local_2p' ? 'P2' : 'CPU'}: ${FIGHTERS[this.p2Choice].name}</button>`
                : ''
            }
          </div>
        </div>

        <div class="select-body">
          <div class="roster-grid">${cardsHtml}</div>
          <div></div>
          <div class="stats-panel">
            <div>
              <div style="font-family:var(--font-display);font-size:1.8rem;font-weight:900;color:${activeFighter.colors.uiHex}">${activeFighter.name}</div>
              <div style="font-size:0.85rem;letter-spacing:0.18em;color:var(--gold);text-transform:uppercase">${activeFighter.title}</div>
            </div>
            <p style="font-size:0.9rem;color:#d1d5db;line-height:1.4">${activeFighter.lore}</p>
            ${statBar('Power', activeFighter.stats.power)}
            ${statBar('Speed', activeFighter.stats.speed)}
            ${statBar('Defense', activeFighter.stats.defense)}
            ${statBar('Range', activeFighter.stats.range)}
            ${statBar('Special', activeFighter.stats.special)}
            <div style="border-top:1px solid rgba(255,255,255,0.1);padding-top:10px;font-size:0.82rem;color:var(--steel)">
              <div><strong style="color:var(--gold-light)">SPECIAL [U]:</strong> ${activeFighter.specialName}</div>
              <div><strong style="color:var(--crimson-bright)">ULTIMATE [I]:</strong> ${activeFighter.ultimateName}</div>
              <div><strong style="color:#fff">FINISHER:</strong> ${activeFighter.finisherName}</div>
            </div>
          </div>
        </div>

        <div class="select-actions">
          <button class="btn-aaa" id="btn-back" style="width:180px">Back</button>
          <button class="btn-aaa primary" id="btn-next-arena" style="width:260px">Select Arena →</button>
        </div>
      </div>
    `;

    this.root.querySelectorAll<HTMLElement>('[data-fighter]').forEach((card) => {
      card.addEventListener('click', () => {
        this.playClick();
        const id = card.dataset.fighter as FighterId;
        if (this.selectingSlot === 'p1') this.p1Choice = id;
        else this.p2Choice = id;
        void this.engine.showPreviewFighter(id);
        this.renderCharacterSelect();
      });
    });

    this.root.querySelector('#slot-p1')?.addEventListener('click', () => {
      this.playClick();
      this.selectingSlot = 'p1';
      void this.engine.showPreviewFighter(this.p1Choice);
      this.renderCharacterSelect();
    });
    this.root.querySelector('#slot-p2')?.addEventListener('click', () => {
      this.playClick();
      this.selectingSlot = 'p2';
      void this.engine.showPreviewFighter(this.p2Choice);
      this.renderCharacterSelect();
    });

    this.root.querySelector('#btn-back')?.addEventListener('click', () => {
      this.playClick();
      this.engine.setScreen('main_menu');
    });

    this.root.querySelector('#btn-next-arena')?.addEventListener('click', () => {
      this.playClick();
      this.engine.setSelection(this.p1Choice, this.p2Choice, this.arenaChoice);
      this.engine.setScreen('arena_select');
    });

    this.bindButtonSounds(this.root);
  }

  private renderArenaSelect(): void {
    const cardsHtml = ARENA_LIST.map(
      (a) => `
      <div class="arena-card ${this.arenaChoice === a.id ? 'selected' : ''} ${a.id === 'church' ? 'horror-card' : ''}" data-arena="${a.id}">
        <div style="display:flex;justify-content:space-between;align-items:center;gap:8px">
          <div style="font-family:var(--font-display);font-size:1.18rem;font-weight:900;color:${a.accentHex}">${a.name}</div>
          ${a.id === 'church' ? '<span class="horror-badge">HORROR BG</span>' : ''}
        </div>
        <div style="font-size:0.78rem;letter-spacing:0.14em;color:var(--gold);text-transform:uppercase">${a.subtitle}</div>
        <p style="font-size:0.84rem;color:#d1d5db;line-height:1.38">${a.description}</p>
      </div>
    `
    ).join('');

    this.root.innerHTML = `
      <div class="screen select-screen">
        <div class="screen-top-bar">
          <div>
            <div class="game-subtitle">BATTLEGROUND</div>
            <div class="screen-title">SELECT ARENA</div>
          </div>
          <div style="font-size:0.9rem;color:var(--gold-light);letter-spacing:0.14em">
            ${FIGHTERS[this.p1Choice].name} VS ${FIGHTERS[this.p2Choice].name}
          </div>
        </div>

        <div class="arena-grid">${cardsHtml}</div>

        <div class="select-actions">
          <button class="btn-aaa" id="btn-back-char" style="width:200px">← Fighters</button>
          <button class="btn-aaa primary" id="btn-fight" style="width:280px">BEGIN KOMBAT</button>
        </div>
      </div>
    `;

    this.root.querySelectorAll<HTMLElement>('[data-arena]').forEach((card) => {
      card.addEventListener('click', () => {
        this.playClick();
        const id = card.dataset.arena as ArenaId;
        this.arenaChoice = id;
        void this.engine.previewArena(id);
        this.renderArenaSelect();
      });
    });

    this.root.querySelector('#btn-back-char')?.addEventListener('click', () => {
      this.playClick();
      this.engine.setScreen('character_select');
    });

    this.root.querySelector('#btn-fight')?.addEventListener('click', () => {
      this.playClick();
      this.engine.setSelection(this.p1Choice, this.p2Choice, this.arenaChoice);
      void this.engine.startMatch(true);
    });

    this.bindButtonSounds(this.root);
  }

  private renderFightingHUD(): void {
    const s = this.engine.settings.get();
    const p1 = s.p1Controls;
    this.root.innerHTML = `
      <div class="screen hud-screen">
        <div class="hud-top">
          <div class="hud-fighter p1">
            <div class="hud-name-row">
              <span class="hud-name" id="hud-p1-name">P1</span>
              <div class="round-pips" id="hud-p1-rounds"></div>
            </div>
            <div class="health-outer">
              <div class="health-trail" id="hud-p1-trail" style="width:100%"></div>
              <div class="health-fill" id="hud-p1-hp" style="width:100%"></div>
            </div>
            <div class="sub-bars">
              <div class="energy-outer"><div class="energy-fill" id="hud-p1-energy" style="width:25%"></div></div>
              <div class="guard-outer"><div class="guard-fill" id="hud-p1-guard" style="width:100%"></div></div>
            </div>
          </div>

          <div class="hud-timer-box">
            <div class="hud-timer" id="hud-timer">99</div>
            <div class="hud-round-label" id="hud-round">ROUND 1</div>
          </div>

          <div class="hud-fighter p2">
            <div class="hud-name-row">
              <span class="hud-name" id="hud-p2-name">P2</span>
              <div class="round-pips" id="hud-p2-rounds"></div>
            </div>
            <div class="health-outer">
              <div class="health-trail" id="hud-p2-trail" style="width:100%"></div>
              <div class="health-fill" id="hud-p2-hp" style="width:100%"></div>
            </div>
            <div class="sub-bars">
              <div class="guard-outer"><div class="guard-fill" id="hud-p2-guard" style="width:100%"></div></div>
              <div class="energy-outer"><div class="energy-fill" id="hud-p2-energy" style="width:25%"></div></div>
            </div>
          </div>
        </div>

        <div class="combo-display p1" id="hud-p1-combo" style="display:none">
          <div class="combo-num" id="hud-p1-combo-num">2</div>
          <div class="combo-label" id="hud-p1-combo-dmg">HITS · 120 DMG</div>
        </div>

        <div class="combo-display p2" id="hud-p2-combo" style="display:none">
          <div class="combo-num" id="hud-p2-combo-num">2</div>
          <div class="combo-label" id="hud-p2-combo-dmg">HITS · 120 DMG</div>
        </div>

        <div class="hud-center-banner" id="hud-banner" style="display:none">
          <div class="banner-main" id="hud-banner-main"></div>
          <div class="banner-sub" id="hud-banner-sub"></div>
        </div>

        <div class="hud-bottom-bar">
          <span>[${formatKeyCode(p1.left)}/${formatKeyCode(p1.right)}] MOVE · [${formatKeyCode(p1.punch)}] PUNCH · [${formatKeyCode(p1.kick)}] KICK · [${formatKeyCode(p1.block)}] BLOCK · [${formatKeyCode(p1.special)}] SPECIAL · [${formatKeyCode(p1.ultimate)}] ULTIMATE · [${formatKeyCode(p1.dash)}] DASH</span>
          <span>[ESC] PAUSE</span>
        </div>
      </div>
    `;

    const ids = [
      'hud-p1-name', 'hud-p1-rounds', 'hud-p1-trail', 'hud-p1-hp', 'hud-p1-energy', 'hud-p1-guard',
      'hud-p2-name', 'hud-p2-rounds', 'hud-p2-trail', 'hud-p2-hp', 'hud-p2-energy', 'hud-p2-guard',
      'hud-timer', 'hud-round', 'hud-p1-combo', 'hud-p1-combo-num', 'hud-p1-combo-dmg',
      'hud-p2-combo', 'hud-p2-combo-num', 'hud-p2-combo-dmg', 'hud-banner', 'hud-banner-main', 'hud-banner-sub',
    ];
    for (const id of ids) {
      this.hudEls[id] = this.root.querySelector('#' + id);
    }
  }

  private updateHUD(h: MatchHUDState): void {
    const s = this.engine.settings.get();
    if (this.fpsEl) {
      this.fpsEl.style.display = s.showFps ? 'block' : 'none';
      if (s.showFps) this.fpsEl.textContent = `${h.fps} FPS`;
    }

    if (!this.hudEls['hud-p1-hp']) return;

    this.hudEls['hud-p1-name']!.textContent = h.p1Name;
    this.hudEls['hud-p2-name']!.textContent = h.p2Name;

    const p1Pct = `${Math.max(0, (h.p1Health / h.p1MaxHealth) * 100)}%`;
    const p2Pct = `${Math.max(0, (h.p2Health / h.p2MaxHealth) * 100)}%`;
    this.hudEls['hud-p1-hp']!.style.width = p1Pct;
    this.hudEls['hud-p1-trail']!.style.width = p1Pct;
    this.hudEls['hud-p2-hp']!.style.width = p2Pct;
    this.hudEls['hud-p2-trail']!.style.width = p2Pct;

    const e1 = this.hudEls['hud-p1-energy']!;
    e1.style.width = `${h.p1Energy}%`;
    e1.classList.toggle('full', h.p1Energy >= 100);

    const e2 = this.hudEls['hud-p2-energy']!;
    e2.style.width = `${h.p2Energy}%`;
    e2.classList.toggle('full', h.p2Energy >= 100);

    this.hudEls['hud-p1-guard']!.style.width = `${h.p1Guard}%`;
    this.hudEls['hud-p2-guard']!.style.width = `${h.p2Guard}%`;

    this.hudEls['hud-timer']!.textContent = h.isTraining ? '∞' : String(h.timer).padStart(2, '0');
    this.hudEls['hud-round']!.textContent = h.isTraining ? 'TRAINING' : `ROUND ${h.roundNumber}`;

    // Round pips
    const makePips = (won: number) =>
      Array.from({ length: h.roundsToWin }, (_, i) => `<div class="round-pip ${i < won ? 'won' : ''}"></div>`).join('');
    for (const [id, won] of [['hud-p1-rounds', h.p1Rounds], ['hud-p2-rounds', h.p2Rounds]] as const) {
      const pips = this.hudEls[id]!;
      const score = won + '/' + h.roundsToWin;
      if (pips.dataset.score !== score) {
        pips.innerHTML = makePips(won);
        pips.dataset.score = score;
      }
    }

    // Combos
    const c1 = this.hudEls['hud-p1-combo']!;
    if (h.p1Combo >= 2) {
      c1.style.display = 'block';
      this.hudEls['hud-p1-combo-num']!.textContent = `${h.p1Combo} HIT`;
      this.hudEls['hud-p1-combo-dmg']!.textContent = `${h.p1ComboDamage} DAMAGE`;
    } else {
      c1.style.display = 'none';
    }

    const c2 = this.hudEls['hud-p2-combo']!;
    if (h.p2Combo >= 2) {
      c2.style.display = 'block';
      this.hudEls['hud-p2-combo-num']!.textContent = `${h.p2Combo} HIT`;
      this.hudEls['hud-p2-combo-dmg']!.textContent = `${h.p2ComboDamage} DAMAGE`;
    } else {
      c2.style.display = 'none';
    }

    // Center Banner (ROUND 1 / FIGHT! / FINISH THEM! / FINISHER NAME)
    const banner = this.hudEls['hud-banner']!;
    if (h.bannerText) {
      banner.style.display = 'block';
      const main = this.hudEls['hud-banner-main']!;
      main.textContent = h.bannerText;
      main.classList.toggle('finish', h.canFinisher || h.phase === 'finisher');
      this.hudEls['hud-banner-sub']!.textContent = h.bannerSubtext;
    } else {
      banner.style.display = 'none';
    }
  }

  private renderPauseMenu(): void {
    this.root.innerHTML = `
      <div class="screen modal-overlay">
        <div class="modal-card" style="width:min(420px,92vw)">
          <div class="screen-title" style="text-align:center">PAUSED</div>
          <button class="btn-aaa primary" id="pause-resume">Resume Match</button>
          <button class="btn-aaa" id="pause-restart">Restart Match</button>
          <button class="btn-aaa" id="pause-settings">Settings</button>
          <button class="btn-aaa" id="pause-controls">Controls</button>
          <button class="btn-aaa" id="pause-char">Character Select</button>
          <button class="btn-aaa" id="pause-menu">Main Menu</button>
        </div>
      </div>
    `;

    this.root.querySelector('#pause-resume')?.addEventListener('click', () => {
      this.playClick();
      this.engine.setPaused(false);
    });
    this.root.querySelector('#pause-restart')?.addEventListener('click', () => {
      this.playClick();
      void this.engine.startMatch(false);
    });
    this.root.querySelector('#pause-settings')?.addEventListener('click', () => {
      this.playClick();
      this.prevScreenBeforeSettings = 'paused';
      this.engine.setScreen('settings');
    });
    this.root.querySelector('#pause-controls')?.addEventListener('click', () => {
      this.playClick();
      this.prevScreenBeforeSettings = 'paused';
      this.engine.setScreen('controls');
    });
    this.root.querySelector('#pause-char')?.addEventListener('click', () => {
      this.playClick();
      this.engine.setScreen('character_select');
    });
    this.root.querySelector('#pause-menu')?.addEventListener('click', () => {
      this.playClick();
      this.engine.setScreen('main_menu');
    });
    this.bindButtonSounds(this.root);
  }

  private renderSettingsMenu(): void {
    const s = this.engine.settings.get();
    this.root.innerHTML = `
      <div class="screen modal-overlay">
        <div class="modal-card">
          <div class="screen-title">SETTINGS</div>

          <div class="setting-row">
            <label>Graphics Preset</label>
            <select id="set-preset">
              ${(['low', 'medium', 'high', 'ultra'] as GraphicsPreset[])
                .map((p) => `<option value="${p}" ${s.graphicsPreset === p ? 'selected' : ''}>${p.toUpperCase()}</option>`)
                .join('')}
            </select>
          </div>

          <div class="setting-row">
            <label>Shadow Quality</label>
            <select id="set-shadow">
              ${(['off', 'low', 'medium', 'high'] as ShadowQuality[])
                .map((q) => `<option value="${q}" ${s.shadowQuality === q ? 'selected' : ''}>${q.toUpperCase()}</option>`)
                .join('')}
            </select>
          </div>

          <div class="setting-row">
            <label>Render Resolution (${Math.round(s.renderScale * 100)}%)</label>
            <input type="range" id="set-scale" min="0.5" max="1" step="0.05" value="${s.renderScale}" />
          </div>

          <div class="setting-row">
            <label>Post-Processing (Bloom & Grade)</label>
            <input type="checkbox" id="set-post" ${s.postProcessing ? 'checked' : ''} />
          </div>

          <div class="setting-row">
            <label>Blood & Combat Effects</label>
            <select id="set-blood">
              ${(['off', 'low', 'medium', 'high'] as BloodIntensity[])
                .map((b) => `<option value="${b}" ${s.bloodIntensity === b ? 'selected' : ''}>${b.toUpperCase()}</option>`)
                .join('')}
            </select>
          </div>

          <div class="setting-row">
            <label>AI Difficulty</label>
            <select id="set-diff">
              ${(['easy', 'normal', 'hard', 'expert'] as AIDifficulty[])
                .map((d) => `<option value="${d}" ${s.difficulty === d ? 'selected' : ''}>${d.toUpperCase()}</option>`)
                .join('')}
            </select>
          </div>

          <div class="setting-row">
            <label>Master Volume (${Math.round(s.masterVolume * 100)}%)</label>
            <input type="range" id="set-master" min="0" max="1" step="0.05" value="${s.masterVolume}" />
          </div>

          <div class="setting-row">
            <label>Music Volume (${Math.round(s.musicVolume * 100)}%)</label>
            <input type="range" id="set-music" min="0" max="1" step="0.05" value="${s.musicVolume}" />
          </div>

          <div class="setting-row">
            <label>SFX Volume (${Math.round(s.sfxVolume * 100)}%)</label>
            <input type="range" id="set-sfx" min="0" max="1" step="0.05" value="${s.sfxVolume}" />
          </div>

          <div class="setting-row">
            <label>Show FPS Counter</label>
            <input type="checkbox" id="set-fps" ${s.showFps ? 'checked' : ''} />
          </div>

          <div class="btn-row">
            <button class="btn-aaa primary" id="set-close" style="width:180px">Done</button>
          </div>
        </div>
      </div>
    `;

    this.root.querySelector('#set-preset')?.addEventListener('change', (e) => {
      this.engine.settings.applyGraphicsPreset((e.target as HTMLSelectElement).value as GraphicsPreset);
      this.renderSettingsMenu();
    });
    this.root.querySelector('#set-shadow')?.addEventListener('change', (e) => {
      this.engine.settings.update({ shadowQuality: (e.target as HTMLSelectElement).value as ShadowQuality });
    });
    this.root.querySelector('#set-scale')?.addEventListener('input', (e) => {
      this.engine.settings.update({ renderScale: parseFloat((e.target as HTMLInputElement).value) });
    });
    this.root.querySelector('#set-post')?.addEventListener('change', (e) => {
      this.engine.settings.update({ postProcessing: (e.target as HTMLInputElement).checked });
    });
    this.root.querySelector('#set-blood')?.addEventListener('change', (e) => {
      this.engine.settings.update({ bloodIntensity: (e.target as HTMLSelectElement).value as BloodIntensity });
    });
    this.root.querySelector('#set-diff')?.addEventListener('change', (e) => {
      this.engine.settings.update({ difficulty: (e.target as HTMLSelectElement).value as AIDifficulty });
    });
    this.root.querySelector('#set-master')?.addEventListener('input', (e) => {
      this.engine.settings.update({ masterVolume: parseFloat((e.target as HTMLInputElement).value) });
    });
    this.root.querySelector('#set-music')?.addEventListener('input', (e) => {
      this.engine.settings.update({ musicVolume: parseFloat((e.target as HTMLInputElement).value) });
    });
    this.root.querySelector('#set-sfx')?.addEventListener('input', (e) => {
      this.engine.settings.update({ sfxVolume: parseFloat((e.target as HTMLInputElement).value) });
    });
    this.root.querySelector('#set-fps')?.addEventListener('change', (e) => {
      const checked = (e.target as HTMLInputElement).checked;
      this.engine.settings.update({ showFps: checked });
      if (this.fpsEl) this.fpsEl.style.display = checked ? 'block' : 'none';
    });

    this.root.querySelector('#set-close')?.addEventListener('click', () => {
      this.playClick();
      this.engine.setScreen(this.prevScreenBeforeSettings);
    });
    this.bindButtonSounds(this.root);
  }

  private renderControlsMenu(): void {
    const s = this.engine.settings.get();
    const actions: Array<{ key: keyof PlayerKeyBindings; label: string }> = [
      { key: 'left', label: 'Move Left' },
      { key: 'right', label: 'Move Right' },
      { key: 'jump', label: 'Jump' },
      { key: 'crouch', label: 'Crouch' },
      { key: 'punch', label: 'Punch' },
      { key: 'kick', label: 'Kick' },
      { key: 'block', label: 'Block' },
      { key: 'special', label: 'Special' },
      { key: 'ultimate', label: 'Ultimate' },
      { key: 'dash', label: 'Dash / Dodge' },
    ];

    const renderCol = (player: 'p1Controls' | 'p2Controls', title: string) => `
      <div>
        <div style="font-family:var(--font-display);color:var(--gold-light);margin-bottom:8px;letter-spacing:0.12em">${title}</div>
        ${actions
          .map(
            (a) => `
          <div class="setting-row" style="padding:5px 0">
            <label style="font-size:0.84rem">${a.label}</label>
            <button class="key-btn" data-player="${player}" data-action="${a.key}">
              ${formatKeyCode(s[player][a.key])}
            </button>
          </div>`
          )
          .join('')}
      </div>
    `;

    this.root.innerHTML = `
      <div class="screen modal-overlay">
        <div class="modal-card">
          <div class="screen-title">CONTROL CONFIGURATION</div>
          <p style="font-size:0.85rem;color:var(--steel)">Click any binding and press a new key. Gamepads are also automatically supported.</p>
          <div class="controls-grid">
            ${renderCol('p1Controls', 'PLAYER 1')}
            ${renderCol('p2Controls', 'PLAYER 2')}
          </div>
          <div class="btn-row">
            <button class="btn-aaa" id="ctrl-reset" style="width:190px">Reset Defaults</button>
            <button class="btn-aaa primary" id="ctrl-close" style="width:160px">Done</button>
          </div>
        </div>
      </div>
    `;

    this.root.querySelectorAll<HTMLButtonElement>('.key-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        this.playClick();
        btn.classList.add('listening');
        btn.textContent = 'PRESS KEY...';
        const player = btn.dataset.player as 'p1Controls' | 'p2Controls';
        const action = btn.dataset.action as keyof PlayerKeyBindings;
        this.engine.input.captureNextKey((code) => {
          const cur = this.engine.settings.get();
          const updated = { ...cur[player], [action]: code };
          this.engine.settings.update({ [player]: updated });
          this.renderControlsMenu();
        });
      });
    });

    this.root.querySelector('#ctrl-reset')?.addEventListener('click', () => {
      this.playClick();
      this.engine.settings.resetControls();
      this.renderControlsMenu();
    });

    this.root.querySelector('#ctrl-close')?.addEventListener('click', () => {
      this.playClick();
      this.engine.input.cancelCapture();
      this.engine.setScreen(this.prevScreenBeforeSettings);
    });
    this.bindButtonSounds(this.root);
  }

  private renderVictoryScreen(): void {
    this.root.innerHTML = `
      <div class="screen modal-overlay" style="background:linear-gradient(90deg,rgba(5,5,8,0.9),transparent);align-items:flex-start;padding-left:4vw">
        <div class="modal-card" style="width:min(40vw,440px);text-align:center">
          <div class="game-subtitle">SUPREME VICTORY</div>
          <div class="game-logo" style="font-size:clamp(1.4rem,3vw,2.8rem)">${this.lastWinnerName} WINS</div>
          ${
            this.lastHasArcadeNext
              ? `<button class="btn-aaa primary" id="vic-next">Next Arcade Opponent (Stage ${this.lastArcadeStage + 1})</button>`
              : ''
          }
          <button class="btn-aaa ${this.lastHasArcadeNext ? '' : 'primary'}" id="vic-rematch">Rematch</button>
          <button class="btn-aaa" id="vic-char">Character Select</button>
          <button class="btn-aaa" id="vic-menu">Main Menu</button>
        </div>
      </div>
    `;

    this.root.querySelector('#vic-next')?.addEventListener('click', () => {
      this.playClick();
      void this.engine.nextArcadeStage();
    });
    this.root.querySelector('#vic-rematch')?.addEventListener('click', () => {
      this.playClick();
      void this.engine.startMatch(false);
    });
    this.root.querySelector('#vic-char')?.addEventListener('click', () => {
      this.playClick();
      this.engine.setScreen('character_select');
    });
    this.root.querySelector('#vic-menu')?.addEventListener('click', () => {
      this.playClick();
      this.engine.setScreen('main_menu');
    });
    this.bindButtonSounds(this.root);
  }
}
