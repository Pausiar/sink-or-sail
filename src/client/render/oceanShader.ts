import * as THREE from 'three';
import { SKY_LOOK } from '../../shared/lookPresets';
import { WAVES } from '../../shared/waves';

/**
 * GLSL del océano, generado desde WAVES (src/shared/waves.ts).
 * El desplazamiento replica sampleWaves/restPoint de waves.ts: mismo chop = min(waveScale, 1),
 * misma fase, misma amplitud vertical y mismas 3 iteraciones de punto fijo para hallar el reposo.
 */

/** Constantes de render del agua (no son números de diseño de juego). */
export const OCEAN_LOOK = {
  /** Reflectancia de Schlick a incidencia normal (agua). */
  fresnelF0: 0.02,
  /** Cuánto se acerca el color de agua al somero con la visión rasante. */
  shallowTint: 0.35,
  /** Jacobiano horizontal: espuma entre estos dos valores (1 = plano, <1 = cresta comprimida). */
  foamJacobianLo: 0.4,
  foamJacobianHi: 0.6,
  foamStrength: 0.8,
  /** Especular del sol (Blinn-Phong) y reflejo del disco solar en el cielo reflejado. */
  sunSpecPower: 600,
  sunSpecGain: 1.5,
  sunReflectPower: 300,
  sunReflectGain: 1,
} as const;

/** Uniforms compartidos por todos los anillos del océano. */
export type OceanUniforms = Record<string, THREE.IUniform>;

const WAVE_COUNT = WAVES.length;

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
 * Altura de la superficie en el punto de reposo plano p (x, z): mismo punto fijo de 3 iteraciones
 * que waterHeightAt en waves.ts. Solo se usa con HEIGHT_OUTPUT (el fragment la evalúa por píxel).
 */
const HEIGHT_AT_GLSL = /* glsl */ `
float gerstnerHeightAt(vec2 p, float t, float waveScale, float windDir) {
  vec2 x0 = p;
  vec3 disp;
  vec4 dh;
  vec2 dyd;
  for (int i = 0; i < 3; i++) {
    gerstnerSample(x0, t, waveScale, windDir, disp, dh, dyd);
    x0 = p - disp.xz;
  }
  gerstnerSample(x0, t, waveScale, windDir, disp, dh, dyd);
  return disp.y;
}
`;

/** Vertex shader: inversión del desplazamiento (punto fijo de 3 iteraciones) y normal analítica. */
export function buildOceanVertexShader(): string {
  return `
precision highp float;
uniform float uTime;
uniform float uWaveScale;
uniform float uWindDir;
varying vec3 vWorldPos;
varying vec3 vNormal;
varying float vJacobian;
${buildWaveSampleGlsl()}
void main() {
  // Posición de la rejilla en mundo: es el punto donde queremos la superficie (x, z).
  vec3 wp = (modelMatrix * vec4(position, 1.0)).xyz;
  vec2 p = wp.xz;
#ifdef HEIGHT_OUTPUT
  // Modo altura: la geometría queda en el plano de reposo (sin desplazar). El fragment calcula
  // la altura exacta en cada píxel a partir de vWorldPos.xz, así no se interpola por triángulos.
  vWorldPos = vec3(p.x, wp.y, p.y);
  gl_Position = projectionMatrix * viewMatrix * vec4(vWorldPos, 1.0);
  return;
#endif
  // Reposo x0 tal que x0 + D(x0) = p, igual que restPoint en waves.ts.
  vec2 x0 = p;
  vec3 disp;
  vec4 dh;
  vec2 dyd;
  for (int i = 0; i < 3; i++) {
    gerstnerSample(x0, uTime, uWaveScale, uWindDir, disp, dh, dyd);
    x0 = p - disp.xz;
  }
  gerstnerSample(x0, uTime, uWaveScale, uWindDir, disp, dh, dyd);
  // Tangentes como en waterNormalAt: tx = d/dx0, tz = d/dz0; n = tz x tx.
  vec3 tx = vec3(1.0 + dh.x, dyd.x, dh.y);
  vec3 tz = vec3(dh.z, dyd.y, 1.0 + dh.w);
  vNormal = normalize(cross(tz, tx));
  vJacobian = (1.0 + dh.x) * (1.0 + dh.w) - dh.z * dh.y;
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
 * Fragment shader. Orden final: tonemapping, niebla FogExp2 (lineal, mismo color y densidad
 * que la escena), colorspace. Así el horizonte del agua coincide con el del cielo.
 * Con HEIGHT_OUTPUT escribe la altura exacta en r (evaluada en el píxel, no interpolada), sin niebla
 * ni tonemapping.
 */
export function buildOceanFragmentShader(): string {
  return /* glsl */ `
precision highp float;
#ifdef HEIGHT_OUTPUT
uniform float uTime;
uniform float uWaveScale;
uniform float uWindDir;
${buildWaveSampleGlsl()}
${HEIGHT_AT_GLSL}
#endif
uniform vec3 uSunDir;
uniform vec3 uSunColor;
uniform float uSunVisibility;
uniform vec3 uDeepColor;
uniform vec3 uShallowColor;
uniform vec3 uFogColor;
uniform float uFogDensity;
uniform vec3 uZenithColor;
// Hueco del anillo: su cuadrado interior lo dibuja el anillo más fino (sin solapes).
uniform vec2 uHoleMin;
uniform vec2 uHoleMax;
varying vec3 vWorldPos;
varying vec3 vNormal;
varying float vJacobian;
${SKY_AT_GLSL}
void main() {
  if (all(greaterThan(vWorldPos.xz, uHoleMin)) && all(lessThan(vWorldPos.xz, uHoleMax))) {
    discard;
  }
#ifdef HEIGHT_OUTPUT
  // vWorldPos.xz es el punto de reposo plano del píxel; la altura se evalúa aquí, por píxel.
  gl_FragColor = vec4(gerstnerHeightAt(vWorldPos.xz, uTime, uWaveScale, uWindDir), 0.0, 0.0, 1.0);
#else
  vec3 N = normalize(vNormal);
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
  // Espuma en crestas: jacobiano horizontal comprimido.
  float foam = (1.0 - smoothstep(${lit(OCEAN_LOOK.foamJacobianLo)}, ${lit(OCEAN_LOOK.foamJacobianHi)}, vJacobian)) * ${lit(OCEAN_LOOK.foamStrength)};
  col = mix(col, vec3(${lit(0.9)}, ${lit(0.94)}, ${lit(0.95)}), foam);
  gl_FragColor = vec4(col, 1.0);
  #include <tonemapping_fragment>
  // Niebla FogExp2 de la escena: 1 - exp(-d^2 * density^2), d = distancia a la cámara.
  float dist = length(cameraPosition - vWorldPos);
  float fogFactor = 1.0 - exp(-uFogDensity * uFogDensity * dist * dist);
  gl_FragColor.rgb = mix(gl_FragColor.rgb, uFogColor, fogFactor);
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
    uZenithColor: { value: new THREE.Color('#2f67b0') },
  };
}
