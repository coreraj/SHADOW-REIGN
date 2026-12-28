import * as THREE from 'three';
import { GLTFLoader, GLTF } from 'three/examples/jsm/loaders/GLTFLoader.js';
import * as SkeletonUtils from 'three/examples/jsm/utils/SkeletonUtils.js';

export interface LoadedGLTF {
  scene: THREE.Object3D;
  isFallback: boolean;
  animations: THREE.AnimationClip[];
}

export interface ProceduralPBRMaps {
  map: THREE.CanvasTexture;
  bumpMap: THREE.CanvasTexture;
  roughnessMap: THREE.CanvasTexture;
}

/**
 * Manages GLB/GLTF loading with caching, skeleton-safe cloning,
 * procedural PBR texture generation, and clean GPU disposal.
 */
export class AssetManager {
  private loader: GLTFLoader;
  private gltfCache = new Map<string, GLTF>();
  private textureCache = new Map<string, THREE.Texture>();

  constructor() {
    this.loader = new GLTFLoader();
  }

  public async preloadCoreModels(
    onProgress?: (progress: number, label: string) => void
  ): Promise<void> {
    const models = [
      { path: '/assets/models/xbot.glb', label: 'Loading Frost & Agile Rig...' },
      { path: '/assets/models/soldier.glb', label: 'Loading Inferno & Titan Rig...' },
      { path: '/assets/models/michelle.glb', label: 'Loading Nyx Rig...' },
    ];

    for (let i = 0; i < models.length; i++) {
      onProgress?.(i / models.length, models[i].label);
      try {
        await this.loadGLTF(models[i].path);
      } catch (err) {
        console.warn(`[AssetManager] Could not preload ${models[i].path}:`, err);
      }
    }
    onProgress?.(1, 'Ready');
  }

  public async loadGLTF(url: string): Promise<GLTF> {
    const cached = this.gltfCache.get(url);
    if (cached) return cached;

    return new Promise<GLTF>((resolve, reject) => {
      this.loader.load(
        url,
        (gltf) => {
          this.gltfCache.set(url, gltf);
          resolve(gltf);
        },
        undefined,
        (err) => reject(err)
      );
    });
  }

  /**
   * Loads a custom fighter model if present at primaryPath, otherwise loads fallbackPath.
   * Returns a freshly SkeletonUtils-cloned Object3D + cloned AnimationClips.
   */
  public async loadFighterModel(primaryPath: string, fallbackPath: string): Promise<LoadedGLTF> {
    let gltf: GLTF | null = null;
    try {
      // Check if a custom user-dropped model exists at primaryPath
      const head = await fetch(primaryPath, { method: 'HEAD' });
      const contentType = head.headers.get('content-type') || '';
      if (head.ok && !contentType.includes('text/html')) {
        gltf = await this.loadGLTF(primaryPath);
      }
    } catch {
      // Fall through to bundled rigged model
    }

    const isFallback = !gltf;
    if (!gltf) {
      gltf = await this.loadGLTF(fallbackPath);
    }

    const clonedScene = SkeletonUtils.clone(gltf.scene);
    const clonedAnims = gltf.animations.map((clip) => clip.clone());
    return { scene: clonedScene, animations: clonedAnims, isFallback };
  }

