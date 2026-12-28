# SHADOW REIGN — Asset & Library Licence Documentation

All assets and libraries bundled with SHADOW REIGN are free, open-licensed, and require no paid APIs or subscriptions.

## 3D Rigged Humanoid Models (`public/assets/models/`)

| File | Source | Licence | Usage |
|---|---|---|---|
| `xbot.glb` | Three.js Official Examples (`mrdoob/three.js`) | MIT License | Base rigged Mixamo humanoid skeleton for **FROST** (customized with procedural PBR armor textures & bone-attached sculpted ice gear) |
| `soldier.glb` | Three.js Official Examples (`mrdoob/three.js`) | MIT License | Base rigged Mixamo humanoid skeleton for **INFERNO** and **TITAN** (customized with distinct proportions, procedural PBR armor & bone-attached sculpted gear) |
| `michelle.glb` | Three.js Official Examples (`mrdoob/three.js`) | MIT License | Base rigged Mixamo humanoid skeleton for **NYX** (customized with dark-purple PBR outfit & bone-attached sculpted shadow crown/bracers) |

## Procedural Assets (100% Original, Generated at Runtime)

- **PBR Textures** (`src/engine/AssetManager.ts`): Albedo, bump, and roughness canvas textures for temple stonework, volcanic rock, wet cyber rooftop panels, glacial ice, and brushed fighter armor.
- **GLSL Shaders** (`src/vfx/Shaders.ts`): Custom cinematic color-grading/vignette/chromatic-aberration post-processing shader, animated molten lava shader, volumetric ground mist shader, and shockwave ring shader.
- **Audio & Music** (`src/audio/AudioSystem.ts`): Original synthesized WAV sound effects (punches, kicks, blocks, guard breaks, footsteps, elemental specials, ultimates, KO booms, round gongs, UI cues) and dark cinematic combat music played through Howler.js.

## Open-Source Libraries

- **Three.js** — MIT License
- **@dimforge/rapier3d-compat** — Apache-2.0 License
- **Howler.js** — MIT License
- **Vite** — MIT License
- **TypeScript** — Apache-2.0 License
- **Vitest** — MIT License

## Custom Asset Drop-In Pipeline

If you wish to replace the base humanoid rigs with bespoke AAA character sculpts (e.g., from Blender / Mixamo), drop Mixamo-rigged GLB files into:
- `public/assets/characters/frost/model.glb`
- `public/assets/characters/inferno/model.glb`
- `public/assets/characters/nyx/model.glb`
- `public/assets/characters/titan/model.glb`
