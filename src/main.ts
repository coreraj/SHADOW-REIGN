import './ui/styles.css';
import { GameEngine } from './engine/GameEngine';
import { UIManager } from './ui/UIManager';

async function bootstrap(): Promise<void> {
  const canvas = document.getElementById('game-canvas') as HTMLCanvasElement | null;
  const uiRoot = document.getElementById('ui-layer') as HTMLElement | null;

  if (!canvas || !uiRoot) {
    throw new Error('Missing #game-canvas or #ui-layer root elements');
  }

  const engine = new GameEngine(canvas);
  const ui = new UIManager(uiRoot, engine);

  ui.showLoading(0.05, 'Awakening Shadow Reign...');

  await engine.init((pct, label) => {
    ui.showLoading(pct, label);
  });

  // Expose engine for debugging/QA inspection in dev
  (window as unknown as { __SHADOW_REIGN__?: GameEngine }).__SHADOW_REIGN__ = engine;

  engine.setScreen('main_menu');
}

bootstrap().catch((err) => {
  console.error('[SHADOW REIGN] Bootstrap failure:', err);
  const uiRoot = document.getElementById('ui-layer');
  if (uiRoot) {
    uiRoot.innerHTML = `
      <div class="screen loading-screen">
        <div class="game-logo">SHADOW REIGN</div>
        <div class="loading-label" style="color:#ef4444">Failed to initialize WebGL / Game Engine: ${String(err)}</div>
      </div>
    `;
  }
});
