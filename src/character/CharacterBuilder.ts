import * as THREE from 'three';
import { FighterConfig } from '../config/types';
import { AssetManager } from '../engine/AssetManager';
import { BoneRigMap, buildFightingAnimationClips, extractBoneRigMap } from './ProceduralAnimations';
import { AnimationStateMachine } from './AnimationStateMachine';

export interface BuiltCharacter {
  root: THREE.Group;
  modelRoot: THREE.Object3D;
  rig: BoneRigMap;
  animSM: AnimationStateMachine;
  contactShadow: THREE.Mesh;
  auraLight: THREE.PointLight;
}

/**
 * Builds each original SHADOW REIGN fighter from a real rigged humanoid GLB skeleton:
 * - Applies custom procedural PBR armor/clothing materials & bump/roughness maps
 * - Applies character-specific anatomical proportions via bone/root scaling
 * - Attaches sculpted 3D armor pieces (helms, visors, pauldrons, gauntlets, elemental crests) directly to real skeleton bones
 * - Adds a ground contact shadow blob beneath the fighter
 */
export class CharacterBuilder {
  constructor(private assets: AssetManager) {}

  public async build(config: FighterConfig): Promise<BuiltCharacter> {
    const loaded = await this.assets.loadFighterModel(config.modelPath, config.fallbackModelPath);
    const model = loaded.scene;

    // Normalize orientation: soldier.glb faces -Z by default, whereas xbot/michelle face +Z
    const isSoldier = config.fallbackModelPath.includes('soldier');
    if (isSoldier) {
      model.rotation.y = Math.PI;
    }

    // Apply uniform character scale
    model.scale.setScalar(config.scale);
    model.updateMatrixWorld(true);

    // Measure bounding box to ensure feet rest precisely on y = 0
    const bbox = new THREE.Box3().setFromObject(model);
    const modelHeight = Math.max(0.5, bbox.max.y - bbox.min.y);
    const targetHeight = 1.82 * config.bodyBuild.heightScale;
    const heightFix = targetHeight / modelHeight;
    model.scale.multiplyScalar(heightFix);
    model.updateMatrixWorld(true);

    const bbox2 = new THREE.Box3().setFromObject(model);
    model.position.y -= bbox2.min.y;

    // Extract canonical Mixamo humanoid bones
    const rig = extractBoneRigMap(model);

    // Apply fighter-specific PBR armor & material styling to SkinnedMeshes
    const armorPBR = this.assets.getProceduralPBR(
      `fighter_${config.id}`,
      'armor_metal',
      '#' + config.colors.primary.toString(16).padStart(6, '0'),
      '#' + config.colors.accent.toString(16).padStart(6, '0'),
      3,
      3
    );

    let meshIdx = 0;
    model.traverse((obj) => {
      if ((obj as THREE.Mesh).isMesh) {
        const mesh = obj as THREE.Mesh;
        mesh.castShadow = true;
        mesh.receiveShadow = true;
        mesh.frustumCulled = false;

        const isVisorOrAccent =
          /visor|eye|joint|surface|mesh\.001/i.test(mesh.name) || meshIdx === 1;
        meshIdx++;

        if (isVisorOrAccent) {
          mesh.material = new THREE.MeshStandardMaterial({
            color: config.colors.secondary,
            emissive: config.colors.emissive,
            emissiveIntensity: config.id === 'titan' ? 0.5 : 0.85,
            metalness: 0.85,
            roughness: 0.22,
          });
        } else {
          mesh.material = new THREE.MeshStandardMaterial({
            color: config.colors.primary,
            map: armorPBR.map,
            bumpMap: armorPBR.bumpMap,
            bumpScale: 0.025,
            roughnessMap: armorPBR.roughnessMap,
            metalness: config.id === 'titan' ? 0.55 : config.id === 'nyx' ? 0.45 : 0.78,
            roughness: config.id === 'titan' ? 0.62 : 0.34,
          });
        }
      }
    });

    // Attach bone-parented sculpted armor & silhouette-defining gear
    this.attachFighterGear(config, rig);

    // Build all 29 skeletal fighting animations targeting this fighter's real bones
    const clips = buildFightingAnimationClips(rig);
    const animSM = new AnimationStateMachine(model, clips);

    // Root container
    const root = new THREE.Group();
    root.name = `fighter_${config.id}`;
    root.add(model);

    // Ground contact shadow beneath feet (follows fighter X, stays on y = 0.01)
    const shadowCanvas = document.createElement('canvas');
    shadowCanvas.width = 128;
    shadowCanvas.height = 128;
    const sCtx = shadowCanvas.getContext('2d')!;
    const grad = sCtx.createRadialGradient(64, 64, 6, 64, 64, 60);
    grad.addColorStop(0, 'rgba(0,0,0,0.72)');
    grad.addColorStop(0.55, 'rgba(0,0,0,0.34)');
    grad.addColorStop(1, 'rgba(0,0,0,0)');
    sCtx.fillStyle = grad;
    sCtx.fillRect(0, 0, 128, 128);
    const shadowTex = new THREE.CanvasTexture(shadowCanvas);

    const contactShadow = new THREE.Mesh(
      new THREE.PlaneGeometry(1.45 * config.bodyBuild.shoulderWidth, 1.45),
      new THREE.MeshBasicMaterial({
        map: shadowTex,
        transparent: true,
        depthWrite: false,
      })
    );
    contactShadow.rotation.x = -Math.PI / 2;
    contactShadow.position.y = 0.015;
    root.add(contactShadow);

    // Subtle elemental rim/aura point light on fighter
    const auraLight = new THREE.PointLight(config.colors.emissive, 0.85, 3.6);
    auraLight.position.set(0, 1.25, 0.4);
    root.add(auraLight);

    return {
      root,
      modelRoot: model,
      rig,
      animSM,
      contactShadow,
      auraLight,
    };
  }

