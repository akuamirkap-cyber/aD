import * as THREE from "three";

function texture(size: number, draw: (ctx: CanvasRenderingContext2D) => void) {
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = size;
  draw(canvas.getContext("2d")!);
  const map = new THREE.CanvasTexture(canvas);
  map.wrapS = map.wrapT = THREE.RepeatWrapping;
  map.anisotropy = 8;
  return map;
}

let seed = 1987;
function random() {
  seed = (seed * 16807) % 2147483647;
  return (seed - 1) / 2147483646;
}

export function makeMaterials() {
  const grain = texture(256, (ctx) => {
    const pixels = ctx.createImageData(256, 256);
    for (let i = 0; i < pixels.data.length; i += 4) {
      const value = 124 + random() * 72;
      pixels.data[i] = pixels.data[i + 1] = pixels.data[i + 2] = value;
      pixels.data[i + 3] = 255;
    }
    ctx.putImageData(pixels, 0, 0);
    for (let i = 0; i < 7200; i++) {
      const x = random() * 256,
        y = random() * 256;
      ctx.fillStyle = `rgba(25,25,25,${random() * 0.22})`;
      ctx.beginPath();
      ctx.ellipse(
        x,
        y,
        0.7 + random() * 1.9,
        0.4 + random(),
        random() * Math.PI,
        0,
        Math.PI * 2,
      );
      ctx.fill();
    }
  });
  grain.repeat.set(16, 2);
  const perforations = texture(128, (ctx) => {
    ctx.fillStyle = "#e6e6e6";
    ctx.fillRect(0, 0, 128, 128);
    for (let j = -1; j < 9; j++)
      for (let i = -1; i < 9; i++) {
        const x = i * 16 + (j % 2) * 8,
          y = j * 16;
        const g = ctx.createRadialGradient(x, y, 0, x, y, 2.7);
        g.addColorStop(0, "#202020");
        g.addColorStop(0.65, "#444444");
        g.addColorStop(1, "#e6e6e6");
        ctx.fillStyle = g;
        ctx.fillRect(x - 3, y - 3, 6, 6);
      }
  });
  perforations.repeat.set(34, 3.5);
  const weave = texture(128, (ctx) => {
    ctx.fillStyle = "#292b2b";
    ctx.fillRect(0, 0, 128, 128);
    for (let y = 0; y < 16; y++)
      for (let x = 0; x < 16; x++) {
        const horizontal = (x + y) % 4 < 2;
        const g = ctx.createLinearGradient(
          x * 8,
          y * 8,
          x * 8 + (horizontal ? 0 : 8),
          y * 8 + (horizontal ? 8 : 0),
        );
        g.addColorStop(0, "#1d2021");
        g.addColorStop(0.4, horizontal ? "#696c6d" : "#414546");
        g.addColorStop(1, "#282b2b");
        ctx.fillStyle = g;
        ctx.fillRect(x * 8, y * 8, 8, 8);
        ctx.strokeStyle = "#ffffff14";
        ctx.lineWidth = 0.5;
        for (let k = 1; k < 8; k += 2) {
          ctx.beginPath();
          ctx.moveTo(
            x * 8 + (horizontal ? 0 : k),
            y * 8 + (horizontal ? k : 0),
          );
          ctx.lineTo(
            x * 8 + (horizontal ? 8 : k),
            y * 8 + (horizontal ? k : 8),
          );
          ctx.stroke();
        }
      }
  });
  weave.repeat.set(47, 47);
  weave.rotation = Math.PI / 5;
  weave.colorSpace = THREE.SRGBColorSpace;
  const hubGrain = grain.clone();
  hubGrain.repeat.set(32, 32);
  const skinGrain = grain.clone();
  skinGrain.repeat.set(6, 6);
  const leather = new THREE.MeshStandardMaterial({
    color: "#232425",
    roughness: 0.52,
    metalness: 0.025,
    bumpMap: grain,
    bumpScale: 0.00013,
    envMapIntensity: 0.62,
  });
  const grip = new THREE.MeshStandardMaterial({
    color: "#28292a",
    roughness: 0.57,
    metalness: 0.015,
    map: perforations,
    bumpMap: perforations,
    bumpScale: 0.00015,
    envMapIntensity: 0.6,
  });
  const carbon = new THREE.MeshPhysicalMaterial({
    color: "#8e9394",
    map: weave,
    metalness: 0.44,
    roughness: 0.36,
    clearcoat: 0.3,
    clearcoatRoughness: 0.4,
  });
  const metal = new THREE.MeshStandardMaterial({
    color: "#858783",
    metalness: 0.72,
    roughness: 0.39,
    envMapIntensity: 0.64,
  });
  const gunmetal = new THREE.MeshStandardMaterial({
    color: "#444a4d",
    metalness: 0.78,
    roughness: 0.32,
  });
  const black = new THREE.MeshStandardMaterial({
    color: "#121516",
    roughness: 0.48,
    metalness: 0.12,
  });
  const hub = new THREE.MeshStandardMaterial({
    color: "#242525",
    roughness: 0.65,
    bumpMap: hubGrain,
    bumpScale: 0.00013,
    envMapIntensity: 0.45,
  });
  const marker = new THREE.MeshStandardMaterial({
    color: "#d3e64e",
    roughness: 0.42,
    metalness: 0.04,
    bumpMap: grain,
    bumpScale: 0.00006,
  });
  const skin = new THREE.MeshPhysicalMaterial({
    color: "#edc1a5",
    emissive: "#b8754c",
    emissiveIntensity: 0.028,
    roughness: 0.72,
    metalness: 0,
    specularIntensity: 0.21,
    sheen: 0.13,
    sheenColor: "#cd9374",
    sheenRoughness: 0.86,
    bumpMap: skinGrain,
    bumpScale: 0.000034,
    envMapIntensity: 0.46,
    vertexColors: true,
  });
  const nail = new THREE.MeshPhysicalMaterial({
    color: "#ffffff",
    vertexColors: true,
    transparent: true,
    depthWrite: false,
    roughness: 0.54,
    clearcoat: 0.055,
    clearcoatRoughness: 0.48,
    specularIntensity: 0.23,
    envMapIntensity: 0.42,
    side: THREE.DoubleSide,
  });
  const thread = new THREE.MeshStandardMaterial({
    color: "#a29b83",
    roughness: 0.9,
  });
  const loader = new THREE.TextureLoader();
  const surfacesReady = Promise.all(
    ["leather-normal", "leather-grain", "skin-detail"].map((name) =>
      loader.loadAsync(`/assets/surfaces/${name}.webp`),
    ),
  )
    .then(([normal, pebbles, pores]) => {
      for (const t of [normal, pebbles, pores]) {
        t.wrapS = t.wrapT = THREE.RepeatWrapping;
        t.anisotropy = 8;
      }
      normal.repeat.set(5.8, 0.66);
      pebbles.repeat.copy(normal.repeat);
      leather.normalMap = normal;
      leather.normalScale.set(0.65, 0.65);
      leather.map = pebbles;
      leather.color.set("#262627");
      leather.roughness = 0.48;
      leather.bumpScale = 0.000045;
      grip.normalMap = normal;
      grip.normalScale.set(0.39, 0.39);
      hub.normalMap = normal.clone();
      hub.normalMap.repeat.set(11, 11);
      hub.normalScale.set(0.63, 0.63);
      hub.map = pebbles.clone();
      hub.map.repeat.set(11, 11);
      hub.color.set("#2d2e2d");
      pores.repeat.set(1.3, 1.3);
      pores.colorSpace = THREE.SRGBColorSpace;
      const pigment = texture(512, (ctx) => {
        ctx.fillStyle = "#fff";
        ctx.fillRect(0, 0, 512, 512);
        ctx.globalAlpha = 0.58;
        ctx.drawImage(pores.image as HTMLImageElement, 0, 0, 512, 512);
      });
      pigment.repeat.copy(pores.repeat);
      pigment.colorSpace = THREE.SRGBColorSpace;
      skin.map = pigment;
      skin.bumpMap = pores;
      skin.bumpScale = 0.000028;
      skin.color.set("#e5b69b");
      skin.roughness = 0.72;
      for (const mat of [leather, grip, hub, skin]) mat.needsUpdate = true;
    })
    .catch(() => {
      /* Procedural grain remains available if a surface map cannot load. */
    });
  return {
    leather,
    grip,
    carbon,
    metal,
    gunmetal,
    black,
    hub,
    marker,
    skin,
    nail,
    thread,
    surfacesReady,
  };
}

export type Materials = ReturnType<typeof makeMaterials>;

export function printedDetail(
  parent: THREE.Object3D,
  width: number,
  height: number,
  x: number,
  y: number,
  z: number,
  draw: (ctx: CanvasRenderingContext2D) => void,
) {
  const canvas = document.createElement("canvas");
  canvas.width = 512;
  canvas.height = 160;
  draw(canvas.getContext("2d")!);
  const map = new THREE.CanvasTexture(canvas);
  map.colorSpace = THREE.SRGBColorSpace;
  map.anisotropy = 8;
  const material = new THREE.MeshBasicMaterial({
    map,
    transparent: true,
    depthWrite: false,
    toneMapped: false,
    polygonOffset: true,
    polygonOffsetFactor: -2,
  });
  const plane = new THREE.Mesh(
    new THREE.PlaneGeometry(width, height),
    material,
  );
  plane.position.set(x, y, z);
  parent.add(plane);
  return plane;
}
