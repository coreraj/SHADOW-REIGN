import * as THREE from 'three';
import { FighterAnimState } from '../config/types';

export type CanonicalBoneKey =
  | 'hips'
  | 'spine'
  | 'spine1'
  | 'spine2'
  | 'neck'
  | 'head'
  | 'leftShoulder'
  | 'leftArm'
  | 'leftForeArm'
  | 'leftHand'
  | 'rightShoulder'
  | 'rightArm'
  | 'rightForeArm'
  | 'rightHand'
  | 'leftUpLeg'
  | 'leftLeg'
  | 'leftFoot'
  | 'rightUpLeg'
  | 'rightLeg'
  | 'rightFoot';

export interface BoneRigMap {
  bones: Partial<Record<CanonicalBoneKey, THREE.Bone>>;
  restQuats: Partial<Record<CanonicalBoneKey, THREE.Quaternion>>;
  hipsRestPos: THREE.Vector3;
  bindOrientation: Partial<Record<CanonicalBoneKey, THREE.Quaternion>>;
  pelvisSpace: THREE.Matrix3;
}

const BONE_PATTERNS: Record<CanonicalBoneKey, RegExp> = {
  hips: /(^|:|_)hips$/i,
  spine: /(^|:|_)spine$/i,
  spine1: /(^|:|_)spine1$/i,
  spine2: /(^|:|_)spine2$/i,
  neck: /(^|:|_)neck$/i,
  head: /(^|:|_)head$/i,
  leftShoulder: /leftshoulder$/i,
  leftArm: /leftarm$/i,
  leftForeArm: /leftforearm$/i,
  leftHand: /lefthand$/i,
  rightShoulder: /rightshoulder$/i,
  rightArm: /rightarm$/i,
  rightForeArm: /rightforearm$/i,
  rightHand: /righthand$/i,
  leftUpLeg: /leftupleg$/i,
  leftLeg: /leftleg$/i,
  leftFoot: /leftfoot$/i,
  rightUpLeg: /rightupleg$/i,
  rightLeg: /rightleg$/i,
  rightFoot: /rightfoot$/i,
};

/**
 * Discovers canonical humanoid bones on any Mixamo or standard rigged GLB skeleton
 * and records their clean rest quaternions.
 */
export function extractBoneRigMap(root: THREE.Object3D): BoneRigMap {
  const bones: Partial<Record<CanonicalBoneKey, THREE.Bone>> = {};
  const restQuats: Partial<Record<CanonicalBoneKey, THREE.Quaternion>> = {};
  const hipsRestPos = new THREE.Vector3(0, 1, 0);
  const bindOrientation: BoneRigMap['bindOrientation'] = {};
  const pelvisSpace = new THREE.Matrix3();
  root.updateMatrixWorld(true);

  root.traverse((obj) => {
    if (!(obj as THREE.Bone).isBone) return;
    const bone = obj as THREE.Bone;
    const cleanName = bone.name.replace(/mixamorig[:_]?/i, '');
    for (const key of Object.keys(BONE_PATTERNS) as CanonicalBoneKey[]) {
      if (!bones[key] && (BONE_PATTERNS[key].test(cleanName) || BONE_PATTERNS[key].test(bone.name))) {
        bones[key] = bone;
        restQuats[key] = bone.quaternion.clone();
        bindOrientation[key] = bone.getWorldQuaternion(new THREE.Quaternion());
        if (key === 'hips') {
          hipsRestPos.copy(bone.position);
          // Convert metre offsets in fighter space into the parent bone's local units.
          if (bone.parent) {
            pelvisSpace.setFromMatrix4(bone.parent.matrixWorld).invert();
          }
        }
      }
    }
  });

  return { bones, restQuats, hipsRestPos, bindOrientation, pelvisSpace };
}

type PoseSpec = Partial<Record<CanonicalBoneKey, [number, number, number]>> & {
  hipsOffsetY?: number;
  hipsOffsetZ?: number;
};

interface KeyframePose {
  time: number; // 0..duration
  pose: PoseSpec;
}

const DEG = Math.PI / 180;

/**
 * Martial arts fighting guard base pose (athletic stance, fists raised, knees slightly bent)
 */
const GUARD_POSE: PoseSpec = {
  hips: [4, -18, 0],
  hipsOffsetY: -0.04,
  spine: [8, 10, 0],
  spine1: [6, 8, 0],
  spine2: [4, 6, 0],
  head: [-8, -6, 0],
  leftShoulder: [0, 0, -8],
  leftArm: [42, 18, -25],
  leftForeArm: [12, 101, 0],
  rightShoulder: [0, 0, 8],
  rightArm: [28, -22, 32],
  rightForeArm: [12, -126, 0],
  leftUpLeg: [-26, 8, -8],
  leftLeg: [36, 0, 0],
  leftFoot: [-10, 0, 0],
  rightUpLeg: [13, -12, 8],
  rightLeg: [14, 0, 0],
  rightFoot: [-27, 0, 0],
};

function mergePose(base: PoseSpec, override: PoseSpec): PoseSpec {
  return { ...base, ...override };
}

