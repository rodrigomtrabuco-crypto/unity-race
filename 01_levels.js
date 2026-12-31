// ===== 01 · base helpers + 500 generated levels ============================
import * as THREE from 'three';
import { Reflector } from 'three/addons/objects/Reflector.js';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { ShaderPass } from 'three/addons/postprocessing/ShaderPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';

const clamp = (v, a, b) => v < a ? a : (v > b ? b : v);
const lerp = (a, b, t) => a + (b - a) * t;
const damp = (a, b, l, dt) => lerp(a, b, 1 - Math.exp(-l * dt));
const rand = (a, b) => a + Math.random() * (b - a);

function mulberry32(a) {
  return function () {
    a |= 0; a = a + 0x6D2B79F5 | 0;
    let t = Math.imul(a ^ a >>> 15, 1 | a);
    t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t;
    return ((t ^ t >>> 14) >>> 0) / 4294967296;
  };
}

const ROAD_HALF = 14;
const TILE = 40;
const TILES = 14;
const WORLD_LEN = TILE * TILES;
const LEVEL_COUNT = 500;

// ---- cities / road themes
const THEMES = [
  { name: 'Avenida', tint: 0x9aa6b6, hMin: 14, hMax: 46, gap: 11, road: 0x151a22, signs: 1.0, walk: 0x565d68 },
  { name: 'Centro Histórico', tint: 0xa89b86, hMin: 8, hMax: 22, gap: 7, road: 0x1a1a1c, signs: 0.8, walk: 0x6b6459 },
  { name: 'Zona Industrial', tint: 0x8b8f94, hMin: 6, hMax: 16, gap: 22, road: 0x121418, signs: 0.45, walk: 0x4e545c },
  { name: 'Costa', tint: 0x9fb6c8, hMin: 12, hMax: 34, gap: 28, road: 0x161c24, signs: 0.9, walk: 0x646b73 },
  { name: 'Downtown', tint: 0x8792a8, hMin: 30, hMax: 82, gap: 6, road: 0x14171e, signs: 1.35, walk: 0x5b626e },
  { name: 'Periferia', tint: 0xa5a49a, hMin: 6, hMax: 15, gap: 16, road: 0x15161a, signs: 0.5, walk: 0x5f6259 },
  { name: 'Autoestrada', tint: 0x7d8794, hMin: 10, hMax: 28, gap: 46, road: 0x14171c, signs: 0.7, walk: 0x555b64 },
  { name: 'Vila', tint: 0xb0a894, hMin: 7, hMax: 18, gap: 14, road: 0x181a1e, signs: 0.6, walk: 0x6d6656 },
  { name: 'Porto', tint: 0x8f9aa6, hMin: 9, hMax: 24, gap: 12, road: 0x15191f, signs: 0.9, walk: 0x5a616a },
  { name: 'Deserto', tint: 0xc2ac8c, hMin: 5, hMax: 12, gap: 36, road: 0x1b1a18, signs: 0.45, walk: 0x8a7f68 }
];

