import * as THREE from 'three';
import { SKY_LOOK } from '../../shared/lookPresets';
import { TUNING } from '../../shared/tuning';
import { WAVES } from '../../shared/waves';

/**
 * GLSL del océano, generado desde WAVES (src/shared/waves.ts).
 * El desplazamiento replica sampleWaves/restPoint de waves.ts: mismo chop = min(waveScale, 1),
 * misma fase, misma amplitud vertical y mismas 3 iteraciones de punto fijo para hallar el reposo.
 * El vertex solo desplaza la altura; el fragment halla el reposo de cada píxel y calcula con él
 * normal, jacobiano y espuma, así el resultado no depende de la resolución de cada anillo LOD.
 */

/** Constantes de render del agua (no son números de diseño de juego). */
export const OCEAN_LOOK = {
  /** Reflectancia de Schlick a incidencia normal (agua). */
  fresnelF0: 0.02,
  /** Cuánto se acerca el color de agua al somero con la visión rasante. */
  shallowTint: 0.35,
  /** Jacobiano horizontal: espuma entre estos dos valores (1 = plano, <1 = cresta comprimida). */
  foamJacobianLo: 0.3,
  foamJacobianHi: 0.6,
  /** Ruido de valor sumado al jacobiano (amplitud y escala sobre el reposo, 1/m): rompe el borde plano. */
  foamNoiseAmp: 0.15,
  foamNoiseScale: 0.5,
  foamStrength: 0.8,
  /** Espuma de orilla: anchura de la franja de agua fuera del radio de la isla (m) y su ruido de anchura. */
  shoreBandM: 5,
  shoreBandNoise: 0.6,
  shoreStrength: 0.85,
  /** Margen de la máscara del casco (m): cubre la cuña entre las facetas de la piel y la forma exacta. */
  hullMaskMarginM: 0.01,
  /** Especular del sol (Blinn-Phong) y reflejo del disco solar en el cielo reflejado. */
  sunSpecPower: 600,
  sunSpecGain: 1.5,
  sunReflectPower: 300,
  sunReflectGain: 1,
} as const;

/** Máximo de círculos de isla (orilla) que recibe el shader del océano por uniform. */
export const OCEAN_SHORE_MAX = 8;

/** Uniforms compartidos por todos los anillos del océano. */
export type OceanUniforms = Record<string, THREE.IUniform>;

/** Literal GLSL con precisión suficiente y paréntesis para que los negativos sean seguros. */
function lit(x: number): string {
  return `(${x.toFixed(8)})`;
}

/** Función GLSL gerstnerSample: una copia desenrollada del bucle de sampleWaves (waves.ts). */
function buildWaveSampleGlsl(): string {
  const blocks = WAVES.map((w, i) => {
    const k = (2 * Math.PI) / w.wavelength;
    const omega = k * w.speed; // k*c
    return `
  {
    float ang${i} = windDir + ${lit(w.angleOffset)};
    float dx${i} = cos(ang${i});
    float dz${i} = sin(ang${i});
    float ph${i} = ${lit(k)} * (dx${i} * x0.x + dz${i} * x0.y) - ${lit(omega)} * t;
    float sp${i} = sin(ph${i});
    float cp${i} = cos(ph${i});
    float horiz${i} = chop * ${lit(w.steepness)};
    float vert${i} = waveScale * ${lit(w.amplitude)};
    float qa${i} = horiz${i} / ${lit(k)};
    disp.x += qa${i} * dx${i} * cp${i};
    disp.z += qa${i} * dz${i} * cp${i};
    disp.y += vert${i} * sp${i};
    dh.x -= horiz${i} * dx${i} * dx${i} * sp${i};
    dh.y -= horiz${i} * dz${i} * dx${i} * sp${i};
    dh.z -= horiz${i} * dx${i} * dz${i} * sp${i};
    dh.w -= horiz${i} * dz${i} * dz${i} * sp${i};
    dyd.x += vert${i} * ${lit(k)} * dx${i} * cp${i};
    dyd.y += vert${i} * ${lit(k)} * dz${i} * cp${i};
  }`;
  });
  return `
// Evalúa desplazamiento (disp), derivadas horizontales dh = (dxdx, dzdx, dxdz, dzdz)
// y derivadas de altura dyd = (dydx, dydz) en el punto de reposo x0.
void gerstnerSample(vec2 x0, float t, float waveScale, float windDir,
                    out vec3 disp, out vec4 dh, out vec2 dyd) {
  // Regla de waves.ts: la pendiente horizontal se limita a waveScale 1; la altura sí escala.
  float chop = min(waveScale, 1.0);
  disp = vec3(0.0);
  dh = vec4(0.0);
  dyd = vec2(0.0);
${blocks.join('\n')}
}
`;
}

