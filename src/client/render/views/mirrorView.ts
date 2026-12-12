// Espejo de la bodega (PLAN.md M11.3). El avatar del jugador es de primitivas (cuerpo, cabeza, brazos y piernas) y lleva
// los cosméticos equipados. Se dibuja solo en el espejo: el avatar va en su posición reflejada, detrás del cristal, y
// se renderiza en un objetivo de render con la cámara del jugador. El cristal muestra esa imagen en sus píxeles y
// oscuro en el resto. Así el avatar nunca atraviesa el casco ni se dibuja fuera del marco del espejo.
//
// Lo que NO hace: no es una sombra del jugador (el proyecto no tiene sombra de jugador; el pase de sombras no
// incluye al avatar) y no es una reflexión del mundo entero, solo del avatar.
import * as THREE from 'three';
import { SHIP_SHAPE } from '../../../sim/ship/shipShape';

/** Cosméticos equipados por ranura (ids de itemDefs). */
export interface MirrorEquipped {
  readonly head: string | null;
  readonly face: string | null;
  readonly hands: string | null;
}

/** Lo que el espejo necesita cada frame: si el jugador está en la bodega, su pose local y lo equipado. */
export interface MirrorFrame {
  readonly inHold: boolean;
  /** Pies del jugador en coordenadas locales del barco. */
  readonly localX: number;
  readonly localZ: number;
  /** Rumbo de la mirada del jugador en el marco del barco (rad, 0 = +z). */
  readonly yaw: number;
  readonly equipped: MirrorEquipped;
}

/** Colores del avatar (constantes de render). */
const AVATAR = {
  skin: 0xd9a77e,
  shirt: 0x2f5d8a,
  trousers: 0x3b3b3b,
  glass: 0x5d7f8c,
  hatBlack: 0x1d1d1d,
  hatWool: 0xb7a58a,
  chicken: 0xf2f2f2,
  comb: 0xd0302b,
  scarf: 0xc0392b,
  patch: 0x111111,
  beard: 0x5a3b22,
  gloves: 0xf3f3f3,
  stripes: 0xd0302b,
  hook: 0x9a9a9a,
} as const;

/** Medidas del avatar (m). Altura total ~1,7 m con los pies en el suelo de la bodega. */
const DIM = {
  torso: [0.42, 0.6, 0.24] as const,
  head: 0.12,
  legW: 0.14,
  legH: 0.8,
  armW: 0.1,
  armH: 0.6,
  hand: 0.09,
};

/** Piezas de un avatar: grupo y los hijos de cosmético (ocultos hasta que se equipan). */
interface AvatarParts {
  readonly root: THREE.Group;
  readonly hats: { readonly tricorn: THREE.Object3D; readonly wool: THREE.Object3D; readonly chicken: THREE.Object3D };
  readonly face: { readonly scarf: THREE.Object3D; readonly patch: THREE.Object3D; readonly beard: THREE.Object3D };
  readonly hands: { readonly gloves: THREE.Object3D[]; readonly sleeves: THREE.Object3D[]; readonly hooks: THREE.Object3D[] };
}

/** Material mate con una emisión tenue del mismo color: el avatar se lee aunque la bodega esté a oscuras. */
function mat(color: number): THREE.MeshStandardMaterial {
  return new THREE.MeshStandardMaterial({ color, roughness: 0.8, metalness: 0, emissive: color, emissiveIntensity: 0.35 });
}

