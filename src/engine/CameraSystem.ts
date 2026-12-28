import * as THREE from 'three';

export type CameraMode = 'fight' | 'menu' | 'select' | 'intro' | 'ultimate' | 'finisher' | 'victory';

/**
 * Professional 2.5D Fighting Camera with fully 3D cinematic modes:
 * - Auto-frames both fighters with smooth zoom based on fighter distance
 * - Zero jitter, clamped to arena bounds
 * - Controlled impact camera shake
 * - Cinematic orbital / dramatic low-angle sweeps for intros, ultimates, finishers, and victories
 */
export class CameraSystem {
  public readonly camera: THREE.PerspectiveCamera;
  private mode: CameraMode = 'menu';

  private currentPos = new THREE.Vector3(0, 2.1, 7.6);
  private currentLookAt = new THREE.Vector3(0, 1.15, 0);
  private targetPos = new THREE.Vector3(0, 2.1, 7.6);
  private targetLookAt = new THREE.Vector3(0, 1.15, 0);

  private shakeIntensity = 0;
  private shakeDecay = 3.5;
  private cinematicTimer = 0;
  private focusPoint = new THREE.Vector3(0, 1.2, 0);
  private focusFacing = 1;

  constructor() {
    this.camera = new THREE.PerspectiveCamera(
      42,
      window.innerWidth / Math.max(1, window.innerHeight),
      0.1,
      160
    );
    this.camera.position.copy(this.currentPos);
    this.camera.lookAt(this.currentLookAt);
  }

  public setAspect(width: number, height: number): void {
    this.camera.aspect = width / Math.max(1, height);
    this.camera.updateProjectionMatrix();
  }

  public setMode(mode: CameraMode, focusPoint?: THREE.Vector3, facing = 1): void {
    this.mode = mode;
    this.cinematicTimer = 0;
    if (focusPoint) this.focusPoint.copy(focusPoint);
    this.focusFacing = facing;
  }

  public addShake(amount: number): void {
    this.shakeIntensity = Math.min(0.75, Math.max(this.shakeIntensity, amount));
  }

  public snapToFight(p1X: number, p2X: number): void {
    const midX = (p1X + p2X) * 0.5;
    const dist = Math.abs(p1X - p2X);
    const z = THREE.MathUtils.clamp(5.2 + dist * 0.52, 5.4, 9.2);
    this.currentPos.set(midX, 1.95, z);
    this.currentLookAt.set(midX, 1.15, 0);
    this.targetPos.copy(this.currentPos);
    this.targetLookAt.copy(this.currentLookAt);
  }

  public update(
    dt: number,
    elapsed: number,
    p1Pos: THREE.Vector3,
    p2Pos: THREE.Vector3,
    boundsX: number
  ): void {
    this.cinematicTimer += dt;

    if (this.mode === 'menu') {
      // Dramatic slow orbital pan over the arena
      const angle = elapsed * 0.14;
      this.targetPos.set(Math.sin(angle) * 6.5, 2.5 + Math.sin(elapsed * 0.3) * 0.25, Math.cos(angle) * 6.8 + 1.2);
      this.targetLookAt.set(0, 1.35, -1.2);
    } else if (this.mode === 'select') {
      // Hero pedestal framing for character select preview
      this.targetPos.set(0.35, 1.62, 4.1);
      this.targetLookAt.set(0.35, 1.05, 0);
    } else if (this.mode === 'intro') {
      // Sweeping low-angle pre-fight cinematic
      const t = Math.min(1, this.cinematicTimer / 1.8);
      const ease = 1 - Math.pow(1 - t, 3);
      const midX = (p1Pos.x + p2Pos.x) * 0.5;
      this.targetPos.set(
        THREE.MathUtils.lerp(midX - 2.8, midX, ease),
        THREE.MathUtils.lerp(1.45, 1.95, ease),
        THREE.MathUtils.lerp(4.3, 6.8, ease)
      );
      this.targetLookAt.set(midX, 1.18, 0);
    } else if (this.mode === 'ultimate') {
      // Dramatic low-angle close-in on the attacker unleashing their ultimate
      const angle = this.cinematicTimer * 1.4 * this.focusFacing;
      this.targetPos.set(
        this.focusPoint.x + Math.sin(angle) * 2.6 + this.focusFacing * 1.1,
        1.35,
        3.2 + Math.cos(angle) * 0.6
      );
      this.targetLookAt.set(this.focusPoint.x + this.focusFacing * 0.4, 1.25, 0);
    } else if (this.mode === 'finisher') {
      // Cinematic finishing move camera: dramatic sweeping arc around the execution
      const sweep = Math.min(1.6, this.cinematicTimer * 0.85);
      this.targetPos.set(
        this.focusPoint.x + Math.sin(sweep) * 3.4,
        1.55 + Math.sin(sweep * 0.7) * 0.45,
        Math.cos(sweep) * 3.6 + 0.8
      );
      this.targetLookAt.set(this.focusPoint.x, 1.15, 0);
    } else if (this.mode === 'victory') {
      // Hero low-angle triumph framing on the victor
      const sway = Math.sin(this.cinematicTimer * 0.5) * 0.55;
      this.targetPos.set(this.focusPoint.x + sway, 1.42, 3.35);
      this.targetLookAt.set(this.focusPoint.x, 1.28, 0);
    } else {
      // Standard 2.5D Fighting Camera
      const midX = (p1Pos.x + p2Pos.x) * 0.5;
      const maxY = Math.max(p1Pos.y, p2Pos.y);
      const dist = Math.abs(p1Pos.x - p2Pos.x);

      const desiredZ = THREE.MathUtils.clamp(5.25 + dist * 0.54, 5.4, 9.2);
      const maxCamX = Math.max(0.5, boundsX - 3.6);
      const clampedX = THREE.MathUtils.clamp(midX, -maxCamX, maxCamX);

      this.targetPos.set(clampedX, 1.92 + maxY * 0.34, desiredZ);
      this.targetLookAt.set(clampedX, 1.12 + maxY * 0.25, 0);
    }

    const smooth = this.mode === 'fight' ? 8.5 : 4.5;
    const alpha = 1 - Math.exp(-smooth * dt);
    this.currentPos.lerp(this.targetPos, alpha);
    this.currentLookAt.lerp(this.targetLookAt, alpha);

    // Apply decaying camera shake
    let sx = 0;
    let sy = 0;
    if (this.shakeIntensity > 0.001) {
      sx = (Math.random() - 0.5) * 2 * this.shakeIntensity;
      sy = (Math.random() - 0.5) * 2 * this.shakeIntensity;
      this.shakeIntensity = Math.max(0, this.shakeIntensity - this.shakeDecay * dt);
    }

    this.camera.position.set(
      this.currentPos.x + sx,
      this.currentPos.y + sy,
      this.currentPos.z
    );
    this.camera.lookAt(
      this.currentLookAt.x + sx * 0.4,
      this.currentLookAt.y + sy * 0.4,
      this.currentLookAt.z
    );
  }
}
