// Definiciones de objetos (PLAN.md §2.7, §2.8, M6.3 y M7.1). Datos puros: id, nombre en español, tipo, apilable,
// alto para posarlo en el suelo y números de cada objeto (daño, tiempos, curación...). Los números viven aquí porque
// M7.1 los pide en este fichero; son datos de objeto, no fórmulas de sistema.
// Un objeto "de mano" ocupa una ranura; un "contador" (tablas, brea, doblones) se suma al contador del jugador.

/** Tipo de objeto (PLAN.md M7.1). */
export type ItemType = 'weapon' | 'consumable' | 'upgrade' | 'instrument' | 'cosmetic' | 'currency' | 'tool';

/** De mano (ocupa una ranura) o contador (se suma al contador del jugador). */
export type ItemKind = 'held' | 'counter';

/** Identificador de definición de objeto. */
export type ItemDefId =
  // Armas (§2.7). `fists` es el puño, siempre disponible: no aparece como objeto del mundo.
  | 'fists'
  | 'oar'
  | 'pan'
  | 'guitar'
  | 'ladle'
  | 'swordfish'
  | 'handAnchor'
  | 'guitarNeck'
  // Instrumentos (§2.8). La guitarra también es arma y ya está arriba.
  | 'bagpipe'
  | 'drum'
  | 'accordion'
  | 'trumpet'
  | 'ukulele'
  // Consumibles y reparación (§2.4, §2.8). `plankStack` es la pila de 4 tablas de M6.3.
  | 'planks2'
  | 'planks3'
  | 'plankStack'
  | 'tar'
  | 'carpenterKit'
  | 'banana'
  | 'rum'
  // Mejoras (§2.8).
  | 'sailPatch'
  | 'hullReinforced'
  | 'bronzeRudder'
  | 'greasedCapstan'
  | 'bilgePump'
  | 'spyglass'
  | 'bowLantern'
  | 'magicPlankBox'
  // Cosméticos (§2.8).
  | 'tricorn'
  | 'redScarf'
  | 'woolHat'
  | 'chickenHat'
  | 'eyePatch'
  | 'fakeBeard'
  | 'kitchenGloves'
  | 'stripedSleeves'
  | 'rubberHook'
  // Moneda y herramientas.
  | 'doubloons'
  | 'bucket';

/** Definición de un objeto: nombre visible, tipo y datos numéricos. */
export interface ItemDef {
  readonly id: ItemDefId;
  readonly label: string;
  readonly type: ItemType;
  readonly kind: ItemKind;
  /** true si varias unidades caben en una misma pila (contadores, consumibles y moneda). */
  readonly stackable: boolean;
  /** Alto del objeto (m): se posa con su centro a la mitad de este valor sobre el suelo. */
  readonly heightM: number;
  /** Datos numéricos del objeto (unidades en el nombre de cada clave). */
  readonly data: Readonly<Record<string, number>>;
}

/** Alto del cofre (m) cuando se posa en el suelo de una isla (M7.2). */
export const CHEST_HEIGHT_M = 0.6;

/** Daño de lanzar un objeto cualquiera (§2.7); un arma lanzada hace `weaponFactor` de su daño. */
export const THROW_DAMAGE = { base: 10, weaponFactor: 0.8 } as const;