// ---- times of day
const TIMES = [
  { name: 'Madrugada', top: 0x081124, bottom: 0x1d2b46, sun: 0x8fb6ff, sunPow: 260, sunStr: 0.7, dir: [-0.35, 0.4, 0.4], sunColor: 0xa8c4ff, sunInt: 0.55, hemi: [0x24365c, 0x06080e, 0.5], exp: 1.45, stars: 0.9, win: 1.15, lamp: 1.45, bloom: 0.62, sat: 1.1, swatch: '#4b7bff' },
  { name: 'Amanhecer', top: 0x5b6f96, bottom: 0xe0c3ae, sun: 0xffd9b0, sunPow: 140, sunStr: 1.2, dir: [0.5, 0.18, 0.6], sunColor: 0xffcf9e, sunInt: 1.6, hemi: [0xd8c6bb, 0x3c3a3a, 0.95], exp: 1.2, stars: 0.15, win: 0.7, lamp: 1.0, bloom: 0.45, sat: 1.05, swatch: '#e0a98a' },
  { name: 'Manhã', top: 0x5f97d8, bottom: 0xd8e8f6, sun: 0xfff2d2, sunPow: 220, sunStr: 1.1, dir: [0.45, 0.72, 0.35], sunColor: 0xfff0d4, sunInt: 2.4, hemi: [0xd8e8ff, 0x4b5666, 1.15], exp: 1.22, stars: 0, win: 0.28, lamp: 0.55, bloom: 0.3, sat: 1.06, swatch: '#7fb2ff' },
  { name: 'Meio-dia', top: 0x4a86cf, bottom: 0xd6e6f4, sun: 0xffffff, sunPow: 300, sunStr: 1.0, dir: [0.15, 0.95, 0.2], sunColor: 0xffffff, sunInt: 2.9, hemi: [0xe2efff, 0x59636f, 1.25], exp: 1.15, stars: 0, win: 0.2, lamp: 0.4, bloom: 0.26, sat: 1.02, swatch: '#a9cdf0' },
  { name: 'Tarde', top: 0x4f86c4, bottom: 0xf0dcc0, sun: 0xffe0a8, sunPow: 200, sunStr: 1.2, dir: [-0.35, 0.6, 0.55], sunColor: 0xffe0b0, sunInt: 2.5, hemi: [0xf0e2cc, 0x4f4a44, 1.1], exp: 1.18, stars: 0, win: 0.35, lamp: 0.6, bloom: 0.34, sat: 1.08, swatch: '#ffcf8f' },
  { name: 'Fim de tarde', top: 0x2f4f8f, bottom: 0xffb072, sun: 0xffcf7a, sunPow: 120, sunStr: 1.6, dir: [-0.55, 0.22, 0.62], sunColor: 0xffb367, sunInt: 2.6, hemi: [0xffd7b0, 0x4a3b32, 1.0], exp: 1.2, stars: 0, win: 0.45, lamp: 0.8, bloom: 0.42, sat: 1.1, swatch: '#ffb35c' },
  { name: 'Anoitecer', top: 0x131a2e, bottom: 0x3a3b52, sun: 0xffd9a0, sunPow: 260, sunStr: 0.6, dir: [0.1, 0.3, 0.7], sunColor: 0xffd9a8, sunInt: 0.7, hemi: [0x33405c, 0x0a0c12, 0.7], exp: 1.35, stars: 0.35, win: 1.1, lamp: 1.6, bloom: 0.65, sat: 1.1, swatch: '#ffd166' },
  { name: 'Noite', top: 0x05070f, bottom: 0x101a33, sun: 0x6f9bff, sunPow: 300, sunStr: 0.5, dir: [0.2, 0.9, 0.1], sunColor: 0x9dc0ff, sunInt: 0.55, hemi: [0x2a3d6b, 0x05070c, 0.55], exp: 1.1, stars: 1, win: 1.5, lamp: 1.6, bloom: 0.7, sat: 1.16, swatch: '#28e0ff' },
  { name: 'Noite profunda', top: 0x03050c, bottom: 0x0a1220, sun: 0x5f86d8, sunPow: 300, sunStr: 0.35, dir: [-0.2, 0.85, 0.25], sunColor: 0x8fb0e8, sunInt: 0.35, hemi: [0x1d2a44, 0x020306, 0.42], exp: 1.25, stars: 1.1, win: 1.3, lamp: 1.8, bloom: 0.72, sat: 1.1, swatch: '#6d8bff' }
];

