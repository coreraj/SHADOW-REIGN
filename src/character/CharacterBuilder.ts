import * as THREE from 'three';
import { FootPlacement } from './FootPlacement';
import { BattleDamage } from './BattleDamage';
import { FighterConfig } from '../config/types';
import { AssetManager } from '../engine/AssetManager';
import { BoneRigMap, buildFightingAnimationClips, extractBoneRigMap } from './ProceduralAnimations';
import { AnimationStateMachine } from './AnimationStateMachine';

export interface BuiltCharacter {
  root: THREE.Group;
  modelRoot: THREE.Object3D;
  facingOffset: number;
  feet: FootPlacement;
  damage: BattleDamage;
  rig: BoneRigMap;
  animSM: AnimationStateMachine;
  contactShadow: THREE.Mesh;
  auraLight: THREE.PointLight;
}

export class CharacterBuilder {
  constructor(private assets: AssetManager) {}

  public async build(config: FighterConfig): Promise<BuiltCharacter> {
    const loaded = await this.assets.loadFighterModel(config.modelPath, config.fallbackModelPath);
    const model = loaded.scene;

    // Normalize orientation: soldier.glb faces -Z by default, whereas xbot/michelle face +Z
    const isSoldier = loaded.isFallback && config.fallbackModelPath.includes('soldier');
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
    const damage = new BattleDamage(rig);

    model.traverse((node) => {
      if (!(node instanceof THREE.Mesh)) return;
      node.castShadow = true;
      node.receiveShadow = true;
      node.frustumCulled = false;
      node.userData.sharedGeometry = true;
      const prepare = (source: THREE.Material) => {
        const material = source.clone();
        if (!(material instanceof THREE.MeshStandardMaterial)) return material;
        damage.attach(material);
        if (!loaded.isFallback) return material;
        if (config.id === 'frost') {
          const joint = material.name.includes('Joints');
          material.color.setHex(joint ? 0x252a2d : 0x536370);
          material.metalness = joint ? 0.38 : 0.14;
          material.roughness = joint ? 0.46 : 0.6;
        } else if (isSoldier) {
          material.color.multiplyScalar(0.56);
          material.roughness = Math.max(material.roughness, 0.55);
          material.metalness = Math.min(material.metalness, 0.32);
          material.emissiveIntensity *= 0.4;
        }
        return material;
      };
      node.material = Array.isArray(node.material) ? node.material.map(prepare) : prepare(node.material);
    });

    const clips = buildFightingAnimationClips(rig);
    if (loaded.isFallback) {
      // Bend each phalanx toward the palm in the rig's own bind frame.
      const fingers: THREE.QuaternionKeyframeTrack[] = [];
      model.traverse((bone) => {
        if (!(bone instanceof THREE.Bone)) return;
        const match = /Hand(Index|Middle|Ring|Pinky)([123])$/i.exec(bone.name);
        if (!match) return;
        const sign = /RightHand/i.test(bone.name) ? 1 : -1;
        const axis = new THREE.Vector3(0, 0, sign);
        axis.applyQuaternion(bone.getWorldQuaternion(new THREE.Quaternion()).invert());
        const rotation = new THREE.Quaternion().setFromAxisAngle(axis, [0, 1.05, 1.28, 0.94][Number(match[2])]);
        const curled = bone.quaternion.clone().multiply(rotation);
        fingers.push(new THREE.QuaternionKeyframeTrack(bone.name + '.quaternion', [0], curled.toArray()));
      });
      for (const clip of Object.values(clips)) {
        if (clip.name !== 'victory' && clip.name !== 'ko' && clip.name !== 'knockdown') {
          clip.tracks.push(...fingers);
        }
      }
    }
    // Authored, in-place clips on the same skeleton take precedence over the fallback poses.
    if (!loaded.isFallback) {
      for (const clip of loaded.animations) {
        const state = clip.name.toLowerCase() as keyof typeof clips;
        if (Object.hasOwn(clips, state) && clip.duration > 0) clips[state] = clip;
      }
    }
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
    contactShadow.material.userData.ownedMap = true;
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
      facingOffset: isSoldier ? Math.PI : 0,
      feet: new FootPlacement(model, rig),
      damage,
      rig,
      animSM,
      contactShadow,
      auraLight,
    };
  }

}