  /**
   * Generates tileable procedural PBR maps (albedo, bump, roughness) for stone, metal, armor, ice, cyber deck.
   */
  public getProceduralPBR(
    key: string,
    style: 'stone' | 'lava_rock' | 'cyber_deck' | 'ice' | 'armor_metal',
    baseColorHex: string,
    accentHex: string,
    repeatX = 4,
    repeatY = 4
  ): ProceduralPBRMaps {
    const cacheKey = `${key}_${style}_${baseColorHex}_${accentHex}_${repeatX}_${repeatY}`;
    const existingMap = this.textureCache.get(cacheKey + '_map') as THREE.CanvasTexture | undefined;
    if (existingMap) {
      return {
        map: existingMap,
        bumpMap: this.textureCache.get(cacheKey + '_bump') as THREE.CanvasTexture,
        roughnessMap: this.textureCache.get(cacheKey + '_rough') as THREE.CanvasTexture,
      };
    }

    const size = 512;
    const albedoCanvas = document.createElement('canvas');
    const bumpCanvas = document.createElement('canvas');
    const roughCanvas = document.createElement('canvas');
    albedoCanvas.width = bumpCanvas.width = roughCanvas.width = size;
    albedoCanvas.height = bumpCanvas.height = roughCanvas.height = size;

    const aCtx = albedoCanvas.getContext('2d')!;
    const bCtx = bumpCanvas.getContext('2d')!;
    const rCtx = roughCanvas.getContext('2d')!;

    // Base fills
    aCtx.fillStyle = baseColorHex;
    aCtx.fillRect(0, 0, size, size);
    bCtx.fillStyle = '#808080';
    bCtx.fillRect(0, 0, size, size);
    rCtx.fillStyle = style === 'ice' || style === 'cyber_deck' ? '#505050' : '#b8b8b8';
    rCtx.fillRect(0, 0, size, size);

    // Deterministic pseudo-random generator
    let seed = 1337;
    const rand = () => {
      seed = (seed * 16807) % 2147483647;
      return (seed - 1) / 2147483646;
    };

    if (style === 'stone' || style === 'lava_rock') {
      // Flagstone / volcanic tile blocks
      const rows = 4;
      const cols = 4;
      const bh = size / rows;
      const bw = size / cols;
      for (let r = 0; r < rows; r++) {
        const offset = (r % 2) * (bw * 0.5);
        for (let c = -1; c <= cols; c++) {
          const x = c * bw + offset;
          const y = r * bh;
          const shade = Math.floor((rand() - 0.5) * 28);
          aCtx.fillStyle = `rgba(${shade > 0 ? 255 : 0},${shade > 0 ? 255 : 0},${shade > 0 ? 255 : 0},${Math.abs(shade) / 255})`;
          aCtx.fillRect(x + 3, y + 3, bw - 6, bh - 6);

          // Mortar grooves
          aCtx.strokeStyle = style === 'lava_rock' ? accentHex : 'rgba(5,5,8,0.75)';
          aCtx.lineWidth = style === 'lava_rock' ? 3 : 4;
          aCtx.strokeRect(x + 2, y + 2, bw - 4, bh - 4);

          bCtx.strokeStyle = '#181818';
          bCtx.lineWidth = 5;
          bCtx.strokeRect(x + 2, y + 2, bw - 4, bh - 4);
        }
      }
      // Surface pitting & grain
      for (let i = 0; i < 2400; i++) {
        const x = rand() * size;
        const y = rand() * size;
        const s = 1 + rand() * 4;
        const v = Math.floor(rand() * 255);
        aCtx.fillStyle = `rgba(${v},${v},${v},0.06)`;
        aCtx.fillRect(x, y, s, s);
        bCtx.fillStyle = `rgba(${v},${v},${v},0.22)`;
        bCtx.fillRect(x, y, s, s);
      }
    } else if (style === 'cyber_deck') {
      // Metallic sci-fi wet rooftop panels with subtle neon grid lines
      const step = 64;
      aCtx.strokeStyle = 'rgba(0,0,0,0.65)';
      aCtx.lineWidth = 3;
      for (let i = 0; i <= size; i += step) {
        aCtx.beginPath();
        aCtx.moveTo(i, 0);
        aCtx.lineTo(i, size);
        aCtx.stroke();
        aCtx.beginPath();
        aCtx.moveTo(0, i);
        aCtx.lineTo(size, i);
        aCtx.stroke();

        bCtx.strokeStyle = '#202020';
        bCtx.lineWidth = 3;
        bCtx.beginPath();
        bCtx.moveTo(i, 0);
        bCtx.lineTo(i, size);
        bCtx.moveTo(0, i);
        bCtx.lineTo(size, i);
        bCtx.stroke();
      }
      // Wet puddle patches in roughness map (dark = glossy wet reflection)
      for (let i = 0; i < 36; i++) {
        const x = rand() * size;
        const y = rand() * size;
        const rad = 25 + rand() * 75;
        const grad = rCtx.createRadialGradient(x, y, 4, x, y, rad);
        grad.addColorStop(0, 'rgba(12,12,12,0.85)');
        grad.addColorStop(1, 'rgba(110,110,110,0)');
        rCtx.fillStyle = grad;
        rCtx.beginPath();
        rCtx.arc(x, y, rad, 0, Math.PI * 2);
        rCtx.fill();
      }
      // Subtle cyan/magenta hazard accent stripes
      aCtx.fillStyle = accentHex;
      aCtx.globalAlpha = 0.25;
      aCtx.fillRect(0, 0, size, 5);
      aCtx.fillRect(0, size / 2, size, 3);
      aCtx.globalAlpha = 1;
    } else if (style === 'ice') {
      // Glacial cracks & frosted snow patches
      for (let i = 0; i < 45; i++) {
        const x1 = rand() * size;
        const y1 = rand() * size;
        const x2 = x1 + (rand() - 0.5) * 180;
        const y2 = y1 + (rand() - 0.5) * 180;
        aCtx.strokeStyle = accentHex;
        aCtx.globalAlpha = 0.35;
        aCtx.lineWidth = 1 + rand() * 2;
        aCtx.beginPath();
        aCtx.moveTo(x1, y1);
        aCtx.lineTo(x2, y2);
        aCtx.stroke();
        bCtx.strokeStyle = '#222222';
        bCtx.lineWidth = 2;
        bCtx.beginPath();
        bCtx.moveTo(x1, y1);
        bCtx.lineTo(x2, y2);
        bCtx.stroke();
      }
      aCtx.globalAlpha = 1;
      for (let i = 0; i < 60; i++) {
        const x = rand() * size;
        const y = rand() * size;
        const rad = 18 + rand() * 55;
        const grad = rCtx.createRadialGradient(x, y, 2, x, y, rad);
        grad.addColorStop(0, 'rgba(220,220,220,0.55)');
        grad.addColorStop(1, 'rgba(40,40,40,0)');
        rCtx.fillStyle = grad;
        rCtx.beginPath();
        rCtx.arc(x, y, rad, 0, Math.PI * 2);
        rCtx.fill();
      }
    } else if (style === 'armor_metal') {
      // Brushed Damascus / carbon-weave fighter armor texture
      for (let y = 0; y < size; y += 2) {
        const v = Math.floor(110 + (rand() - 0.5) * 55);
        aCtx.fillStyle = `rgba(${v},${v},${v},0.14)`;
        aCtx.fillRect(0, y, size, 2);
        bCtx.fillStyle = `rgba(${v},${v},${v},0.35)`;
        bCtx.fillRect(0, y, size, 1);
      }
      // Armor seam lines & trim
      aCtx.strokeStyle = accentHex;
      aCtx.lineWidth = 3;
      aCtx.globalAlpha = 0.35;
      for (let i = 64; i < size; i += 128) {
        aCtx.beginPath();
        aCtx.moveTo(0, i);
        aCtx.lineTo(size, i);
        aCtx.stroke();
      }
      aCtx.globalAlpha = 1;
      // Scratches
      for (let i = 0; i < 120; i++) {
        const x = rand() * size;
        const y = rand() * size;
        const len = 8 + rand() * 35;
        const ang = rand() * Math.PI * 2;
        bCtx.strokeStyle = 'rgba(255,255,255,0.28)';
        bCtx.lineWidth = 1;
        bCtx.beginPath();
        bCtx.moveTo(x, y);
        bCtx.lineTo(x + Math.cos(ang) * len, y + Math.sin(ang) * len);
        bCtx.stroke();
      }
    }

    const setupTex = (canvas: HTMLCanvasElement, srgb: boolean) => {
      const tex = new THREE.CanvasTexture(canvas);
      tex.wrapS = THREE.RepeatWrapping;
      tex.wrapT = THREE.RepeatWrapping;
      tex.repeat.set(repeatX, repeatY);
      tex.anisotropy = 4;
      if (srgb) tex.colorSpace = THREE.SRGBColorSpace;
      tex.needsUpdate = true;
      return tex;
    };

    const map = setupTex(albedoCanvas, true);
    const bumpMap = setupTex(bumpCanvas, false);
    const roughnessMap = setupTex(roughCanvas, false);

    this.textureCache.set(cacheKey + '_map', map);
    this.textureCache.set(cacheKey + '_bump', bumpMap);
    this.textureCache.set(cacheKey + '_rough', roughnessMap);

    return { map, bumpMap, roughnessMap };
  }

