import * as THREE from "three";

/**
 * Camera occlusion fade for vegetation: foliage that sits between the camera and the car (or right
 * next to the lens) is dissolved with a screen-space dither, so the car never disappears behind a
 * tree and off-road cameras never "clip" into a trunk. Shared uniforms, updated once per frame.
 */
export const OCCLUSION = {
  uOccCam: { value: new THREE.Vector3(0, -1e5, 0) },
  uOccCar: { value: new THREE.Vector3(0, -1e5, 0) },
};

type Shader = { uniforms: Record<string, THREE.IUniform>; vertexShader: string; fragmentShader: string };

export function applyOcclusionFade(sh: Shader) {
  sh.uniforms.uOccCam = OCCLUSION.uOccCam;
  sh.uniforms.uOccCar = OCCLUSION.uOccCar;
  sh.vertexShader = sh.vertexShader
    .replace("#include <common>", "#include <common>\nvarying vec3 vOccW;")
    .replace(
      "#include <project_vertex>",
      `#include <project_vertex>
      #ifdef USE_INSTANCING
      vOccW = (modelMatrix * instanceMatrix * vec4(transformed, 1.0)).xyz;
      #else
      vOccW = (modelMatrix * vec4(transformed, 1.0)).xyz;
      #endif`
    );
  sh.fragmentShader = sh.fragmentShader
    .replace(
      "#include <common>",
      `#include <common>
      varying vec3 vOccW;
      uniform vec3 uOccCam;
      uniform vec3 uOccCar;
      // 4x4 ordered (Bayer) dither: a clean, even screen-door fade instead of noisy sparkle
      float occDither(vec2 p) {
        ivec2 q = ivec2(mod(floor(p), 4.0));
        int i = q.x + q.y * 4;
        float b[16] = float[16](0.0, 8.0, 2.0, 10.0, 12.0, 4.0, 14.0, 6.0, 3.0, 11.0, 1.0, 9.0, 15.0, 7.0, 13.0, 5.0);
        return (b[i] + 0.5) / 16.0;
      }`
    )
    .replace(
      "#include <clipping_planes_fragment>",
      `#include <clipping_planes_fragment>
      {
        vec3 sc = uOccCar - uOccCam;
        float L2 = max(dot(sc, sc), 1.0);
        float t = clamp(dot(vOccW - uOccCam, sc) / L2, 0.0, 1.0);
        float d = length(vOccW - (uOccCam + sc * t));
        // cone from the lens to just short of the car
        float camDist = length(vOccW - uOccCam);
        float lineK = (1.0 - smoothstep(0.84, 0.96, t)) * (1.0 - smoothstep(2.4 + 2.8 * t, 4.6 + 4.0 * t, d)) * (1.0 - smoothstep(95.0, 145.0, camDist));
        float nearK = 1.0 - smoothstep(5.5, 12.0, camDist);
        if (occDither(gl_FragCoord.xy) < max(lineK, nearK) * 0.98) discard;
      }`
    );
}
