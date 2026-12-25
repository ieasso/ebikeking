import * as THREE from 'three';
import { hashString } from './types';

type DrawFn = (ctx: CanvasRenderingContext2D, width: number, height: number) => void;

const textureCache = new Map<string, THREE.CanvasTexture>();

function makeTexture(
  key: string,
  width: number,
  height: number,
  draw: DrawFn,
  options: { repeat?: boolean; anisotropy?: number } = {},
): THREE.CanvasTexture {
  const cached = textureCache.get(key);
  if (cached) return cached;

  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Canvas 2D context unavailable');

  draw(ctx, width, height);
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = options.anisotropy ?? 8;
  if (options.repeat) {
    texture.wrapS = THREE.RepeatWrapping;
    texture.wrapT = THREE.RepeatWrapping;
  }
  texture.needsUpdate = true;
  textureCache.set(key, texture);
  return texture;
}

function roundedRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  width: number,
  height: number,
  radius: number,
): void {
  const r = Math.min(radius, width / 2, height / 2);
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + width, y, x + width, y + height, r);
  ctx.arcTo(x + width, y + height, x, y + height, r);
  ctx.arcTo(x, y + height, x, y, r);
  ctx.arcTo(x, y, x + width, y, r);
  ctx.closePath();
}

function drawFittedText(
  ctx: CanvasRenderingContext2D,
  text: string,
  cx: number,
  cy: number,
  maxWidth: number,
  fontSize: number,
  color: string,
  weight = 900,
  family = "'Microsoft YaHei', 'PingFang SC', sans-serif",
): void {
  ctx.save();
  ctx.fillStyle = color;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  let size = fontSize;
  do {
    ctx.font = `${weight} ${size}px ${family}`;
    if (ctx.measureText(text).width <= maxWidth) break;
    size -= 2;
  } while (size > 12);
  ctx.fillText(text, cx, cy);
  ctx.restore();
}

function noise(ctx: CanvasRenderingContext2D, width: number, height: number, alpha: number, seed: number): void {
  let state = seed >>> 0;
  const rand = () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state / 4294967296;
  };
  for (let i = 0; i < 950; i += 1) {
    const x = rand() * width;
    const y = rand() * height;
    const size = 1 + rand() * 3.5;
    ctx.fillStyle = rand() > 0.5 ? `rgba(255,255,255,${alpha * rand()})` : `rgba(0,0,0,${alpha * rand()})`;
    ctx.fillRect(x, y, size, size);
  }
}

export function getRoadTexture(): THREE.CanvasTexture {
  return makeTexture(
    'road-main',
    512,
    512,
    (ctx, w, h) => {
      const gradient = ctx.createLinearGradient(0, 0, w, 0);
      gradient.addColorStop(0, '#38423e');
      gradient.addColorStop(0.5, '#46514c');
      gradient.addColorStop(1, '#343f3b');
      ctx.fillStyle = gradient;
      ctx.fillRect(0, 0, w, h);
      noise(ctx, w, h, 0.08, 117);

      // subtle repair patches
      ctx.fillStyle = 'rgba(21, 28, 25, 0.18)';
      ctx.fillRect(36, 72, 118, 192);
      ctx.fillStyle = 'rgba(133, 146, 139, 0.06)';
      ctx.fillRect(342, 292, 132, 146);
      ctx.strokeStyle = 'rgba(16, 21, 19, 0.24)';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(62, 110);
      ctx.lineTo(114, 92);
      ctx.lineTo(148, 118);
      ctx.lineTo(131, 180);
      ctx.lineTo(76, 205);
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(382, 352);
      ctx.lineTo(433, 336);
      ctx.lineTo(455, 390);
      ctx.stroke();

      // road edges
      ctx.fillStyle = 'rgba(246, 240, 218, 0.78)';
      ctx.fillRect(15, 0, 7, h);
      ctx.fillRect(w - 22, 0, 7, h);

      // double yellow center line
      ctx.fillStyle = '#e9b82f';
      ctx.fillRect(w / 2 - 8, 0, 4, h);
      ctx.fillRect(w / 2 + 4, 0, 4, h);

      // lane divider dashes at quarter positions
      ctx.fillStyle = 'rgba(244, 242, 225, 0.86)';
      const lanePositions = [w * 0.25, w * 0.75];
      for (const x of lanePositions) {
        ctx.fillRect(x - 3, 8, 6, 194);
        ctx.fillRect(x - 3, 264, 6, 194);
      }

      // small road studs
      ctx.fillStyle = 'rgba(255, 224, 110, 0.48)';
      for (let y = 24; y < h; y += 128) {
        ctx.beginPath();
        ctx.arc(w / 2, y, 3, 0, Math.PI * 2);
        ctx.fill();
      }
    },
    { repeat: true, anisotropy: 16 },
  );
}

