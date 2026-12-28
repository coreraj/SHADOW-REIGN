import * as THREE from 'three';

/**
 * Custom GLSL Cinematic Post-Processing Shader:
 * - Subtle dark-cinema color grading (cool shadows, warm crimson/gold highlights)
 * - Vignette
 * - Subtle film grain
 * - Dynamic hit chromatic aberration & slow-mo desaturation/tint
 */
export const CinematicGradeShader = {
  uniforms: {
    tDiffuse: { value: null as THREE.Texture | null },
    uTime: { value: 0 },
    uVignetteStrength: { value: 0.42 },
    uChromaticAberration: { value: 0.0 },
    uDesaturation: { value: 0.0 },
    uFlashColor: { value: new THREE.Color(0x000000) },
    uFlashIntensity: { value: 0.0 },
  },
  vertexShader: /* glsl */ `
    varying vec2 vUv;
    void main() {
      vUv = uv;
      gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
    }
  `,
  fragmentShader: /* glsl */ `
    uniform sampler2D tDiffuse;
    uniform float uTime;
    uniform float uVignetteStrength;
    uniform float uChromaticAberration;
    uniform float uDesaturation;
    uniform vec3 uFlashColor;
    uniform float uFlashIntensity;
    varying vec2 vUv;

    float rand(vec2 co) {
      return fract(sin(dot(co.xy, vec2(12.9898, 78.233))) * 43758.5453);
    }

    void main() {
      vec2 centered = vUv - 0.5;
      float dist = length(centered);

      // Chromatic aberration on heavy impact
      vec2 offset = centered * uChromaticAberration * 0.02;
      float r = texture2D(tDiffuse, vUv + offset).r;
      float g = texture2D(tDiffuse, vUv).g;
      float b = texture2D(tDiffuse, vUv - offset).b;
      vec3 col = vec3(r, g, b);

      // Subtle S-curve contrast & dark cinematic grading
      col = pow(max(col, vec3(0.0)), vec3(1.04));
      float luma = dot(col, vec3(0.299, 0.587, 0.114));
      // Cool shadows, warm highlights
      vec3 shadowTint = vec3(0.94, 0.97, 1.06);
      vec3 highTint = vec3(1.05, 1.01, 0.96);
      col *= mix(shadowTint, highTint, smoothstep(0.15, 0.75, luma));

      // Slow-motion / finisher desaturation
      col = mix(col, vec3(luma), uDesaturation);

      // Impact / ultimate flash
      col = mix(col, uFlashColor, uFlashIntensity);

      // Vignette
      float vig = smoothstep(0.35, 0.95, dist);
      col *= 1.0 - vig * uVignetteStrength;

      // Subtle film grain
      float grain = (rand(vUv * 512.0 + fract(uTime)) - 0.5) * 0.004;
      col += grain;

      gl_FragColor = vec4(clamp(col, 0.0, 1.0), 1.0);
    }
  `,
};

/**
 * Animated molten lava shader for Hell's Kingdom arena
 */
export function createLavaMaterial(): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    uniforms: {
      uTime: { value: 0 },
    },
    vertexShader: /* glsl */ `
      varying vec2 vUv;
      varying vec3 vWorldPos;
      void main() {
        vUv = uv;
        vec4 wp = modelMatrix * vec4(position, 1.0);
        vWorldPos = wp.xyz;
        gl_Position = projectionMatrix * viewMatrix * wp;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uTime;
      varying vec2 vUv;
      varying vec3 vWorldPos;

      float hash(vec2 p) {
        return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453123);
      }

      float noise(vec2 p) {
        vec2 i = floor(p);
        vec2 f = fract(p);
        vec2 u = f * f * (3.0 - 2.0 * f);
        return mix(
          mix(hash(i + vec2(0.0, 0.0)), hash(i + vec2(1.0, 0.0)), u.x),
          mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), u.x),
          u.y
        );
      }

      float fbm(vec2 p) {
        float v = 0.0;
        float a = 0.5;
        for (int i = 0; i < 4; i++) {
          v += a * noise(p);
          p *= 2.04;
          a *= 0.5;
        }
        return v;
      }

      void main() {
        vec2 p = vWorldPos.xz * 0.22;
        float n1 = fbm(p + vec2(uTime * 0.14, uTime * 0.08));
        float n2 = fbm(p * 1.8 - vec2(uTime * 0.09, -uTime * 0.16) + n1 * 1.4);
        float heat = smoothstep(0.28, 0.78, n2);

        vec3 crust = vec3(0.09, 0.03, 0.02);
        vec3 magma = vec3(0.85, 0.15, 0.02);
        vec3 core  = vec3(1.6, 0.75, 0.12);

        vec3 col = mix(crust, magma, smoothstep(0.15, 0.55, heat));
        col = mix(col, core, smoothstep(0.58, 0.92, heat));

        // Distance fade into volcanic fog
        float dist = length(vWorldPos.xz);
        float fade = 1.0 - smoothstep(14.0, 46.0, dist);
        col = mix(vec3(0.10, 0.025, 0.015), col, fade);

        gl_FragColor = vec4(col, 1.0);
      }
    `,
  });
}

/**
 * Volumetric-style ground mist / atmospheric fog plane shader
 */
export function createGroundMistMaterial(color: number, opacity = 0.24): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    uniforms: {
      uTime: { value: 0 },
      uColor: { value: new THREE.Color(color) },
      uOpacity: { value: opacity },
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
      uniform vec3 uColor;
      uniform float uOpacity;
      varying vec2 vUv;

      float hash(vec2 p) {
        return fract(sin(dot(p, vec2(41.1, 289.7))) * 43758.5453);
      }
      float noise(vec2 p) {
        vec2 i = floor(p);
        vec2 f = fract(p);
        vec2 u = f * f * (3.0 - 2.0 * f);
        return mix(
          mix(hash(i), hash(i + vec2(1.0, 0.0)), u.x),
          mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), u.x),
          u.y
        );
      }

      void main() {
        vec2 uv = vUv * 5.0;
        float n = noise(uv + vec2(uTime * 0.12, uTime * 0.04)) * 0.6
                + noise(uv * 2.1 - vec2(uTime * 0.08, 0.0)) * 0.4;
        float edge = 1.0 - smoothstep(0.18, 0.5, length(vUv - 0.5));
        float alpha = smoothstep(0.32, 0.78, n) * edge * uOpacity;
        gl_FragColor = vec4(uColor, alpha);
      }
    `,
  });
}

/**
 * Shockwave ring shader for ground slams, ultimates, and guard breaks
 */
export function createShockwaveMaterial(color: number): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    blending: THREE.AdditiveBlending,
    uniforms: {
      uColor: { value: new THREE.Color(color) },
      uProgress: { value: 0.0 },
    },
    vertexShader: /* glsl */ `
      varying vec2 vUv;
      void main() {
        vUv = uv;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      uniform vec3 uColor;
      uniform float uProgress;
      varying vec2 vUv;
      void main() {
        float dist = length(vUv - 0.5) * 2.0;
        float ring = smoothstep(uProgress - 0.14, uProgress, dist)
                   * (1.0 - smoothstep(uProgress, uProgress + 0.08, dist));
        float alpha = ring * (1.0 - uProgress);
        gl_FragColor = vec4(uColor * 1.8, alpha);
      }
    `,
  });
}
