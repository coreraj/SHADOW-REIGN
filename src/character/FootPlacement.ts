import * as THREE from 'three';
import { BoneRigMap } from './ProceduralAnimations';

interface Leg {
  thigh: THREE.Bone;
  knee: THREE.Bone;
  ankle: THREE.Bone;
  toe: THREE.Bone;
  sole: number;
  anchor: THREE.Vector3;
  planted: boolean;
}

// Solve in world space so the same constraints work on Y-up and Z-up bind poses.
export class FootPlacement {
  private readonly legs: Leg[] = [];
  private readonly hip = new THREE.Vector3();
  private readonly knee = new THREE.Vector3();
  private readonly ankle = new THREE.Vector3();
  private readonly target = new THREE.Vector3();
  private readonly axis = new THREE.Vector3();
  private readonly bend = new THREE.Vector3();
  private readonly joint = new THREE.Vector3();
  private readonly rotation = new THREE.Quaternion();
  private readonly parent = new THREE.Quaternion();

  private readonly baseHeight: number;

  constructor(private model: THREE.Object3D, rig: BoneRigMap) {
    this.baseHeight = model.position.y;
    for (const side of ['left', 'right'] as const) {
      const thigh = rig.bones[`${side}UpLeg`];
      const knee = rig.bones[`${side}Leg`];
      const ankle = rig.bones[`${side}Foot`];
      const toe = ankle?.children.find(n => /toe/i.test(n.name));
      if (!thigh || !knee || !ankle || !(toe instanceof THREE.Bone)) continue;
      const sole = toe.getWorldPosition(this.target).y;
      this.legs.push({ thigh, knee, ankle, toe, sole, anchor: new THREE.Vector3(), planted: false });
    }
  }

  public update(grounded: boolean, walking: boolean): void {
    this.model.position.y = this.baseHeight;
    if (!grounded || this.legs.length < 2) {
      for (const leg of this.legs) leg.planted = false;
      return;
    }
    const floor = this.model.parent!.getWorldPosition(this.hip).y;
    let lowest = Infinity;
    for (const leg of this.legs) {
      const height = leg.toe.getWorldPosition(this.target).y - floor - leg.sole;
      lowest = Math.min(lowest, height);
    }
    this.model.position.y -= THREE.MathUtils.clamp(lowest, -0.25, 0.25);
    for (const leg of this.legs) {
      const height = leg.toe.getWorldPosition(this.target).y - floor - leg.sole;
      if (height > 0.055) {
        leg.planted = false;
        continue;
      }
      leg.ankle.getWorldPosition(this.ankle);
      if (!leg.planted || !walking || leg.anchor.distanceTo(this.ankle) > 0.24) {
        leg.anchor.copy(this.ankle);
        leg.anchor.y -= height;
      }
      leg.planted = walking;
      this.solve(leg);
    }
  }


  private solve(leg: Leg): void {
    leg.thigh.getWorldPosition(this.hip);
    leg.knee.getWorldPosition(this.knee);
    const a = this.hip.distanceTo(this.knee);
    const b = this.knee.distanceTo(this.ankle);
    this.axis.subVectors(leg.anchor, this.hip);
    const distance = THREE.MathUtils.clamp(this.axis.length(), Math.abs(a - b) + 0.001, a + b - 0.001);
    this.axis.normalize();
    this.bend.subVectors(this.knee, this.hip).projectOnPlane(this.axis).normalize();
    if (this.bend.lengthSq() < 0.5) return;
    const along = (a * a - b * b + distance * distance) / (2 * distance);
    this.joint.copy(this.hip).addScaledVector(this.axis, along)
      .addScaledVector(this.bend, Math.sqrt(Math.max(0, a * a - along * along)));
    this.turn(leg.thigh, this.hip, this.knee, this.joint);
    leg.knee.getWorldPosition(this.knee);
    leg.ankle.getWorldPosition(this.ankle);
    this.turn(leg.knee, this.knee, this.ankle, leg.anchor);
  }

  private turn(bone: THREE.Bone, origin: THREE.Vector3, from: THREE.Vector3, to: THREE.Vector3): void {
    this.rotation.setFromUnitVectors(from.sub(origin).normalize(), this.target.subVectors(to, origin).normalize());
    bone.parent!.getWorldQuaternion(this.parent);
    bone.quaternion.premultiply(this.rotation.multiply(this.parent).premultiply(this.parent.invert()));
  }
}