  public disposeObject(obj: THREE.Object3D): void {
    obj.traverse((child) => {
      if ((child as THREE.SkinnedMesh).isSkinnedMesh) {
        (child as THREE.SkinnedMesh).skeleton.dispose();
      }
      if ((child as THREE.Mesh).isMesh || (child as THREE.Points).isPoints) {
        const mesh = child as THREE.Mesh;
        if (mesh.geometry && !mesh.userData.sharedGeometry) mesh.geometry.dispose();
        const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
        for (const mat of mats) {
          if (mat?.userData.ownedMap) (mat as THREE.MeshBasicMaterial).map?.dispose();
          mat?.dispose();
        }
      }
    });
  }

  public disposeAll(): void {
    for (const tex of this.textureCache.values()) {
      tex.dispose();
    }
    this.textureCache.clear();
    for (const gltf of this.gltfCache.values()) {
      gltf.scene.traverse((node) => {
        if (!(node instanceof THREE.Mesh)) return;
        const materials = Array.isArray(node.material) ? node.material : [node.material];
        for (const material of materials) {
          for (const value of Object.values(material)) {
            if (value instanceof THREE.Texture) value.dispose();
          }
        }
      });
      this.disposeObject(gltf.scene);
    }
    this.gltfCache.clear();
  }
}
