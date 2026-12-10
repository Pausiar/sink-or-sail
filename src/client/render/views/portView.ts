// Vista del puerto (PLAN.md M5.4): muelle de madera sobre pilotes, escollera de piedra, casetas de colores,
// banderines y faro con luz giratoria. Las dimensiones del muelle y la escollera salen de
// TUNING.worldPhysics, las mismas que usa el colisor de la sim (M5.3): lo que se ve es lo que choca.

import * as THREE from 'three';
import { TUNING } from '../../../shared/tuning';
import type { WorldSpec } from '../../../sim/world/worldGen';

const WP = TUNING.worldPhysics;

/** Constantes visuales del puerto (no son números de juego). */
export const PORT_VIEW = {
  woodColor: '#8a6240',
  pilingColor: '#5a4029',
  stoneColor: '#7d7a72',
  hutColors: ['#c0392b', '#2e86ab', '#e9c46a'],
  flagColors: ['#c0392b', '#f1f1f1', '#2e5aa8'],
  /** Grosor visible de las tablas del muelle (m); la cara superior coincide con dock.topYM. */
  deckThicknessM: 0.4,
  /** Separación entre pilotes a lo largo del muelle (m). */
  pilingSpacingM: 4,
  /** Altura de la torre del faro (m) y de la linterna sobre la base. */
  towerHeightM: 14,
  lanternHeightM: 15,
  /** Periodo de la luz giratoria (s, tiempo de la sim). */
  lightPeriodS: 6,
  /** Tamaño del halo del faro (m) y brillo base sin el haz. */
  glowSizeM: 70,
  glowBaseOpacity: 0.5,
  /** Longitud y anchura del haz (m). */
  beamLengthM: 700,
  beamWidthM: 4,
  lanternColor: '#ffe9a6',
  /** Luz real adicional (la única permitida en M5.4): intensidad (cd) y alcance (m). */
  pointLightIntensity: 60,
  pointLightRangeM: 60,
} as const;

/** Posición de la base del faro (coordenadas de la sim): sobre la escollera, cerca de su extremo sur. */
export function lighthouseBase(spec: WorldSpec): { x: number; y: number; z: number } {
  const bw = WP.breakwater;
  return {
    x: spec.port.x + bw.offsetXM,
    y: bw.topYM,
    z: spec.port.z - bw.halfLengthM + 6,
  };
}

/** Puerto: muelle, escollera, casetas, banderines y faro, en coordenadas de la sim. */
export class PortView {
  readonly group = new THREE.Group();
  private readonly geometries: THREE.BufferGeometry[] = [];
  private readonly materials: THREE.Material[] = [];
  private readonly beamPivot = new THREE.Group();
  private readonly glow: THREE.Sprite;
  private readonly flagPivots: THREE.Group[] = [];
  /** Posición de la linterna (para medir la dirección de la cámara). */
  private readonly lantern: THREE.Vector3;