export function getSidewalkTexture(): THREE.CanvasTexture {
  return makeTexture(
    'sidewalk-main',
    256,
    256,
    (ctx, w, h) => {
      ctx.fillStyle = '#a8a18e';
      ctx.fillRect(0, 0, w, h);
      ctx.fillStyle = 'rgba(49, 55, 47, 0.14)';
      for (let y = 0; y < h; y += 64) {
        for (let x = 0; x < w; x += 64) {
          if ((x / 64 + y / 64) % 2 === 0) ctx.fillRect(x + 2, y + 2, 60, 60);
        }
      }
      ctx.strokeStyle = 'rgba(42, 48, 41, 0.26)';
      ctx.lineWidth = 2;
      for (let y = 0; y <= h; y += 64) {
        ctx.beginPath();
        ctx.moveTo(0, y);
        ctx.lineTo(w, y);
        ctx.stroke();
      }
      for (let x = 0; x <= w; x += 64) {
        ctx.beginPath();
        ctx.moveTo(x, 0);
        ctx.lineTo(x, h);
        ctx.stroke();
      }
      noise(ctx, w, h, 0.1, 901);
    },
    { repeat: true, anisotropy: 8 },
  );
}

interface FacadeOptions {
  label: string;
  style: 'qilou' | 'modern' | 'market' | 'mall';
  base: string;
  accent: string;
  seed: number;
  floors: number;
}