/** Todas las definiciones, indexadas por id. */
export const ITEM_DEFS: Readonly<Record<ItemDefId, ItemDef>> = {
  // --- Armas (§2.7). Daño, tiempo de swing (s), alcance (m), empuje (m/s). ---
  fists: weapon('fists', 'Puños', { damage: 5, swingS: 0.45, reachM: 1.2, pushMs: 1.5 }, 0.3),
  oar: weapon('oar', 'Remo', { damage: 14, swingS: 0.9, reachM: 2.3, pushMs: 6, targets: 2 }, 0.12),
  pan: weapon('pan', 'Sartén', { damage: 12, swingS: 0.6, reachM: 1.5, pushMs: 4, stunS: 1.5, stunChance: 0.4 }, 0.1),
  guitar: weapon('guitar', 'Guitarra', { damage: 18, swingS: 1.1, reachM: 1.8, pushMs: 5, breakHits: 6 }, 0.4),
  ladle: weapon('ladle', 'Cucharón', { damage: 9, swingS: 0.5, reachM: 1.6, pushMs: 2.5 }, 0.15),
  swordfish: weapon('swordfish', 'Pez espada seco', { damage: 16, swingS: 0.8, reachM: 2.1, pushMs: 3.5 }, 0.1),
  handAnchor: weapon('handAnchor', 'Ancla de mano', { damage: 26, swingS: 1.5, reachM: 1.6, pushMs: 9, carrySpeedFactor: 0.75 }, 0.3),
  guitarNeck: weapon('guitarNeck', 'Mástil de guitarra', { damage: 8, swingS: 0.5 }, 0.5),

  // --- Instrumentos (§2.8). Radio de ruido (m). ---
  bagpipe: instrument('bagpipe', 'Gaita', { noiseRadiusM: 60 }),
  drum: instrument('drum', 'Tambor', { noiseRadiusM: 40 }),
  accordion: instrument('accordion', 'Acordeón', { noiseRadiusM: 35 }),
  trumpet: instrument('trumpet', 'Trompeta', { noiseRadiusM: 70 }),
  ukulele: instrument('ukulele', 'Ukelele', { noiseRadiusM: 20 }),

  // --- Consumibles y reparación. ---
  planks2: counter('planks2', 'Tabla ×2', { planks: 2 }, 0.1),
  planks3: counter('planks3', 'Tabla ×3', { planks: 3 }, 0.1),
  plankStack: counter('plankStack', 'Pila de tablas', { planks: 4 }, 0.1),
  tar: counter('tar', 'Brea', { tarPerUnit: 1 }, 0.2),
  carpenterKit: consumable('carpenterKit', 'Kit de carpintero', { structure: 25, benchS: 4 }, 0.2),
  banana: consumable('banana', 'Plátano', { healHp: 25 }, 0.12),
  rum: consumable('rum', 'Ron dudoso', { healHp: 40, drunkS: 10 }, 0.3),

  // --- Mejoras (§2.8). Factores sobre el valor base. ---
  sailPatch: upgrade('sailPatch', 'Vela remendada XL', { sailAreaFactor: 1.15 }),
  hullReinforced: upgrade('hullReinforced', 'Casco reforzado', { thresholdAddMs: 0.8, structureDamageFactor: 0.75 }),
  bronzeRudder: upgrade('bronzeRudder', 'Timón de bronce', { steerRateFactor: 1.3, turnRadiusFactor: 0.8 }),
  greasedCapstan: upgrade('greasedCapstan', 'Cabrestante engrasado', { raiseAnchorS: 2 }),
  bilgePump: upgrade('bilgePump', 'Bomba de achique', { bailLps: 12 }),
  spyglass: upgrade('spyglass', 'Catalejo', { markRangeM: 1200 }),
  bowLantern: upgrade('bowLantern', 'Farol de proa', { lightRangeM: 40, sharkAttackFactor: 0.7 }),
  magicPlankBox: upgrade('magicPlankBox', 'Caja de tablas mágica', { plankEveryS: 90, maxInBox: 6 }),

  // --- Cosméticos (§2.8). Sin números. ---
  tricorn: cosmetic('tricorn', 'Tricornio'),
  redScarf: cosmetic('redScarf', 'Pañuelo rojo'),
  woolHat: cosmetic('woolHat', 'Gorro de lana'),
  chickenHat: cosmetic('chickenHat', 'Sombrero de pollo'),
  eyePatch: cosmetic('eyePatch', 'Parche'),
  fakeBeard: cosmetic('fakeBeard', 'Barba postiza'),
  kitchenGloves: cosmetic('kitchenGloves', 'Guantes de cocina'),
  stripedSleeves: cosmetic('stripedSleeves', 'Mangas a rayas'),
  rubberHook: cosmetic('rubberHook', 'Garfio de goma'),

  // --- Moneda y herramientas. ---
  doubloons: {
    id: 'doubloons',
    label: 'Doblones',
    type: 'currency',
    kind: 'counter',
    stackable: true,
    heightM: 0.04,
    data: {},
  },
  bucket: { id: 'bucket', label: 'Cubo', type: 'tool', kind: 'held', stackable: false, heightM: 0.35, data: { capacityL: 15 } },
};

/** Ids de todas las definiciones, en el orden de `ITEM_DEFS`. */
export const ITEM_IDS = Object.keys(ITEM_DEFS) as ItemDefId[];

/** Definición de un id (lanza si no existe: los ids vienen del código, no de la red). */
export function itemDef(id: ItemDefId): ItemDef {
  const def = ITEM_DEFS[id];
  if (!def) throw new Error(`itemDef: no existe ${id}`);
  return def;
}

/** Arma de mano: se sostiene en una ranura. `heightM` por defecto 0,15 m. */
function weapon(id: ItemDefId, label: string, data: Record<string, number>, heightM: number): ItemDef {
  return { id, label, type: 'weapon', kind: 'held', stackable: false, heightM, data };
}

/** Instrumento de mano (ranura). Alto 0,3 m. */
function instrument(id: ItemDefId, label: string, data: Record<string, number>): ItemDef {
  return { id, label, type: 'instrument', kind: 'held', stackable: false, heightM: 0.3, data };
}

/** Consumible de mano que se usa con clic derecho. */
function consumable(id: ItemDefId, label: string, data: Record<string, number>, heightM: number): ItemDef {
  return { id, label, type: 'consumable', kind: 'held', stackable: true, heightM, data };
}

/** Contador (tablas, brea): no ocupa ranura. */
function counter(id: ItemDefId, label: string, data: Record<string, number>, heightM: number): ItemDef {
  return { id, label, type: 'consumable', kind: 'counter', stackable: true, heightM, data };
}

/** Mejora: se aplica al soltarla o usarla en el barco. */
function upgrade(id: ItemDefId, label: string, data: Record<string, number>): ItemDef {
  return { id, label, type: 'upgrade', kind: 'held', stackable: false, heightM: 0.25, data };
}

/** Cosmético: se equipa en el espejo de la bodega. */
function cosmetic(id: ItemDefId, label: string): ItemDef {
  return { id, label, type: 'cosmetic', kind: 'held', stackable: false, heightM: 0.2, data: {} };
}