  constructor(spec: WorldSpec) {
    const dock = WP.dock;
    const bw = WP.breakwater;
    const px = spec.port.x;
    const pz = spec.port.z;
    const deckTop = dock.topYM;
    const V = PORT_VIEW;

    const woodMat = this.mat(new THREE.MeshStandardMaterial({ color: V.woodColor, roughness: 0.85 }));
    const pilingMat = this.mat(new THREE.MeshStandardMaterial({ color: V.pilingColor, roughness: 0.95 }));
    const stoneMat = this.mat(new THREE.MeshStandardMaterial({ color: V.stoneColor, roughness: 0.95 }));

    // Muelle: tablero de 2 × halfLengthM en X y 2 × halfWidthM en Z, cara superior en dock.topYM (el colisor de la sim).
    const deckLen = 2 * dock.halfLengthM;
    const deckWid = 2 * dock.halfWidthM;
    const deck = new THREE.Mesh(this.geo(new THREE.BoxGeometry(deckLen, V.deckThicknessM, deckWid)), woodMat);
    deck.position.set(px, deckTop - V.deckThicknessM / 2, pz);
    deck.receiveShadow = true;
    this.group.add(deck);

    // Pilotes: dos filas instanciadas bajo los bordes del tablero, hasta dock.bottomYM.
    const perRow = Math.floor(deckLen / V.pilingSpacingM) + 1;
    const pilingH = deckTop - dock.bottomYM;
    const pilings = new THREE.InstancedMesh(
      this.geo(new THREE.CylinderGeometry(0.25, 0.3, pilingH, 8)),
      pilingMat,
      perRow * 2,
    );
    const m = new THREE.Matrix4();
    const pos = new THREE.Vector3();
    const q = new THREE.Quaternion();
    const s = new THREE.Vector3(1, 1, 1);
    let k = 0;
    for (const row of [-1, 1]) {
      for (let i = 0; i < perRow; i++) {
        pos.set(px - dock.halfLengthM + i * V.pilingSpacingM, (deckTop + dock.bottomYM) / 2, pz + row * (dock.halfWidthM - 0.5));
        pilings.setMatrixAt(k++, m.compose(pos, q, s));
      }
    }
    pilings.instanceMatrix.needsUpdate = true;
    this.group.add(pilings);

    // Escollera: muro de piedra de 2 × halfLengthM en Z, a offsetXM al este del puerto (colisor de la sim).
    const wall = new THREE.Mesh(
      this.geo(new THREE.BoxGeometry(2 * bw.halfThicknessM, bw.topYM - bw.bottomYM, 2 * bw.halfLengthM)),
      stoneMat,
    );
    wall.position.set(px + bw.offsetXM, (bw.topYM + bw.bottomYM) / 2, pz);
    wall.receiveShadow = true;
    this.group.add(wall);

    // Casetas sobre el tablero, de tres colores, a lo largo del muelle.
    V.hutColors.forEach((color, i) => {
      this.group.add(this.hut(color, px - 12 + i * 8, pz, deckTop));
    });

    // Faro sobre la escollera, cerca de su extremo sur (el que ven los barcos al llegar desde la salida).
    const base = lighthouseBase(spec);
    const lantern = new THREE.Group();
    lantern.position.set(base.x, base.y, base.z);
    const towerWhite = this.mat(new THREE.MeshStandardMaterial({ color: '#f2efe8', roughness: 0.7 }));
    const towerRed = this.mat(new THREE.MeshStandardMaterial({ color: '#b83227', roughness: 0.7 }));
    const tower = new THREE.Mesh(this.geo(new THREE.CylinderGeometry(1.5, 2.2, V.towerHeightM, 16)), towerWhite);
    tower.position.y = V.towerHeightM / 2;
    const band = new THREE.Mesh(this.geo(new THREE.CylinderGeometry(1.9, 2.2, 3, 16)), towerRed);
    band.position.y = 2.5;
    const glassMat = this.mat(
      new THREE.MeshStandardMaterial({
        color: V.lanternColor,
        emissive: V.lanternColor,
        emissiveIntensity: 2.2,
        roughness: 0.3,
      }),
    );
    const glass = new THREE.Mesh(this.geo(new THREE.CylinderGeometry(1.2, 1.2, 2, 12)), glassMat);
    glass.position.y = V.lanternHeightM;
    const dome = new THREE.Mesh(this.geo(new THREE.ConeGeometry(1.5, 1.2, 12)), towerRed);
    dome.position.y = V.lanternHeightM + 1.6;
    lantern.add(tower, band, glass, dome);
    this.group.add(lantern);
    this.lantern = new THREE.Vector3(base.x, base.y + V.lanternHeightM, base.z);

    // Haz giratorio: plano horizontal aditivo que parte de la linterna y barre el horizonte.
    const beamGeo = this.geo(new THREE.PlaneGeometry(V.beamWidthM, V.beamLengthM));
    beamGeo.rotateX(-Math.PI / 2);
    beamGeo.translate(0, 0, V.beamLengthM / 2);
    const beamMat = this.mat(
      new THREE.MeshBasicMaterial({
        color: V.lanternColor,
        transparent: true,
        opacity: 0.18,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        side: THREE.DoubleSide,
        fog: false,
      }),
    );
    this.beamPivot.position.copy(this.lantern);
    this.beamPivot.add(new THREE.Mesh(beamGeo, beamMat));
    this.group.add(this.beamPivot);

    // Halo del faro: sprite aditivo sin niebla, visible lejos. Su brillo sube cuando el haz apunta a la cámara.
    const glowMat = this.mat(
      new THREE.SpriteMaterial({
        map: haloTexture(),
        color: V.lanternColor,
        transparent: true,
        opacity: V.glowBaseOpacity,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        fog: false,
      }),
    );
    this.glow = new THREE.Sprite(glowMat);
    this.glow.scale.set(V.glowSizeM, V.glowSizeM, 1);
    this.glow.position.copy(this.lantern);
    this.group.add(this.glow);

    // Luz real: una sola, en la linterna.
    const light = new THREE.PointLight(V.lanternColor, V.pointLightIntensity, V.pointLightRangeM, 2);
    light.position.copy(this.lantern);
    this.group.add(light);

    // Banderines: tres mástiles sobre las esquinas del muelle.
    const flagSpots = [
      { x: px - dock.halfLengthM + 2, z: pz - dock.halfWidthM + 1, color: V.flagColors[0]! },
      { x: px + dock.halfLengthM - 2, z: pz + dock.halfWidthM - 1, color: V.flagColors[1]! },
      { x: px + dock.halfLengthM - 2, z: pz - dock.halfWidthM + 1, color: V.flagColors[2]! },
    ];
    for (const spot of flagSpots) {
      const poleH = 8;
      const pole = new THREE.Mesh(this.geo(new THREE.CylinderGeometry(0.08, 0.08, poleH, 6)), pilingMat);
      pole.position.set(spot.x, deckTop + poleH / 2, spot.z);
      this.group.add(pole);
      const pivot = new THREE.Group();
      pivot.position.set(spot.x, deckTop + poleH - 0.5, spot.z);
      const flagMat = this.mat(new THREE.MeshStandardMaterial({ color: spot.color, roughness: 0.9, side: THREE.DoubleSide }));
      const flag = new THREE.Mesh(this.geo(new THREE.PlaneGeometry(1.8, 0.9)), flagMat);
      flag.position.x = 0.9;
      pivot.add(flag);
      this.group.add(pivot);
      this.flagPivots.push(pivot);
    }
  }