export function getFacadeMaterial(options: FacadeOptions): THREE.MeshStandardMaterial {
  const { label, style, base, accent, seed, floors } = options;
  const key = `facade-${style}-${base}-${accent}-${label}-${seed % 13}-${floors}`;
  const texture = makeTexture(key, 512, 512, (ctx, w, h) => {
    const rand0 = (seed * 9301 + 49297) % 233280;
    const rand = () => {
      const next = (rand0 * 9301 + 49297) % 233280;
      return (next % 1000) / 1000;
    };

    if (style === 'modern') {
      const grad = ctx.createLinearGradient(0, 0, w, h);
      grad.addColorStop(0, base);
      grad.addColorStop(1, accent);
      ctx.fillStyle = grad;
      ctx.fillRect(0, 0, w, h);

      ctx.fillStyle = 'rgba(255, 255, 255, 0.2)';
      for (let x = 0; x < w; x += 64) ctx.fillRect(x, 0, 2, h);
      const rows = Math.max(4, floors);
      const topY = 48;
      const bandH = (h - 176) / rows;
      for (let row = 0; row < rows; row += 1) {
        const y = topY + row * bandH;
        ctx.fillStyle = 'rgba(17, 37, 47, 0.5)';
        ctx.fillRect(0, y, w, bandH * 0.72);
        for (let col = 0; col < 7; col += 1) {
          const x = 18 + col * 70;
          const lit = ((seed + row * 3 + col * 7) % 5) === 0;
          ctx.fillStyle = lit ? 'rgba(255, 221, 133, 0.72)' : 'rgba(147, 216, 235, 0.25)';
          ctx.fillRect(x + 4, y + 8, 54, bandH * 0.72 - 15);
          ctx.fillStyle = 'rgba(255, 255, 255, 0.14)';
          ctx.fillRect(x + 4, y + 8, 7, bandH * 0.72 - 15);
        }
        ctx.fillStyle = 'rgba(255, 255, 255, 0.35)';
        ctx.fillRect(0, y + bandH * 0.72, w, 3);
      }

      ctx.fillStyle = 'rgba(7, 19, 22, 0.88)';
      ctx.fillRect(0, h - 112, w, 112);
      ctx.fillStyle = accent;
      ctx.fillRect(0, h - 116, w, 7);
      drawFittedText(ctx, label, w / 2, h - 66, w - 46, 42, '#fff8e7', 900);
      drawFittedText(ctx, 'GUANGZHOU · 广州', w / 2, h - 28, w - 70, 17, accent, 800, 'Arial Black, sans-serif');
      return;
    }

    if (style === 'mall') {
      ctx.fillStyle = base;
      ctx.fillRect(0, 0, w, h);
      const grad = ctx.createLinearGradient(0, 0, 0, 320);
      grad.addColorStop(0, accent);
      grad.addColorStop(1, base);
      ctx.fillStyle = grad;
      ctx.fillRect(0, 0, w, 320);
      ctx.fillStyle = 'rgba(5, 13, 10, 0.58)';
      ctx.fillRect(24, 72, w - 48, 172);
      for (let i = 0; i < 5; i += 1) {
        ctx.fillStyle = 'rgba(151, 226, 255, 0.2)';
        ctx.fillRect(38 + i * 92, 84, 74, 148);
        ctx.fillStyle = 'rgba(255, 255, 255, 0.16)';
        ctx.fillRect(38 + i * 92, 84, 12, 148);
      }
      ctx.fillStyle = '#142119';
      ctx.fillRect(0, 320, w, 48);
      drawFittedText(ctx, label, w / 2, 344, w - 50, 36, '#ffd12a', 900);
      ctx.fillStyle = '#f4eddc';
      ctx.fillRect(0, 368, w, h - 368);
      ctx.fillStyle = '#18221a';
      for (let i = 0; i < 4; i += 1) {
        ctx.fillRect(25 + i * 122, 394, 94, 102);
        ctx.fillStyle = ((seed + i) % 3 === 0) ? '#ffd12a' : '#dd5b40';
        ctx.fillRect(25 + i * 122, 382, 94, 12);
        ctx.fillStyle = '#18221a';
      }
      return;
    }

    if (style === 'market') {
      ctx.fillStyle = base;
      ctx.fillRect(0, 0, w, h);
      ctx.fillStyle = accent;
      for (let y = 0; y < 230; y += 52) ctx.fillRect(0, y, w, 24);
      ctx.fillStyle = 'rgba(255, 255, 255, 0.82)';
      ctx.fillRect(22, 20, w - 44, 72);
      drawFittedText(ctx, label, w / 2, 56, w - 76, 42, '#b92f25', 900);
      for (let row = 0; row < 2; row += 1) {
        for (let col = 0; col < 4; col += 1) {
          ctx.fillStyle = 'rgba(25, 39, 31, 0.84)';
          ctx.fillRect(24 + col * 119, 118 + row * 104, 95, 76);
          ctx.fillStyle = 'rgba(255, 220, 128, 0.4)';
          ctx.fillRect(31 + col * 119, 125 + row * 104, 81, 24);
          ctx.fillStyle = row === 0 ? '#f0bb58' : '#ca6247';
          ctx.fillRect(46 + col * 119, 160 + row * 104, 50, 16);
        }
      }
      ctx.fillStyle = '#1b2720';
      ctx.fillRect(0, 336, w, 176);
      ctx.fillStyle = accent;
      for (let i = 0; i < 8; i += 1) {
        ctx.beginPath();
        ctx.moveTo(i * 72, 336);
        ctx.lineTo(i * 72 + 36, 382);
        ctx.lineTo(i * 72 + 72, 336);
        ctx.fill();
      }
      drawFittedText(ctx, '新鲜 · 抵食 · 街坊价', w / 2, 430, w - 52, 32, '#fff7df', 900);
      drawFittedText(ctx, 'GZ LOCAL MARKET', w / 2, 478, w - 100, 17, accent, 800, 'Arial Black, sans-serif');
      return;
    }

    // qilou arcade building
    const brick = ctx.createLinearGradient(0, 0, 0, h);
    brick.addColorStop(0, base);
    brick.addColorStop(1, accent);
    ctx.fillStyle = brick;
    ctx.fillRect(0, 0, w, h);
    if ((seed % 3) === 0) {
      ctx.strokeStyle = 'rgba(255, 238, 210, 0.16)';
      ctx.lineWidth = 2;
      for (let y = 0; y < 322; y += 22) {
        ctx.beginPath();
        ctx.moveTo(0, y);
        ctx.lineTo(w, y);
        ctx.stroke();
      }
    }
    ctx.fillStyle = 'rgba(255, 244, 220, 0.38)';
    ctx.fillRect(0, 0, w, 18);
    ctx.fillRect(0, 300, w, 12);

    const usableRows = Math.max(2, floors - 1);
    const rowH = 244 / usableRows;
    for (let row = 0; row < usableRows; row += 1) {
      const y = 30 + row * rowH;
      for (let col = 0; col < 5; col += 1) {
        const x = 24 + col * 98;
        const lit = ((seed + row * 5 + col * 11) % 7) === 0;
        ctx.fillStyle = lit ? '#f3c577' : '#213a32';
        ctx.fillRect(x + 7, y + 9, 62, Math.min(66, rowH - 19));
        ctx.strokeStyle = '#f4e8cf';
        ctx.lineWidth = 5;
        ctx.strokeRect(x + 7, y + 9, 62, Math.min(66, rowH - 19));
        ctx.beginPath();
        ctx.moveTo(x + 38, y + 9);
        ctx.lineTo(x + 38, y + 9 + Math.min(66, rowH - 19));
        ctx.moveTo(x + 7, y + 9 + Math.min(66, rowH - 19) / 2);
        ctx.lineTo(x + 69, y + 9 + Math.min(66, rowH - 19) / 2);
        ctx.stroke();
        ctx.fillStyle = (seed + col) % 2 === 0 ? '#b7c9bf' : '#e7d9b5';
        ctx.fillRect(x + 12 + ((seed + col * 3) % 40), y + Math.min(70, rowH - 2), 30, 12);
      }
    }

    // shop sign band
    ctx.fillStyle = '#142119';
    ctx.fillRect(0, 310, w, 62);
    ctx.strokeStyle = '#ffd12a';
    ctx.lineWidth = 4;
    ctx.strokeRect(8, 317, w - 16, 48);
    drawFittedText(ctx, label, w / 2, 342, w - 54, 42, '#ffd12a', 900);

    // arcade ground floor
    ctx.fillStyle = '#d6c9ae';
    ctx.fillRect(0, 372, w, h - 372);
    const bays = 4;
    for (let i = 0; i < bays; i += 1) {
      const bayW = w / bays;
      const x = i * bayW;
      ctx.fillStyle = i % 2 === 0 ? '#16271f' : '#263d31';
      ctx.beginPath();
      ctx.moveTo(x + 16, h);
      ctx.lineTo(x + 16, 420);
      ctx.quadraticCurveTo(x + bayW / 2, 380, x + bayW - 16, 420);
      ctx.lineTo(x + bayW - 16, h);
      ctx.closePath();
      ctx.fill();
      if (i % 2 === 1) {
        ctx.fillStyle = 'rgba(255, 208, 91, 0.32)';
        ctx.fillRect(x + 29, 432, bayW - 58, 42);
      }
      ctx.fillStyle = (seed + i) % 2 === 0 ? '#b8402e' : '#277454';
      ctx.fillRect(x + 10, 392, bayW - 20, 24);
    }
    ctx.fillStyle = 'rgba(255, 255, 255, 0.16)';
    for (let i = 0; i <= bays; i += 1) ctx.fillRect(i * (w / bays) - 7, 374, 14, h - 374);
    noise(ctx, w, h, 0.04, seed + 31);
  });
  texture.colorSpace = THREE.SRGBColorSpace;
  return new THREE.MeshStandardMaterial({
    map: texture,
    roughness: style === 'modern' ? 0.45 : 0.86,
    metalness: style === 'modern' ? 0.12 : 0.02,
    polygonOffset: true,
    polygonOffsetFactor: -2,
    polygonOffsetUnits: -2,
  });
}

