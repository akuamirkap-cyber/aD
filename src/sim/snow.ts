import * as THREE from "three";

/**
 * Height of the ploughed snowbank across the verge (m above the summer cross-section).
 * `ae` = absolute lateral offset from the centre line, `s` = distance along the stage. The bank
 * starts just outside the line the car uses, rises quickly, runs to the outer edge of the verge and
 * falls away behind it; its crest wanders along the stage like a real ploughed bank.
 * Pure function: shared by the mesh builder, the camera's ground and the stage dressing.
 */
export function snowBankHeight(ae: number, hw: number, sh: number, s: number): number {
  const a = hw + 1.5;
  const b = hw + sh + 0.2;
  if (ae <= a || ae >= b + 3) return 0;
  const t = (ae - a) / (b - a);
  const prof = t < 1 ? Math.sin(Math.min(1, t * 1.7) * Math.PI * 0.5) : 1 - (ae - b) / 3;
  const wob = 0.76 + 0.24 * Math.sin(s * 0.19) * Math.sin(s * 0.053 + 1.7) + 0.1 * Math.sin(s * 0.71 + 0.4);
  return 0.85 * prof * wob;
}

const VERT = /* glsl */ `
attribute vec4 aSeed;
uniform float uTime;
uniform vec3 uCam;
uniform vec3 uBox;
uniform float uScale;
varying float vA;
void main() {
  // every flake lives in a box that wraps around the camera, so the snowfall is endless and free
  vec3 p = aSeed.xyz * uBox;
  float fall = 1.2 + aSeed.w * 1.2;
  p.y -= uTime * fall;
  p.x += uTime * 1.3 + sin(uTime * 0.7 + aSeed.w * 40.0) * 0.55;
  p.z += uTime * 0.7 + cos(uTime * 0.5 + aSeed.w * 23.0) * 0.55;
  p = mod(p - uCam, uBox) - 0.5 * uBox;
  vec4 mv = viewMatrix * vec4(p + uCam, 1.0);
  float d = -mv.z;
  gl_Position = projectionMatrix * mv;
  float size = 0.036 + 0.052 * aSeed.w;
  gl_PointSize = clamp(size * uScale / max(d, 0.1), 1.0, 28.0);
  vec3 q = abs(p) / (0.5 * uBox);
  float edge = 1.0 - smoothstep(0.78, 1.0, max(q.x, max(q.y, q.z)));
  // nothing right in front of the lens (and nothing inside the cockpit)
  vA = edge * smoothstep(1.4, 3.6, d) * (0.5 + 0.5 * aSeed.w);
}`;

const FRAG = /* glsl */ `
precision highp float;
uniform vec3 uColor;
varying float vA;
void main() {
  float r = length(gl_PointCoord - 0.5);
  float a = smoothstep(0.5, 0.12, r) * vA;
  if (a < 0.01) discard;
  gl_FragColor = vec4(uColor, a * 0.9);
}`;

/** Gentle, endless snowfall around the camera (one draw call, animated entirely in the vertex shader). */
export class Snowfall {
  readonly points: THREE.Points;
  private mat: THREE.ShaderMaterial;
  private geo: THREE.BufferGeometry;

  constructor(count = 7000) {
    const seed = new Float32Array(count * 4);
    for (let i = 0; i < seed.length; i++) seed[i] = Math.random();
    this.geo = new THREE.BufferGeometry();
    this.geo.setAttribute("position", new THREE.BufferAttribute(new Float32Array(count * 3), 3));
    this.geo.setAttribute("aSeed", new THREE.BufferAttribute(seed, 4));
    this.geo.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 1e6);
    this.mat = new THREE.ShaderMaterial({
      vertexShader: VERT,
      fragmentShader: FRAG,
      uniforms: {
        uTime: { value: 0 },
        uCam: { value: new THREE.Vector3() },
        uBox: { value: new THREE.Vector3(72, 36, 72) },
        uScale: { value: 800 },
        uColor: { value: new THREE.Color(1.25, 1.27, 1.32) },
      },
      transparent: true,
      depthWrite: false,
      fog: false,
    });
    this.points = new THREE.Points(this.geo, this.mat);
    this.points.frustumCulled = false;
    this.points.renderOrder = 5;
  }

  update(camera: THREE.PerspectiveCamera, time: number, bufferHeight: number) {
    const u = this.mat.uniforms;
    u.uTime.value = time;
    u.uCam.value.copy(camera.position);
    u.uScale.value = bufferHeight / (2 * Math.tan((camera.fov * Math.PI) / 360));
  }

  dispose() {
    this.geo.dispose();
    this.mat.dispose();
  }
}