/** Avatar de primitivas. Mira a +z (la cara en +z). Todas las piezas comparten geometrías de la vista. */
function buildAvatar(): AvatarParts {
  const root = new THREE.Group();
  const [tw, th, td] = DIM.torso;
  const legY = DIM.legH / 2;
  const torsoY = DIM.legH + th / 2;
  const headY = DIM.legH + th + DIM.head;

  const torso = new THREE.Mesh(new THREE.BoxGeometry(tw, th, td), mat(AVATAR.shirt));
  torso.position.set(0, torsoY, 0);
  const head = new THREE.Mesh(new THREE.SphereGeometry(DIM.head, 16, 12), mat(AVATAR.skin));
  head.position.set(0, headY, 0);
  const legL = new THREE.Mesh(new THREE.BoxGeometry(DIM.legW, DIM.legH, DIM.legW), mat(AVATAR.trousers));
  legL.position.set(-tw / 4, legY, 0);
  const legR = legL.clone();
  legR.position.set(tw / 4, legY, 0);
  const armY = torsoY + th / 2 - DIM.armH / 2;
  const armL = new THREE.Mesh(new THREE.BoxGeometry(DIM.armW, DIM.armH, DIM.armW), mat(AVATAR.shirt));
  armL.position.set(-(tw / 2 + DIM.armW / 2), armY, 0);
  const armR = armL.clone();
  armR.position.set(tw / 2 + DIM.armW / 2, armY, 0);
  const handY = armY - DIM.armH / 2 - DIM.hand / 2;
  const handL = new THREE.Mesh(new THREE.SphereGeometry(DIM.hand / 2, 10, 8), mat(AVATAR.skin));
  handL.position.set(armL.position.x, handY, 0);
  const handR = handL.clone();
  handR.position.set(armR.position.x, handY, 0);
  root.add(torso, head, legL, legR, armL, armR, handL, handR);

  // Cabeza: tricornio (ala ancha), gorro de lana (casquete) y sombrero de pollo (cono con cresta).
  const tricorn = new THREE.Group();
  const brim = new THREE.Mesh(new THREE.CylinderGeometry(0.2, 0.2, 0.02, 20), mat(AVATAR.hatBlack));
  brim.position.set(0, headY + DIM.head * 0.9, 0);
  const crown = new THREE.Mesh(new THREE.CylinderGeometry(0.08, 0.1, 0.1, 16), mat(AVATAR.hatBlack));
  crown.position.set(0, headY + DIM.head * 1.3, 0);
  tricorn.add(brim, crown);
  const wool = new THREE.Mesh(new THREE.SphereGeometry(DIM.head * 1.02, 14, 10, 0, Math.PI * 2, 0, Math.PI / 2), mat(AVATAR.hatWool));
  wool.position.set(0, headY + 0.005, 0);
  const chicken = new THREE.Group();
  const cone = new THREE.Mesh(new THREE.ConeGeometry(0.1, 0.22, 14), mat(AVATAR.chicken));
  cone.position.set(0, headY + DIM.head + 0.1, 0);
  const comb = new THREE.Mesh(new THREE.SphereGeometry(0.04, 8, 6), mat(AVATAR.comb));
  comb.position.set(0, headY + DIM.head + 0.22, 0);
  chicken.add(cone, comb);

  // Cara: pañuelo rojo al cuello, parche en el ojo y barba postiza.
  const scarf = new THREE.Mesh(new THREE.TorusGeometry(0.09, 0.03, 8, 16), mat(AVATAR.scarf));
  scarf.rotation.x = Math.PI / 2;
  scarf.position.set(0, headY - DIM.head - 0.02, 0);
  const patch = new THREE.Mesh(new THREE.CircleGeometry(0.035, 12), mat(AVATAR.patch));
  patch.position.set(-0.05, headY + 0.02, DIM.head * 0.98);
  const beard = new THREE.Mesh(new THREE.BoxGeometry(0.1, 0.05, 0.04), mat(AVATAR.beard));
  beard.position.set(0, headY - DIM.head * 0.7, DIM.head * 0.9);

  // Manos: guantes blancos sobre las manos, mangas a rayas en los antebrazos (cuerpo) y garfio en la derecha.
  const glovesL = new THREE.Mesh(new THREE.SphereGeometry(DIM.hand * 0.6, 10, 8), mat(AVATAR.gloves));
  glovesL.position.copy(handL.position);
  const glovesR = glovesL.clone();
  glovesR.position.copy(handR.position);
  const sleeveL = new THREE.Mesh(new THREE.BoxGeometry(DIM.armW * 1.1, DIM.armH * 1.02, DIM.armW * 1.1), mat(AVATAR.stripes));
  sleeveL.position.copy(armL.position);
  const sleeveR = sleeveL.clone();
  sleeveR.position.copy(armR.position);
  const hookR = new THREE.Mesh(new THREE.TorusGeometry(0.04, 0.012, 6, 12, Math.PI * 1.3), mat(AVATAR.hook));
  hookR.position.set(handR.position.x, handR.position.y - DIM.hand, 0);

  const parts: AvatarParts = {
    root,
    hats: { tricorn, wool, chicken },
    face: { scarf, patch, beard },
    hands: { gloves: [glovesL, glovesR], sleeves: [sleeveL, sleeveR], hooks: [hookR] },
  };
  root.add(tricorn, wool, chicken, scarf, patch, beard, glovesL, glovesR, sleeveL, sleeveR, hookR);
  // Piezas ocultas por defecto: cada cosmético se enciende con setEquipped.
  for (const o of [tricorn, wool, chicken, scarf, patch, beard, glovesL, glovesR, sleeveL, sleeveR, hookR]) o.visible = false;
  // Las mangas y los guantes ocultan la piel del antebrazo y la mano: la piel queda en el resto del brazo.
  return parts;
}