export function getVerticalSignMaterial(text: string, background: string, foreground: string): THREE.MeshStandardMaterial {
  const key = `vsign-${text}-${background}-${foreground}`;
  const texture = makeTexture(
    key,
    128,
    384,
    (ctx, w, h) => {
      ctx.fillStyle = background;
      ctx.fillRect(0, 0, w, h);
      ctx.strokeStyle = foreground;
      ctx.lineWidth = 7;
      ctx.strokeRect(8, 8, w - 16, h - 16);
      const chars = [...text].slice(0, 6);
      const gap = (h - 44) / chars.length;
      chars.forEach((char, index) => {
        drawFittedText(ctx, char, w / 2, 25 + gap * (index + 0.5), w - 28, 78, foreground, 1000);
      });
    },
    { anisotropy: 8 },
  );
  return new THREE.MeshStandardMaterial({
    map: texture,
    roughness: 0.55,
    emissive: new THREE.Color(background),
    emissiveIntensity: 0.14,
    side: THREE.FrontSide,
    polygonOffset: true,
    polygonOffsetFactor: -2,
    polygonOffsetUnits: -2,
  });
}

export function getBannerMaterial(text: string, background: string, foreground: string): THREE.MeshStandardMaterial {
  const key = `banner-${text}-${background}-${foreground}`;
  const texture = makeTexture(key, 512, 128, (ctx, w, h) => {
    ctx.fillStyle = background;
    ctx.fillRect(0, 0, w, h);
    ctx.fillStyle = 'rgba(255,255,255,0.12)';
    ctx.fillRect(0, 0, 18, h);
    ctx.fillRect(w - 18, 0, 18, h);
    ctx.strokeStyle = foreground;
    ctx.lineWidth = 5;
    ctx.strokeRect(26, 14, w - 52, h - 28);
    drawFittedText(ctx, text, w / 2, h / 2 + 2, w - 72, 58, foreground, 1000);
  });
  return new THREE.MeshStandardMaterial({
    map: texture,
    transparent: false,
    roughness: 0.6,
    emissive: new THREE.Color(background),
    emissiveIntensity: 0.16,
    side: THREE.FrontSide,
    polygonOffset: true,
    polygonOffsetFactor: -2,
    polygonOffsetUnits: -2,
  });
}