// ---- weather / surface
const WEATHERS = [
  { name: 'Seco', wet: 0.22, rain: 0, fogMul: 0.7, fogTint: 0.85, grip: 1.05, coneMul: 0.5, poolMul: 0.5, satMul: 1.02, contrast: 1.03 },
  { name: 'Piso molhado', wet: 0.5, rain: 0, fogMul: 0.9, fogTint: 1.0, grip: 1.0, coneMul: 0.7, poolMul: 0.8, satMul: 1.0, contrast: 1.04 },
  { name: 'Piso brilhante', wet: 0.78, rain: 0, fogMul: 1.0, fogTint: 1.0, grip: 0.98, coneMul: 0.85, poolMul: 1.0, satMul: 1.02, contrast: 1.05 },
  { name: 'Chuva', wet: 0.9, rain: 1700, fogMul: 1.35, fogTint: 0.95, grip: 0.85, coneMul: 1.1, poolMul: 1.1, satMul: 0.98, contrast: 1.07 },
  { name: 'Chuva forte', wet: 1.0, rain: 2800, fogMul: 1.7, fogTint: 0.9, grip: 0.72, coneMul: 1.25, poolMul: 1.2, satMul: 0.95, contrast: 1.1 },
  { name: 'Névoa', wet: 0.4, rain: 0, fogMul: 3.2, fogTint: 1.05, grip: 0.95, coneMul: 1.5, poolMul: 1.2, satMul: 0.9, contrast: 1.0 },
  { name: 'Tempestade', wet: 1.0, rain: 3400, fogMul: 1.9, fogTint: 0.8, grip: 0.6, coneMul: 1.3, poolMul: 1.15, satMul: 0.96, contrast: 1.14, storm: true }
];

function mixColor(a, b, t) {
  const ca = new THREE.Color(a), cb = new THREE.Color(b);
  return ca.lerp(cb, t).getHex();
}

// 500 levels: theme, hour, weather and difficulty all change from one to the next.
function makeLevel(i) {
  const theme = THEMES[i % THEMES.length];
  const time = TIMES[(i * 3 + Math.floor(i / 10)) % TIMES.length];
  const weather = WEATHERS[(i * 5 + Math.floor(i / 7)) % WEATHERS.length];
  const t = i / (LEVEL_COUNT - 1);                       // 0 → 1 difficulty ramp
  const night = time.win > 0.9;

  const fogBase = 0.0017 + 0.0026 * (1 - clamp(time.win, 0, 1)) + 0.0009 * t;
  const fogD = fogBase * weather.fogMul;
  const fogCol = mixColor(time.bottom, 0x0a0f18, clamp((time.win - 0.4) * 0.6, 0, 0.7));
  const stormy = weather.rain > 1000;
  let fogTint = mixColor(fogCol, theme.tint, 0.25 * weather.fogTint);
  if (stormy) fogTint = mixColor(fogTint, 0x141c28, 0.62);

  return {
    index: i,
    theme: theme.name,
    name: `${theme.name} · ${time.name}`,
    sub: `${weather.name} · ${theme.hMin > 20 ? 'arranha-céus' : 'edifícios baixos'} · dificuldade ${1 + Math.floor(t * 5)}/5`,
    swatch: time.swatch,
    sky: {
      top: time.top, bottom: time.bottom, sun: time.sun, sunPow: time.sunPow, sunStr: time.sunStr,
      stars: time.stars, exp: 1.05 + 0.2 * (1 - clamp(time.stars, 0, 1))
    },
    fog: fogTint, fogD,
    hemi: time.hemi,
    sunDir: time.dir, sunColor: time.sunColor, sunInt: time.sunInt,
    wet: weather.wet,
    rain: weather.rain,
    traffic: 0.5 + 0.6 * t + (weather.rain > 1000 ? -0.2 : 0),
    buildingTint: theme.tint,
    hMin: theme.hMin, hMax: theme.hMax, gap: theme.gap,
    walkTint: theme.walk,
    roadTint: theme.road,
    signGlow: theme.signs,
    windowGlow: time.win,
    lampGlow: time.lamp,
    cone: (night ? 0.16 : 0.05) * weather.coneMul,
    pool: (night ? 0.36 : 0.12) * weather.poolMul,
    bloom: time.bloom * (night ? 1 : 0.75),
    exposure: time.exp * (stormy ? 0.9 : 1) * (time.win < 0.5 ? 0.9 : 1),
    sat: time.sat * weather.satMul,
    contrast: weather.contrast,
    tint: night ? [0.96, 1.0, 1.06] : [1.0, 1.0, 1.0],
    maxSpeed: 52 + Math.round(16 * t) + (theme.name === 'Autoestrada' ? 8 : 0),
    target: Math.round(1200 + 3600 * Math.pow(t, 0.85)),
    grip: weather.grip,
    storm: !!weather.storm
  };
}

const LEVELS = [];
for (let i = 0; i < LEVEL_COUNT; i++) LEVELS.push(makeLevel(i));
