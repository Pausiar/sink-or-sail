// Texturas procedurales por canvas (solo cliente). Reproducibles: PRNG propio con semilla fija, sin Math.random.
import * as THREE from 'three';

/** Constantes de textura (aspecto, no números de diseño). */
export const TEX = {
  /** Lado del canvas en píxeles (512x512). */
  size: 512,
  /** Metros que cubre una textura de madera (1 unidad de UV = 1 m). */
  tileM: 1,
  /** Tablones por tile: 4 x 0,25 m = 1 m de tablazón. */
  planksPerTile: 4,
  /** Juntas de testa: una cada 1 m de tablón, desplazada por fila. */
  buttEveryM: 1,
  /** Anisotropía de muestreo para superficies vistas de lado. */
  anisotropy: 8,
  /** Semillas fijas de cada textura. */
  seedWood: 1357,
  seedDeckWood: 2468,
  seedHoldWood: 3579,
  seedCloth: 4680,
} as const;

/** PRNG mulberry32 con semilla fija: reproducible, sin Math.random. */
export function makeRandom(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Crea un canvas cuadrado del tamaño dado. Solo en cliente. */
function makeCanvas(size: number): HTMLCanvasElement {
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  return canvas;
}

/** Color de tablón con variación: base + ruido leve de luminosidad. */
function plankColor(rnd: () => number, base: [number, number, number]): string {
  const k = 0.88 + rnd() * 0.24;
  const r = Math.min(255, Math.round(base[0] * k));
  const g = Math.min(255, Math.round(base[1] * k));
  const b = Math.min(255, Math.round(base[2] * k));
  return `rgb(${r},${g},${b})`;
}

/**
 * Madera: tablones horizontales de 0,25 m con vetas onduladas y juntas oscuras.
 * El tile cubre 1 m x 1 m; con uv en metros (x, y) se repite sin costuras en x e y.
 */
export function createWoodTexture(seed: number, base: [number, number, number]): THREE.CanvasTexture {
  const size = TEX.size;
  const canvas = makeCanvas(size);
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('createWoodTexture: no hay contexto 2D');
  const rnd = makeRandom(seed);
  const rowH = size / TEX.planksPerTile;

  for (let row = 0; row < TEX.planksPerTile; row++) {
    const y0 = row * rowH;
    ctx.fillStyle = plankColor(rnd, base);
    ctx.fillRect(0, y0, size, rowH);

    // Vetas: curvas suaves con fase y amplitud aleatorias, dentro de la fila.
    const lines = 14;
    for (let i = 0; i < lines; i++) {
      const yBase = y0 + 4 + rnd() * (rowH - 8);
      const amp = 1 + rnd() * 3;
      const freq = 2 * Math.PI * (1 + Math.floor(rnd() * 3)) / size;
      const phase = rnd() * Math.PI * 2;
      ctx.strokeStyle = `rgba(40,25,12,${0.12 + rnd() * 0.18})`;
      ctx.lineWidth = 0.6 + rnd() * 1.2;
      ctx.beginPath();
      for (let x = 0; x <= size; x += 8) {
        const y = yBase + Math.sin(x * freq + phase) * amp;
        if (x === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      }
      ctx.stroke();
    }

    // Juntas de testa: cortes verticales cada buttEveryM metros, desplazados por fila.
    const spacing = (size * TEX.buttEveryM) / TEX.tileM;
    const offset = (row * 0.37 * spacing) % spacing;
    ctx.fillStyle = 'rgba(20,12,6,0.85)';
    for (let x = offset; x < size; x += spacing) {
      ctx.fillRect(Math.round(x), y0, 2, rowH);
    }

    // Junta longitudinal oscura entre tablones (borde superior de la fila).
    ctx.fillStyle = 'rgba(18,10,4,0.9)';
    ctx.fillRect(0, y0, size, 2);
  }

  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.wrapS = THREE.RepeatWrapping;
  texture.wrapT = THREE.RepeatWrapping;
  texture.anisotropy = TEX.anisotropy;
  return texture;
}

/** Tela de vela: tejido de cuadrícula fina con leve ruido. Un tile = 1 m. */
export function createClothTexture(seed: number): THREE.CanvasTexture {
  const size = TEX.size;
  const canvas = makeCanvas(size);
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('createClothTexture: no hay contexto 2D');
  const rnd = makeRandom(seed);
  ctx.fillStyle = '#e9dfc7';
  ctx.fillRect(0, 0, size, size);
  const threads = 64;
  const step = size / threads;
  for (let i = 0; i < threads; i++) {
    const shade = 0.93 + rnd() * 0.07;
    ctx.fillStyle = `rgba(120,100,70,${0.10 * shade})`;
    ctx.fillRect(i * step, 0, step * 0.5, size);
    ctx.fillRect(0, i * step, size, step * 0.5);
  }
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.wrapS = THREE.RepeatWrapping;
  texture.wrapT = THREE.RepeatWrapping;
  texture.anisotropy = TEX.anisotropy;
  return texture;
}