export function getGantryMaterial(title: string, subtitle: string): THREE.MeshStandardMaterial {
  const key = `gantry-${title}-${subtitle}`;
  const texture = makeTexture(key, 768, 192, (ctx, w, h) => {
    ctx.fillStyle = '#126444';
    ctx.fillRect(0, 0, w, h);
    ctx.strokeStyle = '#f8f4df';
    ctx.lineWidth = 8;
    ctx.strokeRect(10, 10, w - 20, h - 20);
    drawFittedText(ctx, title, w / 2, 78, w - 80, 70, '#fffdf0', 1000);
    drawFittedText(ctx, subtitle, w / 2, 143, w - 100, 28, '#c9ffe5', 800);
    ctx.fillStyle = '#ffd12a';
    ctx.beginPath();
    ctx.moveTo(48, 86);
    ctx.lineTo(96, 54);
    ctx.lineTo(96, 118);
    ctx.closePath();
    ctx.fill();
  });
  return new THREE.MeshStandardMaterial({
    map: texture,
    roughness: 0.5,
    emissive: new THREE.Color('#0b3826'),
    emissiveIntensity: 0.2,
    side: THREE.FrontSide,
    polygonOffset: true,
    polygonOffsetFactor: -2,
    polygonOffsetUnits: -2,
  });
}

