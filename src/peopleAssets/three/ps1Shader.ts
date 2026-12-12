import * as THREE from 'three';
import { RenderStyleMode } from '../types/character';
import { getPS1FabricAtlasTexture, getPonchoPlasticTexture } from './textures';

export interface PS1ShaderUniforms {
  uJitterAmount: { value: number };
  uColorQuantize: { value: number };
}

export const sharedPS1Uniforms: PS1ShaderUniforms = {
  uJitterAmount: { value: 0.35 },
  uColorQuantize: { value: 0.4 },
};

export function applyStyleModeToUniforms(mode: RenderStyleMode, customJitter?: number) {
  if (mode === 'art-of-rally') {
    sharedPS1Uniforms.uJitterAmount.value = customJitter ?? 0.0;
    sharedPS1Uniforms.uColorQuantize.value = 0.0;
  } else if (mode === 'hybrid') {
    sharedPS1Uniforms.uJitterAmount.value = customJitter ?? 0.28;
    sharedPS1Uniforms.uColorQuantize.value = 0.38;
  } else {
    // ps1-retro
    sharedPS1Uniforms.uJitterAmount.value = customJitter ?? 0.78;
    sharedPS1Uniforms.uColorQuantize.value = 0.95;
  }
}

function enhanceMaterialWithPS1Shader(mat: THREE.MeshStandardMaterial, cacheKey: string) {
  mat.customProgramCacheKey = () => cacheKey;
  mat.onBeforeCompile = (shader) => {
    shader.uniforms.uJitterAmount = sharedPS1Uniforms.uJitterAmount;
    shader.uniforms.uColorQuantize = sharedPS1Uniforms.uColorQuantize;

    shader.vertexShader =
      `uniform float uJitterAmount;\n` +
      shader.vertexShader.replace(
        '#include <project_vertex>',
        `#include <project_vertex>
        if (uJitterAmount > 0.001) {
          vec2 snapGrid = mix(vec2(960.0, 720.0), vec2(180.0, 135.0), clamp(uJitterAmount, 0.0, 1.0));
          vec4 snappedPos = gl_Position;
          snappedPos.xyz /= snappedPos.w;
          snappedPos.xy = floor(snapGrid * snappedPos.xy + 0.5) / snapGrid;
          snappedPos.xyz *= snappedPos.w;
          gl_Position = snappedPos;
        }`
      );

    shader.fragmentShader =
      `uniform float uColorQuantize;\n` +
      `float bayer4x4(vec2 pos) {
        ivec2 p = ivec2(mod(pos, 4.0));
        int index = p.x + p.y * 4;
        float m[16];
        m[0] = 0.0;  m[1] = 8.0;  m[2] = 2.0;  m[3] = 10.0;
        m[4] = 12.0; m[5] = 4.0;  m[6] = 14.0; m[7] = 6.0;
        m[8] = 3.0;  m[9] = 11.0; m[10] = 1.0; m[11] = 9.0;
        m[12] = 15.0; m[13] = 7.0; m[14] = 13.0; m[15] = 5.0;
        for (int i = 0; i < 16; i++) {
          if (i == index) return (m[i] / 16.0) - 0.5;
        }
        return 0.0;
      }\n` +
      shader.fragmentShader.replace(
        '#include <dithering_fragment>',
        `#include <dithering_fragment>
        if (uColorQuantize > 0.001) {
          float levels = mix(64.0, 24.0, clamp(uColorQuantize, 0.0, 1.0));
          float dither = bayer4x4(gl_FragCoord.xy) * (1.15 / levels);
          vec3 qColor = floor((gl_FragColor.rgb + dither) * levels + 0.5) / levels;
          gl_FragColor.rgb = mix(gl_FragColor.rgb, clamp(qColor, 0.0, 1.0), clamp(uColorQuantize, 0.0, 1.0));
        }`
      );
  };
}

let cachedCharacterMaterial: THREE.MeshStandardMaterial | null = null;
let cachedPonchoMaterial: THREE.MeshStandardMaterial | null = null;

export function getSpectatorBodyMaterial(): THREE.MeshStandardMaterial {
  if (cachedCharacterMaterial) return cachedCharacterMaterial;

  const mat = new THREE.MeshStandardMaterial({
    name: 'RallySpectator_StylizedPS1',
    map: getPS1FabricAtlasTexture(),
    vertexColors: true,
    flatShading: true,
    roughness: 0.88,
    metalness: 0.02,
  });

  enhanceMaterialWithPS1Shader(mat, 'ps1-rally-spectator-body-v1');
  cachedCharacterMaterial = mat;
  return mat;
}

export function getSpectatorPonchoMaterial(): THREE.MeshStandardMaterial {
  if (cachedPonchoMaterial) return cachedPonchoMaterial;

  const mat = new THREE.MeshStandardMaterial({
    name: 'RallySpectator_RainPoncho',
    map: getPonchoPlasticTexture(),
    vertexColors: true,
    flatShading: true,
    transparent: true,
    opacity: 0.54,
    roughness: 0.32,
    metalness: 0.05,
    side: THREE.DoubleSide,
    depthWrite: false,
  });

  enhanceMaterialWithPS1Shader(mat, 'ps1-rally-spectator-poncho-v1');
  cachedPonchoMaterial = mat;
  return mat;
}
