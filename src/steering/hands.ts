import * as T from "three";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import { refineHand } from "./handGeometry";
import { RIM_RADIUS, rimCenter, rimThickness } from "./wheel";
import type { Materials } from "./materials";

import { fitNail } from "./nails";
import { leverGrip, type LeverContact } from "./leverGrip";
import { fitLeverPads, type HandleHull } from "./leverContact";
import { fitWindowFingerShape } from "./windowFingerShape";
import {
  chains,
  digits,
  frame,
  neutralSillAnchor,
  relativePose,
  solveChain,
  vec,
  windowPosture,
  type BonePose as Pose,
} from "./handPostures";

export { solveChain };

export async function createHand(
  side: -1 | 1,
  materials: Materials,
  wheel: T.Group,
  assembly: T.Group,
) {
  const [gltf] = await Promise.all([
    new GLTFLoader().loadAsync(
      `/assets/hand-${side === -1 ? "left" : "right"}.gltf`,
    ),
    materials.surfacesReady,
  ]);
  const hand = gltf.scene;
  let mesh!: T.SkinnedMesh;
  hand.traverse((o) => {
    if ((o as T.SkinnedMesh).isSkinnedMesh) mesh = o as T.SkinnedMesh;
  });
  const originalGeometry = mesh.geometry;
  const { geometry, wristLoop } = refineHand(originalGeometry);
  const handScale = 1.14;
  const skinPoints = geometry.getAttribute("position"),
    skinNormals = geometry.getAttribute("normal");
  // Shape the four metacarpal ridges in bind space; their highlights then
  // follow the back of the hand rather than being painted onto the screen.
  const knuckles = digits
    .slice(0, 4)
    .map(
      (digit) =>
        mesh.skeleton.bones.find((b) => b.name === `${digit}-phalanx-proximal`)!
          .position,
    );
  const wrist = mesh.skeleton.bones.find((b) => b.name === "wrist")!.position;
  for (let i = 0; i < skinPoints.count; i++) {
    const point = vec().fromBufferAttribute(skinPoints, i);
    const back = T.MathUtils.smoothstep(skinNormals.getX(i) * side, 0.2, 0.85);
    let relief = 0;
    for (const knuckle of knuckles) {
      const t = T.MathUtils.clamp(
        (wrist.y - point.y) / (wrist.y - knuckle.y),
        0,
        1,
      );
      const z = T.MathUtils.lerp(wrist.z, knuckle.z, 0.16 + t * 0.84);
      relief +=
        0.00085 *
        Math.sin(t * Math.PI) *
        Math.exp(-((point.z - z) ** 2) / 0.000014);
      relief +=
        0.0013 *
        Math.exp(
          -((point.y - knuckle.y) ** 2 + (point.z - knuckle.z) ** 2) / 0.000089,
        );
    }
    point.x += side * back * relief;
    point.multiplyScalar(handScale);
    skinPoints.setXYZ(i, point.x, point.y, point.z);
  }
  geometry.computeVertexNormals();
  for (const bone of mesh.skeleton.bones)
    bone.position.multiplyScalar(handScale);
  hand.updateMatrixWorld(true);
  mesh.skeleton.calculateInverses();
  mesh.geometry = geometry;
  originalGeometry.dispose();
  (mesh.material as T.Material).dispose();
  const handSkin = materials.skin.clone();
  const surfacePlanes = `
    #include <normal_fragment_maps>
    vec3 anatomicalPlane = normalize(cross(dFdx(vViewPosition), dFdy(vViewPosition)));
    normal = normalize(mix(normal, anatomicalPlane * sign(dot(normal, anatomicalPlane)), 0.32));
  `;
  // A final contact projection models pad compression against the elliptical
  // rim. It acts after skinning, so fine skin detail cannot sink into leather.
  const contactProjection = `
    vec2 radial = normalize(transformed.xy);
    float sectionRadius = 0.0161 + 0.0034 * pow(abs(radial.x), 5.0);
    vec3 offset = transformed - vec3(radial * 0.166, 0.0);
    offset.z /= 1.08;
    float separation = length(offset) - sectionRadius;
    if (separation < 0.00012) {
      offset *= (sectionRadius + 0.00012) / max(length(offset), 0.0001);
      offset.z *= 1.08;
      transformed = vec3(radial * 0.166, 0.0) + offset;
    }
  `;
  handSkin.onBeforeCompile = (shader) => {
    shader.vertexShader =
      "varying float vPadContact;\n" +
      shader.vertexShader.replace(
        "#include <skinning_vertex>",
        `#include <skinning_vertex>\n${contactProjection}\nvPadContact = smoothstep(0.0, 0.019, separation);`,
      );
    shader.fragmentShader =
      "varying float vPadContact;\n" +
      shader.fragmentShader.replace(
        "#include <color_fragment>",
        "#include <color_fragment>\ndiffuseColor.rgb *= mix(vec3(0.72, 0.62, 0.56), vec3(1.), vPadContact);",
      );
    shader.fragmentShader = shader.fragmentShader.replace(
      "#include <normal_fragment_maps>",
      surfacePlanes,
    );
  };
  mesh.material = handSkin;
  mesh.customDepthMaterial = new T.MeshDepthMaterial({
    depthPacking: T.RGBADepthPacking,
  });
  mesh.customDepthMaterial.onBeforeCompile = (shader) => {
    shader.vertexShader = shader.vertexShader.replace(
      "#include <skinning_vertex>",
      `#include <skinning_vertex>\n${contactProjection}`,
    );
  };
  mesh.castShadow = mesh.receiveShadow = true;
  mesh.frustumCulled = false;
  const bones = new Map<string, T.Bone>(),
    rest = new Map<string, Pose>();
  mesh.skeleton.bones.forEach((bone) => {
    bones.set(bone.name, bone);
    rest.set(bone.name, {
      p: bone.getWorldPosition(vec()),
      q: bone.getWorldQuaternion(new T.Quaternion()),
    });
  });
  const nailMaterial = materials.nail.clone();
  nailMaterial.onBeforeCompile = (shader) => {
    shader.vertexShader = shader.vertexShader.replace(
      "#include <skinning_vertex>",
      `#include <skinning_vertex>\n${contactProjection.replace(/0\.00012/g, "0.00038")}`,
    );
  };
  const windowSurfaces: T.SkinnedMesh[] = side === -1 ? [mesh] : [];
  const contactSurfaces: T.SkinnedMesh[] = side === 1 ? [mesh] : [];
  const contactIndices: Partial<Record<"gear" | "brake", number>> = {};
  chains.forEach((chain, i) => {
    let parent = bones.get("wrist")!;
    chain.forEach((name) => {
      const b = bones.get(name)!;
      parent.attach(b);
      parent = b;
    });
    const distal = chain[chain.length - 2],
      tip = chain[chain.length - 1];
    const nail = fitNail(
      mesh,
      rest.get(distal)!.p,
      rest.get(tip)!.p,
      side,
      digits[i],
      nailMaterial,
    );
    if (side === -1) windowSurfaces.push(nail);
    else contactSurfaces.push(nail);
  });
  windowSurfaces.forEach((surface) => fitWindowFingerShape(surface, rest));
  const rp = (name: string) => rest.get(name)!.p;
  const middle = rp("middle-finger-phalanx-proximal");
  const restAcross = rp("pinky-finger-phalanx-proximal")
    .clone()
    .sub(rp("index-finger-phalanx-proximal"))
    .normalize();
  const restFrame = frame(middle.clone().sub(rp("wrist")), restAcross);
  const absolute = new Map<string, Pose>();
  const sillPose = side < 0 ? windowPosture(rest, restFrame) : null;
  const controls =
    side > 0
      ? {
          gear: leverGrip(rest, restFrame, restAcross, "gear"),
          brake: leverGrip(rest, restFrame, restAcross, "brake"),
        }
      : null;
  const openPose = relativePose(rest);
  const windowAnchor = neutralSillAnchor.clone();
  const windowOrientation = new T.Quaternion();
  const steeringAxis = vec(0, 0, 1);
  let contactError = 0,
    lengthError = 0;

  function pose(
    grip: number,
    angle: number,
    restBlend = 0,
    control?: LeverContact,
    slip = 0,
  ) {
    const load = Math.sin(angle) * side;
    const forward = vec(side * (-0.235 + load * 0.012), 0.855, -0.47);
    forward.applyAxisAngle(steeringAxis, -angle * 0.31);
    const palmFrame = frame(forward, vec(side * 0.48, -0.8, -0.4));
    const orient = palmFrame.multiply(restFrame.clone().invert());
    const anchor = vec(side * (RIM_RADIUS + 0.0255), -0.0015, 0.0025);
    const transformed = (p: T.Vector3) =>
      p.clone().sub(middle).applyQuaternion(orient).add(anchor);
    rest.forEach((r, name) =>
      absolute.set(name, {
        p: transformed(r.p),
        q: orient.clone().multiply(r.q),
      }),
    );
    // Oppose the thumb at its saddle joint. The thumb pad crosses the front
    // spoke while the knuckles and four curled fingers stay outside/behind it.
    contactError = 0;
    lengthError = 0;
    chains.forEach((chain, finger) => {
      const thumb = finger === 4;
      const names = thumb ? chain : chain.slice(1);
      const lengths = names
        .slice(1)
        .map((name, j) => rp(name).distanceTo(rp(names[j])));
      let points: T.Vector3[], target: T.Vector3;
      let across = vec(0, -1, 0);
      if (!thumb) {
        const y = [0.0215, -0.001, -0.03, -0.05][finger];
        const a =
          side === 1
            ? Math.asin(y / RIM_RADIUS)
            : Math.PI - Math.asin(y / RIM_RADIUS);
        const c = rimCenter(a + slip).applyAxisAngle(steeringAxis, -slip),
          n = vec(Math.cos(a), Math.sin(a), 0);
        across = vec(Math.sin(a) * side, -Math.cos(a) * side, 0);
        const r = rimThickness(a + slip),
          ease = 1 - grip;
        const pad = [0.0104, 0.011, 0.0097, 0.0082][finger] + ease * 0.0007;
        const skinClearance = [1, 0.8, 0.66].map((k) => r * 1.045 + pad * k);
        const radius = Math.hypot(skinClearance[0], lengths[0] * 0.52);
        const around = -0.11 - finger * 0.105 + ease * 0.045 + load * 0.012;
        const section = new T.Vector2(
          Math.cos(around),
          Math.sin(around),
        ).multiplyScalar(radius);
        const at = () =>
          c
            .clone()
            .addScaledVector(n, section.x)
            .add(vec(0, 0, section.y));
        points = [at()];
        // Tangent phalanges circumscribe the leather section. Merely putting
        // the joints on a circle lets the middle of a long bone cut the rim.
        lengths.forEach((length, j) => {
          const radial = section.clone().normalize();
          const cosine = Math.min(1, skinClearance[j] / section.length());
          const tangent = new T.Vector2(radial.y, -radial.x)
            .multiplyScalar(cosine)
            .addScaledVector(
              radial,
              -Math.sqrt(Math.max(0, 1 - cosine * cosine)),
            );
          section.addScaledVector(tangent, length);
          points.push(at());
        });
        target = points[3].clone();
        solveChain(points, lengths, target);
      } else {
        target = vec(
          side * (0.126 + (1 - grip) * 0.0012),
          0.0285 + (1 - grip) * 0.0009,
          0.026,
        );
        const distal = target
          .clone()
          .addScaledVector(
            vec(-side * 0.5, 0.86, -0.065).normalize(),
            -lengths[2],
          );
        const knuckle = distal
          .clone()
          .addScaledVector(
            vec(-side * 0.46, 0.88, -0.095 - (1 - grip) * 0.09).normalize(),
            -lengths[1],
          );
        const base = knuckle
          .clone()
          .addScaledVector(
            vec(-side * 0.52, 0.75 + load * 0.025, -0.39).normalize(),
            -lengths[0],
          );
        points = [base.clone(), knuckle, distal, target.clone()];
        solveChain(points, lengths, target, 32);
        across = vec(side * 0.1, 0.1, 0.99).normalize();
      }
      contactError = Math.max(
        contactError,
        points[points.length - 1].distanceTo(target),
      );
      lengths.forEach((length, n) => {
        lengthError = Math.max(
          lengthError,
          Math.abs(points[n].distanceTo(points[n + 1]) - length),
        );
      });
      names.forEach((name, j) => {
        const a = Math.min(j, names.length - 2);
        const restDir = rp(names[a + 1])
          .clone()
          .sub(rp(names[a]));
        const currentDir = points[a + 1].clone().sub(points[a]);
        const delta = frame(currentDir, across).multiply(
          frame(restDir, thumb ? vec(side, 0.03, -0.85) : restAcross).invert(),
        );
        if (thumb && j < 2) {
          const naturalRoll = new T.Quaternion()
            .setFromUnitVectors(
              restDir.clone().applyQuaternion(orient).normalize(),
              currentDir.clone().normalize(),
            )
            .multiply(orient);
          delta.copy(naturalRoll.slerp(delta, j === 0 ? 0.15 : 0.78));
        }
        absolute.set(name, {
          p: points[j],
          q: delta.multiply(rest.get(name)!.q),
        });
      });
    });
    const local = relativePose(absolute);
    const inverseWheel = new T.Quaternion().setFromAxisAngle(
      steeringAxis,
      -angle,
    );
    const targetPose = control && controls ? controls[control.kind] : sillPose;
    const amount = control && controls ? control.amount : restBlend;
    const travel = T.MathUtils.smootherstep(amount, 0.045, 0.98);
    const release = T.MathUtils.smootherstep(amount, 0, 0.71);
    const opening = control
      ? T.MathUtils.smoothstep(amount, 0.0, 0.28) *
        (1 - T.MathUtils.smoothstep(amount, 0.58, 0.98))
      : 0;
    for (const surface of windowSurfaces)
      surface.morphTargetInfluences![0] = release;
    for (const kind of ["gear", "brake"] as const) {
      const index = contactIndices[kind];
      if (index === undefined) continue;
      const weight =
        control?.kind === kind
          ? T.MathUtils.smootherstep(control.amount, 0.68, 0.985)
          : 0;
      for (const surface of contactSurfaces)
        surface.morphTargetInfluences![index] = weight;
    }
    local.forEach((gripPose, name) => {
      const bone = bones.get(name)!;
      bone.position.copy(gripPose.p);
      bone.quaternion.copy(gripPose.q);
      if (!targetPose || amount <= 0) return;
      const other = targetPose.get(name)!;
      if (name === "wrist") {
        const lift = Math.sin(Math.PI * travel);
        const destination = other.p.clone();
        const destinationQ = other.q.clone();
        if (control) {
          destination.applyQuaternion(control.rotation).add(control.anchor);
          destinationQ.premultiply(control.rotation);
        } else {
          destination.applyQuaternion(windowOrientation).add(windowAnchor);
          destinationQ.premultiply(windowOrientation);
        }
        destination.applyQuaternion(inverseWheel);
        bone.position
          .lerp(destination, travel)
          .add(
            vec(
              (control ? 0.014 : -0.022) * lift,
              (control ? 0.04 : 0.021) * lift,
              0.056 * lift,
            ).applyQuaternion(inverseWheel),
          );
        bone.quaternion.slerp(
          inverseWheel.clone().multiply(destinationQ),
          travel,
        );
      } else {
        const length = T.MathUtils.lerp(
          gripPose.p.length(),
          other.p.length(),
          release,
        );
        bone.position.lerp(other.p, release).normalize().multiplyScalar(length);
        bone.quaternion.slerp(other.q, release);
        if (opening && !name.endsWith("metacarpal"))
          bone.quaternion.slerp(openPose.get(name)!.q, opening * 0.57);
      }
    });
    if (amount > 0 && targetPose) {
      const rootBone = bones.get("wrist")!;
      absolute.set("wrist", {
        p: rootBone.position.clone(),
        q: rootBone.quaternion.clone(),
      });
      for (const chain of chains)
        chain.forEach((name, i) => {
          const b = bones.get(name)!,
            parent = absolute.get(i ? chain[i - 1] : "wrist")!;
          absolute.set(name, {
            p: b.position.clone().applyQuaternion(parent.q).add(parent.p),
            q: parent.q.clone().multiply(b.quaternion),
          });
        });
    }
  }
  pose(0.8, 0);
  hand.name = side < 0 ? "Left articulated hand" : "Right articulated hand";
  wheel.add(hand);

  const segments = 32,
    forearmSegments = 23,
    circumference = wristLoop.length;
  const armGeometry = new T.BufferGeometry();
  const armPositions = new Float32Array((segments + 1) * circumference * 3),
    colors = new Float32Array(armPositions.length).fill(0.98);
  const armUvs: number[] = [],
    indices: number[] = [];
  for (let j = 0; j <= segments; j++)
    for (let i = 0; i < circumference; i++) {
      const uv = geometry.getAttribute("uv"),
        edge = wristLoop[i];
      armUvs.push(uv.getX(edge), uv.getY(edge) + (j / segments) * 2.1);
      const color = geometry.getAttribute("color");
      colors.set(
        [color.getX(edge), color.getY(edge), color.getZ(edge)],
        (j * circumference + i) * 3,
      );
      if (j < segments) {
        const a = j * circumference + i,
          b = j * circumference + ((i + 1) % circumference);
        indices.push(
          a,
          a + circumference,
          b,
          b,
          a + circumference,
          b + circumference,
        );
      }
    }
  armGeometry.setAttribute(
    "position",
    new T.BufferAttribute(armPositions, 3).setUsage(T.DynamicDrawUsage),
  );
  armGeometry.setAttribute("color", new T.BufferAttribute(colors, 3));
  armGeometry.setAttribute("uv", new T.Float32BufferAttribute(armUvs, 2));
  armGeometry.setIndex(indices);
  const armMaterial = materials.skin.clone();
  armMaterial.side = T.DoubleSide;
  armMaterial.onBeforeCompile = (shader) => {
    shader.fragmentShader = shader.fragmentShader.replace(
      "#include <normal_fragment_maps>",
      surfacePlanes,
    );
  };
  const arm = new T.Mesh(armGeometry, armMaterial);
  arm.frustumCulled = false;
  arm.castShadow = arm.receiveShadow = true;
  arm.name = side < 0 ? "Left continuous forearm" : "Right continuous forearm";
  assembly.add(arm);
  const linePoints = new Float32Array(24 * 6);
  const linesGeometry = new T.BufferGeometry();
  linesGeometry.setAttribute("position", new T.BufferAttribute(linePoints, 3));
  const lines = new T.LineSegments(
    linesGeometry,
    new T.LineBasicMaterial({
      color: "#d9ff76",
      transparent: true,
      opacity: 0.94,
      depthTest: false,
    }),
  );
  lines.renderOrder = 5;
  lines.visible = false;
  lines.frustumCulled = false;
  wheel.add(lines);
  const dots = new T.InstancedMesh(
    new T.SphereGeometry(0.0016, 8, 8),
    new T.MeshBasicMaterial({ color: "#e1fc99", depthTest: false }),
    25,
  );
  dots.renderOrder = 6;
  dots.visible = false;
  dots.frustumCulled = false;
  wheel.add(dots);
  let lastAngle = Infinity,
    lastGrip = -1,
    lastBlend = -1;
  let lastSlip = Infinity,
    lastControl = -1;
  const ringPoints = wristLoop.map(() => vec());
  const inverseAssembly = new T.Matrix4();
  function update(
    angle: number,
    grip: number,
    showBones: boolean,
    restBlend = 0,
    control?: LeverContact,
    slip = 0,
  ) {
    lines.visible = dots.visible = showBones;
    if (
      Math.abs(lastAngle - angle) < (restBlend > 0 ? 1e-9 : 0.00004) &&
      Math.abs(lastGrip - grip) < 0.0001 &&
      Math.abs(lastBlend - restBlend) < 0.000001 &&
      Math.abs(lastSlip - slip) < 0.00004 &&
      !control &&
      lastControl === 0
    )
      return;
    lastAngle = angle;
    lastGrip = grip;
    lastBlend = restBlend;
    lastSlip = slip;
    lastControl = control?.amount ?? 0;
    pose(grip, angle, restBlend, control, slip);
    assembly.updateMatrixWorld(true);
    inverseAssembly.copy(assembly.matrixWorld).invert();
    mesh.skeleton.update();
    const center = vec();
    wristLoop.forEach((vertex, i) => {
      mesh.getVertexPosition(vertex, ringPoints[i]);
      ringPoints[i]
        .applyMatrix4(mesh.matrixWorld)
        .applyMatrix4(inverseAssembly);
      center.add(ringPoints[i]);
    });
    center.divideScalar(circumference);
    const wrist = absolute
      .get("wrist")!
      .p.clone()
      .applyMatrix4(wheel.matrixWorld)
      .applyMatrix4(inverseAssembly);
    const middleKnuckle = absolute
      .get("middle-finger-phalanx-proximal")!
      .p.clone()
      .applyMatrix4(wheel.matrixWorld)
      .applyMatrix4(inverseAssembly);
    const beginDir = vec(),
      seamOutgoing = center.clone().sub(wrist).normalize();
    for (let i = 0; i < circumference; i++) {
      beginDir.add(
        vec().crossVectors(
          ringPoints[i].clone().sub(center),
          ringPoints[(i + 1) % circumference].clone().sub(center),
        ),
      );
    }
    beginDir.normalize();
    if (beginDir.dot(seamOutgoing) < 0) beginDir.negate();
    const restWeight = T.MathUtils.smootherstep(restBlend, 0, 1);
    const controlWeight = control
      ? T.MathUtils.smootherstep(control.amount, 0, 1)
      : 0;
    if (controlWeight > 0) {
      const palmAxis = wrist.clone().sub(middleKnuckle).normalize();
      beginDir.lerp(palmAxis, controlWeight * 0.85).normalize();
    }
    const shoulder = vec(side * 0.199, -0.15, 0.427).lerp(
        vec(-0.247, -0.13, 0.403),
        restWeight,
      ),
      axis = center.clone().sub(shoulder),
      reach = axis.length();
    axis.normalize();
    const upperLength = 0.285,
      lowerLength = 0.257;
    const along =
      (upperLength ** 2 - lowerLength ** 2 + reach ** 2) / (2 * reach);
    const lift = Math.max(0, Math.sin(angle) * side);
    const alignedElbow = center.clone().addScaledVector(beginDir, lowerLength);
    const elbowPlane = vec(
      side * (0.346 + 0.46 * lift),
      -0.59 + 0.58 * lift,
      0.23,
    )
      .lerp(alignedElbow, restWeight)
      .lerp(alignedElbow, controlWeight)
      .sub(shoulder);
    elbowPlane.addScaledVector(axis, -elbowPlane.dot(axis)).normalize();
    const elbow = shoulder
      .clone()
      .addScaledVector(axis, along)
      .addScaledVector(
        elbowPlane,
        Math.sqrt(Math.max(0.00001, upperLength ** 2 - along ** 2)),
      );
    const beforeElbow = elbow.clone().lerp(center, 0.23);
    const afterElbow = elbow.clone().lerp(shoulder, 0.2);
    const elbowGuide = beforeElbow.clone().lerp(center, 0.32);
    const bendOffset = elbowGuide.clone().sub(center);
    bendOffset.addScaledVector(beginDir, -bendOffset.dot(beginDir));
    // Keep the bend radius larger than the wrist cross-section. A short
    // Bezier handle can turn a wide skin ring inside out at the window sill.
    const wristLead = Math.max(
      0.044,
      Math.sqrt((0.088 * bendOffset.length() * 2) / 3),
    );
    const curve = new T.CubicBezierCurve3(
      center,
      center.clone().addScaledVector(beginDir, wristLead),
      elbowGuide,
      beforeElbow,
    );
    const previousTangent = curve.getTangent(0),
      pt = vec();
    const bend = new T.QuadraticBezierCurve3(beforeElbow, elbow, afterElbow);
    const upper = new T.LineCurve3(afterElbow, shoulder);
    const turn = new T.Quaternion(),
      step = new T.Quaternion();
    const positions = armGeometry.getAttribute("position");
    for (let j = 0; j <= segments; j++) {
      const t = Math.min(1, j / forearmSegments),
        tUpper = Math.max(
          0,
          (j - forearmSegments) / (segments - forearmSegments),
        );
      const segment = tUpper > 0.5 ? upper : tUpper > 0 ? bend : curve;
      const u = tUpper > 0.5 ? (tUpper - 0.5) * 2 : tUpper > 0 ? tUpper * 2 : t;
      const pos = segment.getPoint(u),
        dir = segment.getTangent(u);
      // Parallel transport avoids a frame flip as the raised elbow bends.
      turn.premultiply(step.setFromUnitVectors(previousTangent, dir));
      previousTangent.copy(dir);
      const muscle =
        1 +
        0.49 * Math.sin((t / 1.38) * Math.PI) ** 1.5 +
        0.48 * Math.sin(tUpper * 1.9);
      for (let i = 0; i < circumference; i++) {
        const phi = (i / circumference) * Math.PI * 2;
        const tendon =
          1 +
          Math.sin(t * Math.PI) *
            (0.064 * Math.cos(phi * 3 + t * 1.3) +
              0.026 * Math.sin(phi * 5 - t));
        pt.copy(ringPoints[i])
          .sub(center)
          .applyQuaternion(turn)
          .multiplyScalar(muscle * tendon)
          .add(pos);
        positions.setXYZ(j * circumference + i, pt.x, pt.y, pt.z);
      }
    }
    positions.needsUpdate = true;
    armGeometry.computeVertexNormals();
    const armNormal = armGeometry.getAttribute("normal"),
      skinNormal = geometry.getAttribute("normal");
    const skinToArm = new T.Matrix4().multiplyMatrices(
      inverseAssembly,
      mesh.matrixWorld,
    );
    wristLoop.forEach((vertex, i) => {
      const n = new T.Vector3(
        skinNormal.getX(vertex),
        skinNormal.getY(vertex),
        skinNormal.getZ(vertex),
      );
      const origin = mesh.applyBoneTransform(vertex, new T.Vector3());
      mesh.applyBoneTransform(vertex, n).sub(origin).normalize();
      const first = vec(n.x, n.y, n.z).transformDirection(skinToArm);
      armNormal.setXYZ(i, first.x, first.y, first.z);
      const next = vec()
        .fromBufferAttribute(armNormal, i + circumference)
        .lerp(first, 0.35)
        .normalize();
      armNormal.setXYZ(i + circumference, next.x, next.y, next.z);
    });
    armNormal.needsUpdate = true;
    let k = 0;
    chains.forEach((chain) =>
      chain.forEach((name, i) => {
        const p = absolute.get(i ? chain[i - 1] : "wrist")!.p,
          q = absolute.get(name)!.p;
        linePoints.set(p.toArray(), k);
        linePoints.set(q.toArray(), k + 3);
        k += 6;
      }),
    );
    linesGeometry.getAttribute("position").needsUpdate = true;
    let dot = 0;
    const matrix = new T.Matrix4();
    absolute.forEach((value) =>
      dots.setMatrixAt(
        dot++,
        matrix.makeTranslation(value.p.x, value.p.y, value.p.z),
      ),
    );
    dots.instanceMatrix.needsUpdate = true;
  }
  return {
    update,
    fitLever(kind: "gear" | "brake", hulls: HandleHull[]) {
      if (!controls || contactIndices[kind] !== undefined) return;
      const saved = mesh.skeleton.bones.map((b) => ({
        p: b.position.clone(),
        q: b.quaternion.clone(),
      }));
      controls[kind].forEach((value, name) => {
        const bone = bones.get(name)!;
        bone.position.copy(value.p);
        bone.quaternion.copy(value.q);
      });
      hand.updateWorldMatrix(true, true);
      mesh.skeleton.update();
      for (const surface of contactSurfaces)
        contactIndices[kind] = fitLeverPads(
          surface,
          hulls,
          kind,
          surface !== mesh,
        );
      mesh.skeleton.bones.forEach((b, i) => {
        b.position.copy(saved[i].p);
        b.quaternion.copy(saved[i].q);
      });
      hand.updateWorldMatrix(true, true);
      mesh.skeleton.update();
      lastAngle = Infinity;
    },
    setWindowAnchor(point: T.Vector3, orientation?: T.Quaternion) {
      windowAnchor.copy(point);
      windowOrientation.copy(orientation ?? new T.Quaternion()).normalize();
      lastBlend = -1;
    },
    jointCount: bones.size,
    getContactError: () => contactError,
    getLengthError: () => lengthError,
    wristLoopCount: circumference,
  };
}