  /**
   * Attaches sculpted 3D armor pieces (pauldrons, helmets/crowns, gauntlets, elemental cores)
   * directly to the humanoid skeleton bones so they move naturally with every animation.
   */
  private attachFighterGear(config: FighterConfig, rig: BoneRigMap): void {
    // Detect bone-space unit scale (Mixamo GLBs often have bone space in cm ~100x)
    const unitScale = rig.hipsRestPos.y > 10 ? 100 : 1;

    const armorMat = new THREE.MeshStandardMaterial({
      color: config.colors.secondary,
      metalness: config.id === 'titan' ? 0.5 : 0.86,
      roughness: config.id === 'titan' ? 0.58 : 0.26,
    });

    const glowMat = new THREE.MeshStandardMaterial({
      color: config.colors.accent,
      emissive: config.colors.emissive,
      emissiveIntensity: 1.5,
      metalness: 0.4,
      roughness: 0.2,
    });

    const addScaled = (bone: THREE.Bone | undefined, mesh: THREE.Object3D, px: number, py: number, pz: number) => {
      if (!bone) return;
      mesh.position.set(px * unitScale, py * unitScale, pz * unitScale);
      mesh.scale.multiplyScalar(unitScale);
      mesh.traverse((c) => {
        if ((c as THREE.Mesh).isMesh) {
          c.castShadow = true;
        }
      });
      bone.add(mesh);
    };

    // Sculpted Armored Pauldrons (Shoulders)
    const pauldronGeo =
      config.id === 'titan'
        ? new THREE.DodecahedronGeometry(0.16, 0)
        : new THREE.SphereGeometry(0.115, 12, 8, 0, Math.PI * 2, 0, Math.PI * 0.65);

    const leftPauldron = new THREE.Mesh(pauldronGeo, armorMat);
    leftPauldron.rotation.z = 0.4;
    addScaled(rig.bones.leftArm, leftPauldron, 0.0, 0.03, 0.0);

    const rightPauldron = new THREE.Mesh(pauldronGeo, armorMat);
    rightPauldron.rotation.z = -0.4;
    addScaled(rig.bones.rightArm, rightPauldron, 0.0, 0.03, 0.0);

    // Elemental Forearm Gauntlets / Bracers
    const gauntletGeo = new THREE.CylinderGeometry(0.055, 0.068, 0.22, 8);
    const leftGauntlet = new THREE.Mesh(gauntletGeo, armorMat);
    const rightGauntlet = new THREE.Mesh(gauntletGeo, armorMat);

    // Glowing elemental knuckle/forearm trim
    const trimGeo = new THREE.TorusGeometry(0.062, 0.012, 8, 16);
    const trimL = new THREE.Mesh(trimGeo, glowMat);
    trimL.rotation.x = Math.PI / 2;
    trimL.position.y = 0.08;
    leftGauntlet.add(trimL);

    const trimR = new THREE.Mesh(trimGeo, glowMat);
    trimR.rotation.x = Math.PI / 2;
    trimR.position.y = 0.08;
    rightGauntlet.add(trimR);

    addScaled(rig.bones.leftForeArm, leftGauntlet, 0, 0.14, 0);
    addScaled(rig.bones.rightForeArm, rightGauntlet, 0, 0.14, 0);

    // Chest Emblem / Armor Core
    const chestCore = new THREE.Mesh(new THREE.OctahedronGeometry(0.075, 0), glowMat);
    chestCore.scale.set(1.1, 1.3, 0.45);
    addScaled(rig.bones.spine2, chestCore, 0, 0.1, 0.13);

    // Character-specific headgear / silhouette signature
    if (config.id === 'frost') {
      // Ice Assassin Facemask & Crystalline Visor Crest
      const mask = new THREE.Mesh(new THREE.ConeGeometry(0.09, 0.14, 6), armorMat);
      mask.rotation.x = Math.PI / 2;
      addScaled(rig.bones.head, mask, 0, 0.03, 0.09);

      const iceBlade = new THREE.Mesh(new THREE.OctahedronGeometry(0.06, 0), glowMat);
      iceBlade.scale.set(0.4, 2.2, 0.4);
      addScaled(rig.bones.rightForeArm, iceBlade, 0, 0.24, 0.05);
    } else if (config.id === 'inferno') {
      // War-Helm Horns & Magma Crest
      const hornGeo = new THREE.ConeGeometry(0.032, 0.22, 6);
      const hornL = new THREE.Mesh(hornGeo, glowMat);
      hornL.rotation.set(0.3, 0, 0.65);
      addScaled(rig.bones.head, hornL, -0.09, 0.17, 0.02);

      const hornR = new THREE.Mesh(hornGeo, glowMat);
      hornR.rotation.set(0.3, 0, -0.65);
      addScaled(rig.bones.head, hornR, 0.09, 0.17, 0.02);
    } else if (config.id === 'nyx') {
      // Shadow Queen Tiara / Diadem & Twin Void Blades
      const crown = new THREE.Mesh(new THREE.TorusGeometry(0.095, 0.014, 8, 16, Math.PI * 1.4), glowMat);
      crown.rotation.set(Math.PI / 2 - 0.25, 0, -0.6);
      addScaled(rig.bones.head, crown, 0, 0.14, 0.02);

      const spire = new THREE.Mesh(new THREE.ConeGeometry(0.028, 0.15, 4), glowMat);
      addScaled(rig.bones.head, spire, 0, 0.2, 0.08);
    } else if (config.id === 'titan') {
      // Heavy Basalt Collar & Monolith Back-Plate
      const collar = new THREE.Mesh(new THREE.TorusGeometry(0.16, 0.045, 6, 10), armorMat);
      collar.rotation.x = Math.PI / 2;
      addScaled(rig.bones.spine2, collar, 0, 0.18, 0);

      const crest = new THREE.Mesh(new THREE.OctahedronGeometry(0.11, 0), glowMat);
      crest.scale.set(0.9, 1.4, 0.5);
      addScaled(rig.bones.spine2, crest, 0, 0.14, -0.15);
    }
  }
}
