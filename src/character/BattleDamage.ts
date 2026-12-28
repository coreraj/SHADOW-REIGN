import * as THREE from 'three';
import { BoneRigMap } from './ProceduralAnimations';

// Store each impact in the nearest bone's coordinates so the mark follows the pose.
export class BattleDamage {
  private readonly marks = Array.from({ length: 4 }, () => new THREE.Vector4());
  private readonly anchors: { bone: THREE.Bone; local: THREE.Vector3 }[] = [];
  private readonly position = new THREE.Vector3();
  private cursor = 0;

  constructor(private rig: BoneRigMap) {}

  public attach(material: THREE.MeshStandardMaterial): void {
    material.onBeforeCompile = shader => {
      shader.uniforms.impactMarks = { value: this.marks };
      shader.vertexShader = 'varying vec3 impactPosition;\n' + shader.vertexShader.replace(
        '#include <project_vertex>',
        '#include <project_vertex>\nimpactPosition = (modelMatrix * vec4(transformed,1.)).xyz;'
      );
      shader.fragmentShader = 'varying vec3 impactPosition;\nuniform vec4 impactMarks[4];\n' +
        shader.fragmentShader.replace('#include <color_fragment>', `
          #include <color_fragment>
          float bruise = 0.;
          for (int i=0; i<4; ++i) {
            vec4 mark = impactMarks[i];
            vec3 delta = impactPosition - mark.xyz;
            float r = length(delta) + .009*sin(delta.y*95. + delta.x*53.);
            bruise = max(bruise, mark.w * (1. - smoothstep(.025,.115,r)));
          }
          diffuseColor.rgb = mix(diffuseColor.rgb, diffuseColor.rgb * vec3(.7,.25,.3) + vec3(.018,0.,.001), bruise);
        `);
    };
  }

  public add(point: THREE.Vector3, strength: number): void {
    let nearest: THREE.Bone | undefined;
    let distance = Infinity;
    for (const bone of Object.values(this.rig.bones)) {
      if (!bone) continue;
      const d = bone.getWorldPosition(this.position).distanceToSquared(point);
      if (d < distance) {
        distance = d;
        nearest = bone;
      }
    }
    if (!nearest) return;
    this.anchors[this.cursor] = { bone: nearest, local: nearest.worldToLocal(point.clone()) };
    this.marks[this.cursor].w = strength;
    this.cursor = (this.cursor + 1) % this.marks.length;
    this.update();
  }

  public update(): void {
    for (let i = 0; i < this.anchors.length; i++) {
      const { bone, local } = this.anchors[i];
      bone.localToWorld(this.position.copy(local));
      this.marks[i].set(this.position.x, this.position.y, this.position.z, this.marks[i].w);
    }
  }

  public reset(): void {
    this.anchors.length = 0;
    this.cursor = 0;
    for (const mark of this.marks) mark.w = 0;
  }
}
