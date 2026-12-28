# SHADOW REIGN — Asset and library credits

The temple textures are CC0. The bundled fallback character models require individual rights verification.

## 3D Rigged Humanoid Models (`public/assets/models/`)

| File | Source | Status | Usage |
|---|---|---|---|
| `xbot.glb` | Three.js examples | Bundled fallback | Frost, mannequin rig |
| `soldier.glb` | Three.js examples | Bundled fallback | Inferno and Titan, shared soldier rig |
| `michelle.glb` | Three.js examples | Bundled fallback | Nyx, human rig |

The library licence alone does not establish the rights to individual models. Verify the original rights and redistribution terms before shipping the bundled fallback rigs.

## Temple textures

Poly Haven, CC0. The maps are bundled locally under `public/assets/temple/`.

- [Stone Floor](https://polyhaven.com/a/stone_floor), 2K diffuse, OpenGL normal and packed AO/roughness/metallic maps (`diff.jpg`, `nor_gl.jpg`, `arm.jpg`).
- [Kloppenheim 02](https://polyhaven.com/a/kloppenheim_02), 2K HDR panorama (`sky.hdr`).

## Procedural Assets (100% Original, Generated at Runtime)

- **PBR Textures** (`src/engine/AssetManager.ts`): Albedo, bump, and roughness canvas textures for volcanic rock, wet cyber rooftop panels, and glacial ice.
- **GLSL Shaders** (`src/vfx/Shaders.ts`): Custom cinematic color-grading/vignette/chromatic-aberration post-processing shader, animated molten lava shader, volumetric ground mist shader, and shockwave ring shader.
- **Audio & Music** (`src/audio/AudioSystem.ts`): Original synthesized WAV sound effects (punches, kicks, blocks, guard breaks, footsteps, elemental specials, ultimates, KO booms, round gongs, UI cues) and dark cinematic combat music played through Howler.js.

## Open-Source Libraries

- **Three.js** â€” MIT License
- **@dimforge/rapier3d-compat** â€” Apache-2.0 License
- **Howler.js** â€” MIT License
- **Vite** â€” MIT License
- **TypeScript** â€” Apache-2.0 License
- **Vitest** â€” MIT License

## Custom Asset Drop-In Pipeline

Use an original licensed humanoid GLB with a +Z facing neutral pose, Y up and Mixamo bone names. Include both toe bones, skin weights, PBR textures, and in-place animation clips on the same skeleton. Place it in one of these locations.
- `public/assets/characters/frost/model.glb`
- `public/assets/characters/inferno/model.glb`
- `public/assets/characters/nyx/model.glb`
- `public/assets/characters/titan/model.glb`

The loader preserves authored materials. It selects matching embedded clips by name, using the procedural pose for missing states. Use `idle`, `walk_forward`, `walk_backward`, `dash_forward`, `dash_backward`, `jump`, `fall`, `land`, `crouch`, `punch_light`, `punch_heavy`, `kick_light`, `kick_heavy`, `uppercut`, `sweep`, `air_attack`, `block`, `block_crouch`, `dodge`, `special`, `ultimate`, `hit_light`, `hit_heavy`, `hit_body`, `hit_low`, `stagger`, `knockdown`, `getup`, `ko`, `intro`, and `victory`. Match the contact phase in AnimationStateMachine.ts when authoring attacks. Physics controls translation.

For production, commission distinct heads, hands, hair, wardrobe and material sets for each fighter. Source in-place martial arts capture with explicit browser-game redistribution rights, then retarget and bake the clips before packaging. The fallback rigs lack the facial controls and wardrobe needed for this work.
