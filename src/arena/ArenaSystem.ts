import * as THREE from 'three';
import { RGBELoader } from 'three/examples/jsm/loaders/RGBELoader.js';
import { ARENAS } from '../config/arenas';
import { ArenaId, GameSettings } from '../config/types';
import { AssetManager } from '../engine/AssetManager';
import { createGroundMistMaterial, createLavaMaterial } from '../vfx/Shaders';

interface AmbientParticles {
  points: THREE.Points;
  velocities: Float32Array;
  bounds: { x: number; yMin: number; yMax: number; zMin: number; zMax: number };
  drift: boolean;
}

interface TrafficVehicle {
  mesh: THREE.Mesh;
  speed: number;
  limitX: number;
}

/**
 * Builds and animates all four detailed 3D fighting arenas:
 * - Abandoned Temple
 * - Hell's Kingdom
 * - Cyber City
 * - Frozen Realm
 * Properly manages shadows, volumetric mist, dynamic lighting, and full GPU disposal on arena switch.
 */
export class ArenaSystem {
  private scene: THREE.Scene;
  private readonly templeMaps = new Map<string, THREE.Texture>();
  private assets: AssetManager;
  private arenaGroup: THREE.Group | null = null;
  private currentArenaId: ArenaId | null = null;

  private shaderMaterials: THREE.ShaderMaterial[] = [];
  private flickerLights: Array<{ light: THREE.PointLight; base: number; phase: number }> = [];
  private swayingObjects: Array<{ obj: THREE.Object3D; amp: number; speed: number; phase: number }> = [];
  private lightningLight: THREE.DirectionalLight | null = null;
  private nextLightningTime = 5.5;
  private ambientParticles: AmbientParticles | null = null;
  private traffic: TrafficVehicle[] = [];
  private mainDirLight: THREE.DirectionalLight | null = null;

  constructor(scene: THREE.Scene, assets: AssetManager) {
    this.scene = scene;
    this.assets = assets;
  }

  public loadArena(arenaId: ArenaId, shadowSize: number): void {
    this.unload();
    this.currentArenaId = arenaId;
    const cfg = ARENAS[arenaId];

    this.scene.fog = new THREE.FogExp2(cfg.fogColor, cfg.fogDensity);
    this.scene.background = new THREE.Color(cfg.fogColor);

    const group = new THREE.Group();
    group.name = `arena_${arenaId}`;
    this.arenaGroup = group;
    this.scene.add(group);

    // Base Hemisphere + Shadow-casting Key Directional Light + Rim Light
    const hemi = new THREE.HemisphereLight(cfg.ambientColor, 0x665649, 1.25);
    group.add(hemi);

    const keyLight = new THREE.DirectionalLight(0xffffff, 2.2);
    keyLight.position.set(5, 11, 7);
    keyLight.castShadow = shadowSize > 256;
    keyLight.shadow.mapSize.set(shadowSize, shadowSize);
    keyLight.shadow.camera.near = 1;
    keyLight.shadow.camera.far = 36;
    keyLight.shadow.camera.left = -12;
    keyLight.shadow.camera.right = 12;
    keyLight.shadow.camera.top = 10;
    keyLight.shadow.camera.bottom = -4;
    keyLight.shadow.bias = -0.00012;
    keyLight.shadow.normalBias = 0.018;
    group.add(keyLight);
    this.mainDirLight = keyLight;

    // Dramatic rim backlight to separate fighters cleanly from dark backgrounds
    const rimLight = new THREE.DirectionalLight(0xffffff, 1.35);
    rimLight.position.set(-4, 6, -8);
    group.add(rimLight);

    // Build gradient sky dome
    if (arenaId !== 'temple' && arenaId !== 'church') this.addSkyDome(group, cfg.skyTopColor, cfg.skyBottomColor);

    switch (arenaId) {
      case 'temple':
        keyLight.color.setHex(0xe1edff);
        keyLight.intensity = 3.2;
        rimLight.color.setHex(0xffbc80);
        rimLight.intensity = 2.1;
        this.buildAbandonedTemple(group);
        break;
      case 'church':
        hemi.intensity = 0.72;
        keyLight.color.setHex(0x9fb8db);
        keyLight.intensity = 2.1;
        keyLight.position.set(3, 12, 6);
        rimLight.color.setHex(0x4b74b8);
        rimLight.intensity = 1.9;
        rimLight.position.set(0, 8, -10);
        this.buildAbandonedChurch(group);
        break;
      case 'hell':
        keyLight.color.setHex(0xff9b6a);
        rimLight.color.setHex(0xff3300);
        this.buildHellsKingdom(group);
        break;
      case 'cyber':
        keyLight.color.setHex(0xc4b5fd);
        rimLight.color.setHex(0x38bdf8);
        this.buildCyberCity(group);
        break;
      case 'frozen':
        keyLight.color.setHex(0xdbeafe);
        rimLight.color.setHex(0x38bdf8);
        this.buildFrozenRealm(group);
        break;
    }
  }

  public updateShadowQuality(shadowQuality: GameSettings['shadowQuality'], shadowSize: number): void {
    if (!this.mainDirLight) return;
    this.mainDirLight.castShadow = shadowQuality !== 'off';
    this.mainDirLight.shadow.mapSize.set(shadowSize, shadowSize);
    if (this.mainDirLight.shadow.map) {
      this.mainDirLight.shadow.map.dispose();
      this.mainDirLight.shadow.map = null;
    }
  }

  private addSkyDome(group: THREE.Group, topHex: string, bottomHex: string): void {
    const canvas = document.createElement('canvas');
    canvas.width = 16;
    canvas.height = 256;
    const ctx = canvas.getContext('2d')!;
    const grad = ctx.createLinearGradient(0, 0, 0, 256);
    grad.addColorStop(0, topHex);
    grad.addColorStop(0.65, bottomHex);
    grad.addColorStop(1, '#040406');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, 16, 256);