/** Enciende las piezas de los cosméticos equipados (y apaga las demás). Mapea ids de itemDefs a piezas. */
function setEquipped(p: AvatarParts, e: MirrorEquipped): void {
  p.hats.tricorn.visible = e.head === 'tricorn';
  p.hats.wool.visible = e.head === 'woolHat';
  p.hats.chicken.visible = e.head === 'chickenHat';
  p.face.scarf.visible = e.face === 'redScarf';
  p.face.patch.visible = e.face === 'eyePatch';
  p.face.beard.visible = e.face === 'fakeBeard';
  const gloves = e.hands === 'kitchenGloves';
  const sleeves = e.hands === 'stripedSleeves';
  const hook = e.hands === 'rubberHook';
  for (const g of p.hands.gloves) g.visible = gloves;
  for (const s of p.hands.sleeves) s.visible = sleeves;
  for (const h of p.hands.hooks) h.visible = hook;
}

/** Vista del espejo: cristal, avatar y pase del avatar en un objetivo de render. */
export class MirrorView {
  /** Malla del cristal: va dentro del grupo del barco, como antes el espejo de ShipView. */
  readonly glass: THREE.Mesh;
  /** Escena del avatar (no se dibuja en la escena principal: la ve solo el objetivo de render). */
  private readonly scene = new THREE.Scene();
  private readonly root = new THREE.Group();
  private readonly parts: AvatarParts;
  private readonly target: THREE.WebGLRenderTarget;
  private readonly glassMat: THREE.ShaderMaterial;
  private readonly resolution = new THREE.Vector2(1, 1);
  private readonly local = new THREE.Matrix4();
  private readonly reflectQuat = new THREE.Quaternion();
  private readonly reflectPos = new THREE.Vector3();
  private readonly scaleOne = new THREE.Vector3(1, 1, 1);
  /** Avatar visible en este frame (el jugador está en la bodega). */
  private avatarOn = false;

  constructor() {
    this.parts = buildAvatar();
    this.root.matrixAutoUpdate = false;
    this.root.add(this.parts.root);
    this.scene.add(this.root);
    const hemi = new THREE.HemisphereLight(0xffffff, 0x404040, 3.2);
    const sun = new THREE.DirectionalLight(0xffffff, 2.4);
    sun.position.set(0.4, 1, 0.3);
    this.scene.add(hemi, sun);
    this.target = new THREE.WebGLRenderTarget(1, 1, { depthBuffer: true });
    this.glassMat = new THREE.ShaderMaterial({
      uniforms: {
        tAvatar: { value: this.target.texture },
        uResolution: { value: this.resolution },
        uGlass: { value: new THREE.Color(AVATAR.glass) },
        uAvatarOn: { value: 0 },
      },
      vertexShader: 'void main() { gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
      fragmentShader: `
        uniform sampler2D tAvatar;
        uniform vec2 uResolution;
        uniform vec3 uGlass;
        uniform float uAvatarOn;
        void main() {
          vec4 a = texture2D(tAvatar, gl_FragCoord.xy / uResolution);
          vec3 c = uGlass;
          if (uAvatarOn > 0.5) c = mix(c, a.rgb, a.a);
          gl_FragColor = vec4(c, 1.0);
        }`,
    });
    const mir = SHIP_SHAPE.mirror;
    this.glass = new THREE.Mesh(new THREE.BoxGeometry(...mir.sizeM), this.glassMat);
    this.glass.position.set(mir.center.x, mir.center.y, mir.center.z);
  }

