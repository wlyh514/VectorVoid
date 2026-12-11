import type { PlanetKind, StarStyle } from '../protocol.ts';

export const TAU = Math.PI * 2;

export type BodyVisualKey = StarStyle | PlanetKind;

export const BODY_LOOKS: Record<
  BodyVisualKey,
  {
    readonly dark: readonly [number, number, number];
    readonly light: readonly [number, number, number];
    readonly glow?: string;
    readonly ink: string;
  }
> = {
  ember: { dark: [222, 72, 28], light: [255, 232, 157], glow: '255,137,67', ink: '#ffca91' },
  gold: { dark: [205, 129, 47], light: [255, 243, 179], glow: '249,186,91', ink: '#ffdc9e' },
  blue: { dark: [73, 111, 207], light: [225, 249, 255], glow: '108,178,255', ink: '#c0ddff' },
  pulsar: { dark: [122, 68, 224], light: [242, 224, 255], glow: '183,148,255', ink: '#d6bfff' },
  habitable: { dark: [26, 84, 72], light: [130, 234, 186], ink: '#7fe8b7' },
  rocky: { dark: [98, 52, 42], light: [224, 160, 118], ink: '#eab494' },
  ringed: { dark: [33, 81, 108], light: [165, 221, 221], ink: '#a1dce4' },
};

const RING_BANDS = [
  [1.34, 0.035, '#80acc05c'],
  [1.43, 0.12, '#92bcc57e'],
  [1.53, 0.055, '#b6d9dc82'],
  [1.64, 0.1, '#6e98b66e'],
  [1.75, 0.062, '#9ac0d381'],
  [1.86, 0.023, '#91b6cb65'],
] as const;

export function randomFrom(seed: number): () => number {
  let s = seed | 0;
  return () => {
    s = (s + 0x6d2b79f5) | 0;
    let n = Math.imul(s ^ (s >>> 15), 1 | s);
    n ^= n + Math.imul(n ^ (n >>> 7), 61 | n);
    return ((n ^ (n >>> 14)) >>> 0) / 4294967296;
  };
}

function makeSurface(width: number, height = width): CanvasRenderingContext2D {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Canvas 2D unavailable');
  return ctx;
}

function hash2(x: number, y: number): number {
  let n = Math.imul(x, 374761393) + Math.imul(y, 668265263);
  n = Math.imul(n ^ (n >>> 13), 1274126177);
  return ((n ^ (n >>> 16)) >>> 0) / 4294967295;
}

function valueNoise(x: number, y: number): number {
  const ix = Math.floor(x);
  const iy = Math.floor(y);
  let u = x - ix;
  let v = y - iy;
  u *= u * (3 - 2 * u);
  v *= v * (3 - 2 * v);
  const a = hash2(ix, iy);
  const b = hash2(ix, iy + 1);
  const top = a + (hash2(ix + 1, iy) - a) * u;
  const bottom = b + (hash2(ix + 1, iy + 1) - b) * u;
  return top + (bottom - top) * v;
}

function fbmClouds(x: number, y: number): number {
  return (
    valueNoise(x, y) * 0.53 +
    valueNoise(x * 2.11 + 7, y * 2.11) * 0.26 +
    valueNoise(x * 4.39, y * 4.39 + 3) * 0.14 +
    valueNoise(x * 9, y * 9) * 0.07
  );
}

export function paintSky(): HTMLCanvasElement {
  const w = 620;
  const h = 400;
  const ctx = makeSurface(w, h);
  const image = ctx.createImageData(w, h);
  const random = randomFrom(856123);
  for (let y = 0, i = 0; y < h; y++) {
    for (let x = 0; x < w; x++, i += 4) {
      const u = x / w;
      const v = y / h;
      const twist = (fbmClouds(u * 5.6 + 26, v * 3.9 + 13) - 0.5) * 0.45;
      const cloud = fbmClouds(u * 6.4 + 15, (v + twist) * 5.5 + 8);
      const lane = (v - 0.2 - u * 0.58 + twist) / 0.275;
      const density = Math.exp(-lane * lane);
      const threads = Math.max(0, cloud - 0.29) ** 1.8 * 11;
      const haze = density * (0.22 + threads) + 0.28 * fbmClouds(u * 4.1 + 4, v * 3.3 + 21);
      const grain = (random() - 0.5) * 4.2;
      image.data[i] = 5 + haze * 13 + grain;
      image.data[i + 1] = 10 + haze * 21 + grain;
      image.data[i + 2] = 22 + haze * 46 + grain;
      image.data[i + 3] = 255;
    }
  }
  ctx.putImageData(image, 0, 0);
  return ctx.canvas;
}

