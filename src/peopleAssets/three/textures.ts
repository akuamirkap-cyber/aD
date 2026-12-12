import * as THREE from 'three';

const textureCache = new Map<string, THREE.CanvasTexture>();

function makePixelTexture(
  key: string,
  width: number,
  height: number,
  draw: (ctx: CanvasRenderingContext2D, w: number, h: number) => void
): THREE.CanvasTexture {
  const cached = textureCache.get(key);
  if (cached) return cached;

  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d')!;
  ctx.imageSmoothingEnabled = false;
  draw(ctx, width, height);

  const tex = new THREE.CanvasTexture(canvas);
  tex.magFilter = THREE.NearestFilter;
  tex.minFilter = THREE.NearestFilter;
  tex.generateMipmaps = false;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;

  textureCache.set(key, tex);
  return tex;
}

/**
 * Universal subtle PS1 pixel grain / geometric facet micro-texture.
 * Multiplied with vertex colors so flat facets still pop cleanly like Art of Rally,
 * while close-up inspection reveals crisp retro pixel charm.
 */
export function getPS1FabricAtlasTexture(): THREE.CanvasTexture {
  return makePixelTexture('ps1-fabric-atlas-clean', 64, 64, (ctx, w, h) => {
    // Ultra-clean matte fabric micro-grain (ZERO checkerboard or random blotches!)
    ctx.fillStyle = '#fcfcfc';
    ctx.fillRect(0, 0, w, h);

    let seed = 1337;
    const rand = () => {
      seed = (seed * 16807) % 2147483647;
      return (seed - 1) / 2147483646;
    };

    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const noise = Math.floor((rand() - 0.5) * 7);
        const v = Math.max(246, Math.min(255, 251 + noise));
        ctx.fillStyle = `rgb(${v},${v},${v})`;
        ctx.fillRect(x, y, 1, 1);
      }
    }
  });
}

/**
 * Translucent crinkled rain poncho pixel texture (#8)
 */
export function getPonchoPlasticTexture(): THREE.CanvasTexture {
  return makePixelTexture('ps1-poncho-plastic', 64, 64, (ctx, w, h) => {
    ctx.fillStyle = '#e8edf4';
    ctx.fillRect(0, 0, w, h);

    let seed = 9091;
    const rand = () => {
      seed = (seed * 16807) % 2147483647;
      return (seed - 1) / 2147483646;
    };

    // Crinkle highlight streaks like clear polyethylene rain poncho
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const dither = (x * 3 + y * 5) % 4 === 0 ? 12 : -6;
        const n = Math.floor((rand() - 0.5) * 20);
        const v = Math.max(195, Math.min(255, 232 + dither + n));
        ctx.fillStyle = `rgb(${v},${v + 2 <= 255 ? v + 2 : 255},255)`;
        ctx.fillRect(x, y, 1, 1);
      }
    }

    ctx.strokeStyle = 'rgba(255,255,255,0.45)';
    ctx.lineWidth = 1;
    for (let i = 0; i < 14; i++) {
      ctx.beginPath();
      const x1 = Math.floor(rand() * w);
      const y1 = Math.floor(rand() * h);
      ctx.moveTo(x1, y1);
      ctx.lineTo(x1 + Math.floor((rand() - 0.5) * 18), y1 + Math.floor(rand() * 16));
      ctx.stroke();
    }
  });
}

/**
 * Soft grounded contact shadow blob for studio reference lineup
 */