/**
 * Reposo x0 del punto plano p: mismo punto fijo de 3 iteraciones que restPoint (waves.ts).
 * Devuelve x0 y deja disp, dh y dyd evaluados en x0. Lo usan el vertex (altura) y el fragment.
 */
const REST_GLSL = /* glsl */ `
vec2 gerstnerRest(vec2 p, float t, float waveScale, float windDir,
                  out vec3 disp, out vec4 dh, out vec2 dyd) {
  vec2 x0 = p;
  for (int i = 0; i < 3; i++) {
    gerstnerSample(x0, t, waveScale, windDir, disp, dh, dyd);
    x0 = p - disp.xz;
  }
  gerstnerSample(x0, t, waveScale, windDir, disp, dh, dyd);
  return x0;
}
`;

/**
 * Máscara anti-agua: true si el punto del mundo está dentro del volumen del casco (la misma
 * geometría que hullHalfWidthAt/keelHeightAt de shipShape.ts, con las constantes de TUNING.ship).
 * El océano no se pinta ahí: el agua no entra en la bodega y el casco corta el agua en la línea
 * de flotación. Una "tapa" de solo profundidad no sirve: desde dentro de la bodega el mar queda
 * entre la cámara y cualquier tapa horizontal.
 */
function buildHullMaskGlsl(): string {
  const S = TUNING.ship;
  const halfLen = S.lengthM / 2;
  const deckY = S.draftM + S.freeboardM;
  return /* glsl */ `
uniform mat4 uHullInverse;
uniform float uHullMaskOn;
bool insideHull(vec3 wp) {
  vec3 l = (uHullInverse * vec4(wp, 1.0)).xyz;
  if (abs(l.z) > ${lit(halfLen)}) return false;
  float uz = clamp(l.z / ${lit(halfLen)}, -1.0, 1.0);
  float keel = uz >= 0.0 ? ${lit(S.keelRiseBowM)} * uz * uz : ${lit(S.keelRiseSternM)} * uz * uz;
  if (l.y < keel || l.y > ${lit(deckY)}) return false;
  float az = clamp(abs(l.z) / ${lit(halfLen)}, 0.0, 1.0);
  float hb = l.z >= 0.0
    ? ${lit(S.maxHalfBeamM)} * sqrt(max(1.0 - pow(az, ${lit(S.bowTaperExp)}), 0.0))
    : ${lit(S.maxHalfBeamM)} - (${lit(S.maxHalfBeamM)} - ${lit(S.sternHalfBeamM)}) * pow(az, ${lit(S.sternTaperExp)});
  float w = hb;
  if (l.y < ${lit(S.draftM)}) {
    float t = clamp((l.y - keel) / (${lit(S.draftM)} - keel), 0.0, 1.0);
    w = hb * pow(t, ${lit(S.sectionExp)});
  }
  return abs(l.x) <= w + ${lit(OCEAN_LOOK.hullMaskMarginM)};
}
`;
}

/** Ruido de valor 2D (hash por celda) para modular la espuma. Solo render. */
const NOISE_GLSL = /* glsl */ `
float oceanHash(vec2 q) {
  return fract(sin(dot(q, vec2(127.1, 311.7))) * 43758.5453);
}
float oceanValueNoise(vec2 q) {
  vec2 i = floor(q);
  vec2 f = fract(q);
  f = f * f * (3.0 - 2.0 * f);
  float a = oceanHash(i);
  float b = oceanHash(i + vec2(1.0, 0.0));
  float c = oceanHash(i + vec2(0.0, 1.0));
  float d = oceanHash(i + vec2(1.0, 1.0));
  return mix(mix(a, b, f.x), mix(c, d, f.x), f.y);
}
`;

/**
 * Vertex shader: solo desplaza la altura de cada vértice (la geometría da la silueta de las olas).
 * El xz queda plano (la rejilla en mundo), y el fragment recalcula normal y espuma por píxel.
 */
export function buildOceanVertexShader(): string {
  return `
precision highp float;
uniform float uTime;
uniform float uWaveScale;
uniform float uWindDir;
varying vec3 vWorldPos;
${buildWaveSampleGlsl()}
${REST_GLSL}
void main() {
  vec3 wp = (modelMatrix * vec4(position, 1.0)).xyz;
  vec2 p = wp.xz;
#ifdef HEIGHT_OUTPUT
  // Modo altura: la geometría queda en el plano de reposo (sin desplazar). El fragment calcula
  // la altura exacta en cada píxel a partir de vWorldPos.xz, así no se interpola por triángulos.
  vWorldPos = vec3(p.x, wp.y, p.y);
  gl_Position = projectionMatrix * viewMatrix * vec4(vWorldPos, 1.0);
  return;
#endif
  vec3 disp;
  vec4 dh;
  vec2 dyd;
  gerstnerRest(p, uTime, uWaveScale, uWindDir, disp, dh, dyd);
  // xz de la superficie = p (la rejilla ya está en la posición final); y = altura de las olas.
  vWorldPos = vec3(p.x, wp.y + disp.y, p.y);
  gl_Position = projectionMatrix * viewMatrix * vec4(vWorldPos, 1.0);
}
`;
}

