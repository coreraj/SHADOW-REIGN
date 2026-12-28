import RAPIER from '@dimforge/rapier3d-compat';

export interface FighterPhysicsBody {
  id: number;
  rigidBody: RAPIER.RigidBody;
  collider: RAPIER.Collider;
  x: number;
  y: number;
  vx: number;
  vy: number;
  grounded: boolean;
  halfHeight: number;
  radius: number;
}

/**
 * Fixed-timestep physics powered by Rapier.js (WASM).
 * Handles ground collision, arena boundaries, gravity, and fighter-to-fighter pushbox separation
 * so fighters never pass through each other, float, or clip through the floor.
 */
export class PhysicsSystem {
  private world: RAPIER.World | null = null;
  private initialized = false;
  private bodies: FighterPhysicsBody[] = [];
  private boundsX = 7.5;
  public readonly gravity = -29.5;

  public async init(): Promise<void> {
    if (this.initialized) return;
    await RAPIER.init();
    this.createWorld(7.5);
    this.initialized = true;
  }

  public createWorld(boundsX: number): void {
    this.boundsX = boundsX;
    if (this.world) {
      this.world.free();
    }
    this.bodies = [];
    this.world = new RAPIER.World({ x: 0, y: this.gravity, z: 0 });

    // Ground collider plane at y = 0
    const groundDesc = RAPIER.ColliderDesc.cuboid(boundsX + 5, 0.5, 6).setTranslation(0, -0.5, 0);
    this.world.createCollider(groundDesc);

    // Invisible arena boundary walls
    const leftWall = RAPIER.ColliderDesc.cuboid(0.5, 8, 6).setTranslation(-(boundsX + 0.5), 4, 0);
    const rightWall = RAPIER.ColliderDesc.cuboid(0.5, 8, 6).setTranslation(boundsX + 0.5, 4, 0);
    this.world.createCollider(leftWall);
    this.world.createCollider(rightWall);
  }

  public createFighterBody(id: number, startX: number, radius = 0.42, halfHeight = 0.88): FighterPhysicsBody {
    if (!this.world) throw new Error('PhysicsSystem not initialized');

    const bodyDesc = RAPIER.RigidBodyDesc.kinematicPositionBased().setTranslation(
      startX,
      halfHeight,
      0
    );
    const rigidBody = this.world.createRigidBody(bodyDesc);
    const colliderDesc = RAPIER.ColliderDesc.capsule(halfHeight - radius, radius);
    const collider = this.world.createCollider(colliderDesc, rigidBody);

    const fBody: FighterPhysicsBody = {
      id,
      rigidBody,
      collider,
      x: startX,
      y: 0,
      vx: 0,
      vy: 0,
      grounded: true,
      halfHeight,
      radius,
    };
    this.bodies.push(fBody);
    return fBody;
  }

  public setBounds(boundsX: number): void {
    this.boundsX = boundsX;
  }

  public step(dt: number): void {
    if (!this.world) return;

    // Integrate fighter kinematics cleanly in 2.5D plane (X/Y, Z=0)
    for (const b of this.bodies) {
      // Horizontal movement
      b.x += b.vx * dt;

      // Gravity & vertical integration
      if (!b.grounded || b.vy > 0) {
        b.vy += this.gravity * dt;
        b.y += b.vy * dt;
        if (b.y <= 0) {
          b.y = 0;
          b.vy = 0;
          b.grounded = true;
        } else {
          b.grounded = false;
        }
      }

      // Clamp to arena boundaries
      const maxX = this.boundsX - b.radius;
      if (b.x < -maxX) {
        b.x = -maxX;
        if (b.vx < 0) b.vx = 0;
      } else if (b.x > maxX) {
        b.x = maxX;
        if (b.vx > 0) b.vx = 0;
      }
    }

    // Resolve fighter-to-fighter pushbox separation (prevents passing through each other)
    if (this.bodies.length >= 2) {
      const a = this.bodies[0];
      const b = this.bodies[1];
      const minDist = a.radius + b.radius + 0.14;
      const dy = Math.abs(a.y - b.y);
      // Only push apart horizontally when vertical capsules overlap
      if (dy < 1.35) {
        const dx = b.x - a.x;
        const absDx = Math.abs(dx);
        if (absDx < minDist) {
          const overlap = (minDist - absDx) * 0.5;
          const dir = dx >= 0 ? 1 : -1;
          a.x -= dir * overlap;
          b.x += dir * overlap;

          // Re-clamp against arena walls and push the other fighter away from corner
          const maxX = this.boundsX - a.radius;
          if (a.x < -maxX) {
            const diff = -maxX - a.x;
            a.x = -maxX;
            b.x += diff;
          } else if (a.x > maxX) {
            const diff = a.x - maxX;
            a.x = maxX;
            b.x -= diff;
          }
          if (b.x < -maxX) {
            const diff = -maxX - b.x;
            b.x = -maxX;
            a.x += diff;
          } else if (b.x > maxX) {
            const diff = b.x - maxX;
            b.x = maxX;
            a.x -= diff;
          }
        }
      }
    }

    // Sync kinematic positions into Rapier world & step Rapier
    for (const b of this.bodies) {
      b.rigidBody.setNextKinematicTranslation({
        x: b.x,
        y: b.y + b.halfHeight,
        z: 0,
      });
    }
    this.world.timestep = dt;
    this.world.step();
  }

  public dispose(): void {
    if (this.world) {
      this.world.free();
      this.world = null;
    }
    this.bodies = [];
    this.initialized = false;
  }
}