export function getContactShadowTexture(): THREE.CanvasTexture {
  const cached = textureCache.get('contact-shadow');
  if (cached) return cached;

  const canvas = document.createElement('canvas');
  canvas.width = 128;
  canvas.height = 128;
  const ctx = canvas.getContext('2d')!;
  const grad = ctx.createRadialGradient(64, 64, 8, 64, 64, 60);
  grad.addColorStop(0, 'rgba(15, 18, 24, 0.42)');
  grad.addColorStop(0.5, 'rgba(15, 18, 24, 0.18)');
  grad.addColorStop(1, 'rgba(15, 18, 24, 0)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 128, 128);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  textureCache.set('contact-shadow', tex);
  return tex;
}

/**
 * OMP WRC-R Headrest Patch Texture:
 * Suede charcoal-black alcantara + smooth curved white U-piping border + bold white "OMP" logo
 */
export function getOMPHeadrestTexture(): THREE.CanvasTexture {
  const key = 'omp-headrest-decal';
  const cached = textureCache.get(key);
  if (cached) return cached;

  const canvas = document.createElement('canvas');
  canvas.width = 128;
  canvas.height = 128;
  const ctx = canvas.getContext('2d')!;

  // Rich alcantara black-charcoal base with subtle pixel grain
  ctx.fillStyle = '#15171c';
  ctx.fillRect(0, 0, 128, 128);
  for (let y = 0; y < 128; y += 2) {
    for (let x = 0; x < 128; x += 2) {
      if ((x + y) % 4 === 0) {
        ctx.fillStyle = 'rgba(255,255,255,0.025)';
        ctx.fillRect(x, y, 2, 2);
      }
    }
  }

  // Curved white U-piping border (matches top of OMP WRC-R headrest in reference photo!)
  ctx.strokeStyle = '#f1f5f9';
  ctx.lineWidth = 4.5;
  ctx.lineCap = 'round';
  ctx.beginPath();
  ctx.moveTo(18, 4);
  ctx.lineTo(25, 84);
  ctx.quadraticCurveTo(28, 106, 48, 108);
  ctx.lineTo(80, 108);
  ctx.quadraticCurveTo(100, 106, 103, 84);
  ctx.lineTo(110, 4);
  ctx.stroke();

  // Bold white "OMP" motorsport typography + underline bar
  ctx.fillStyle = '#f8fafc';
  ctx.font = '900 28px "Space Grotesk", Arial, sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText('OMP', 64, 54);

  ctx.fillRect(34, 72, 60, 4.5);

  const tex = new THREE.CanvasTexture(canvas);
  tex.magFilter = THREE.LinearFilter;
  tex.minFilter = THREE.LinearFilter;
  tex.wrapS = THREE.ClampToEdgeWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  textureCache.set(key, tex);
  return tex;
}

/**
 * OMP WRC-R Quilted Backrest Center Cushion Texture:
 * Horizontal plush alcantara ribs + white "WRC-R" embroidery + black/red "GR" badge
 */
export function getOMPBackrestInsertTexture(): THREE.CanvasTexture {
  const key = 'omp-backrest-insert';
  const cached = textureCache.get(key);
  if (cached) return cached;

  const canvas = document.createElement('canvas');
  canvas.width = 128;
  canvas.height = 256;
  const ctx = canvas.getContext('2d')!;

  ctx.fillStyle = '#191c23';
  ctx.fillRect(0, 0, 128, 256);

  // Horizontal quilted cushion seam grooves + subtle plush highlight above each seam
  const seamYs = [58, 108, 158, 208];
  for (const sy of seamYs) {
    ctx.fillStyle = '#0c0e12';
    ctx.fillRect(6, sy, 116, 4);
    ctx.fillStyle = 'rgba(255,255,255,0.05)';
    ctx.fillRect(6, sy + 5, 116, 8);
  }

  // Vertical side cushion Piping grooves
  ctx.fillStyle = '#0d0f14';
  ctx.fillRect(6, 8, 3, 240);
  ctx.fillRect(119, 8, 3, 240);

  // Crisp White "WRC-R" Embroidery on upper rib
  ctx.fillStyle = '#f1f5f9';
  ctx.font = 'italic 800 18px "Space Grotesk", Arial, sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText('WRC-R', 64, 34);

  // Toyota Gazoo Racing "GR" Black & Red Badge on mid rib!
  ctx.fillStyle = '#f8fafc';
  ctx.fillRect(45, 122, 38, 22);
  ctx.fillStyle = '#111317';
  ctx.fillRect(47, 124, 17, 18);
  ctx.fillStyle = '#ef2318';
  ctx.fillRect(64, 124, 17, 18);
  ctx.fillStyle = '#ffffff';
  ctx.font = '900 12px Arial, sans-serif';
  ctx.fillText('G', 55.5, 134);
  ctx.fillText('R', 72.5, 134);

  const tex = new THREE.CanvasTexture(canvas);
  tex.magFilter = THREE.LinearFilter;
  tex.minFilter = THREE.LinearFilter;
  tex.wrapS = THREE.ClampToEdgeWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  textureCache.set(key, tex);
  return tex;
}

/**
 * OMP Front Thigh Cushion Logo Texture
 */
export function getOMPThighLogoTexture(): THREE.CanvasTexture {
  const key = 'omp-thigh-decal';
  const cached = textureCache.get(key);
  if (cached) return cached;

  const canvas = document.createElement('canvas');
  canvas.width = 128;
  canvas.height = 64;
  const ctx = canvas.getContext('2d')!;

  ctx.fillStyle = '#191c23';
  ctx.fillRect(0, 0, 128, 64);

  ctx.fillStyle = '#f8fafc';
  ctx.font = '900 24px "Space Grotesk", Arial, sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText('OMP', 64, 28);
  ctx.fillRect(36, 44, 56, 4);

  const tex = new THREE.CanvasTexture(canvas);
  tex.magFilter = THREE.LinearFilter;
  tex.minFilter = THREE.LinearFilter;
  tex.wrapS = THREE.ClampToEdgeWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  textureCache.set(key, tex);
  return tex;
}

/**
 * 6 Crisp FIA Rally Start Countdown Board Textures: 5 → 4 → 3 → 2 → 1 → GO!
 */
let cachedCountdownTextures: THREE.CanvasTexture[] | null = null;

export function getCountdownBoardTextures(): THREE.CanvasTexture[] {
  if (cachedCountdownTextures) return cachedCountdownTextures;

  const states: Array<{
    label: string;
    litDots: number;
    dotColor: string;
    textColor: string;
    borderColor: string;
    fontSize: number;
  }> = [
    { label: '5', litDots: 5, dotColor: '#ef4444', textColor: '#f8fafc', borderColor: '#f59e0b', fontSize: 138 },
    { label: '4', litDots: 4, dotColor: '#ef4444', textColor: '#fef08a', borderColor: '#f59e0b', fontSize: 138 },
    { label: '3', litDots: 3, dotColor: '#f97316', textColor: '#fde047', borderColor: '#f97316', fontSize: 138 },
    { label: '2', litDots: 2, dotColor: '#f97316', textColor: '#fb923c', borderColor: '#f97316', fontSize: 138 },
    { label: '1', litDots: 1, dotColor: '#ef4444', textColor: '#f87171', borderColor: '#ef4444', fontSize: 138 },
    { label: 'GO!', litDots: 5, dotColor: '#22c55e', textColor: '#4ade80', borderColor: '#22c55e', fontSize: 94 },
  ];

  cachedCountdownTextures = states.map((st, idx) => {
    const key = `rally-countdown-${idx}`;
    const canvas = document.createElement('canvas');
    canvas.width = 256;
    canvas.height = 256;
    const ctx = canvas.getContext('2d')!;

    ctx.fillStyle = '#0c1017';
    ctx.fillRect(0, 0, 256, 256);

    ctx.fillStyle = 'rgba(255,255,255,0.035)';
    for (let y = 12; y < 244; y += 8) {
      for (let x = 12; x < 244; x += 8) {
        ctx.fillRect(x, y, 2, 2);
      }
    }

    ctx.strokeStyle = st.borderColor;
    ctx.lineWidth = 8;
    ctx.strokeRect(8, 8, 240, 240);

    ctx.fillStyle = st.label === 'GO!' ? '#14532d' : '#1e293b';
    ctx.fillRect(16, 16, 224, 34);
    ctx.fillStyle = '#f8fafc';
    ctx.font = '800 20px "JetBrains Mono", monospace';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(st.label === 'GO!' ? 'STAGE LIVE' : 'RALLY START', 128, 34);

    for (let i = 0; i < 5; i++) {
      const cx = 56 + i * 36;
      const cy = 72;
      const active = i < st.litDots;
      ctx.beginPath();
      ctx.arc(cx, cy, 11, 0, Math.PI * 2);
      ctx.fillStyle = active ? st.dotColor : '#1f2937';
      ctx.fill();
      ctx.lineWidth = 2;
      ctx.strokeStyle = active ? '#ffffff' : '#374151';
      ctx.stroke();
    }

    ctx.save();
    ctx.shadowColor = st.textColor;
    ctx.shadowBlur = 14;
    ctx.fillStyle = st.textColor;
    ctx.font = `900 ${st.fontSize}px "Space Grotesk", Arial, sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(st.label, 128, 166);
    ctx.restore();

    ctx.fillStyle = '#94a3b8';
    ctx.font = '700 13px "JetBrains Mono", monospace';
    ctx.textAlign = 'center';
    ctx.fillText('5 • 4 • 3 • 2 • 1 • GO', 128, 232);

    const tex = new THREE.CanvasTexture(canvas);
    tex.magFilter = THREE.LinearFilter;
    tex.minFilter = THREE.LinearFilter;
    tex.wrapS = THREE.ClampToEdgeWrapping;
    tex.wrapT = THREE.ClampToEdgeWrapping;
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.needsUpdate = true;
    textureCache.set(key, tex);
    return tex;
  });

  return cachedCountdownTextures;
}

/**
 * Podium Step Number & Rally Banner Textures for the 4-Zone Dunia Reli Diorama
 */
export function getPodiumFasciaTexture(place: '1' | '2' | '3'): THREE.CanvasTexture {
  const key = `podium-fascia-${place}`;
  const cached = textureCache.get(key);
  if (cached) return cached;

  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 128;
  const ctx = canvas.getContext('2d')!;

  const accent =
    place === '1' ? '#f59e0b' : place === '2' ? '#e2e8f0' : '#d97706';

  ctx.fillStyle = '#0f172a';
  ctx.fillRect(0, 0, 256, 128);

  ctx.fillStyle = accent;
  ctx.fillRect(0, 0, 256, 14);

  ctx.fillStyle = '#1d4ed8';
  ctx.fillRect(0, 114, 256, 14);

  ctx.fillStyle = accent;
  ctx.font = '900 72px "Space Grotesk", Arial, sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(`P${place}`, 128, 66);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  textureCache.set(key, tex);
  return tex;
}

export function getZoneSignTexture(
  title: string,
  subtitle: string,
  accentHex: string
): THREE.CanvasTexture {
  const key = `zone-sign-${title}-${subtitle}`;
  const cached = textureCache.get(key);
  if (cached) return cached;

  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 128;
  const ctx = canvas.getContext('2d')!;

  ctx.fillStyle = '#0f172a';
  ctx.fillRect(0, 0, 512, 128);

  ctx.fillStyle = accentHex;
  ctx.fillRect(0, 0, 512, 14);
  ctx.fillRect(0, 116, 512, 12);

  for (let r = 0; r < 4; r++) {
    for (let c = 0; c < 2; c++) {
      ctx.fillStyle = (r + c) % 2 === 0 ? '#f8fafc' : '#1e293b';
      ctx.fillRect(14 + c * 18, 28 + r * 18, 18, 18);
      ctx.fillRect(462 + c * 18, 28 + r * 18, 18, 18);
    }
  }

  ctx.fillStyle = '#f8fafc';
  ctx.font = '800 38px "Space Grotesk", Arial, sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(title, 256, 52);

  ctx.fillStyle = accentHex;
  ctx.font = '600 20px "JetBrains Mono", monospace';
  ctx.fillText(subtitle, 256, 90);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  textureCache.set(key, tex);
  return tex;
}