/** Cielo reflejado: mismo gradiente horizonte -> cenit que el dome (sky.ts) más el disco solar. */
const SKY_AT_GLSL = /* glsl */ `
vec3 skyAt(vec3 d) {
  float up = clamp(d.y, 0.0, 1.0);
  vec3 col = mix(uFogColor, uZenithColor, pow(up, ${lit(SKY_LOOK.horizonCurve)}));
  float cosSun = max(dot(d, uSunDir), 0.0);
  col += uSunColor * uSunVisibility * pow(cosSun, ${lit(OCEAN_LOOK.sunReflectPower)}) * ${lit(OCEAN_LOOK.sunReflectGain)};
  return col;
}
`;

/**
 * Fragment shader. Por píxel: reposo x0 (3 iteraciones), normal analítica, jacobiano y espuma.
 * Orden final: tonemapping, niebla FogExp2 (lineal, mismo color y densidad
 * que la escena), colorspace. Así el horizonte del agua coincide con el del cielo.
 * Con HEIGHT_OUTPUT escribe la altura exacta en r (evaluada en el píxel, no interpolada), sin niebla
 * ni tonemapping.
 */
export function buildOceanFragmentShader(): string {
  return /* glsl */ `
precision highp float;
uniform float uTime;
uniform float uWaveScale;
uniform float uWindDir;
${buildWaveSampleGlsl()}
${REST_GLSL}
${NOISE_GLSL}
uniform vec3 uSunDir;
uniform vec3 uSunColor;
uniform float uSunVisibility;
uniform vec3 uDeepColor;
uniform vec3 uShallowColor;
uniform vec3 uFogColor;
uniform float uFogDensity;
uniform float uDread;
uniform vec3 uZenithColor;
// Círculos de isla (x, z, radio) en coordenadas de vista, para la espuma de orilla.
uniform vec4 uShore[${OCEAN_SHORE_MAX}];
uniform int uShoreCount;
// Hueco del anillo: su cuadrado interior lo dibuja el anillo más fino (sin solapes).
uniform vec2 uHoleMin;
uniform vec2 uHoleMax;
varying vec3 vWorldPos;
${SKY_AT_GLSL}
${buildHullMaskGlsl()}
void main() {
  if (all(greaterThan(vWorldPos.xz, uHoleMin)) && all(lessThan(vWorldPos.xz, uHoleMax))) {
    discard;
  }
#ifndef HEIGHT_OUTPUT
  // Dentro del casco no hay mar (M2.5b). La altura de prueba (HEIGHT_OUTPUT) no lo aplica.
  if (uHullMaskOn > 0.5 && insideHull(vWorldPos)) {
    discard;
  }
#endif
  vec3 disp;
  vec4 dh;
  vec2 dyd;
#ifdef HEIGHT_OUTPUT
  // vWorldPos.xz es el punto de reposo plano del píxel; la altura se evalúa aquí, por píxel.
  gerstnerRest(vWorldPos.xz, uTime, uWaveScale, uWindDir, disp, dh, dyd);
  gl_FragColor = vec4(disp.y, 0.0, 0.0, 1.0);
#else
  // Reposo x0 de este píxel y derivadas en x0 (como waterNormalAt en waves.ts).
  vec2 x0 = gerstnerRest(vWorldPos.xz, uTime, uWaveScale, uWindDir, disp, dh, dyd);
  // Tangentes: tx = d/dx0, tz = d/dz0; n = tz x tx (hacia arriba en reposo).
  vec3 tx = vec3(1.0 + dh.x, dyd.x, dh.y);
  vec3 tz = vec3(dh.z, dyd.y, 1.0 + dh.w);
  vec3 N = normalize(cross(tz, tx));
  vec3 V = normalize(cameraPosition - vWorldPos);
  float NdotV = max(dot(N, V), 0.0);
  // Fresnel de Schlick: más reflejo cuanto más rasante es la visión.
  float fres = ${lit(OCEAN_LOOK.fresnelF0)} + (1.0 - ${lit(OCEAN_LOOK.fresnelF0)}) * pow(1.0 - NdotV, 5.0);
  vec3 sky = skyAt(reflect(-V, N));
  // Color del cuerpo de agua: profundo de frente, algo más claro con visión rasante.
  vec3 body = mix(uDeepColor, uShallowColor, (1.0 - NdotV) * ${lit(OCEAN_LOOK.shallowTint)});
  vec3 col = mix(body, sky, fres);
  // Especular del sol (Blinn-Phong).
  vec3 H = normalize(uSunDir + V);
  col += uSunColor * uSunVisibility * pow(max(dot(N, H), 0.0), ${lit(OCEAN_LOOK.sunSpecPower)}) * ${lit(OCEAN_LOOK.sunSpecGain)};
  // Espuma en crestas: jacobiano horizontal comprimido, con máscara continua y ruido en el reposo.
  float J = (1.0 + dh.x) * (1.0 + dh.w) - dh.z * dh.y;
  float jitter = (oceanValueNoise(x0 * ${lit(OCEAN_LOOK.foamNoiseScale)}) - 0.5) * ${lit(OCEAN_LOOK.foamNoiseAmp)};
  float foam = (1.0 - smoothstep(${lit(OCEAN_LOOK.foamJacobianLo)}, ${lit(OCEAN_LOOK.foamJacobianHi)}, J + jitter)) * ${lit(OCEAN_LOOK.foamStrength)};
  col = mix(col, vec3(${lit(0.9)}, ${lit(0.94)}, ${lit(0.95)}), foam);
  // Espuma de orilla: franja de agua justo fuera del radio de cada isla, donde el heightfield cruza el nivel del mar.
  // La playa baja hasta 0 m en r (islands.ts), así que la línea de costa es el círculo de radio r.
  float shoreNoise = oceanValueNoise(x0 * ${lit(OCEAN_LOOK.foamNoiseScale * 2.0)});
  float shore = 0.0;
  for (int i = 0; i < ${OCEAN_SHORE_MAX}; i++) {
    if (i >= uShoreCount) break;
    vec4 c = uShore[i];
    float dd = length(x0 - c.xy) - c.z;
    float band = ${lit(OCEAN_LOOK.shoreBandM)} * (1.0 - ${lit(OCEAN_LOOK.shoreBandNoise)} + ${lit(OCEAN_LOOK.shoreBandNoise)} * 2.0 * shoreNoise);
    shore = max(shore, (1.0 - smoothstep(0.0, band, dd)) * step(0.0, dd));
  }
  float surf = 0.6 + 0.4 * sin(uTime * 1.3 + x0.x * 0.05 + x0.y * 0.03);
  col = mix(col, vec3(${lit(0.9)}, ${lit(0.94)}, ${lit(0.95)}), shore * surf * ${lit(OCEAN_LOOK.shoreStrength)});
  gl_FragColor = vec4(col, 1.0);
  #include <tonemapping_fragment>
  // Niebla FogExp2 de la escena: 1 - exp(-d^2 * density^2), d = distancia a la cámara.
  float dist = length(cameraPosition - vWorldPos);
  float fogFactor = 1.0 - exp(-uFogDensity * uFogDensity * dist * dist);
  gl_FragColor.rgb = mix(gl_FragColor.rgb, uFogColor, fogFactor);
  // Aviso del kraken (M10.4): el agua se oscurece antes de que aparezca.
  gl_FragColor.rgb *= 1.0 - 0.55 * uDread;
  #include <colorspace_fragment>
#endif
}
`;
}