export function getLicensePlateMaterial(text: string): THREE.MeshStandardMaterial {
  const key = `plate-${text}`;
  const texture = makeTexture(key, 256, 96, (ctx, w, h) => {
    ctx.fillStyle = '#f6f4e7';
    ctx.fillRect(0, 0, w, h);
    ctx.strokeStyle = '#1a251d';
    ctx.lineWidth = 8;
    ctx.strokeRect(5, 5, w - 10, h - 10);
    drawFittedText(ctx, text, w / 2, h / 2 + 2, w - 30, 54, '#18241c', 1000, 'Arial Black, sans-serif');
  });
  return new THREE.MeshStandardMaterial({ map: texture, roughness: 0.6, side: THREE.FrontSide, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 });
}

export function getCrosswalkTexture(): THREE.CanvasTexture {
  return makeTexture('crosswalk', 512, 192, (ctx, w, h) => {
    ctx.clearRect(0, 0, w, h);
    ctx.fillStyle = 'rgba(248, 242, 220, 0.9)';
    for (let x = 18; x < w; x += 62) ctx.fillRect(x, 10, 34, h - 20);
    ctx.fillStyle = 'rgba(242, 198, 55, 0.65)';
    ctx.fillRect(0, 6, w, 5);
    ctx.fillRect(0, h - 11, w, 5);
  });
}

export function getPadTexture(): THREE.CanvasTexture {
  return makeTexture('charge-pad', 512, 512, (ctx, w, h) => {
    ctx.clearRect(0, 0, w, h);
    ctx.save();
    ctx.translate(w / 2, h / 2);
    ctx.strokeStyle = '#ffd12a';
    ctx.lineWidth = 26;
    ctx.beginPath();
    ctx.arc(0, 0, 205, 0, Math.PI * 2);
    ctx.stroke();
    ctx.strokeStyle = 'rgba(255, 209, 42, 0.36)';
    ctx.lineWidth = 8;
    ctx.beginPath();
    ctx.arc(0, 0, 172, 0, Math.PI * 2);
    ctx.stroke();
    ctx.fillStyle = 'rgba(255, 209, 42, 0.16)';
    ctx.beginPath();
    ctx.arc(0, 0, 158, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#ffd12a';
    ctx.beginPath();
    ctx.moveTo(22, -116);
    ctx.lineTo(-48, 10);
    ctx.lineTo(2, 10);
    ctx.lineTo(-24, 124);
    ctx.lineTo(62, -28);
    ctx.lineTo(8, -28);
    ctx.closePath();
    ctx.fill();
    ctx.restore();
  });
}

export function getBillboardMaterial(text: string, sub: string, background: string, foreground: string): THREE.MeshStandardMaterial {
  const key = `billboard-${text}-${sub}-${background}-${foreground}`;
  const texture = makeTexture(key, 512, 256, (ctx, w, h) => {
    const grad = ctx.createLinearGradient(0, 0, w, h);
    grad.addColorStop(0, background);
    grad.addColorStop(1, '#101916');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, w, h);
    ctx.strokeStyle = foreground;
    ctx.lineWidth = 9;
    ctx.strokeRect(10, 10, w - 20, h - 20);
    drawFittedText(ctx, text, w / 2, 98, w - 70, 70, foreground, 1000);
    drawFittedText(ctx, sub, w / 2, 184, w - 82, 28, '#fff8e7', 800);
  });
  return new THREE.MeshStandardMaterial({
    map: texture,
    roughness: 0.6,
    emissive: new THREE.Color(background),
    emissiveIntensity: 0.2,
    side: THREE.FrontSide,
    polygonOffset: true,
    polygonOffsetFactor: -2,
    polygonOffsetUnits: -2,
  });
}

