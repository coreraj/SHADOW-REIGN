# SHADOW REIGN — Premium 3D Fighting Game

**SHADOW REIGN** is an original dark-cinematic 3D fighting game built with **Three.js**, **TypeScript**, **Vite**, **Rapier.js (WASM)**, **Howler.js**, and custom **GLSL shaders**.

## Features

- **4 Original Rigged 3D Fighters** built on Mixamo humanoid skeletons (`SkinnedMesh` + bone-attached sculpted armor & PBR materials):
  - **FROST** (*The Ice Assassin*) — Fast martial arts, Cryo Lance projectile, freeze stun, Absolute Zero Shatter ultimate, Permafrost Execution finisher.
  - **INFERNO** (*The Fire Warrior*) — Heavy aggressive power, Hellfire Orb projectile, Cataclysm Nova ground eruption, Ashes to Oblivion finisher.
  - **NYX** (*The Shadow Queen*) — Ultra-agile flurry combos, Phantom Blink teleport behind opponent, Eclipse Tempest ultimate, Void Rend finisher.
  - **TITAN** (*The Destroyer*) — Colossus build, heavy stone/steel armor, Tectonic Slam shockwave, Worldbreaker Quake ultimate, Monolith Crush finisher.
- **29 Skeletal Fighting Animations** driven by `THREE.AnimationMixer` with smooth `crossFadeTo` blending: idle breathing, forward/backward walks, dashes, jump/fall/land, crouch, light/heavy punches & kicks, uppercut, low sweep, air attack, standing/crouching block, dodge, specials, ultimates, hit reactions, stagger, knockdown, get-up, KO, intro, and victory.
- **Frame-Accurate Combat System**: Startup / active / recovery frames, bone-tracked hitboxes, high/mid/low guard rules, guard breaks, combo proration, anti-spam scaling, input buffering, cancel windows, hit-stop, and slow-motion.
- **Cinematic Finishing Moves ("FINISH THEM!")**: Match-deciding KOs trigger a dramatic slow-motion daze window where pressing `[U]` or `[I]` launches a character-specific cinematic execution.
- **4 Detailed 3D Arenas**: *Abandoned Temple*, *Hell's Kingdom* (GLSL molten lava), *Cyber City* (wet rooftop reflections, rain, aerial traffic), and *Frozen Realm*.
- **Tactical Enemy AI**: Easy, Normal, Hard, and Expert profiles with spacing, combos, whiff punishing, blocking, dodging, and natural mistakes.
- **Game Modes**: Player vs AI, Arcade Ladder, Local Two Player, and Training Mode.
- **Pooled Blood & VFX System**: Directional blood bursts, floor blood decals with automatic fade/cleanup, elemental particles, impact sparks, shockwaves, and configurable blood intensity (`Off` / `Low` / `Medium` / `High`).
- **Performance & Graphics Settings**: Low / Medium / High / Ultra presets, adjustable shadow quality, render resolution slider, post-processing toggle, and live FPS counter.

## Installation & Commands

```bash
# Install dependencies
npm install

# Run local development server (http://localhost:5173)
npm run dev

# Run unit tests
npm test

# Type-check & build for production
npm run build

# Preview production build
npm run preview
```

## Controls

### Player 1 (Default — Configurable in Controls Menu)
| Action | Key |
|---|---|
| Move Left / Right | `A` / `D` |
| Jump | `W` |
| Crouch | `S` |
| Light / Heavy Punch | `J` (Hold Forward + `J` for Heavy, `S` + `J` for Uppercut) |
| Light / Heavy Kick | `K` (Hold Forward + `K` for Heavy, `S` + `K` for Low Sweep) |
| Block | `L` (Hold `S` + `L` to Crouch-Block low sweeps) |
| Special Attack (30 Energy) | `U` |
| Ultimate Attack (100 Energy) | `I` |
| Dash / Evasive Dodge | `Space` (Direction + `Space` to Dash, Neutral `Space` to Back-Dodge) |
| Pause | `Escape` |

### Player 2 (Local 2P Default)
- **Move**: `Arrow Keys` · **Punch**: `Numpad 1` · **Kick**: `Numpad 2` · **Block**: `Numpad 3` · **Special**: `Numpad 4` · **Ultimate**: `Numpad 5` · **Dash**: `Numpad 0`
- **Gamepads**: Standard HTML5 Gamepad API controllers are automatically detected for Player 1 and Player 2.

## Custom Character Asset Integration Pipeline

SHADOW REIGN automatically checks for custom rigged GLB models before loading its bundled humanoid rigs. To drop in custom Mixamo-rigged character models:
1. Place a rigged `.glb` file at `public/assets/characters/<fighterId>/model.glb` (`frost`, `inferno`, `nyx`, or `titan`).
2. Ensure the skeleton uses standard Mixamo bone naming (`mixamorig:Hips`, `Spine`, `RightArm`, `LeftUpLeg`, etc.).
3. Reload the game — `AssetManager` and `CharacterBuilder` will automatically bind all 29 skeletal animations, hitboxes, and materials to your custom model.