export interface SkyStar {
  readonly x: number;
  readonly y: number;
  readonly size: number;
  readonly depth: number;
  readonly alpha: number;
  readonly ink: string;
  readonly flare: boolean;
}

export function makeSkyStars(seed: number): SkyStar[] {
  const random = randomFrom(seed ^ 2178970);
  const inks = ['#afcaff', '#e5eeff', '#95b3e7', '#e9ccae'] as const;
  const clusters = Array.from({ length: 6 }, () => ({
    x: random(),
    y: random(),
    radius: 0.06 + random() * 0.09,
  }));
  return Array.from({ length: 480 }, (_, i) => {
    const size = 0.45 + random() ** 3.1 * 1.45;
    let x = random();
    let y = random();
    if (i >= 300) {
      const cluster = clusters[i % clusters.length]!;
      const angle = x * TAU;
      const range = y * cluster.radius;
      x = (1 + cluster.x + range * Math.cos(angle)) % 1;
      y = (1 + cluster.y + range * Math.sin(angle)) % 1;
    }
    return {
      x,
      y,
      size,
      depth: 0.03 + size * 0.075,
      alpha: 0.22 + random() * 0.4 + size * 0.1,
      ink: inks[i % inks.length]!,
      flare: size > 1.42 && random() < 0.14,
    };
  });
}

export function makeGlow(
  rgb: string,
  stops: readonly (readonly [number, number])[],
): HTMLCanvasElement {
  const size = 256;
  const half = size / 2;
  const ctx = makeSurface(size);
  const gradient = ctx.createRadialGradient(half, half, 0, half, half, half);
  for (const [pos, alpha] of stops) {
    gradient.addColorStop(pos, `rgba(${rgb},${alpha})`);
  }
  ctx.fillStyle = gradient;
  ctx.fillRect(0, 0, size, size);
  return ctx.canvas;
}

export function paintPlasma(): HTMLCanvasElement {
  const width = 160;
  const height = 56;
  const ctx = makeSurface(width, height);
  const image = ctx.createImageData(width, height);
  const { data } = image;
  for (let x = 0; x < width; x++) {
    const distance = 1 - (x + 0.5) / width;
    const fade = (1 - distance) ** 1.2;
    const spread = 0.28 + 0.4 * Math.sin(Math.PI * distance);
    const shocks = 0.53 + 0.47 * Math.cos(distance * TAU * 3) ** 2;
    for (let y = 0; y < height; y++) {
      const offset = ((2 * (y + 0.5)) / height - 1) / spread;
      const halo = Math.exp(-1.55 * offset * offset);
      const core = shocks * Math.exp(-18 * offset * offset);
      const hot = core * fade;
      const i = (y * width + x) * 4;
      data[i] = 88 + 153 * hot;
      data[i + 1] = 90 + (1 - distance) * 76 + 85 * hot;
      data[i + 2] = 255;
      data[i + 3] = 255 * fade * (0.68 * halo + 0.32 * core);
    }
  }
  ctx.putImageData(image, 0, 0);
  return ctx.canvas;
}

export function paintCorona(style: StarStyle): HTMLCanvasElement {
  const color = BODY_LOOKS[style].glow ?? '255,200,140';
  const size = 256;
  const half = size / 2;
  const ctx = makeSurface(size);
  const gradient = ctx.createRadialGradient(half, half, 0, half, half, half);
  const stops: readonly (readonly [number, number])[] =
    style === 'pulsar'
      ? [
          [0, 0.92],
          [0.24, 0.72],
          [0.34, 0.48],
          [0.5, 0.2],
          [0.75, 0.06],
          [1, 0],
        ]
      : [
          [0, 0.8],
          [0.29, 0.61],
          [0.34, 0.43],
          [0.42, 0.23],
          [0.58, 0.083],
          [0.81, 0.029],
          [1, 0],
        ];
  for (const [p, a] of stops) gradient.addColorStop(p, `rgba(${color},${a})`);
  ctx.fillStyle = gradient;
  ctx.fillRect(0, 0, size, size);

  const random = randomFrom(style.charCodeAt(0) * 137);
  for (let i = 0; i < 200; i++) {
    const angle = random() * TAU;
    const reach = half * (0.025 + random() ** 2 * 0.2);
    const radius = half * (0.31 + random() * 0.032);
    const skew = (random() - 0.5) * 0.25;
    ctx.beginPath();
    ctx.moveTo(half + Math.cos(angle) * radius, half + Math.sin(angle) * radius);
    ctx.quadraticCurveTo(
      half + Math.cos(angle + skew * 0.26) * (radius + reach * 0.74),
      half + Math.sin(angle + skew * 0.26) * (radius + reach * 0.74),
      half + Math.cos(angle + skew) * (radius + reach),
      half + Math.sin(angle + skew) * (radius + reach),
    );
    ctx.lineWidth = 0.2 + random() * 0.75;
    ctx.strokeStyle = `rgba(${color},${0.028 + random() * 0.09})`;
    ctx.stroke();
  }
  return ctx.canvas;
}