function buildClip(
  name: string,
  duration: number,
  rig: BoneRigMap,
  keyframes: KeyframePose[]
): THREE.AnimationClip {
  const tracks: THREE.KeyframeTrack[] = [];
  const times = keyframes.map((k) => k.time);

  // Collect all bones referenced across keyframes
  const usedBones = new Set<CanonicalBoneKey>();
  let usesHipsPos = false;
  for (const kf of keyframes) {
    if (kf.pose.hipsOffsetY !== undefined || kf.pose.hipsOffsetZ !== undefined) {
      usesHipsPos = true;
    }
    for (const key of Object.keys(kf.pose) as Array<keyof PoseSpec>) {
      if (key !== 'hipsOffsetY' && key !== 'hipsOffsetZ') {
        usedBones.add(key);
      }
    }
  }

  const euler = new THREE.Euler(0, 0, 0, 'XYZ');
  const deltaQ = new THREE.Quaternion();
  const finalQ = new THREE.Quaternion();

  for (const key of usedBones) {
    const bone = rig.bones[key];
    const restQ = rig.restQuats[key];
    if (!bone || !restQ) continue;

    const values: number[] = [];
    for (const kf of keyframes) {
      const rot = kf.pose[key] || GUARD_POSE[key] || [0, 0, 0];
      const side = key.startsWith('right') ? 1 : -1;
      if (key.endsWith('ForeArm')) {
        // Flex in the plane of the upper arm. Both elbows bend towards the face.
        const flex = Math.min(132, Math.abs(rot[1]));
        const arm = kf.pose[side === 1 ? 'rightArm' : 'leftArm'] ?? [45, 0, 45];
        const yaw = side * (90 - Math.abs(arm[2]) * 0.44) * DEG;
        const axis = new THREE.Vector3(Math.cos(yaw), 0, -Math.sin(yaw));
        deltaQ.setFromAxisAngle(axis, flex * DEG);
      } else if (key.endsWith('Arm')) {
        const elevation = Math.max(-65, Math.min(85, rot[0] - 85));
        const reach = Math.max(24, Math.min(112, 90 - Math.abs(rot[2]) * 0.44));
        euler.set(-elevation * DEG, side * reach * DEG, 0, 'XYZ');
      } else if (key.endsWith('Shoulder')) {
        euler.set(0, side * Math.abs(rot[1]) * DEG * 0.4, rot[2] * DEG * 0.3);
      } else {
        const weight = key.startsWith('spine') ? 0.46 : 1;
        euler.set(rot[0] * DEG * weight, rot[1] * DEG * weight, rot[2] * DEG * weight, 'XYZ');
      }
      if (!key.endsWith('ForeArm')) deltaQ.setFromEuler(euler);
      const bind = rig.bindOrientation[key]!;
      finalQ.copy(restQ).multiply(bind.clone().invert()).multiply(deltaQ).multiply(bind);
      values.push(finalQ.x, finalQ.y, finalQ.z, finalQ.w);
    }

    tracks.push(new THREE.QuaternionKeyframeTrack(`${bone.name}.quaternion`, times, values));
  }

  if (usesHipsPos && rig.bones.hips) {
    const hips = rig.bones.hips;
    const posValues: number[] = [];
    for (const kf of keyframes) {
      const offset = new THREE.Vector3(0, kf.pose.hipsOffsetY ?? 0, kf.pose.hipsOffsetZ ?? 0);
      offset.applyMatrix3(rig.pelvisSpace).add(rig.hipsRestPos);
      posValues.push(offset.x, offset.y, offset.z);
    }
    tracks.push(new THREE.VectorKeyframeTrack(`${hips.name}.position`, times, posValues));
  }

  return new THREE.AnimationClip(name, duration, tracks);
}

/**
 * Generates the complete library of 29 skeletal fighting animations targeting the fighter's real humanoid bones.
 */