export function getHumanLabelTexture(text: string): THREE.CanvasTexture {
  const key = `human-label-${text}`;
  return makeTexture(key, 256, 80, (ctx, w, h) => {
    ctx.clearRect(0, 0, w, h);
    roundedRect(ctx, 8, 10, w - 16, h - 20, 30);
    ctx.fillStyle = 'rgba(255, 248, 231, 0.94)';
    ctx.fill();
    ctx.strokeStyle = '#19241c';
    ctx.lineWidth = 6;
    ctx.stroke();
    drawFittedText(ctx, text, w / 2, h / 2 + 2, w - 44, 36, '#19241c', 900);
  });
}

export function getShopProductTexture(kind: 'tea' | 'noodle' | 'fruit'): THREE.CanvasTexture {
  const key = `shop-${kind}`;
  return makeTexture(key, 256, 256, (ctx, w, h) => {
    ctx.clearRect(0, 0, w, h);
    if (kind === 'tea') {
      ctx.fillStyle = '#f7e6ab';
      roundedRect(ctx, 62, 84, 116, 128, 20);
      ctx.fill();
      ctx.fillStyle = '#9b3a26';
      ctx.fillRect(78, 106, 84, 38);
      drawFittedText(ctx, '凉茶', 120, 125, 70, 26, '#ffe6a1', 900);
      ctx.strokeStyle = '#5c2f20';
      ctx.lineWidth = 8;
      ctx.beginPath();
      ctx.arc(120, 80, 34, Math.PI, 0);
      ctx.stroke();
      ctx.fillStyle = '#7a4029';
      ctx.beginPath();
      ctx.ellipse(66, 130, 12, 34, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.beginPath();
      ctx.ellipse(174, 130, 12, 34, 0, 0, Math.PI * 2);
      ctx.fill();
    } else if (kind === 'noodle') {
      ctx.fillStyle = '#f2eee0';
      ctx.beginPath();
      ctx.ellipse(128, 172, 94, 35, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = '#4b6f62';
      ctx.lineWidth = 9;
      ctx.stroke();
      ctx.fillStyle = '#f5d7a3';
      ctx.beginPath();
      ctx.ellipse(128, 161, 66, 21, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = '#7fbb58';
      for (let i = 0; i < 12; i += 1) {
        ctx.beginPath();
        ctx.arc(80 + ((i * 17) % 96), 150 + ((i * 11) % 20), 4, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.strokeStyle = '#a86533';
      ctx.lineWidth = 5;
      ctx.beginPath();
      ctx.moveTo(170, 60);
      ctx.lineTo(104, 142);
      ctx.moveTo(193, 66);
      ctx.lineTo(128, 147);
      ctx.stroke();
    } else {
      ctx.fillStyle = '#8f5a2b';
      roundedRect(ctx, 38, 122, 180, 96, 16);
      ctx.fill();
      ctx.fillStyle = '#af713a';
      ctx.fillRect(38, 122, 180, 25);
      const colors = ['#ffd12a', '#ff8a3a', '#e84238', '#8bd857'];
      for (let i = 0; i < 8; i += 1) {
        ctx.fillStyle = colors[i % colors.length];
        ctx.beginPath();
        ctx.arc(62 + (i % 4) * 42, 96 - Math.floor(i / 4) * 22, 22, 0, Math.PI * 2);
        ctx.fill();
      }
    }
  });
}

export function getParticlesTexture(): THREE.CanvasTexture {
  return makeTexture(
    'star',
    64,
    64,
    (ctx, w, h) => {
      ctx.clearRect(0, 0, w, h);
      ctx.translate(w / 2, h / 2);
      ctx.fillStyle = '#fff6c9';
      ctx.beginPath();
      for (let i = 0; i < 8; i += 1) {
        const angle = (Math.PI / 4) * i;
        const radius = i % 2 === 0 ? 27 : 10;
        ctx.lineTo(Math.cos(angle) * radius, Math.sin(angle) * radius);
      }
      ctx.closePath();
      ctx.fill();
    },
    { anisotropy: 2 },
  );
}

export function clearTextureCache(): void {
  textureCache.clear();
}

export function seededTextureKey(label: string, seed: number): number {
  return hashString(label) + seed;
}