    const tex = new THREE.CanvasTexture(canvas);
    tex.colorSpace = THREE.SRGBColorSpace;
    const sky = new THREE.Mesh(
      new THREE.SphereGeometry(72, 24, 16),
      new THREE.MeshBasicMaterial({ map: tex, side: THREE.BackSide, fog: false })
    );
    sky.material.userData.ownedMap = true;
    group.add(sky);
  }

  private buildAbandonedTemple(group: THREE.Group): void {
    const skyMap = new RGBELoader().load('/assets/temple/sky.hdr');
    this.templeMaps.set('sky', skyMap);
    const sky = new THREE.Mesh(
      new THREE.SphereGeometry(90, 64, 32),
      new THREE.MeshBasicMaterial({ map: skyMap, side: THREE.BackSide, fog: false, color: 0x748ca8 })
    );
    sky.rotation.y = 1.3;
    group.add(sky);
    const texture = (name: string) => {
      const cached = this.templeMaps.get(name);
      if (cached) return cached;
      const map = new THREE.TextureLoader().load('/assets/temple/' + name + '.jpg');
      map.wrapS = map.wrapT = THREE.RepeatWrapping;
      map.repeat.set(5, 3);
      map.anisotropy = 8;
      if (name === 'diff') map.colorSpace = THREE.SRGBColorSpace;
      this.templeMaps.set(name, map);
      return map;
    };
    const pbr = { map: texture('diff'), normalMap: texture('nor_gl'), roughnessMap: texture('arm') };
    const floor = new THREE.Mesh(
      new THREE.BoxGeometry(24, 1, 14),
      new THREE.MeshStandardMaterial({
        map: pbr.map,
        color: 0x868991,
        normalMap: pbr.normalMap,
        normalScale: new THREE.Vector2(0.75, 0.75),
        roughnessMap: pbr.roughnessMap,
        aoMap: pbr.roughnessMap,
        roughness: 0.85,
        metalness: 0,
      })
    );
    floor.position.set(0, -0.5, 0);
    floor.receiveShadow = true;
    group.add(floor);

    // Ancient stone pillars & ruined torii archway in background
    const stoneMat = new THREE.MeshStandardMaterial({
      color: 0x586574,
      map: pbr.map,
      normalMap: pbr.normalMap,
      roughness: 0.9,
      metalness: 0.05,
    });
    const pillarPositions = [-9.5, -5.5, 5.5, 9.5];
    for (const px of pillarPositions) {
      const h = px === -5.5 || px === 5.5 ? 6.5 : 4.6;
      const col = new THREE.Mesh(new THREE.CylinderGeometry(0.45, 0.58, h, 24), stoneMat);
      col.position.set(px, h * 0.5, -5.2);
      col.castShadow = true;
      col.receiveShadow = true;
      group.add(col);

      const base = new THREE.Mesh(new THREE.BoxGeometry(1.5, 0.5, 1.5), stoneMat);
      base.position.set(px, 0.25, -5.2);
      group.add(base);
      for (const [y, radius, height] of [[0.55, 0.71, 0.12], [0.71, 0.63, 0.18], [h - 0.38, 0.54, 0.18], [h - 0.16, 0.64, 0.22]]) {
        const band = new THREE.Mesh(new THREE.CylinderGeometry(radius, radius, height, 24), stoneMat);
        band.position.set(px, y, -5.2);
        band.receiveShadow = true;
        group.add(band);
      }
    }

    // The approach recedes behind the fighting platform.
    for (let i = 0; i < 7; i++) {
      const step = new THREE.Mesh(new THREE.BoxGeometry(8.4, 0.26, 0.58), stoneMat);
      step.position.set(0, 0.12 + i * 0.22, -6.9 - i * 0.55);
      step.receiveShadow = true;
      group.add(step);
    }
    for (const side of [-1, 1]) {
      const parapet = new THREE.Mesh(new THREE.BoxGeometry(8, 1.1, 0.5), stoneMat);
      parapet.position.set(side * 8.3, 0.55, -6.6);
      group.add(parapet);
      const cloth = new THREE.ShaderMaterial({
        uniforms: { uTime: { value: 0 }, uSide: { value: side } },
        side: THREE.DoubleSide,
        vertexShader: `
          uniform float uTime, uSide;
          varying vec2 vUv;
          void main() {
            vUv = uv;
            vec3 p = position;
            float wind = sin(uv.y*7. + uv.x*3. + uTime*1.4 + uSide);
            p.z += (1.-uv.y) * (.14 + .17*wind);
            p.x += (1.-uv.y) * (.12 + .08*wind);
            gl_Position = projectionMatrix * modelViewMatrix * vec4(p, 1.);
          }`,
        fragmentShader: `
          varying vec2 vUv;
          void main() {
            vec2 p = vUv;
            if (p.y < abs(p.x-.5)*.27) discard;
            float edge = min(p.x,1.-p.x);
            float stripe = step(.05,edge)*step(edge,.075);
            float fold = .64 + .18*sin(p.x*38. + p.y*2.);
            vec3 color = mix(vec3(.17,.018,.012),vec3(.44,.24,.07),stripe);
            gl_FragColor = vec4(color*fold,1.);
          }`,
      });
      this.shaderMaterials.push(cloth);
      const flag = new THREE.Mesh(new THREE.PlaneGeometry(1.45, 4.2, 14, 32), cloth);
      flag.position.set(side * 3.85, 4.18, -5.7);
      group.add(flag);
    }

    // Center temple lintel beam
    const lintel = new THREE.Mesh(new THREE.BoxGeometry(12.8, 0.75, 1.1), stoneMat);
    lintel.position.set(0, 6.7, -5.2);
    lintel.castShadow = true;
    group.add(lintel);

    const roof = new THREE.Mesh(new THREE.BoxGeometry(14.2, 0.45, 1.8), stoneMat);
    roof.position.set(0, 7.35, -5.2);
    group.add(roof);

    // Burning iron braziers with flickering fire lights
    const ironMat = new THREE.MeshStandardMaterial({ color: 0x18181b, metalness: 0.8, roughness: 0.4 });
    const flameMat = new THREE.ShaderMaterial({
      uniforms: { uTime: { value: 0 } },
      transparent: true,
      depthWrite: false,
      vertexShader: `
        varying vec2 vUv;
        void main() {
          vUv = uv;
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.);
        }`,
      fragmentShader: `
        varying vec2 vUv;
        uniform float uTime;
        float hash(vec2 p) { return fract(sin(dot(p, vec2(31.7, 57.2))) * 45321.); }
        float noise(vec2 p) {
          vec2 i = floor(p), f = fract(p);
          f = f*f*(3.-2.*f);
          return mix(mix(hash(i), hash(i+vec2(1,0)), f.x),
                     mix(hash(i+vec2(0,1)), hash(i+1.), f.x), f.y);
        }
        void main() {
          vec2 p = vUv;
          float n = noise(p*vec2(6.,4.)-vec2(0.,uTime*4.));
          n += .4*noise(p*vec2(13.,10.)-vec2(0.,uTime*7.));
          float x = abs(p.x-.5 + (n-.7)*p.y*.45);
          float heat = 1.1 - p.y*1.35 - x*2.4 + (n-.6)*.65;
          float alpha = smoothstep(-.05,.18,heat) * smoothstep(0.,.1,p.y) * (1.-smoothstep(.27,.5,x));
          vec3 color = mix(vec3(.8,.045,.005),vec3(3.,1.35,.24),smoothstep(.08,.65,heat));
          gl_FragColor = vec4(color,alpha);
        }`,
    });
    this.shaderMaterials.push(flameMat);
    for (const bx of [-6.8, -2.8, 2.8, 6.8]) {
      const stand = new THREE.Mesh(new THREE.CylinderGeometry(0.35, 0.2, 1.25, 8), ironMat);
      stand.position.set(bx, 0.625, -3.4);
      stand.castShadow = true;
      group.add(stand);

      const bowl = new THREE.Mesh(new THREE.CylinderGeometry(0.55, 0.3, 0.35, 8), ironMat);
      bowl.position.set(bx, 1.32, -3.4);
      group.add(bowl);

      const flame = new THREE.Mesh(new THREE.PlaneGeometry(0.95, 1.22), flameMat);
      flame.position.set(bx, 2.04, -3.4);
      group.add(flame);

      const pt = new THREE.PointLight(0xff7722, 5.2, 11);
      pt.position.set(bx, 2.2, -3.2);
      group.add(pt);
      this.flickerLights.push({ light: pt, base: 5.2, phase: bx * 1.7 });
    }

    // Volumetric ground mist
    this.addMistPlane(group, 0x3b4d6b, 0.26);

    // Falling autumn leaves
    this.addAmbientParticles(group, 90, 0xd3a170, 0.027, { x: 14, yMin: 0.1, yMax: 9, zMin: -6, zMax: 4 }, -0.85, true);
  }

  private createAgedWoodTexture(): THREE.CanvasTexture {
    const cached = this.templeMaps.get('church_wood') as THREE.CanvasTexture | undefined;
    if (cached) return cached;

    const size = 512;
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = size;
    const ctx = canvas.getContext('2d')!;
    ctx.fillStyle = '#241811';
    ctx.fillRect(0, 0, size, size);

    let seed = 9091;
    const rand = () => {
      seed = (seed * 16807) % 2147483647;
      return (seed - 1) / 2147483646;
    };

    // Weathered dark oak planks & wood grain
    const planks = 6;
    const ph = size / planks;
    for (let p = 0; p < planks; p++) {
      const y0 = p * ph;
      const tone = 24 + Math.floor(rand() * 18);
      ctx.fillStyle = `rgb(${tone + 14}, ${tone + 4}, ${tone - 3})`;
      ctx.fillRect(0, y0 + 2, size, ph - 4);
      for (let g = 0; g < 40; g++) {
        ctx.fillStyle = `rgba(0,0,0,${0.08 + rand() * 0.22})`;
        ctx.fillRect(0, y0 + rand() * ph, size, 1 + rand() * 2);
      }
      ctx.fillStyle = 'rgba(5,3,2,0.85)';
      ctx.fillRect(0, y0, size, 3);
    }

    // Mold & dust streaks
    for (let i = 0; i < 120; i++) {
      ctx.fillStyle = `rgba(18,22,18,${0.06 + rand() * 0.1})`;
      ctx.fillRect(rand() * size, rand() * size, 6 + rand() * 28, 3 + rand() * 14);
    }

    const tex = new THREE.CanvasTexture(canvas);
    tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.anisotropy = 4;
    this.templeMaps.set('church_wood', tex);
    return tex;
  }

  private createStainedGlassTexture(isRose: boolean): THREE.CanvasTexture {
    const key = isRose ? 'church_rose_glass' : 'church_lancet_glass';
    const cached = this.templeMaps.get(key) as THREE.CanvasTexture | undefined;
    if (cached) return cached;

    const size = 512;
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = size;
    const ctx = canvas.getContext('2d')!;

    ctx.fillStyle = '#070a12';
    ctx.fillRect(0, 0, size, size);

    if (isRose) {
      const cx = size / 2;
      const cy = size / 2;
      // Glowing moonlit stained glass radial petals
      const colors = ['#7f1d1d', '#1e3a8a', '#92400e', '#312e81', '#991b1b', '#1d4ed8'];
      const segments = 12;
      for (let i = 0; i < segments; i++) {
        const a0 = (i / segments) * Math.PI * 2;
        const a1 = ((i + 1) / segments) * Math.PI * 2;
        ctx.beginPath();
        ctx.moveTo(cx, cy);
        ctx.arc(cx, cy, size * 0.46, a0, a1);
        ctx.closePath();
        // Shatter 2 panes to reveal stark cold moonlight
        ctx.fillStyle = i === 2 || i === 7 ? '#a8d1ff' : colors[i % colors.length];
        ctx.fill();
        ctx.strokeStyle = '#0a0a0d';
        ctx.lineWidth = 10;
        ctx.stroke();
      }
      // Concentric Gothic lead tracery rings
      for (const r of [0.14, 0.28, 0.45]) {
        ctx.beginPath();
        ctx.arc(cx, cy, size * r, 0, Math.PI * 2);
        ctx.strokeStyle = '#0a0a0d';
        ctx.lineWidth = 12;
        ctx.stroke();
      }
    } else {
      // Tall Gothic Lancet stained glass with diamond lead lattice & shattered moonlight breach
      const grad = ctx.createLinearGradient(0, 0, 0, size);
      grad.addColorStop(0, '#1e3a8a');
      grad.addColorStop(0.45, '#581c87');
      grad.addColorStop(0.75, '#7f1d1d');
      grad.addColorStop(1, '#171722');
      ctx.fillStyle = grad;
      ctx.fillRect(16, 16, size - 32, size - 32);

      // Shattered jagged moonlight hole
      ctx.fillStyle = '#b9dcff';
      ctx.beginPath();
      ctx.moveTo(size * 0.34, size * 0.22);
      ctx.lineTo(size * 0.68, size * 0.28);
      ctx.lineTo(size * 0.58, size * 0.52);
      ctx.lineTo(size * 0.28, size * 0.46);
      ctx.closePath();
      ctx.fill();

      // Lead muntin diamond grid
      ctx.strokeStyle = '#09090c';
      ctx.lineWidth = 8;
      for (let i = -size; i < size * 2; i += 64) {
        ctx.beginPath();
        ctx.moveTo(i, 0);
        ctx.lineTo(i + size, size);
        ctx.stroke();
        ctx.beginPath();
        ctx.moveTo(i + size, 0);
        ctx.lineTo(i, size);
        ctx.stroke();
      }
      // Heavy vertical mullions
      ctx.lineWidth = 14;
      ctx.strokeRect(12, 12, size - 24, size - 24);
      ctx.beginPath();
      ctx.moveTo(size / 2, 0);
      ctx.lineTo(size / 2, size);
      ctx.stroke();
    }

    // Grime & cobweb darkening around edges
    const vig = ctx.createRadialGradient(size / 2, size / 2, size * 0.15, size / 2, size / 2, size * 0.56);
    vig.addColorStop(0, 'rgba(0,0,0,0)');
    vig.addColorStop(1, 'rgba(0,0,0,0.72)');
    ctx.fillStyle = vig;
    ctx.fillRect(0, 0, size, size);

    const tex = new THREE.CanvasTexture(canvas);
    tex.colorSpace = THREE.SRGBColorSpace;
    this.templeMaps.set(key, tex);
    return tex;
  }

  private createGothicArchMesh(
    width: number,
    height: number,
    thickness: number,
    openingW: number,
    openingH: number,
    mat: THREE.Material
  ): THREE.Mesh {
    const hw = width / 2;
    const ohw = openingW / 2;
    const shape = new THREE.Shape();
    shape.moveTo(-hw, 0);
    shape.lineTo(hw, 0);
    shape.lineTo(hw, height);
    shape.lineTo(-hw, height);
    shape.closePath();

    // Pointed Gothic ogive arch cutout
    const hole = new THREE.Path();
    hole.moveTo(-ohw, 0);
    hole.lineTo(-ohw, openingH * 0.62);
    hole.quadraticCurveTo(-ohw * 0.85, openingH * 0.9, 0, openingH);
    hole.quadraticCurveTo(ohw * 0.85, openingH * 0.9, ohw, openingH * 0.62);
    hole.lineTo(ohw, 0);
    hole.closePath();
    shape.holes.push(hole);

    const geo = new THREE.ExtrudeGeometry(shape, {
      depth: thickness,
      bevelEnabled: true,
      bevelThickness: 0.08,
      bevelSize: 0.06,
      bevelSegments: 2,
    });
    geo.translate(0, 0, -thickness / 2);
    const mesh = new THREE.Mesh(geo, mat);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    return mesh;
  }

  private buildAbandonedChurch(group: THREE.Group): void {
    // Bruised stormy midnight HDR sky behind shattered cathedral windows
    const skyMap = new RGBELoader().load('/assets/temple/sky.hdr');
    this.templeMaps.set('church_sky', skyMap);
    const sky = new THREE.Mesh(
      new THREE.SphereGeometry(90, 48, 24),
      new THREE.MeshBasicMaterial({ map: skyMap, side: THREE.BackSide, fog: false, color: 0x1e2c44 })
    );
    sky.rotation.y = 2.4;
    group.add(sky);

    // Load Poly Haven 4K stone PBR maps tinted into cold weathered Gothic cathedral slate
    const loadStone = (name: string) => {
      const key = 'church_' + name;
      const cached = this.templeMaps.get(key);
      if (cached) return cached;
      const map = new THREE.TextureLoader().load('/assets/temple/' + name + '.jpg');
      map.wrapS = map.wrapT = THREE.RepeatWrapping;
      map.repeat.set(6, 4);
      map.anisotropy = 8;
      if (name === 'diff') map.colorSpace = THREE.SRGBColorSpace;
      this.templeMaps.set(key, map);
      return map;
    };

    const stoneDiff = loadStone('diff');
    const stoneNorm = loadStone('nor_gl');
    const stoneArm = loadStone('arm');
    const woodTex = this.createAgedWoodTexture();

    const floorMat = new THREE.MeshStandardMaterial({
      map: stoneDiff,
      color: 0x4b515c,
      normalMap: stoneNorm,
      normalScale: new THREE.Vector2(0.9, 0.9),
      roughnessMap: stoneArm,
      aoMap: stoneArm,
      roughness: 0.78,
      metalness: 0.06,
    });

    const wallStoneMat = new THREE.MeshStandardMaterial({
      map: stoneDiff,
      color: 0x353b45,
      normalMap: stoneNorm,
      normalScale: new THREE.Vector2(0.85, 0.85),
      roughnessMap: stoneArm,
      roughness: 0.92,
      metalness: 0.04,
    });

    const woodMat = new THREE.MeshStandardMaterial({
      map: woodTex,
      color: 0x6b5242,
      roughness: 0.88,
      metalness: 0.05,
    });

    const rustyIronMat = new THREE.MeshStandardMaterial({
      color: 0x1a1716,
      metalness: 0.82,
      roughness: 0.56,
    });

    const waxMat = new THREE.MeshStandardMaterial({
      color: 0xd9cdb8,
      roughness: 0.65,
      metalness: 0.0,
    });

    // 1. Cracked Nave Stone Floor
    const floor = new THREE.Mesh(new THREE.BoxGeometry(26, 1, 18), floorMat);
    floor.position.set(0, -0.5, -2.5);
    floor.receiveShadow = true;
    group.add(floor);

    // Tattered dark-crimson ceremonial carpet runner leading to the desecrated altar
    const runnerMat = new THREE.MeshStandardMaterial({
      color: 0x3d090d,
      roughness: 0.96,
      metalness: 0.02,
    });
    const runner = new THREE.Mesh(new THREE.PlaneGeometry(3.2, 13.5), runnerMat);
    runner.rotation.x = -Math.PI / 2;
    runner.position.set(0, 0.012, -3.2);
    runner.receiveShadow = true;
    group.add(runner);

    // 2. Gothic Nave Colonade — Clustered Stone Pillars & Pointed Ribbed Archways
    const colPositions = [-10.5, -6.5, -2.8, 2.8, 6.5, 10.5];
    for (const cx of colPositions) {
      const isInner = Math.abs(cx) < 4;
      const zPos = isInner ? -7.2 : -5.4;
      const h = isInner ? 10.5 : 8.6;

      // Main shaft + bundled Gothic ribs
      const shaft = new THREE.Mesh(new THREE.CylinderGeometry(0.42, 0.5, h, 16), wallStoneMat);
      shaft.position.set(cx, h * 0.5, zPos);
      shaft.castShadow = true;
      shaft.receiveShadow = true;
      group.add(shaft);

      // Plinth & Gothic capital
      const plinth = new THREE.Mesh(new THREE.BoxGeometry(1.35, 0.65, 1.35), wallStoneMat);
      plinth.position.set(cx, 0.325, zPos);
      group.add(plinth);
      const cap = new THREE.Mesh(new THREE.CylinderGeometry(0.66, 0.44, 0.5, 12), wallStoneMat);
      cap.position.set(cx, h - 0.25, zPos);
      group.add(cap);
    }

    // Back Gothic Apse Wall with 3 Pointed Arches
    const centerArch = this.createGothicArchMesh(6.2, 11.2, 0.9, 4.4, 7.6, wallStoneMat);
    centerArch.position.set(0, 0, -9.8);
    group.add(centerArch);

    for (const side of [-1, 1]) {
      const sideArch = this.createGothicArchMesh(5.8, 10.4, 0.85, 3.6, 6.8, wallStoneMat);
      sideArch.position.set(side * 6.0, 0, -9.2);
      sideArch.rotation.y = -side * 0.16;
      group.add(sideArch);

      // Flanking cathedral side walls framing the horror interior
      const wingWall = this.createGothicArchMesh(8.0, 10.2, 0.9, 4.2, 6.6, wallStoneMat);
      wingWall.position.set(side * 11.8, 0, -4.6);
      wingWall.rotation.y = side * (Math.PI / 2 - 0.22);
      group.add(wingWall);
    }

    // Vaulted Overhead Timber Roof Beams (half-collapsed Gothic ceiling)
    for (const bz of [-3.5, -6.5, -9.0]) {
      const beam = new THREE.Mesh(new THREE.BoxGeometry(22, 0.45, 0.55), woodMat);
      beam.position.set(0, 9.2, bz);
      beam.rotation.z = bz === -6.5 ? 0.045 : 0; // Slightly sagging broken beam
      group.add(beam);
    }

    // 3. Shattered Gothic Stained-Glass Lancet Windows + Circular Rose Window
    const lancetTex = this.createStainedGlassTexture(false);
    const roseTex = this.createStainedGlassTexture(true);

    const lancetMat = new THREE.MeshStandardMaterial({
      map: lancetTex,
      emissive: 0x6ea4e8,
      emissiveMap: lancetTex,
      emissiveIntensity: 1.45,
      roughness: 0.25,
      metalness: 0.1,
    });
    const roseMat = new THREE.MeshStandardMaterial({
      map: roseTex,
      emissive: 0x7cb0f2,
      emissiveMap: roseTex,
      emissiveIntensity: 1.65,
      roughness: 0.22,
      metalness: 0.1,
    });

    // Central high Rose Window above the altar
    const roseWin = new THREE.Mesh(new THREE.CircleGeometry(2.15, 28), roseMat);
    roseWin.position.set(0, 8.2, -10.35);
    group.add(roseWin);

    // Tall Lancet windows behind the center & side arches
    for (const wx of [-5.9, 0, 5.9]) {
      const win = new THREE.Mesh(new THREE.PlaneGeometry(wx === 0 ? 4.2 : 3.4, 6.6), lancetMat);
      win.position.set(wx, 3.6, wx === 0 ? -10.35 : -9.8);
      if (wx !== 0) win.rotation.y = -Math.sign(wx) * 0.16;
      group.add(win);
    }

    // 4. Volumetric Moonlight God-Ray Shafts pouring diagonally from the shattered windows
    const godRayMat = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      side: THREE.DoubleSide,
      uniforms: {
        uTime: { value: 0 },
      },
      vertexShader: /* glsl */ `
        varying vec2 vUv;
        void main() {
          vUv = uv;
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }
      `,
      fragmentShader: /* glsl */ `
        uniform float uTime;
        varying vec2 vUv;
        void main() {
          float edgeX = 1.0 - smoothstep(0.0, 0.5, abs(vUv.x - 0.5));
          float fadeY = smoothstep(0.0, 0.35, vUv.y) * (1.0 - smoothstep(0.65, 1.0, vUv.y));
          float shimmer = 0.85 + 0.15 * sin(vUv.x * 16.0 + uTime * 0.6);
          float alpha = edgeX * edgeX * fadeY * shimmer * 0.14;
          gl_FragColor = vec4(vec3(0.55, 0.76, 1.0), alpha);
        }
      `,
    });
    this.shaderMaterials.push(godRayMat);

    for (const rx of [-4.6, 0, 4.6]) {
      const ray = new THREE.Mesh(new THREE.PlaneGeometry(3.2, 11.5), godRayMat);
      ray.position.set(rx, 4.1, -5.8);
      ray.rotation.x = 0.56;
      ray.rotation.z = rx * -0.04;
      group.add(ray);
    }

    // 5. Desecrated Stone Altar, Crooked Iron Cross & Wind-Blown Tattered Altar Cloth
    for (let i = 0; i < 3; i++) {
      const step = new THREE.Mesh(new THREE.BoxGeometry(5.8 - i * 0.5, 0.2, 3.2 - i * 0.35), wallStoneMat);
      step.position.set(0, 0.1 + i * 0.2, -7.8 - i * 0.22);
      step.receiveShadow = true;
      group.add(step);
    }

    const altar = new THREE.Mesh(new THREE.BoxGeometry(3.1, 1.15, 1.25), wallStoneMat);
    altar.position.set(0, 1.15, -8.3);
    altar.castShadow = true;
    altar.receiveShadow = true;
    group.add(altar);

    // Tattered wind-swaying crimson-black altar cloth
    const altarClothMat = new THREE.ShaderMaterial({
      uniforms: { uTime: { value: 0 } },
      side: THREE.DoubleSide,
      vertexShader: /* glsl */ `
        uniform float uTime;
        varying vec2 vUv;
        void main() {
          vUv = uv;
          vec3 p = position;
          float sway = sin(uv.x * 8.0 + uTime * 1.9) * 0.08 * (1.0 - uv.y);
          p.z += sway;
          gl_Position = projectionMatrix * modelViewMatrix * vec4(p, 1.0);
        }
      `,
      fragmentShader: /* glsl */ `
        varying vec2 vUv;
        void main() {
          // Ragged torn bottom edge
          float tear = 0.16 + 0.12 * sin(vUv.x * 29.0) * sin(vUv.x * 11.0);
          if (vUv.y < tear) discard;
          float border = step(0.08, vUv.x) * step(vUv.x, 0.92);
          vec3 base = mix(vec3(0.32, 0.2, 0.06), vec3(0.16, 0.02, 0.03), border);
          gl_FragColor = vec4(base * (0.75 + 0.25 * vUv.y), 1.0);
        }
      `,
    });
    this.shaderMaterials.push(altarClothMat);
    const altarCloth = new THREE.Mesh(new THREE.PlaneGeometry(2.6, 1.12, 12, 12), altarClothMat);
    altarCloth.position.set(0, 1.14, -7.65);
    group.add(altarCloth);

    // Towering crooked wrought-iron Gothic Cross behind the altar
    const crossGroup = new THREE.Group();
    const vBar = new THREE.Mesh(new THREE.BoxGeometry(0.22, 4.1, 0.22), rustyIronMat);
    vBar.position.y = 2.05;
    const hBar = new THREE.Mesh(new THREE.BoxGeometry(2.1, 0.22, 0.22), rustyIronMat);
    hBar.position.y = 3.05;
    crossGroup.add(vBar, hBar);
    crossGroup.position.set(0, 1.65, -8.85);
    crossGroup.rotation.z = 0.075; // Eerily tilted / desecrated
    group.add(crossGroup);

    // 6. Broken & Overturned Wooden Pews flanking the aisle
    const buildPew = (x: number, z: number, rotY: number, overturned = false) => {
      const pew = new THREE.Group();
      const seat = new THREE.Mesh(new THREE.BoxGeometry(2.9, 0.1, 0.55), woodMat);
      seat.position.y = 0.48;
      const back = new THREE.Mesh(new THREE.BoxGeometry(2.9, 0.62, 0.1), woodMat);
      back.position.set(0, 0.82, -0.24);
      back.rotation.x = -0.1;
      const legL = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.95, 0.58), woodMat);
      legL.position.set(-1.38, 0.475, 0);
      const legR = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.95, 0.58), woodMat);
      legR.position.set(1.38, 0.475, 0);
      pew.add(seat, back, legL, legR);
      pew.traverse((c) => {
        if ((c as THREE.Mesh).isMesh) {
          c.castShadow = true;
          c.receiveShadow = true;
        }
      });
      pew.position.set(x, overturned ? 0.34 : 0, z);
      pew.rotation.y = rotY;
      if (overturned) {
        pew.rotation.x = 1.25;
        pew.rotation.z = 0.18;
      }
      group.add(pew);
    };

    buildPew(-4.4, -3.9, 0.08, false);
    buildPew(-4.8, -5.6, -0.14, true); // Overturned broken pew!
    buildPew(4.4, -3.9, -0.06, false);
    buildPew(4.7, -5.7, 0.12, false);

    // Scattered fallen stone rubble & debris along the back edges
    const rubbleCoords = [
      [-6.2, -3.2, 0.38], [-3.4, -4.7, 0.25], [2.9, -4.6, 0.3],
      [6.1, -3.5, 0.42], [-1.8, -6.2, 0.26], [4.2, -6.5, 0.34],
    ];
    for (const [rx, rz, rs] of rubbleCoords) {
      const rock = new THREE.Mesh(new THREE.DodecahedronGeometry(rs, 0), wallStoneMat);
      rock.position.set(rx, rs * 0.45, rz);
      rock.rotation.set(rx, rz, rx * 0.7);
      rock.scale.set(1.3, 0.65, 1.0);
      rock.castShadow = true;
      rock.receiveShadow = true;
      group.add(rock);
    }

    // 7. Flickering Wrought-Iron Candelabras & Animated Candle Flames (GLSL)
    const candleFlameMat = new THREE.ShaderMaterial({
      uniforms: { uTime: { value: 0 } },
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
      vertexShader: /* glsl */ `
        varying vec2 vUv;
        void main() {
          vUv = uv;
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }
      `,
      fragmentShader: /* glsl */ `
        uniform float uTime;
        varying vec2 vUv;
        void main() {
          vec2 p = vUv - vec2(0.5, 0.18);
          p.x += sin(uTime * 11.0 + vUv.y * 8.0) * 0.06 * vUv.y;
          float d = length(vec2(p.x * 2.6, p.y * 1.15));
          float alpha = smoothstep(0.46, 0.06, d) * smoothstep(0.0, 0.15, vUv.y);
          vec3 col = mix(vec3(1.0, 0.28, 0.02), vec3(2.8, 1.85, 0.65), smoothstep(0.35, 0.0, d));
          gl_FragColor = vec4(col, alpha);
        }
      `,
    });
    this.shaderMaterials.push(candleFlameMat);

    const addCandle = (parent: THREE.Object3D, x: number, y: number, z: number, h: number) => {
      const wax = new THREE.Mesh(new THREE.CylinderGeometry(0.042, 0.048, h, 8), waxMat);
      wax.position.set(x, y + h * 0.5, z);
      parent.add(wax);
      const flame = new THREE.Mesh(new THREE.PlaneGeometry(0.18, 0.28), candleFlameMat);
      flame.position.set(x, y + h + 0.11, z);
      parent.add(flame);
    };

    for (const cx of [-6.9, -2.6, 2.6, 6.9]) {
      const zPos = Math.abs(cx) < 4 ? -6.9 : -3.6;
      const stand = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.14, 1.55, 8), rustyIronMat);
      stand.position.set(cx, 0.775, zPos);
      stand.castShadow = true;
      group.add(stand);

      const crossbar = new THREE.Mesh(new THREE.BoxGeometry(0.65, 0.06, 0.06), rustyIronMat);
      crossbar.position.set(cx, 1.55, zPos);
      group.add(crossbar);

      addCandle(group, cx - 0.26, 1.58, zPos, 0.26);
      addCandle(group, cx, 1.58, zPos, 0.34);
      addCandle(group, cx + 0.26, 1.58, zPos, 0.24);

      const light = new THREE.PointLight(0xff8c32, 3.8, 10.5);
      light.position.set(cx, 2.05, zPos + 0.2);
      group.add(light);
      this.flickerLights.push({ light, base: 3.8, phase: cx * 2.1 });
    }

    // 8. Swaying Hanging Rusty Iron Chandelier & Ceiling Chains
    const chandelier = new THREE.Group();
    chandelier.position.set(0, 9.2, -3.5);
    const chainRod = new THREE.Mesh(new THREE.CylinderGeometry(0.035, 0.035, 3.8, 6), rustyIronMat);
    chainRod.position.y = -1.9;
    chandelier.add(chainRod);

    const ring = new THREE.Mesh(new THREE.TorusGeometry(1.25, 0.06, 8, 24), rustyIronMat);
    ring.rotation.x = Math.PI / 2;
    ring.position.y = -3.8;
    chandelier.add(ring);

    for (let i = 0; i < 6; i++) {
      const ang = (i / 6) * Math.PI * 2;
      addCandle(chandelier, Math.cos(ang) * 1.22, -3.76, Math.sin(ang) * 1.22, 0.24);
    }
    const chandLight = new THREE.PointLight(0xff9b42, 4.2, 13);
    chandLight.position.set(0, -3.5, 0);
    chandelier.add(chandLight);
    this.flickerLights.push({ light: chandLight, base: 4.2, phase: 4.7 });

    group.add(chandelier);
    this.swayingObjects.push({ obj: chandelier, amp: 0.055, speed: 0.72, phase: 0 });

    // Hanging side chains swaying gently in the draft
    for (const side of [-1, 1]) {
      const chain = new THREE.Mesh(new THREE.CylinderGeometry(0.025, 0.025, 4.6, 6), rustyIronMat);
      chain.geometry.translate(0, -2.3, 0);
      chain.position.set(side * 5.2, 9.2, -3.6);
      group.add(chain);
      this.swayingObjects.push({ obj: chain, amp: 0.09, speed: 0.95, phase: side * 1.4 });
    }

    // 9. Distant Thunderstorm Lightning Flash Light (animated in update())
    const lightning = new THREE.DirectionalLight(0xbcd8ff, 0);
    lightning.position.set(0, 9, -12);
    group.add(lightning);
    this.lightningLight = lightning;
    this.nextLightningTime = 4.0;

    // 10. Creeping Cold Crypt Ground Mist & Drifting Ash/Dust Motes
    this.addMistPlane(group, 0x3b495c, 0.36);
    this.addAmbientParticles(
      group,
      190,
      0x94a3b8,
      0.09,
      { x: 13, yMin: 0.15, yMax: 8.5, zMin: -7, zMax: 4 },
      -0.32,
      true
    );
  }

  private buildHellsKingdom(group: THREE.Group): void {
    // Obsidian fighting bridge
    const pbr = this.assets.getProceduralPBR('hell_floor', 'lava_rock', '#1c1211', '#ff3b00', 6, 3);
    const bridge = new THREE.Mesh(
      new THREE.BoxGeometry(21, 1.2, 10),
      new THREE.MeshStandardMaterial({
        map: pbr.map,
        bumpMap: pbr.bumpMap,
        bumpScale: 0.055,
        roughnessMap: pbr.roughnessMap,
        roughness: 0.8,
        metalness: 0.2,
      })
    );
    bridge.position.set(0, -0.6, 0);
    bridge.receiveShadow = true;
    group.add(bridge);

    // Molten Lava Lake below & behind bridge (custom GLSL shader)
    const lavaMat = createLavaMaterial();
    this.shaderMaterials.push(lavaMat);
    const lava = new THREE.Mesh(new THREE.PlaneGeometry(95, 95), lavaMat);
    lava.rotation.x = -Math.PI / 2;
    lava.position.set(0, -1.35, -14);
    group.add(lava);

    // Jagged volcanic obsidian spires & monoliths
    const rockMat = new THREE.MeshStandardMaterial({
      color: 0x170e0d,
      roughness: 0.9,
      metalness: 0.15,
    });
    const spireData = [
      [-11, 8, -9, 1.8],
      [-6.5, 11, -13, 2.2],
      [0, 14, -18, 3.0],
      [6.5, 10, -12, 2.0],
      [11, 9, -8, 1.9],
    ];
    for (const [x, h, z, r] of spireData) {
      const spire = new THREE.Mesh(new THREE.ConeGeometry(r, h, 6), rockMat);
      spire.position.set(x, h * 0.5 - 1.5, z);
      spire.rotation.y = x;
      group.add(spire);
    }

    // Lava underglow point lights
    for (const lx of [-6, 0, 6]) {
      const pt = new THREE.PointLight(0xff3d00, 7.5, 16);
      pt.position.set(lx, 1.4, -5.2);
      group.add(pt);
      this.flickerLights.push({ light: pt, base: 7.5, phase: lx });
    }

    this.addMistPlane(group, 0x5c1408, 0.28);
    // Rising fiery embers
    this.addAmbientParticles(group, 200, 0xff6b1a, 0.11, { x: 15, yMin: -0.5, yMax: 9, zMin: -8, zMax: 4 }, 1.35, true);
  }

  private buildCyberCity(group: THREE.Group): void {
    // Rain-slicked wet rooftop deck
    const pbr = this.assets.getProceduralPBR('cyber_floor', 'cyber_deck', '#141724', '#d946ef', 7, 4);
    const floor = new THREE.Mesh(
      new THREE.BoxGeometry(22, 1, 13),
      new THREE.MeshStandardMaterial({
        map: pbr.map,
        bumpMap: pbr.bumpMap,
        bumpScale: 0.03,
        roughnessMap: pbr.roughnessMap,
        roughness: 0.28, // Glossy wet rooftop reflections
        metalness: 0.68,
      })
    );
    floor.position.set(0, -0.5, 0);
    floor.receiveShadow = true;
    group.add(floor);

    // Neon railing posts along back edge
    const railMat = new THREE.MeshStandardMaterial({ color: 0x1e293b, metalness: 0.85, roughness: 0.3 });
    const cyanNeon = new THREE.MeshBasicMaterial({ color: 0x22d3ee });
    const magentaNeon = new THREE.MeshBasicMaterial({ color: 0xe879f9 });

    const topBar = new THREE.Mesh(new THREE.BoxGeometry(20, 0.08, 0.08), cyanNeon);
    topBar.position.set(0, 1.15, -5.5);
    group.add(topBar);

    for (let x = -9; x <= 9; x += 3) {
      const post = new THREE.Mesh(new THREE.BoxGeometry(0.14, 1.2, 0.14), railMat);
      post.position.set(x, 0.6, -5.5);
      group.add(post);
    }

    // Background Cyberpunk Skyscrapers with glowing neon sign strips
    const bldgMat = new THREE.MeshStandardMaterial({ color: 0x0b0d17, roughness: 0.5, metalness: 0.6 });
    const buildings = [
      [-18, 22, -20, 5, 5],
      [-11, 28, -24, 6, 6],
      [-3, 34, -28, 7, 7],
      [6, 26, -22, 6, 6],
      [14, 30, -25, 6, 6],
      [21, 20, -19, 5, 5],
    ];
    for (let i = 0; i < buildings.length; i++) {
      const [x, h, z, w, d] = buildings[i];
      const b = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), bldgMat);
      b.position.set(x, h * 0.5 - 8, z);
      group.add(b);

      const sign = new THREE.Mesh(
        new THREE.PlaneGeometry(w * 0.65, h * 0.35),
        i % 2 === 0 ? magentaNeon : cyanNeon
      );
      sign.position.set(x, h * 0.35 - 4, z + d * 0.51);
      group.add(sign);
    }

    // Neon rim lights
    const pt1 = new THREE.PointLight(0xe879f9, 5.5, 16);
    pt1.position.set(-6, 3.2, -3.5);
    group.add(pt1);
    const pt2 = new THREE.PointLight(0x22d3ee, 5.5, 16);
    pt2.position.set(6, 3.2, -3.5);
    group.add(pt2);

    // Animated aerial traffic lanes
    for (let i = 0; i < 14; i++) {
      const dir = i % 2 === 0 ? 1 : -1;
      const car = new THREE.Mesh(
        new THREE.BoxGeometry(1.1, 0.18, 0.3),
        dir === 1 ? cyanNeon : magentaNeon
      );
      car.position.set((Math.random() - 0.5) * 44, 2 + Math.random() * 10, -11 - Math.random() * 10);
      group.add(car);
      this.traffic.push({ mesh: car, speed: dir * (7 + Math.random() * 8), limitX: 28 });
    }

    // Midnight downpour rain
    this.addAmbientParticles(group, 320, 0x93c5fd, 0.08, { x: 14, yMin: 0, yMax: 11, zMin: -6, zMax: 5 }, -11.5, false);
  }

  private buildFrozenRealm(group: THREE.Group): void {
    const pbr = this.assets.getProceduralPBR('frozen_floor', 'ice', '#2a3e54', '#7dd3fc', 6, 4);
    const floor = new THREE.Mesh(
      new THREE.BoxGeometry(24, 1, 14),
      new THREE.MeshStandardMaterial({
        map: pbr.map,
        bumpMap: pbr.bumpMap,
        bumpScale: 0.04,
        roughnessMap: pbr.roughnessMap,
        roughness: 0.32,
        metalness: 0.25,
      })
    );
    floor.position.set(0, -0.5, 0);
    floor.receiveShadow = true;
    group.add(floor);

    // Crystalline translucent ice spires
    const iceMat = new THREE.MeshStandardMaterial({
      color: 0x7dd3fc,
      emissive: 0x0c4a6e,
      emissiveIntensity: 0.45,
      roughness: 0.14,
      metalness: 0.3,
    });
    const crystals = [
      [-9, 5.2, -6, 0.2],
      [-5.5, 3.6, -5.2, -0.15],
      [5.5, 4.1, -5.4, 0.18],
      [9.2, 5.8, -6.2, -0.22],
      [0, 6.4, -9.5, 0.05],
    ];
    for (const [x, h, z, tilt] of crystals) {
      const shard = new THREE.Mesh(new THREE.ConeGeometry(1.05, h, 5), iceMat);
      shard.position.set(x, h * 0.45, z);
      shard.rotation.z = tilt;
      shard.castShadow = true;
      group.add(shard);
    }

    // Alpine snow-capped mountain range ring
    const mtnMat = new THREE.MeshStandardMaterial({ color: 0x1e3044, roughness: 0.92, metalness: 0.05 });
    for (let i = -3; i <= 3; i++) {
      const mtn = new THREE.Mesh(new THREE.ConeGeometry(9 + Math.abs(i) * 1.5, 16 + (3 - Math.abs(i)) * 3, 5), mtnMat);
      mtn.position.set(i * 9.5, 6, -26 - Math.abs(i) * 2);
      group.add(mtn);
    }

    const frostLight = new THREE.PointLight(0x38bdf8, 4.5, 18);
    frostLight.position.set(0, 4.5, -5);
    group.add(frostLight);

    this.addMistPlane(group, 0x93c5fd, 0.25);
    // Falling snow
    this.addAmbientParticles(group, 280, 0xe0f2fe, 0.1, { x: 16, yMin: 0, yMax: 10, zMin: -7, zMax: 5 }, -1.65, true);
  }

  private addMistPlane(group: THREE.Group, color: number, opacity: number): void {
    const mat = createGroundMistMaterial(color, opacity);
    this.shaderMaterials.push(mat);
    const mist = new THREE.Mesh(new THREE.PlaneGeometry(34, 18), mat);
    mist.rotation.x = -Math.PI / 2;
    mist.position.set(0, 0.18, -1.5);
    group.add(mist);
  }

  private addAmbientParticles(
    group: THREE.Group,
    count: number,
    colorHex: number,
    size: number,
    bounds: { x: number; yMin: number; yMax: number; zMin: number; zMax: number },
    speedY: number,
    drift: boolean
  ): void {
    const positions = new Float32Array(count * 3);
    const velocities = new Float32Array(count * 3);

    for (let i = 0; i < count; i++) {
      positions[i * 3] = (Math.random() - 0.5) * bounds.x * 2;
      positions[i * 3 + 1] = bounds.yMin + Math.random() * (bounds.yMax - bounds.yMin);
      positions[i * 3 + 2] = bounds.zMin + Math.random() * (bounds.zMax - bounds.zMin);

      velocities[i * 3] = drift ? (Math.random() - 0.5) * 0.9 : 0;
      velocities[i * 3 + 1] = speedY * (0.75 + Math.random() * 0.5);
      velocities[i * 3 + 2] = drift ? (Math.random() - 0.5) * 0.4 : 0;
    }

    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    const mat = new THREE.PointsMaterial({
      color: colorHex,
      size,
      transparent: true,
      opacity: 0.78,
      depthWrite: false,
    });
    mat.onBeforeCompile = (shader) => {
      shader.fragmentShader = shader.fragmentShader.replace('#include <alphatest_fragment>', `
        diffuseColor.a *= 1.0 - smoothstep(0.08, 0.5, length(gl_PointCoord - 0.5));
        #include <alphatest_fragment>
      `);
    };
    const points = new THREE.Points(geo, mat);
    group.add(points);
    this.ambientParticles = { points, velocities, bounds, drift };
  }

  public update(dt: number, elapsed: number): void {
    for (const mat of this.shaderMaterials) {
      if (mat.uniforms.uTime) mat.uniforms.uTime.value = elapsed;
    }

    for (const fl of this.flickerLights) {
      fl.light.intensity = fl.base * (0.86 + Math.sin(elapsed * 9.5 + fl.phase) * 0.1 + Math.sin(elapsed * 23 + fl.phase) * 0.05);
    }

    for (const sw of this.swayingObjects) {
      sw.obj.rotation.z = Math.sin(elapsed * sw.speed + sw.phase) * sw.amp;
      sw.obj.rotation.x = Math.cos(elapsed * sw.speed * 0.7 + sw.phase) * sw.amp * 0.45;
    }

    // Occasional eerie thunderstorm double-flash lightning in Abandoned Church
    if (this.lightningLight) {
      if (elapsed >= this.nextLightningTime) {
        const dtFlash = elapsed - this.nextLightningTime;
        if (dtFlash < 0.09) {
          this.lightningLight.intensity = 6.5;
        } else if (dtFlash < 0.17) {
          this.lightningLight.intensity = 0.6;
        } else if (dtFlash < 0.29) {
          this.lightningLight.intensity = 9.0 * (1 - (dtFlash - 0.17) / 0.12);
        } else {
          this.lightningLight.intensity = 0;
          this.nextLightningTime = elapsed + 6.5 + Math.random() * 6.5;
        }
      }
    }

    for (const v of this.traffic) {
      v.mesh.position.x += v.speed * dt;
      if (v.speed > 0 && v.mesh.position.x > v.limitX) v.mesh.position.x = -v.limitX;
      else if (v.speed < 0 && v.mesh.position.x < -v.limitX) v.mesh.position.x = v.limitX;
    }

    if (this.ambientParticles) {
      const { points, velocities, bounds, drift } = this.ambientParticles;
      const posAttr = points.geometry.getAttribute('position') as THREE.BufferAttribute;
      const arr = posAttr.array as Float32Array;
      const count = arr.length / 3;

      for (let i = 0; i < count; i++) {
        const idx = i * 3;
        arr[idx] += (velocities[idx] + (drift ? Math.sin(elapsed * 1.4 + i) * 0.35 : 0)) * dt;
        arr[idx + 1] += velocities[idx + 1] * dt;
        arr[idx + 2] += velocities[idx + 2] * dt;

        if (velocities[idx + 1] < 0 && arr[idx + 1] < bounds.yMin) {
          arr[idx + 1] = bounds.yMax;
          arr[idx] = (Math.random() - 0.5) * bounds.x * 2;
        } else if (velocities[idx + 1] > 0 && arr[idx + 1] > bounds.yMax) {
          arr[idx + 1] = bounds.yMin;
          arr[idx] = (Math.random() - 0.5) * bounds.x * 2;
        }
      }
      posAttr.needsUpdate = true;
    }
  }

  public getCurrentArenaId(): ArenaId | null {
    return this.currentArenaId;
  }

  public unload(): void {
    if (this.arenaGroup) {
      this.scene.remove(this.arenaGroup);
      this.assets.disposeObject(this.arenaGroup);
      this.arenaGroup = null;
    }
    this.shaderMaterials = [];
    this.flickerLights = [];
    this.swayingObjects = [];
    this.lightningLight = null;
    this.ambientParticles = null;
    this.traffic = [];
    this.mainDirLight = null;
    for (const map of this.templeMaps.values()) map.dispose();
    this.templeMaps.clear();
  }
}