  /** Caseta: cuerpo cúbico y tejado de cuatro aguas (cono de 4 lados girado), sobre la cubierta. */
  private hut(color: string, x: number, z: number, deckTop: number): THREE.Group {
    const g = new THREE.Group();
    const wall = this.mat(new THREE.MeshStandardMaterial({ color, roughness: 0.8 }));
    const roof = this.mat(new THREE.MeshStandardMaterial({ color: '#3b3b3b', roughness: 0.9 }));
    const body = new THREE.Mesh(this.geo(new THREE.BoxGeometry(2.6, 2.4, 2.6)), wall);
    body.position.y = 1.2;
    const top = new THREE.Mesh(this.geo(new THREE.ConeGeometry(2.1, 1.6, 4)), roof);
    top.rotation.y = Math.PI / 4;
    top.position.y = 2.4 + 0.8;
    g.add(body, top);
    g.position.set(x, deckTop, z);
    return g;
  }

  /** Mueve el haz, el halo y los banderines según el tiempo de la sim y la posición de la cámara. */
  update(camera: THREE.Vector3, timeS: number): void {
    const sweep = (2 * Math.PI * timeS) / PORT_VIEW.lightPeriodS;
    this.beamPivot.rotation.y = sweep;
    // Ángulo de la cámara desde la linterna, en el mismo convenio que el haz (rotación y, dirección (sin, cos)).
    const phi = Math.atan2(camera.x - this.lantern.x, camera.z - this.lantern.z);
    const align = Math.max(0, Math.cos(sweep - phi));
    const glowMat = this.glow.material as THREE.SpriteMaterial;
    glowMat.opacity = PORT_VIEW.glowBaseOpacity + (1 - PORT_VIEW.glowBaseOpacity) * Math.pow(align, 12);
    this.flagPivots.forEach((p, i) => {
      p.rotation.y = 0.3 * Math.sin(timeS * 2.5 + i * 1.3);
    });
  }

  private geo<T extends THREE.BufferGeometry>(g: T): T {
    this.geometries.push(g);
    return g;
  }

  private mat<T extends THREE.Material>(m: T): T {
    this.materials.push(m);
    return m;
  }

  /** Libera geometrías y materiales. */
  dispose(): void {
    for (const g of this.geometries) g.dispose();
    for (const m of this.materials) m.dispose();
  }
}

/** Textura radial del halo: blanco en el centro, transparente en el borde. */
function haloTexture(): THREE.CanvasTexture {
  const size = 128;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('haloTexture: sin contexto 2d');
  const grad = ctx.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
  grad.addColorStop(0, 'rgba(255,255,255,1)');
  grad.addColorStop(0.25, 'rgba(255,255,255,0.45)');
  grad.addColorStop(1, 'rgba(255,255,255,0)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, size, size);
  return new THREE.CanvasTexture(canvas);
}