export function paintSphere(
  style: BodyVisualKey,
  isStar: boolean,
  radius: number,
  seed: number,
): HTMLCanvasElement {
  const size = Math.round(Math.min(180, Math.max(76, radius * 2.8)));
  const half = size / 2;
  const ctx = makeSurface(size);
  const image = ctx.createImageData(size, size);
  const { dark, light } = BODY_LOOKS[style];
  const salt = (seed & 4095) * 0.147;

  for (let y = 0, i = 0; y < size; y++) {
    const ny = (y + 0.5 - half) / half;
    for (let x = 0; x < size; x++, i += 4) {
      const nx = (x + 0.5 - half) / half;
      const r2 = nx * nx + ny * ny;
      if (r2 >= 1) continue;
      const z = Math.sqrt(1 - r2);
      const n = fbmClouds(nx * 4.2 + salt, ny * 4.2 + z * 1.6);
      const grain = valueNoise(nx * 48 + salt, ny * 48 + z * 18);
      let mix: number;
      let intensity: number;
      let rim: number;

      if (isStar) {
        const twists = fbmClouds(nx * 9 + n * 3 + salt, ny * 9 - n * 4);
        const filament = (1 - Math.abs(twists - 0.53) * 2) ** 4;
        mix = 0.08 + n * 0.58 + filament * 0.3 + grain * 0.12 + z * 0.14;
        intensity = 0.8 + z * 0.2;
        rim = (1 - z) ** 6 * 0.72;
      } else {
        const lit = Math.max(0, nx * 0.74 - ny * 0.44 + z * 0.51);
        if (style === 'ringed') {
          const lat = ny + (n - 0.5) * 0.22 + nx * 0.11 + z * 0.12;
          const belts = 0.5 + 0.5 * Math.sin(34 * lat + n * 2.1);
          mix = 0.18 + 0.46 * belts + n * 0.3;
        } else if (style === 'habitable') {
          const continents = n > 0.48 ? 0.82 : 0.16;
          const clouds = Math.max(0, fbmClouds(nx * 7 + salt * 2, ny * 7) - 0.54) * 2.2;
          mix = continents * 0.68 + n * 0.25 + clouds * 0.45;
        } else {
          const ridges = (1 - Math.abs(n - 0.5) * 2) ** 6;
          mix = 0.06 + n * 0.72 + grain * 0.2 + ridges * 0.2;
        }
        intensity = 0.3 + lit * 0.78;
        rim = (1 - z) ** 5 * (0.18 + lit * 0.48);
      }

      mix = Math.min(1, mix);
      for (let c = 0; c < 3; c++) {
        image.data[i + c] =
          (dark[c]! + (light[c]! - dark[c]!) * mix) * intensity +
          (255 - light[c]! * 0.24) * rim;
      }
      image.data[i + 3] = Math.min(255, (1 - Math.sqrt(r2)) * half * 255);
    }
  }
  ctx.putImageData(image, 0, 0);
  return ctx.canvas;
}

export function paintRings(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  radius: number,
  tilt: number,
  front: boolean,
): void {
  const start = front ? 0 : Math.PI;
  for (const [band, width, ink] of RING_BANDS) {
    ctx.beginPath();
    ctx.ellipse(x, y, radius * band, radius * band * 0.265, tilt, start, start + Math.PI);
    ctx.strokeStyle = ink;
    ctx.lineWidth = Math.max(0.5, radius * width);
    ctx.stroke();
  }
}