  /**
   * Actualiza el avatar para el frame. `ship` es el grupo del barco ya posado (mismo alpha que la cámara). `renderer`
   * dibuja el pase del avatar con la `camera` del jugador antes de la escena principal.
   */
  update(frame: MirrorFrame, ship: THREE.Object3D, renderer: THREE.WebGLRenderer, camera: THREE.Camera): void {
    this.avatarOn = frame.inHold;
    this.glassMat.uniforms.uAvatarOn!.value = this.avatarOn ? 1 : 0;
    if (!this.avatarOn) return;

    // Posición reflejada: el espejo está en el plano z = mirror.center.z; el reflejo de z es 2·mz − z.
    const mz = SHIP_SHAPE.mirror.center.z;
    this.reflectPos.set(frame.localX, SHIP_SHAPE.hold.floorY, 2 * mz - frame.localZ);
    // Mirada reflejada: la dirección (sin yaw, cos yaw) se refleja en z, y el yaw del avatar es π − yaw.
    this.reflectQuat.setFromAxisAngle(new THREE.Vector3(0, 1, 0), Math.PI - frame.yaw);
    setEquipped(this.parts, frame.equipped);

    // Pose del avatar en el mundo: la del barco por la pose local del reflejo.
    ship.updateWorldMatrix(true, false);
    this.local.compose(this.reflectPos, this.reflectQuat, this.scaleOne);
    // La raíz no recalcula su matriz (matrixAutoUpdate false): la pose va en `matrix` y en `matrixWorld`, porque el
    // render recompone la matriz de mundo desde `matrix`. Los hijos se actualizan desde la raíz ya fijada.
    this.root.matrix.multiplyMatrices(ship.matrixWorld, this.local);
    this.root.matrixWorld.copy(this.root.matrix);
    for (const c of this.root.children) c.updateMatrixWorld(true);

    // Objetivo de render del tamaño del búfer del dibujo (el cristal lo lee con gl_FragCoord).
    renderer.getDrawingBufferSize(this.resolution);
    if (this.target.width !== this.resolution.x || this.target.height !== this.resolution.y) {
      this.target.setSize(this.resolution.x, this.resolution.y);
    }
    const prevTarget = renderer.getRenderTarget();
    const prevAuto = renderer.autoClear;
    renderer.setRenderTarget(this.target);
    renderer.setClearColor(0x000000, 0);
    renderer.autoClear = true;
    renderer.clear();
    renderer.render(this.scene, camera);
    renderer.setRenderTarget(prevTarget);
    renderer.autoClear = prevAuto;
  }

  /** Estado visible para las pruebas: si el avatar se dibuja y qué piezas de cosmético están encendidas. */
  visibleState(): { readonly avatarOn: boolean; readonly hat: string | null; readonly face: string | null; readonly hands: string | null } {
    const p = this.parts;
    const hat = p.hats.tricorn.visible ? 'tricorn' : p.hats.wool.visible ? 'woolHat' : p.hats.chicken.visible ? 'chickenHat' : null;
    const face = p.face.scarf.visible ? 'redScarf' : p.face.patch.visible ? 'eyePatch' : p.face.beard.visible ? 'fakeBeard' : null;
    const hands = p.hands.gloves[0]!.visible ? 'kitchenGloves' : p.hands.sleeves[0]!.visible ? 'stripedSleeves' : p.hands.hooks[0]!.visible ? 'rubberHook' : null;
    return { avatarOn: this.avatarOn, hat, face, hands };
  }

  dispose(): void {
    this.target.dispose();
    this.glass.geometry.dispose();
    this.glassMat.dispose();
  }
}
