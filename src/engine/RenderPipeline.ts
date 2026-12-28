import * as THREE from 'three';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
import { ShaderPass } from 'three/examples/jsm/postprocessing/ShaderPass.js';
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import { GameSettings } from '../config/types';
import { CinematicGradeShader } from '../vfx/Shaders';

/**
 * AAA PBR Rendering Pipeline:
 * - ACESFilmicToneMapping + sRGB output
 * - PMREM environmental reflections
 * - Configurable shadow maps (Off / Low / Medium / High)
 * - EffectComposer with subtle UnrealBloom + custom GLSL Cinematic Color Grading / Chromatic Aberration
 * - Dynamic render resolution scaling & FPS tracking
 */
export class RenderPipeline {
  public readonly renderer: THREE.WebGLRenderer;
  public readonly scene: THREE.Scene;
  private composer: EffectComposer;
  private renderPass: RenderPass;
  private bloomPass: UnrealBloomPass;
  private gradePass: ShaderPass;
  private outputPass: OutputPass;
  private pmremGenerator: THREE.PMREMGenerator;
  private envRenderTarget: THREE.WebGLRenderTarget;

  private usePostProcessing = true;
  private renderScale = 1.0;

  // Dynamic cinematic FX decay
  private chromaticStrength = 0;
  private desaturationTarget = 0;
  private desaturationCurrent = 0;
  private flashIntensity = 0;

  // FPS monitor
  private frameCount = 0;
  private fpsAccum = 0;
  public currentFps = 60;

  constructor(canvas: HTMLCanvasElement, camera: THREE.PerspectiveCamera, settings: GameSettings) {
    this.scene = new THREE.Scene();

    this.renderer = new THREE.WebGLRenderer({
      canvas,
      antialias: true,
      powerPreference: 'high-performance',
      stencil: false,
    });
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.12;
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;

    // Generate subtle PBR environmental reflections via PMREM
    this.pmremGenerator = new THREE.PMREMGenerator(this.renderer);
    this.envRenderTarget = this.pmremGenerator.fromScene(new RoomEnvironment(), 0.04);
    this.scene.environment = this.envRenderTarget.texture;
    this.scene.environmentIntensity = 0.55;

    // Post-processing composer
    this.composer = new EffectComposer(this.renderer);

    this.renderPass = new RenderPass(this.scene, camera);
    this.composer.addPass(this.renderPass);

    this.bloomPass = new UnrealBloomPass(
      new THREE.Vector2(window.innerWidth, window.innerHeight),
      0.14,
      0.55,
      1.05
    );
    this.composer.addPass(this.bloomPass);

    this.gradePass = new ShaderPass(CinematicGradeShader);
    this.composer.addPass(this.gradePass);

    this.outputPass = new OutputPass();
    this.composer.addPass(this.outputPass);

    this.applySettings(settings);
    this.resize(window.innerWidth, window.innerHeight);
  }

  public applySettings(settings: GameSettings): void {
    this.usePostProcessing = settings.postProcessing;
    const samples = settings.graphicsPreset === 'ultra' ? 2 : 0;
    for (const target of [this.composer.renderTarget1, this.composer.renderTarget2]) {
      if (target.samples === samples) continue;
      target.samples = samples;
      target.dispose();
    }
    this.bloomPass.enabled = settings.graphicsPreset !== 'medium';
    this.renderScale = Math.max(0.5, Math.min(1.0, settings.renderScale));

    this.renderer.shadowMap.enabled = settings.shadowQuality !== 'off';
    this.renderer.shadowMap.needsUpdate = true;

    const dpr = Math.min(window.devicePixelRatio || 1, 2) * this.renderScale;
    this.renderer.setPixelRatio(dpr);
    this.composer.setPixelRatio(dpr);
    this.resize(window.innerWidth, window.innerHeight);
  }

  public getShadowMapSize(quality: GameSettings['shadowQuality']): number {
    switch (quality) {
      case 'high':
        return 2048;
      case 'medium':
        return 1024;
      case 'low':
        return 512;
      default:
        return 256;
    }
  }

  public resize(width: number, height: number): void {
    const w = Math.max(1, width);
    const h = Math.max(1, height);
    this.renderer.setSize(w, h, false);
    this.composer.setSize(w, h);
    this.bloomPass.setSize(w, h);
  }

  public triggerImpactFX(chromatic = 0.5, flashColor = 0xffffff, flashAlpha = 0.16): void {
    this.chromaticStrength = chromatic;
    this.gradePass.uniforms.uFlashColor.value.setHex(flashColor);
    this.flashIntensity = flashAlpha;
  }

  public setDesaturation(target: number): void {
    this.desaturationTarget = target;
  }

  public render(camera: THREE.PerspectiveCamera, dt: number, elapsed: number): void {
    this.frameCount++;
    this.fpsAccum += dt;
    if (this.fpsAccum >= 0.4) {
      this.currentFps = Math.round(this.frameCount / this.fpsAccum);
      this.frameCount = 0;
      this.fpsAccum = 0;
    }

    // Smooth decay of cinematic impact shaders
    this.chromaticStrength = Math.max(0, this.chromaticStrength - dt * 3.2);
    this.flashIntensity = Math.max(0, this.flashIntensity - dt * 4.5);
    this.desaturationCurrent += (this.desaturationTarget - this.desaturationCurrent) * Math.min(1, dt * 6);

    this.gradePass.uniforms.uTime.value = elapsed;
    this.gradePass.uniforms.uChromaticAberration.value = this.chromaticStrength;
    this.gradePass.uniforms.uDesaturation.value = this.desaturationCurrent;
    this.gradePass.uniforms.uFlashIntensity.value = this.flashIntensity;

    this.renderPass.camera = camera;
    if (this.usePostProcessing) {
      this.composer.render();
    } else {
      this.renderer.render(this.scene, camera);
    }
  }

  public dispose(): void {
    this.envRenderTarget.dispose();
    this.pmremGenerator.dispose();
    this.composer.dispose();
    this.renderer.dispose();
  }
}