/** Vertex y fragment listos para un ShaderMaterial. */
export function buildOceanShaders(): { vertexShader: string; fragmentShader: string } {
  return { vertexShader: buildOceanVertexShader(), fragmentShader: buildOceanFragmentShader() };
}

/** Uniforms del océano con valores por defecto (el mar de calma del preset 'clear'). */
export function createOceanUniforms(): OceanUniforms {
  return {
    uTime: { value: 0 },
    uWaveScale: { value: 1 },
    uWindDir: { value: 0 },
    uSunDir: { value: new THREE.Vector3(0, 1, 0) },
    uSunColor: { value: new THREE.Color('#fff1dc') },
    uSunVisibility: { value: 1 },
    uDeepColor: { value: new THREE.Color('#0b3954') },
    uShallowColor: { value: new THREE.Color('#2a9d8f') },
    uFogColor: { value: new THREE.Color('#b7d4ee') },
    uFogDensity: { value: 0.0009 },
    uDread: { value: 0 },
    uZenithColor: { value: new THREE.Color('#2f67b0') },
    uHullInverse: { value: new THREE.Matrix4() },
    uHullMaskOn: { value: 0 },
    uShore: { value: Array.from({ length: OCEAN_SHORE_MAX }, () => new THREE.Vector4()) },
    uShoreCount: { value: 0 },
  };
}