export function buildFightingAnimationClips(
  rig: BoneRigMap
): Record<FighterAnimState, THREE.AnimationClip> {
  // 1. Idle Breathing Combat Stance
  const idle = buildClip('idle', 1.5, rig, [
    { time: 0.0, pose: GUARD_POSE },
    {
      time: 0.75,
      pose: mergePose(GUARD_POSE, {
        hipsOffsetY: -0.075,
        spine: [11, 12, 0],
        leftArm: [44, 20, -24],
        rightArm: [30, -24, 31],
        leftUpLeg: [-26, 8, -8],
        leftLeg: [38, 0, 0],
        rightUpLeg: [14, -12, 8],
        rightLeg: [17, 0, 0],
      }),
    },
    { time: 1.5, pose: GUARD_POSE },
  ]);

  // 2. Walk Forward (athletic combat stalk)
  const walk_forward = buildClip('walk_forward', 0.72, rig, [
    {
      time: 0.0,
      pose: mergePose(GUARD_POSE, {
        hipsOffsetY: -0.05,
        leftUpLeg: [-36, 4, -4],
        leftLeg: [24, 0, 0],
        rightUpLeg: [26, -4, 4],
        rightLeg: [42, 0, 0],
        spine: [10, 14, 0],
      }),
    },
    {
      time: 0.18,
      pose: mergePose(GUARD_POSE, {
        hipsOffsetY: -0.02,
        leftUpLeg: [-10, 0, -4],
        leftLeg: [16, 0, 0],
        rightUpLeg: [-8, 0, 4],
        rightLeg: [58, 0, 0],
        spine: [8, 4, 0],
      }),
    },
    {
      time: 0.36,
      pose: mergePose(GUARD_POSE, {
        hipsOffsetY: -0.05,
        leftUpLeg: [26, 4, -4],
        leftLeg: [42, 0, 0],
        rightUpLeg: [-36, -4, 4],
        rightLeg: [24, 0, 0],
        spine: [10, -8, 0],
      }),
    },
    {
      time: 0.54,
      pose: mergePose(GUARD_POSE, {
        hipsOffsetY: -0.02,
        leftUpLeg: [-8, 0, -4],
        leftLeg: [58, 0, 0],
        rightUpLeg: [-10, 0, 4],
        rightLeg: [16, 0, 0],
        spine: [8, 4, 0],
      }),
    },
    {
      time: 0.72,
      pose: mergePose(GUARD_POSE, {
        hipsOffsetY: -0.05,
        leftUpLeg: [-36, 4, -4],
        leftLeg: [24, 0, 0],
        rightUpLeg: [26, -4, 4],
        rightLeg: [42, 0, 0],
        spine: [10, 14, 0],
      }),
    },
  ]);

  // 3. Walk Backward
  const walk_backward = buildClip('walk_backward', 0.76, rig, [
    {
      time: 0.0,
      pose: mergePose(GUARD_POSE, {
        hipsOffsetY: -0.05,
        spine: [4, 14, 0],
        leftUpLeg: [20, 4, -6],
        leftLeg: [36, 0, 0],
        rightUpLeg: [-28, -4, 6],
        rightLeg: [24, 0, 0],
      }),
    },
    {
      time: 0.19,
      pose: mergePose(GUARD_POSE, {
        hipsOffsetY: -0.035, leftUpLeg: [-18, 0, -8], leftLeg: [54, 0, 0],
        rightUpLeg: [-4, 0, 8], rightLeg: [16, 0, 0],
      }),
    },
    {
      time: 0.38,
      pose: mergePose(GUARD_POSE, {
        hipsOffsetY: -0.05,
        spine: [4, -4, 0],
        leftUpLeg: [-28, 4, -6],
        leftLeg: [24, 0, 0],
        rightUpLeg: [20, -4, 6],
        rightLeg: [36, 0, 0],
      }),
    },
    {
      time: 0.57,
      pose: mergePose(GUARD_POSE, {
        hipsOffsetY: -0.035, rightUpLeg: [-18, 0, 8], rightLeg: [54, 0, 0],
        leftUpLeg: [-4, 0, -8], leftLeg: [16, 0, 0],
      }),
    },
    {
      time: 0.76,
      pose: mergePose(GUARD_POSE, {
        hipsOffsetY: -0.05,
        spine: [4, 14, 0],
        leftUpLeg: [20, 4, -6],
        leftLeg: [36, 0, 0],
        rightUpLeg: [-28, -4, 6],
        rightLeg: [24, 0, 0],
      }),
    },
  ]);

  // 4. Dash Forward
  const dash_forward = buildClip('dash_forward', 0.32, rig, [
    { time: 0.0, pose: GUARD_POSE },
    {
      time: 0.1,
      pose: mergePose(GUARD_POSE, {
        hipsOffsetY: -0.14,
        spine: [28, 10, 0],
        spine1: [16, 0, 0],
        head: [-24, 0, 0],
        leftArm: [-20, 10, -55],
        rightArm: [65, -25, 50],
        leftUpLeg: [-48, 0, -6],
        leftLeg: [55, 0, 0],
        rightUpLeg: [38, 0, 6],
        rightLeg: [40, 0, 0],
      }),
    },
    { time: 0.32, pose: GUARD_POSE },
  ]);

  // 5. Dash Backward
  const dash_backward = buildClip('dash_backward', 0.32, rig, [
    { time: 0.0, pose: GUARD_POSE },
    {
      time: 0.12,
      pose: mergePose(GUARD_POSE, {
        hipsOffsetY: -0.06,
        spine: [-16, 10, 0],
        leftUpLeg: [-30, 0, -8],
        leftLeg: [58, 0, 0],
        rightUpLeg: [22, 0, 8],
        rightLeg: [48, 0, 0],
      }),
    },
    { time: 0.32, pose: GUARD_POSE },
  ]);

  // 6. Jump
  const jump = buildClip('jump', 0.5, rig, [
    {
      time: 0.0,
      pose: mergePose(GUARD_POSE, {
        hipsOffsetY: -0.18,
        leftUpLeg: [-42, 0, -6],
        leftLeg: [72, 0, 0],
        rightUpLeg: [-36, 0, 6],
        rightLeg: [68, 0, 0],
      }),
    },
    {
      time: 0.18,
      pose: mergePose(GUARD_POSE, {
        hipsOffsetY: 0.05,
        spine: [6, 0, 0],
        leftArm: [28, 10, -42],
        rightArm: [28, -10, 42],
        leftUpLeg: [-58, 0, -8],
        leftLeg: [92, 0, 0],
        rightUpLeg: [-18, 0, 8],
        rightLeg: [42, 0, 0],
      }),
    },
    {
      time: 0.5,
      pose: mergePose(GUARD_POSE, {
        hipsOffsetY: 0.0,
        leftUpLeg: [-36, 0, -8],
        leftLeg: [62, 0, 0],
        rightUpLeg: [-12, 0, 8],
        rightLeg: [34, 0, 0],
      }),
    },
  ]);

  // 7. Fall
  const fall = buildClip('fall', 0.4, rig, [
    {
      time: 0.0,
      pose: mergePose(GUARD_POSE, {
        spine: [10, 0, 0],
        leftArm: [15, 0, -32],
        rightArm: [15, 0, 32],
        leftUpLeg: [-28, 0, -10],
        leftLeg: [48, 0, 0],
        rightUpLeg: [12, 0, 10],
        rightLeg: [30, 0, 0],
      }),
    },
    {
      time: 0.4,
      pose: mergePose(GUARD_POSE, {
        spine: [14, 0, 0],
        leftArm: [10, 0, -24],
        rightArm: [10, 0, 24],
        leftUpLeg: [-20, 0, -10],
        leftLeg: [38, 0, 0],
        rightUpLeg: [16, 0, 10],
        rightLeg: [26, 0, 0],
      }),
    },
  ]);

  // 8. Land
  const land = buildClip('land', 0.2, rig, [
    {
      time: 0.0,
      pose: mergePose(GUARD_POSE, {
        hipsOffsetY: -0.22,
        spine: [18, 0, 0],
        leftUpLeg: [-52, 6, -10],
        leftLeg: [86, 0, 0],
        rightUpLeg: [-44, -6, 10],
        rightLeg: [80, 0, 0],
      }),
    },
    { time: 0.2, pose: GUARD_POSE },
  ]);

  // 9. Crouch
  const crouch = buildClip('crouch', 0.4, rig, [
    {
      time: 0.0,
      pose: mergePose(GUARD_POSE, {
        hipsOffsetY: -0.44,
        spine: [24, 10, 0],
        spine1: [12, 0, 0],
        head: [-22, 0, 0],
        leftArm: [62, 22, -55],
        rightArm: [58, -22, 58],
        leftUpLeg: [-88, 12, -12],
        leftLeg: [118, 0, 0],
        leftFoot: [-24, 0, 0],
        rightUpLeg: [-76, -14, 12],
        rightLeg: [112, 0, 0],
        rightFoot: [-26, 0, 0],
      }),
    },
    {
      time: 0.4,
      pose: mergePose(GUARD_POSE, {
        hipsOffsetY: -0.46,
        spine: [26, 10, 0],
        spine1: [12, 0, 0],
        head: [-24, 0, 0],
        leftArm: [64, 22, -55],
        rightArm: [60, -22, 58],
        leftUpLeg: [-90, 12, -12],
        leftLeg: [120, 0, 0],
        leftFoot: [-24, 0, 0],
        rightUpLeg: [-78, -14, 12],
        rightLeg: [114, 0, 0],
        rightFoot: [-26, 0, 0],
      }),
    },
  ]);

  // 10. Light Punch (fast snapping jab with torso twist)
  const punch_light = buildClip('punch_light', 0.36, rig, [
    { time: 0.0, pose: GUARD_POSE },
    {
      time: 0.09,
      pose: mergePose(GUARD_POSE, {
        hips: [6, 12, 0],
        hipsOffsetZ: 0.08,
        spine: [10, 14, 0],
        spine2: [4, 6, 0],
        rightShoulder: [0, 18, 0],
        rightArm: [93, -12, 6],
        rightForeArm: [0, -8, 0],
        leftArm: [34, 32, -45],
        leftForeArm: [12, 112, 15],
      }),
    },
    {
      time: 0.18,
      pose: mergePose(GUARD_POSE, {
        hips: [6, 16, 0],
        hipsOffsetZ: 0.08,
        spine: [10, 14, 0],
        rightArm: [88, -10, 10],
        rightForeArm: [0, -12, 0],
      }),
    },
    { time: 0.36, pose: GUARD_POSE },
  ]);

  // 11. Heavy Punch (loaded haymaker / crushing cross)
  const punch_heavy = buildClip('punch_heavy', 0.56, rig, [
    { time: 0.0, pose: GUARD_POSE },
    {
      time: 0.14,
      pose: mergePose(GUARD_POSE, {
        hips: [4, -42, 0],
        hipsOffsetY: -0.09,
        spine: [8, -28, 0],
        rightArm: [32, -78, 52],
        rightForeArm: [10, -85, 0],
      }),
    },
    {
      time: 0.26,
      pose: mergePose(GUARD_POSE, {
        hips: [10, 24, 0],
        hipsOffsetY: -0.08,
        hipsOffsetZ: 0.15,
        spine: [16, 16, -6],
        spine2: [8, 8, 0],
        rightShoulder: [0, 26, 0],
        rightArm: [95, 12, 4],
        rightForeArm: [0, -6, 0],
        leftArm: [30, 42, -65],
        leftUpLeg: [-36, 10, -8],
        leftLeg: [48, 0, 0],
      }),
    },
    { time: 0.56, pose: GUARD_POSE },
  ]);

  // 12. Light Kick (snappy front / midsection kick)
  const kick_light = buildClip('kick_light', 0.44, rig, [
    { time: 0.0, pose: GUARD_POSE },
    {
      time: 0.13,
      pose: mergePose(GUARD_POSE, {
        hips: [-8, -8, 0],
        hipsOffsetZ: 0.12,
        spine: [-10, 18, 0],
        rightUpLeg: [-92, 0, 8],
        rightLeg: [12, 0, 0],
        rightFoot: [24, 0, 0],
        leftUpLeg: [8, 0, -4],
        leftLeg: [14, 0, 0],
      }),
    },
    {
      time: 0.24,
      pose: mergePose(GUARD_POSE, {
        hips: [-6, -22, 0],
        rightUpLeg: [-78, 0, 8],
        rightLeg: [32, 0, 0],
      }),
    },
    { time: 0.44, pose: GUARD_POSE },
  ]);

  // 13. Heavy Kick (high execution roundhouse)
  const kick_heavy = buildClip('kick_heavy', 0.66, rig, [
    { time: 0.0, pose: GUARD_POSE },
    {
      time: 0.16,
      pose: mergePose(GUARD_POSE, {
        hips: [-6, -55, -14],
        spine: [-8, 22, -12],
        rightUpLeg: [-65, 22, 24],
        rightLeg: [95, 0, 0],
      }),
    },
    {
      time: 0.28,
      pose: mergePose(GUARD_POSE, {
        hips: [-12, -26, -12],
        hipsOffsetZ: 0.09,
        spine: [-14, 42, -18],
        leftArm: [42, 35, -62],
        rightArm: [24, -45, 58],
        rightUpLeg: [-110, 12, 14],
        rightLeg: [8, 0, 0],
        rightFoot: [28, 0, 0],
        leftUpLeg: [6, 15, -4],
        leftLeg: [12, 0, 0],
      }),
    },
    { time: 0.66, pose: GUARD_POSE },
  ]);

  // 14. Uppercut (crouched coil into explosive skyward strike)
  const uppercut = buildClip('uppercut', 0.66, rig, [
    { time: 0.0, pose: GUARD_POSE },
    {
      time: 0.12,
      pose: mergePose(GUARD_POSE, {
        hipsOffsetY: -0.34,
        hips: [10, -28, 0],
        spine: [26, -18, 0],
        rightArm: [18, -32, 58],
        rightForeArm: [20, -108, 0],
        leftUpLeg: [-68, 8, -8],
        leftLeg: [98, 0, 0],
        rightUpLeg: [-52, -8, 8],
        rightLeg: [88, 0, 0],
      }),
    },
    {
      time: 0.26,
      pose: mergePose(GUARD_POSE, {
        hipsOffsetY: 0.06,
        hipsOffsetZ: 0.24,
        hips: [-10, 32, 0],
        spine: [-14, 34, -8],
        spine2: [-10, 20, 0],
        head: [-18, -14, 0],
        rightShoulder: [0, 12, -22],
        rightArm: [148, -14, 18],
        rightForeArm: [0, -35, 0],
        leftArm: [25, 22, -62],
        leftUpLeg: [-12, 0, -6],
        leftLeg: [14, 0, 0],
        rightUpLeg: [18, 0, 6],
        rightLeg: [16, 0, 0],
      }),
    },
    { time: 0.66, pose: GUARD_POSE },
  ]);

  // 15. Low Sweep Kick
  const sweep = buildClip('sweep', 0.62, rig, [
    { time: 0.0, pose: GUARD_POSE },
    {
      time: 0.18,
      pose: mergePose(GUARD_POSE, {
        hipsOffsetY: -0.52,
        hips: [14, -48, -12],
        spine: [28, 22, 0],
        leftArm: [65, 25, -45],
        rightArm: [18, -32, 65],
        leftUpLeg: [-92, 14, -14],
        leftLeg: [122, 0, 0],
        rightUpLeg: [-76, -34, 42],
        rightLeg: [10, 0, 0],
      }),
    },
    {
      time: 0.34,
      pose: mergePose(GUARD_POSE, {
        hipsOffsetY: -0.48,
        hips: [10, 28, -8],
        rightUpLeg: [-62, 26, 18],
        rightLeg: [24, 0, 0],
      }),
    },
    { time: 0.62, pose: GUARD_POSE },
  ]);

  // 16. Air Attack (flying jump kick)
  const air_attack = buildClip('air_attack', 0.45, rig, [
    { time: 0.0, pose: GUARD_POSE },
    {
      time: 0.12,
      pose: mergePose(GUARD_POSE, {
        hips: [-14, -38, -12],
        spine: [-10, 24, 0],
        leftUpLeg: [-68, 0, -10],
        leftLeg: [108, 0, 0],
        rightUpLeg: [-96, 0, 14],
        rightLeg: [8, 0, 0],
        rightFoot: [24, 0, 0],
      }),
    },
    { time: 0.45, pose: GUARD_POSE },
  ]);

  // 17. Block (Standing High/Mid Guard)
  const block = buildClip('block', 0.4, rig, [
    {
      time: 0.0,
      pose: mergePose(GUARD_POSE, {
        hipsOffsetY: -0.08,
        spine: [14, 4, 0],
        head: [10, 0, 0],
        leftArm: [42, 34, -22],
        leftForeArm: [24, 109, 28],
        rightArm: [42, -34, 22],
        rightForeArm: [24, -109, -28],
      }),
    },
    {
      time: 0.4,
      pose: mergePose(GUARD_POSE, {
        hipsOffsetY: -0.09,
        spine: [15, 4, 0],
        head: [10, 0, 0],
        leftArm: [42, 34, -22],
        leftForeArm: [24, 109, 28],
        rightArm: [42, -34, 22],
        rightForeArm: [24, -109, -28],
      }),
    },
  ]);

  // 18. Block Crouch
  const block_crouch = buildClip('block_crouch', 0.4, rig, [
    {
      time: 0.0,
      pose: mergePose(GUARD_POSE, {
        hipsOffsetY: -0.45,
        spine: [26, 4, 0],
        leftArm: [42, 34, -22],
        leftForeArm: [24, 109, 28],
        rightArm: [42, -34, 22],
        rightForeArm: [24, -109, -28],
        leftUpLeg: [-88, 12, -12],
        leftLeg: [118, 0, 0],
        rightUpLeg: [-76, -14, 12],
        rightLeg: [112, 0, 0],
      }),
    },
    {
      time: 0.4,
      pose: mergePose(GUARD_POSE, {
        hipsOffsetY: -0.46,
        spine: [26, 4, 0],
        leftArm: [42, 34, -22],
        leftForeArm: [24, 109, 28],
        rightArm: [42, -34, 22],
        rightForeArm: [24, -109, -28],
        leftUpLeg: [-88, 12, -12],
        leftLeg: [118, 0, 0],
        rightUpLeg: [-76, -14, 12],
        rightLeg: [112, 0, 0],
      }),
    },
  ]);

  // 19. Dodge / Evade
  const dodge = buildClip('dodge', 0.34, rig, [
    { time: 0.0, pose: GUARD_POSE },
    {
      time: 0.14,
      pose: mergePose(GUARD_POSE, {
        hipsOffsetY: -0.24,
        hips: [10, -45, 0],
        spine: [24, 30, 18],
        leftUpLeg: [-48, 0, -14],
        leftLeg: [78, 0, 0],
        rightUpLeg: [-36, 0, 14],
        rightLeg: [68, 0, 0],
      }),
    },
    { time: 0.34, pose: GUARD_POSE },
  ]);

  // 20. Special Attack (double-palm elemental blast / slam)
  const special = buildClip('special', 0.72, rig, [
    { time: 0.0, pose: GUARD_POSE },
    {
      time: 0.18,
      pose: mergePose(GUARD_POSE, {
        hipsOffsetY: -0.14,
        hips: [6, -34, 0],
        spine: [12, -26, 0],
        leftArm: [40, -18, -58],
        leftForeArm: [10, 102, 0],
        rightArm: [40, -45, 58],
        rightForeArm: [10, -102, 0],
      }),
    },
    {
      time: 0.34,
      pose: mergePose(GUARD_POSE, {
        hipsOffsetY: -0.1,
        hipsOffsetZ: 0.3,
        hips: [10, 14, 0],
        spine: [18, 16, 0],
        leftArm: [86, 16, -8],
        leftForeArm: [0, 8, 0],
        rightArm: [86, -16, 8],
        rightForeArm: [0, -8, 0],
        leftUpLeg: [-42, 8, -10],
        leftLeg: [54, 0, 0],
      }),
    },
    { time: 0.72, pose: GUARD_POSE },
  ]);

  // 21. Ultimate Attack (cinematic power surge & devastating release)
  const ultimate = buildClip('ultimate', 0.96, rig, [
    { time: 0.0, pose: GUARD_POSE },
    {
      time: 0.24,
      pose: mergePose(GUARD_POSE, {
        hipsOffsetY: -0.18,
        spine: [-18, 0, 0],
        head: [-24, 0, 0],
        leftArm: [125, -25, -45],
        leftForeArm: [0, 35, 0],
        rightArm: [125, 25, 45],
        rightForeArm: [0, -35, 0],
        leftUpLeg: [-36, 10, -14],
        leftLeg: [54, 0, 0],
        rightUpLeg: [-36, -10, 14],
        rightLeg: [54, 0, 0],
      }),
    },
    {
      time: 0.46,
      pose: mergePose(GUARD_POSE, {
        hipsOffsetY: -0.12,
        hipsOffsetZ: 0.4,
        spine: [26, 18, 0],
        head: [-14, 0, 0],
        leftArm: [92, 18, -10],
        leftForeArm: [0, 6, 0],
        rightArm: [92, -18, 10],
        rightForeArm: [0, -6, 0],
      }),
    },
    { time: 0.96, pose: GUARD_POSE },
  ]);

  // 22. Hit Light
  const hit_light = buildClip('hit_light', 0.3, rig, [
    { time: 0.0, pose: GUARD_POSE },
    {
      time: 0.08,
      pose: mergePose(GUARD_POSE, {
        hipsOffsetZ: -0.14,
        spine: [-18, -12, 8],
        head: [-26, -18, 10],
        leftArm: [32, 0, -42],
        rightArm: [32, 0, 42],
      }),
    },
    { time: 0.3, pose: GUARD_POSE },
  ]);

  // 23. Hit Heavy
  const hit_heavy = buildClip('hit_heavy', 0.48, rig, [
    { time: 0.0, pose: GUARD_POSE },
    {
      time: 0.12,
      pose: mergePose(GUARD_POSE, {
        hipsOffsetY: -0.06,
        hipsOffsetZ: -0.26,
        hips: [-14, 16, 0],
        spine: [-30, -22, 12],
        head: [-38, -24, 16],
        leftArm: [14, -22, -26],
        rightArm: [14, 22, 26],
      }),
    },
    { time: 0.48, pose: GUARD_POSE },
  ]);

  const hit_body = buildClip('hit_body', 0.38, rig, [
    { time: 0, pose: GUARD_POSE },
    { time: 0.1, pose: mergePose(GUARD_POSE, {
      hipsOffsetZ: -0.12, hipsOffsetY: -0.1, hips: [12, -12, 0],
      spine: [32, 12, 8], spine1: [24, 4, 0], head: [8, 0, 0],
      leftArm: [27, 0, -46], rightArm: [20, 0, 36],
      leftForeArm: [0, 75, 0], rightForeArm: [0, -68, 0],
      leftUpLeg: [-35, 0, -8], leftLeg: [50, 0, 0],
      rightUpLeg: [-12, 0, 8], rightLeg: [35, 0, 0],
    }) },
    { time: 0.38, pose: GUARD_POSE },
  ]);
  const hit_low = buildClip('hit_low', 0.34, rig, [
    { time: 0, pose: GUARD_POSE },
    { time: 0.1, pose: mergePose(GUARD_POSE, {
      hipsOffsetY: -0.12, hipsOffsetZ: -0.09, spine: [22, -10, 0],
      leftUpLeg: [-50, 0, -8], leftLeg: [75, 0, 0],
      rightUpLeg: [-8, 0, 8], rightLeg: [29, 0, 0],
    }) },
    { time: 0.34, pose: GUARD_POSE },
  ]);

  // 24. Stagger (Guard Break / Finish Him daze loop)
  const stagger = buildClip('stagger', 1.2, rig, [
    {
      time: 0.0,
      pose: mergePose(GUARD_POSE, {
        hipsOffsetY: -0.1,
        spine: [18, -12, -10],
        head: [24, -14, -12],
        leftArm: [12, 10, -72],
        leftForeArm: [0, 28, 0],
        rightArm: [12, -10, 72],
        rightForeArm: [0, -28, 0],
      }),
    },
    {
      time: 0.6,
      pose: mergePose(GUARD_POSE, {
        hipsOffsetY: -0.14,
        spine: [22, 14, 12],
        head: [28, 16, 14],
        leftArm: [16, 10, -68],
        rightArm: [16, -10, 68],
      }),
    },
    {
      time: 1.2,
      pose: mergePose(GUARD_POSE, {
        hipsOffsetY: -0.1,
        spine: [18, -12, -10],
        head: [24, -14, -12],
        leftArm: [12, 10, -72],
        rightArm: [12, -10, 72],
      }),
    },
  ]);

  // 25. Knockdown
  const knockdown = buildClip('knockdown', 0.65, rig, [
    { time: 0.0, pose: GUARD_POSE },
    {
      time: 0.28,
      pose: mergePose(GUARD_POSE, {
        hipsOffsetY: -0.42,
        hipsOffsetZ: -0.35,
        hips: [-55, 0, 0],
        spine: [-18, 0, 0],
        leftArm: [24, 0, -20],
        rightArm: [24, 0, 20],
        leftUpLeg: [-36, 0, -10],
        rightUpLeg: [-24, 0, 10],
      }),
    },
    {
      time: 0.65,
      pose: mergePose(GUARD_POSE, {
        hipsOffsetY: -0.82,
        hipsOffsetZ: -0.55,
        hips: [-88, 0, 0],
        spine: [6, 0, 0],
        head: [18, 0, 0],
        leftArm: [10, 0, -34],
        leftForeArm: [0, 22, 0],
        rightArm: [10, 0, 34],
        rightForeArm: [0, -22, 0],
        leftUpLeg: [-8, 0, -10],
        leftLeg: [14, 0, 0],
        rightUpLeg: [-6, 0, 10],
        rightLeg: [12, 0, 0],
      }),
    },
  ]);

  // 26. Get Up
  const getup = buildClip('getup', 0.55, rig, [
    {
      time: 0.0,
      pose: mergePose(GUARD_POSE, {
        hipsOffsetY: -0.82,
        hipsOffsetZ: -0.55,
        hips: [-86, 0, 0],
        leftUpLeg: [-8, 0, -10],
        rightUpLeg: [-6, 0, 10],
      }),
    },
    {
      time: 0.28,
      pose: mergePose(GUARD_POSE, {
        hipsOffsetY: -0.44,
        hips: [12, 0, 0],
        spine: [32, 0, 0],
        leftUpLeg: [-85, 0, -10],
        leftLeg: [110, 0, 0],
        rightUpLeg: [-65, 0, 10],
        rightLeg: [96, 0, 0],
      }),
    },
    { time: 0.55, pose: GUARD_POSE },
  ]);

  // 27. Knockout (stays flat on arena floor)
  const ko = buildClip('ko', 0.75, rig, [
    { time: 0.0, pose: GUARD_POSE },
    {
      time: 0.35,
      pose: mergePose(GUARD_POSE, {
        hipsOffsetY: -0.45,
        hipsOffsetZ: -0.4,
        hips: [-58, 10, 0],
        spine: [-22, 0, 0],
        leftArm: [28, 0, -18],
        rightArm: [28, 0, 18],
      }),
    },
    {
      time: 0.75,
      pose: mergePose(GUARD_POSE, {
        hipsOffsetY: -0.85,
        hipsOffsetZ: -0.62,
        hips: [-89, 8, 0],
        spine: [4, 0, 0],
        head: [12, 16, 0],
        leftArm: [6, 0, -24],
        leftForeArm: [0, 18, 0],
        rightArm: [8, 0, 28],
        rightForeArm: [0, -14, 0],
        leftUpLeg: [-4, 0, -12],
        leftLeg: [8, 0, 0],
        rightUpLeg: [-2, 0, 12],
        rightLeg: [10, 0, 0],
      }),
    },
  ]);

  // 28. Intro Pose (warrior salute -> combat guard)
  const intro = buildClip('intro', 1.4, rig, [
    {
      time: 0.0,
      pose: mergePose(GUARD_POSE, {
        hips: [0, 0, 0],
        hipsOffsetY: 0,
        spine: [-6, 0, 0],
        leftArm: [14, 0, -68],
        leftForeArm: [0, 24, 0],
        rightArm: [14, 0, 68],
        rightForeArm: [0, -24, 0],
        leftUpLeg: [-6, 0, -6],
        leftLeg: [10, 0, 0],
        rightUpLeg: [-6, 0, 6],
        rightLeg: [10, 0, 0],
      }),
    },
    {
      time: 0.65,
      pose: mergePose(GUARD_POSE, {
        hipsOffsetY: -0.06,
        spine: [6, 0, 0],
        leftArm: [72, 42, -48],
        leftForeArm: [18, 112, 0],
        rightArm: [72, -42, 48],
        rightForeArm: [18, -112, 0],
      }),
    },
    { time: 1.4, pose: GUARD_POSE },
  ]);

  // 29. Victory Celebration
  const victory = buildClip('victory', 1.6, rig, [
    { time: 0.0, pose: GUARD_POSE },
    {
      time: 0.5,
      pose: mergePose(GUARD_POSE, {
        hips: [0, 0, 0],
        hipsOffsetY: 0.02,
        spine: [-12, 0, 0],
        head: [-14, 0, 0],
        leftArm: [145, -18, -32],
        leftForeArm: [0, 25, 0],
        rightArm: [145, 18, 32],
        rightForeArm: [0, -25, 0],
        leftUpLeg: [-8, 0, -10],
        leftLeg: [12, 0, 0],
        rightUpLeg: [-8, 0, 10],
        rightLeg: [12, 0, 0],
      }),
    },
    {
      time: 1.6,
      pose: mergePose(GUARD_POSE, {
        hips: [0, 0, 0],
        hipsOffsetY: 0.02,
        spine: [-10, 0, 0],
        head: [-12, 0, 0],
        leftArm: [140, -18, -30],
        leftForeArm: [0, 28, 0],
        rightArm: [140, 18, 30],
        rightForeArm: [0, -28, 0],
        leftUpLeg: [-8, 0, -10],
        leftLeg: [12, 0, 0],
        rightUpLeg: [-8, 0, 10],
        rightLeg: [12, 0, 0],
      }),
    },
  ]);

  return {
    idle,
    walk_forward,
    walk_backward,
    dash_forward,
    dash_backward,
    jump,
    fall,
    land,
    crouch,
    punch_light,
    punch_heavy,
    kick_light,
    kick_heavy,
    uppercut,
    sweep,
    air_attack,
    block,
    block_crouch,
    dodge,
    special,
    ultimate,
    hit_light,
    hit_heavy,
    hit_body,
    hit_low,
    stagger,
    knockdown,
    getup,
    ko,
    intro,
    victory,
  };
}
