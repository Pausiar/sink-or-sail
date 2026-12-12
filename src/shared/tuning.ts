/** Tabla por tramos lineales: [x, valor] ordenada por x. */
export type PiecewiseTable = readonly (readonly [number, number])[];

/** Constantes de diseño ajustables. Ningún sistema debe usar números de diseño sueltos. */
export const TUNING = {
  /** Velocidad del sistema de prueba "spinner" (rad/s). */
  spinnerSpeedRadPerS: 0.5,
  /** Gravedad vertical del mundo físico (m/s^2). */
  gravityY: -9.81,
  /** Cámara: primera persona (PLAN.md M4.3) y de depuración (debugFly, PLAN.md §1.4 y M1.4). */
  camera: {
    /** Velocidad de vuelo normal (m/s). */
    debugFlySpeedMs: 10,
    /** Velocidad de vuelo con Shift (m/s). */
    debugFlySpeedFastMs: 40,
    /** Límite de inclinación vertical (grados, ±). */
    pitchLimitDeg: 89,
    /** Radianes de giro por píxel de ratón con pointer lock (M4.3: 0,0022). */
    mouseLookSensitivity: 0.0022,
    /** Campo de visión vertical de la cámara en primera persona (grados). */
    fovDeg: 75,
    /** Fracción del balanceo (roll) del barco que recibe la cámara en primera persona (comodidad). */
    rollFactor: 0.5,
    /** Balanceo de cabeza al caminar: amplitud (m) y recorrido horizontal por ciclo (m). Constantes de render. */
    headBobM: 0.03,
    headBobStrideM: 1.2,
  },
  /** Menú, pausa y ajustes (PLAN.md M13.1 y M13.3). Solo cliente; la sim no los lee. */
  ui: {
    /** Rangos del esquema de ajustes. */
    sensitivityMin: 0.0005,
    sensitivityMax: 0.006,
    fovMinDeg: 60,
    fovMaxDeg: 100,
    /** Porcentajes de roll y sacudida (0 a 100). */
    pctMin: 0,
    pctMax: 100,
    /** Ganancia del audio en pausa (lineal, 0 a 1): atenuado, no mudo. */
    pausedBusGain: 0.25,
    /** Cámara orbital del título sobre el barco: radio (m), altura (m) y velocidad angular (rad/s). */
    menuOrbitRadiusM: 40,
    menuOrbitHeightM: 8,
    menuOrbitRadPerS: 0.04,
    /** Calidad: pixel ratio máximo (Baja fija, Media 1, Alta = min(dpr, tope)) y mapa de sombras (px). */
    /** Resultados (PLAN.md §2.9): rango de victoria y duración de la cinemática de fin (s). */
    resultsCinematicS: 5,
    almiranteMinStructure: 80,
    almiranteMaxTimeS: 1500,
    capitanMinStructure: 40,
    qualityPixelRatio: { low: 0.75, medium: 1, highCap: 1.5 },
    qualityShadowMapPx: { low: 1024, medium: 2048, high: 2048 },
  },
  /** Olas Gerstner compartidas por CPU y GPU (PLAN.md §1.7 y §2.2). */
  waves: {
    /** Longitudes de onda (m). */
    wavelengthsM: [38, 21, 13, 7],
    /** Desfase de la dirección de cada ola respecto al viento base (grados). */
    angleOffsetsDeg: [0, 35, -50, 80],
    /** Amplitudes relativas a la ola mayor. */
    relativeAmplitudes: [1, 0.55, 0.3, 0.15],
    /** Amplitud de la ola mayor en meteorología normal (m). */
    normalLargestAmplitudeM: 0.55,
    /** Pendiente total repartida entre las olas (< 1 para que no se cierren bucles). */
    steepnessTotal: 0.8,
    /** Gravedad para la velocidad de fase de aguas profundas (m/s^2). */
    gravityMs2: 9.81,
    /** Dirección inicial del viento base de las olas (rad, sobre (x, z)). La fija la sim; el viento real llega en M3. */
    startWindDirRad: 0.3,
    /** Multiplicador de amplitud por meteorología: calma 0,25 m, normal 0,55 m, tormenta 1,55 m en la ola mayor. */
    waveScale: {
      clear: 0.25 / 0.55,
      overcast: 1,
      storm: 1.55 / 0.55,
      dusk: 1,
    },
  },
  /** Geometría y números del barco (PLAN.md §2.3, §2.4 y M2.1). Origen: quilla en la sección central. */
  ship: {
    /** M6: el agua en la bodega pesa como floodMassFactor veces su masa real para que el casco se hunda a la vista (ver PLAN.md, Erratas). */
    floodMassFactor: 8,
    /** Eslora (m). */
    lengthM: 14,
    /** Calado de diseño: altura de la línea de flotación sobre la quilla (m). */
    draftM: 1.6,
    /** Altura de la cubierta sobre la línea de flotación (m). */
    freeboardM: 1.4,
    /** Semi-manga máxima en la flotación, a media eslora (m). Manga total 4,2 m. */
    maxHalfBeamM: 2.1,
    /** Semi-manga del espejo de popa (m). */
    sternHalfBeamM: 1.6,
    /** Exponente de afinamiento de la proa: mayor = proa más larga y fina. */
    bowTaperExp: 3,
    /** Exponente de afinamiento de la popa: mayor = popa más abrupta. */
    sternTaperExp: 2.5,
    /** Quilla sobre la sección central: altura de la quilla de proa (m). */
    keelRiseBowM: 0.9,
    /** Quilla de popa: altura (m). */
    keelRiseSternM: 0.3,
    /** Forma de la sección bajo flotación (ancho = manga · t^exp): mayor = fondo más afilado y casco más estrecho. */
    sectionExp: 4.8,
    /** Masa en vacío (kg). Define el calado de equilibrio y el volumen de boyancia. */
    massEmptyKg: 12000,
    /** Densidad del agua de mar (kg/m^3). */
    waterDensityKgM3: 1025,
    /** Bodega: eslora, manga, altura bajo cubierta (m). Centrada en la eslora. */
    holdLengthM: 9,
    holdWidthM: 3.4,
    /** Altura de la bodega desde la cubierta hasta el suelo (m). 2,2 m: con la losa de cubierta de 0,2 m deja 2,0 m libres para la cápsula de 1,8 m (ver NOTES.md, M4.2). */
    holdHeightM: 2.2,
    /** Mástil: altura sobre cubierta (m) y posición longitudinal (m, + proa). */
    mastHeightM: 11,
    mastZM: 1,
    /** Timón: altura sobre cubierta (m) y posición en popa (m). */
    rudderHeightM: 1.2,
    rudderZM: -6.6,
    /** Cabrestante: posición en proa (m) y altura sobre cubierta (m). */
    capstanZM: 5.4,
    capstanHeightM: 0.9,
    /** Escalera cubierta -> bodega: posición longitudinal (m, centro-popa) y ancho (m). */
    stairZM: -2,
    stairWidthM: 0.8,
    /** Ranuras de agujero: 8 por banda sobre la flotación y 8 por banda bajo ella (16 en total). */
    holeSlotsPerSide: 12,
    holeSlotsBelowPerSide: 8,
    /** Posición vertical de las ranuras bajo flotación (m por debajo de la flotación). */
    holeBelowDepthM: 0.5,
    /** Ranuras bajo flotación: rango longitudinal (m, desde popa a proa). */
    holeBelowZFromM: -4.0,
    holeBelowZToM: 4.0,
    /** Altura de las ranuras sobre flotación (m sobre la flotación). */
    holeAboveHeightM: 0.6,
    /** Ranuras sobre flotación: rango longitudinal (m). */
    holeAboveZFromM: -4.2,
    holeAboveZToM: 4.2,
    /** Puntos de boyancia: filas (eslora) x columnas (manga). Deben sumar 24. */
    buoyancyRows: 8,
    buoyancyColumns: 3,
    /** Imbornales: 2 en la bodega, uno a cada banda (x = ±, z). */
    scupperXM: 1.5,
    scupperZM: 3.5,
    /** Banco de carpintero en la bodega: posición (x, z) y tamaño (m). */
    benchX: -0.9,
    benchZ: 2.5,
    benchSizeM: [1.6, 0.8, 0.5] as const,
    /** Caja de tablas en la bodega: posición (x, z) y tamaño (m). */
    plankBoxX: 1.2,
    plankBoxZ: 2.5,
    plankBoxSizeM: [1, 0.6, 0.6] as const,
    /** Espejo de la bodega: posición z (pared de popa), tamaño ancho x alto (m) y altura del borde inferior (m, sobre el origen del barco). El borde superior queda en 2,9 m: alcanza a los sombreros (cabeza) con los ojos a ~2,4 m, sin tocar el techo (3,0 m). */
    mirrorZM: -4.4,
    mirrorSizeM: [1.0, 1.8] as const,
    mirrorBottomYM: 1.1,
    /** Espesor del espejo (m). */
    mirrorThicknessM: 0.05,
    /** Escala de abordaje en popa: radio del volumen de abordaje (m). */
    boardingRadiusM: 1.5,
    /** Centro de masa del barco: bajo la cubierta (m) (PLAN.md §1.7, estabilidad). */
    comBelowDeckM: 0.6,
    /** Centro de masa longitudinal (m, + proa): en el centro de carena (LCB ≈ -0,55 m) para que flote a nivel (M2.3). */
    comZM: -0.55,
    /** Altura de la quilla al crear el barco, sobre el agua en reposo (m). */
    spawnKeelY: 0.5,
    /** Radios de giro de la inercia (m): cabeceo (eje x), guiñada (eje y), balanceo (eje z).
     * Balanceo: 4,5 m (M2.3; antes 5,5 m, periodo ≈ 5 s). Periodo ≈ 4 s, fuera del periodo de la ola mayor (ver NOTES.md). */
    pitchRadiusM: 4,
    yawRadiusM: 4,
    rollRadiusM: 4.5,
    /** Amortiguación vertical por punto de boyancia a sumersión total (N·s/m), escalada por la fracción sumergida (BUOY_DAMP, M2.3). */
    buoyDampNsPerM: 4000,
    /** Arrastre horizontal longitudinal (eje de eslora) sobre la velocidad relativa al agua (N·s/m a sumersión total) (DRAG_LONG). */
    dragLongNsPerM: 20,
    /** Arrastre horizontal lateral (N·s/m a sumersión total) (DRAG_LAT). Unas 12 veces el longitudinal (quilla). */
    dragLatNsPerM: 240,
    /** Término cuadrático del arrastre longitudinal (N·s²/m², PLAN §1.7 k_quad·v|v|). Provisional, ver NOTES.md M3.5. */
    dragLongQuad: 60,
    /** Término cuadrático del arrastre lateral (N·s²/m²). Provisional, ver NOTES.md M3.5. */
    dragLatQuad: 720,
    /** Arrastre angular (N·m·s/rad a sumersión total) en los tres ejes (DRAG_ANG). */
    dragAngNmsPerRad: 100000,
    /** Arrastre angular solo en guiñada (eje vertical, N·m·s/rad). Calibra el diámetro de giro (M3.5); roll y pitch siguen en dragAngNmsPerRad. */
    dragAngYawNmsPerRad: 50000,
  },
  /** Cubierta y bodega (PLAN.md §1.7 y M4.1). */
  deck: {
    /** Altura de la barandilla sobre la cubierta (m). */
    railHeightM: 1.0,
    /** Ángulo de la escalera de cubierta a bodega, tratada como rampa (grados). */
    stairAngleDeg: 40,
  },
  /** Jugador a pie (PLAN.md §2.5 y M4.2). Velocidades en m/s, longitudes en m. */
  player: {
    /** Vida máxima (§2.5). Lo usa el consumo de objetos (M7.3). */
    healthMax: 100,
    /** Regeneración (M9.4): 1 HP/s tras 8 s sin daño. K.O.: 8 s y reaparición con 50 HP. */
    regenDelayS: 8,
    regenHps: 1,
    koS: 8,
    respawnHp: 50,
    /** Caminar, correr y agachado. */
    walkSpeedMs: 4.2,
    sprintSpeedMs: 6.5,
    crouchSpeedMs: 2.0,
    /** Altura del salto (m); la velocidad inicial sale de sqrt(2 g h). */
    jumpHeightM: 1.1,
    /** Altura de los ojos sobre los pies (m). */
    eyeHeightM: 1.65,
    /** Cápsula del jugador: radio y altura total (m). */
    capsuleRadiusM: 0.3,
    capsuleHeightM: 1.8,
    /** Controlador de personaje: separación, escalón, enganche al suelo (m) y pendiente máxima (grados). */
    characterOffsetM: 0.02,
    stepHeightM: 0.35,
    snapToGroundM: 0.3,
    maxSlopeDeg: 45,
    /** Gravedad lateral en cubierta: factor aplicado solo con escora mayor que deckSlideHeelDeg (PLAN.md §1.7). */
    deckSlideFactor: 0.35,
    deckSlideHeelDeg: 12,
    /** Punto de aparición del jugador en cubierta, local al barco (x, z en m; y = cubierta). */
    spawnLocal: { x: 1.0, z: -4.0 },
    /** Nado (PLAN.md §2.5 y §1.7, M4.5): velocidad (m/s), cabeza sobre el agua (m), profundidad de los pies que activa el nado (m) y ganancia de la flotabilidad (1/s). */
    swimSpeedMs: 2.4,
    swimHeadAboveWaterM: 0.25,
    swimEntryDepthM: 0.3,
    swimBuoyancyGainPerS: 8,
    /** Escala de abordaje en popa (M4.5): velocidad de subida (m/s), separación de la escala al casco (m) y de la cubierta al pie de la escala (m). */
    ladderClimbSpeedMs: 1.0,
    ladderOutsetM: 0.5,
    ladderStandInM: 1.0,
  },
  /** Interacción y puestos (PLAN.md §2.5 y M4.4). Distancias en m. */
  interaction: {
    /** Alcance del rayo desde los ojos del jugador (m). */
    rangeM: 2.0,
    /** Altura del punto de mira sobre la cubierta (m). */
    focusHeightM: 1.2,
    /** Radio de la zona de cada objeto para el rayo (m). */
    helmRadiusM: 0.6,
    capstanRadiusM: 0.6,
    ladderRadiusM: 0.8,
    hatchRadiusM: 0.8,
    /** Caja de tablas de la bodega (M6.3). */
    plankChestRadiusM: 0.6,
    /** Distancia del puesto al punto donde se planta el jugador, hacia el centro del barco (m). */
    standOffsetM: 0.8,
    /** Un jugador en puesto lo suelta si se aleja de él más de esta distancia (m). */
    releaseRadiusM: 1.5,
  },
  /** Viento y tormentas (PLAN.md §2.2, M3.1). Ángulos en grados, como en el plan. */
  weather: {
    wind: {
      /** Fuerza base por semilla: U(4, 11) m/s (media 7,5). Las ráfagas la modulan ±25 %. */
      baseSpeedMinMs: 4,
      baseSpeedMaxMs: 11,
      gustFraction: 0.25,
      gustPeriodMinS: 6,
      gustPeriodMaxS: 14,
      /** Paseo de la dirección: cada 90 s un nuevo desplazamiento U(-25°, 25°) respecto a la base. */
      walkAmplitudeDeg: 25,
      walkIntervalS: 90,
      /** El cambio se interpola en al menos 20 s; si es grande, tarda lo necesario para no pasar de maxTurnRateDegPerS. */
      walkRampS: 20,
      maxTurnRateDegPerS: 2,
      /** La dirección base nunca a menos de 65° de la dirección de la que vendría el viento desde el rumbo al puerto. */
      portNoGoDeg: 65,
      portNoGoTurnDeg: 70,
    },
    storms: {
      startMinS: 360,
      startMaxS: 1320,
      durationMinS: 120,
      durationMaxS: 180,
      windSpeedMinMs: 18,
      windSpeedMaxMs: 24,
      waveScale: 2.8,
      secondStormChance: 0.5,
      placementAttempts: 20,
    },
  },
  /** Vela mayor (PLAN.md §2.3, M3.2). */
  sail: {
    /** Densidad del aire (kg/m^3). */
    airDensityKgM3: 1.225,
    /** Área de la vela mayor (m^2). */
    areaM2: 42,
    /** Altura del centro vélico sobre la cubierta (m). */
    centerHeightAboveDeckM: 5,
    /** Fuerza lateral (escora) como fracción de la fuerza de avance. */
    lateralFraction: 0.25,
    /** Velocidad máxima del barco (m/s). Por encima, el empuje es 0. */
    maxSpeedMs: 7.5,
    /** Fracción de maxSpeedMs desde la que el empuje empieza a reducirse (cap suave). */
    capStartFraction: 0.8,
    /** Paso de izado por pulsación de tecla (fracción de la vela; 0,25 = pasos de 25 %). */
    hoistStep: 0.25,
    /** Cdrive(TWA en grados): nudos calibrados contra la polar de §2.3 con scripts/calibrate-polar.ts (M3.5). Ver NOTES.md: 135° y 180° superan 1,6 (criterio) y la curva no es suave. */
    cdriveKnotsDeg: [
      [0, 0],
      [40, 0],
      [45, 0.17926636249751915],
      [70, 0.9],
      [90, 0.741573009494672],
      [100, 1],
      [130, 1],
      [135, 2.62564212835683],
      [180, 2.5327769980454042],
    ] as PiecewiseTable,
    /** Viento real de referencia de la polar (m/s). */
    polarReferenceWindMs: 8,
    /** Polar objetivo (§2.3) a viento de referencia: [ángulo del viento real (grados), velocidad (m/s)]. */
    polarKnotsDeg: [
      [40, 0],
      [45, 2.8],
      [90, 4.6],
      [135, 5.2],
      [180, 4.0],
    ] as PiecewiseTable,
  },
  /** Timón y rueda (PLAN.md §2.3, M3.3). */
  rudder: {
    /** Ángulo máximo del timón a cada banda (grados, ±). */
    maxAngleDeg: 35,
    /** Velocidad máxima de giro de la rueda (grados/s). */
    wheelRateDegPerS: 60,
    /** Velocidad longitudinal mínima para que el timón gire el barco (m/s). Por debajo, par nulo. */
    minSpeedMs: 0.15,
    /**
     * Ganancia del par de guiñada: T = gain · v_long² · sin(ángulo) (N·m / (m²/s²)).
     * Calibrada para diámetro de giro ≈ 70 m a 4,5 m/s con timón a tope (ver NOTES.md, M3.3).
     */
    torqueGainNmPerM2S2: 1110,
  },
  /** Ancla (PLAN.md §2.3, M3.4). */
  anchor: {
    /** Masa del barco usada para convertir fuerza en aceleración (kg). Copia de §2.3 (12 000 kg en vacío). */
    shipMassKg: 12000,
    /** Duración de la caída de la cadena/ancla hasta tocar fondo (s). */
    dropTimeS: 1.5,
    /** Duración de la subida hasta `up` (s). Con mejora serían 2 s. */
    raiseTimeS: 4,
    /** Holgura de cuerda: la fuerza solo actúa a partir de esta distancia (m). 5 m (no 25): ver NOTES.md. */
    ropeLengthM: 5,
    /** Rigidez del resorte de la cuerda tensa (N/m). */
    stiffnessNPerM: 20000,
    /** Amortiguación de la cuerda tensa (N·s/m) aplicada a la velocidad de estiramiento. */
    dampingNsPerM: 20000,
    /** Límite de la fuerza del ancla (N), para evitar explosiones numéricas. */
    maxForceN: 60000,
    /** Aceleración a partir de la cual el tirón del ancla emite ShipJolt (m/s²). */
    joltAccelThresholdMs2: 2,
  },
  /** Mundo por semilla (PLAN.md §2.1, M5.1). Lo usa src/sim/world/worldGen.ts. */
  world: {
    /** Radio del disco de mar (m). */
    radiusM: 3000,
    /** Salida: (0, startZM), proa hacia +Z (m). */
    startZM: -2100,
    /** Puerto: (±U(0, portLateralMaxM), portZM) (m). */
    portZM: 2100,
    portLateralMaxM: 600,
    /** Islas por tipo (§2.1: 6 pequeñas, 5 medianas, 3 grandes). */
    islandCount: { small: 6, medium: 5, large: 3 },
    /** Radio de cada tipo de isla, uniforme en [min, max] (m). */
    islandRadiusM: { small: [35, 60], medium: [70, 110], large: [120, 170] },
    /** Distancia mínima entre centros de islas (m). */
    islandMinSepM: 380,
    /** Distancia mínima del centro de una isla a la salida o al puerto (m). */
    islandMinFromEndsM: 300,
    /** Distancia mínima de cualquier isla o roca al borde de la salida (m). */
    startClearM: 250,
    /** Una isla cumple |centro| + radio <= islandMaxAbsM (m). */
    islandMaxAbsM: 2700,
    /** Islas del pasillo: se colocan junto a la recta salida-puerto. */
    corridorIslands: 3,
    /** Franja lateral donde se colocan las islas del pasillo (m, ±). */
    corridorPlaceHalfWidthM: 400,
    /** Distancia máxima del centro de una isla a la recta para contar como pasillo (m). */
    corridorTestDistM: 500,
    /** Rocas: grupos alrededor de islas y sueltos en mar abierto (§2.1). */
    rocks: {
      groupsAroundIslands: 40,
      groupsOpenSea: 30,
      /** Anillo alrededor de cada isla, medido desde su centro: radio + [inner, outer] (m). */
      ringInnerM: 20,
      ringOuterM: 90,
      /** Radio de cada roca, uniforme en [min, max] (m). */
      radiusM: [2, 9],
      /** Rocas por grupo, entero en [min, max]. */
      groupSize: [1, 3],
      /** Dispersión de las rocas de un grupo alrededor de su centro (m). */
      groupSpreadM: 6,
      /** Holgura mínima entre una roca y el borde de una isla (m). */
      islandMarginM: 10,
      /** Una roca cumple |centro| + radio <= maxAbsM (m). */
      maxAbsM: 2700,
    },
    /** Arrecife del puerto (§2.1): banda de rocas con hueco navegable. */
    reef: {
      rocksMin: 6,
      rocksMax: 10,
      /** Distancia de la banda al puerto, a lo largo de la recta (m). */
      distFromPortM: [300, 450],
      /** Hueco mínimo entre las rocas más interiores de cada lado (m). */
      gapMinM: 60,
      /** Separación entre rocas consecutivas de un mismo lado, uniforme en [min, max] (m). */
      spacingM: [3, 8],
    },
    /** Ruta libre (M5.1): A* en grilla con margen a obstáculos. */
    route: {
      cellM: 20,
      marginM: 15,
    },
    /** Población por tipo de isla (§2.6 y §2.8). Enteros en [min, max]. */
    population: {
      small: { serpents: [0, 1], skeletons: [0, 0], looseLoot: [1, 2], chest: false },
      medium: { serpents: [2, 3], skeletons: [1, 2], looseLoot: [3, 3], chest: true },
      large: { serpents: [3, 3], skeletons: [3, 4], looseLoot: [4, 4], chest: true },
    },
    /** Colocación de enemigos y botín dentro de la isla. */
    placement: {
      /** Radio interior donde se colocan spawns y botín, como fracción del radio de la isla. */
      innerFrac: 0.2,
      outerFrac: 0.6,
      /** Distancia mínima de un spawn al punto de desembarco (m). */
      spawnFromLandingM: 12,
      /** Distancia mínima entre dos puntos de spawn o de botín (m). */
      minSpacingM: 6,
      /** Reintentos por punto antes de dar la semilla por inválida. */
      maxTries: 200,
    },
  },
  /** Islas: heightfield por isla (PLAN.md §2.1 y M5.2). Lo usa src/sim/world/islands.ts. */
  islands: {
    /** Vértices por lado del heightfield (65 => 64 celdas de 2r/64). */
    gridN: 65,
    /** Cima máxima por tipo de isla (m). */
    peakM: { small: 6, medium: 12, large: 22 },
    /** Altura máxima de la playa en el anillo exterior (m). */
    beachMaxM: 1.2,
    /** Anillo exterior de playa (m). */
    beachRingM: 15,
    /** Fondo fuera de la isla (m). */
    bottomM: -4,
    /** Distancia fuera del radio a la que el fondo alcanza bottomM (m). */
    shelfM: 8,
    /** Octavas del fBm del relieve. */
    fbmOctaves: 4,
    /** Fracción mínima del relieve interior que aporta el fBm (el resto es modulación). */
    noiseMinFrac: 0.55,
  },
  /** Colisores del mundo: rocas, muelle y escollera (PLAN.md M5.3). Lo usa src/sim/world/worldPhysics.ts. */
  worldPhysics: {
    /** Altura del centro de cada roca sobre el nivel del mar (m). 0 = la mitad emergida. */
    rockCenterYM: 0,
    /** Muelle del puerto: cuboide centrado en el puerto, eje largo en X (m). */
    dock: { halfLengthM: 20, halfWidthM: 4, topYM: 1, bottomYM: -3 },
    /** Escollera: muro de 2 × halfLengthM en Z, a offsetXM al este del puerto (m). */
    breakwater: { offsetXM: 50, halfLengthM: 60, halfThicknessM: 3, topYM: 2, bottomYM: -4 },
  },
  /** Daño por choque del casco (PLAN.md §2.4, M6.1). Lo usa src/sim/ship/hull.ts. */
  hull: {
    /** Estructura inicial y máxima (PLAN.md §2.4: 100 puntos). */
    structureMax: 100,
    /** Umbrales de velocidad normal de impacto v_n (m/s): < smallMin rozamiento; ≥ largeMin grande + pequeño. */
    smallMinMs: 1,
    mediumMinMs: 2.5,
    largeMinMs: 4.5,
    /** Estructura que resta cada agujero (grande 12 + pequeño 2 = 14 del choque grande, §2.4). */
    holeDamage: { small: 2, medium: 6, large: 12 },
    /** Multiplicador de la estructura restada si no queda ranura libre (§2.4). */
    noSlotDamageMult: 2,
    /** Enfriamiento (s) entre eventos de daño del mismo par barco-objeto (§2.4). */
    contactCooldownS: 0.8,
  },
  /** Inundación de la bodega (PLAN.md §2.4, M6.2). Lo usa src/sim/ship/flooding.ts. */
  flood: {
    /** Entrada de agua por agujero bajo flotación (L/s). */
    inflowLs: { small: 5, medium: 13, large: 30 },
    /** Fracción de la entrada que entra por una ranura sobre el agua (salpicaduras). */
    aboveFraction: 0.2,
    /** Multiplicador de la entrada en tormenta. */
    stormMult: 1.5,
    /** Velocidad (m/s) bajo la que el barco cuenta como quieto: sin entrada sobre flotación si no hay tormenta. */
    stillSpeedMs: 0.5,
    /** Umbrales de agua en la bodega (L): tobillos, cintura y alarma (§2.4). */
    ankleL: 1500,
    waistL: 3600,
    alarmL: 4800,
    /** Agua a la que empieza el hundimiento (L). */
    sinkL: 6000,
  },
  /** Reglas de victoria y derrota (PLAN.md §2.1, §2.4 y M6.5). Lo usa src/sim/director/rules.ts. */
  rules: {
    /** Radio de la zona de victoria alrededor de la bocana del puerto (m). */
    victoryRadiusM: 80,
    /** Segundos desde que empieza el hundimiento hasta la derrota (§2.4). */
    sinkDelayS: 6,
  },
  /** Inventario y objetos de mano (PLAN.md §2.5 y M6.3). Lo usan src/sim/player/inventory.ts y src/sim/items. */
  inventory: {
    /** Ranuras de inventario (teclas 1–5, §2.5). */
    slotCount: 5,
    /** Tablas al empezar (contador aparte, máx. 20: §2.4 y aceptación M6.3). */
    startPlanks: 6,
    plankMax: 20,
    /** Tope del contador de brea (decisión M6.3: no fijado en el plan). */
    tarMax: 20,
    /** Tablas que da una pila en el suelo y tablas que da la caja de la bodega en cada uso. */
    plankStackPlanks: 4,
    plankBoxBatch: 6,
    /** Velocidad inicial al lanzar un objeto (m/s) y radio de la esfera con que el rayo detecta un objeto (m). */
    throwSpeedMs: 6,
    itemRadiusM: 0.3,
  },
  /**
   * Botín de isla (PLAN.md M7.2): dónde se posan los objetos y cofres. Lo usan src/sim/world/worldGen.ts (puntos)
   * y src/sim/items/pickups.ts (altura). Pendiente y altura se miden igual que la vista (islandView.ts).
   */
  loot: {
    /** Pendiente máxima de un punto de botín (°) y distancia de medida de la pendiente (m). */
    slopeMaxDeg: 20,
    slopeEpsM: 1,
    /** Altura mínima del suelo bajo un objeto (m). La auditoría exige > 0,3 m; aquí hay margen. */
    minGroundM: 0.6,
    /** Cofre "alto": suelo ≥ esta fracción de la cima máxima de la isla. */
    chestHighFrac: 0.6,
    /** Cofre "detrás de enemigos": a menos de esta distancia de un spawn y más lejos del desembarco que él (m). */
    chestBehindEnemyM: 10,
    /** Distancia mínima entre dos cofres (m); la auditoría la exige también. */
    chestMinSepM: 2,
    /** Reintentos por punto antes de dar la semilla por inválida. */
    maxTries: 300,
    /** Mantener E para abrir un cofre (s, M7.3) y radio de la esfera con que se apunta (m). */
    chestOpenS: 1.0,
    chestRadiusM: 0.5,
    /** Impulso de los objetos al saltar del cofre: horizontal y vertical (m/s, M7.3). */
    popHorizontalMs: 1.5,
    popUpMs: 2.5,
    /** Fracción mínima del impulso que sale al azar (el resto hasta el máximo es aleatorio, M7.3). */
    popSpreadMin: 0.5,
    /** Distancia horizontal al banco de la bodega para usar el kit de carpintero (m, M7.3). */
    benchReachM: 1.5,
    /** Deriva de los objetos flotantes (m/s), en la dirección del viento de las olas (M7.4). */
    driftMs: 0.3,
    /** Flotación de 1 punto: rigidez (1/s²) y amortiguamiento (1/s) del muelle hacia la altura del agua (M7.4). */
    floatStiffnessPerS2: 60,
    floatDampingPerS: 10,
    /** Un objeto que cae en el volumen de cubierta (±m alrededor de la cubierta) pasa al mundo del barco (M7.4). */
    deckCatchM: 0.5,
  },
  /** Parchear y achicar (PLAN.md §2.4 y M6.4). Lo usa src/sim/ship/repair.ts. Tiempos en s, distancias en m. */
  repair: {
    /** Alcance del rayo al agujero (≤ 1,6 m, §2.4) y radio de la esfera con que se apunta. */
    reachM: 1.6,
    holeRadiusM: 0.4,
    /** Tiempo de parche con tablas por tamaño, y tablas que consume al cerrarlo (§2.4). */
    patchS: { small: 1.5, medium: 2.5, large: 4.0 },
    planks: { small: 1, medium: 2, large: 3 },
    /** Brea: cierra un agujero pequeño o reduce un mediano a pequeño, en este tiempo y sin tablas (§2.4). */
    tarS: 1.0,
    /** Cubo (§2.4): capacidad, llenar, vaciar, agua mínima en la bodega para llenar, y distancia a la borda. */
    bucketCapacityL: 15,
    bucketFillS: 0.6,
    bucketEmptyS: 0.5,
    bucketFillMinL: 100,
    railReachM: 1.5,
    /** Radio de la esfera del imbornal con que el rayo lo apunta (m). */
    scupperRadiusM: 0.5,
  },
  /**
   * Bot de navegación headless (PLAN.md M6.8). Lo usa src/sim/bots/sailorBot.ts. Ángulos en grados, distancias en m,
   * tiempos en s, litros en L. Los ganancias de control son del bot, no de la física.
   */
  /** Mejoras (M11.2): valores base del barco sobre los que se apilan los modificadores. Solo lectura en la sim. */
  upgradeBase: {
    /** Bomba de achique sin mejora: no hay bomba (0 L/s); solo el cubo achica. */
    bailLps: 0,
    /** Subida del ancla sin mejora (s). */
    raiseAnchorS: 4,
    /** Distancia de marca de islas en la brújula sin catalejo (m). */
    markRangeM: 400,
    /** Luz de proa sin farol (m). */
    lightRangeM: 0,
    /** Caja mágica: s por tabla que repone (null = sin caja mágica, la caja da tablas sin límite). */
    plankEveryS: null as number | null,
    /** Máximo de tablas en la caja sin caja mágica. */
    maxInBox: 0,
  },
  sailorBot: {
    /** Kraken (M10.5): distancia del pie del bot a la borda, en el lado del tentáculo (m). */
    tentacleStandInM: 0.2,
    /** Kraken (M10.5): a esta distancia (m) del punto de pie el bot ya está en posición de golpear. */
    tentacleReachM: 0.8,
    /** Kraken (M10.5): ticks entre golpes del bot al tentáculo (un golpe de remo cada 2/3 s). */
    tentacleSwingTicks: 40,
    /** Bordos: si el rumbo directo al puerto queda a menos de tackTriggerDeg del viento real, se alterna ±tackAngleDeg. */
    tackTriggerDeg: 50,
    tackAngleDeg: 55,
    /** Distancia recorrida en cada bordo antes de cambiar de amura. */
    tackSpacingM: 300,
    /** Barco clavado: velocidad por debajo de pinSpeedMs durante pinS con la vela izada; arría la vela freeS (M6.8, bot). */
    pinSpeedMs: 0.3,
    pinS: 8,
    freeS: 5,
    /** Fuera de ceñida: rumbo a menos de esto del viento (grados) se abate hacia el lado de la proa. */
    /** Rumbo deseado mínimo respecto al viento (grados): la desviación por obstáculos no entra en la zona sin navegación. */
    closeHauledDeg: 50,
    outOfIronsDeg: 45,
    /** Mirada por delante para esquivar: si el rumbo corta una isla o roca en este tramo, se desvía. */
    lookAheadM: 120,
    avoidDeviationDeg: 45,
    /** Semianchura del pasillo de paso alrededor de la proa: manga del barco más margen (m). */
    corridorHalfWidthM: 8,
    /** Timón: ganancias del control de rumbo (ángulo de timón deseado = Kp·error + Kd·tasa de guiñada). */
    steerKpRudderPerRad: 1.75,
    steerKdRudderPerRadPerS: 3,
    /** Velocidad de la rueda por radián de error de ángulo de timón (1 = girar a tope con 1 rad de error). */
    steerWheelGainPerRad: 4,
    /** Achique: empieza con más de bailStartL en la bodega y para por debajo de bailStopL. */
    bailStartL: 1500,
    bailStopL: 1000,
    /** Achique con prioridad sobre la reparación por encima de este nivel (M6.8, bot). */
    bailCriticalL: 3000,
    /** Llegada al punto de alineación con la rampa (m): hay que centrarse de verdad en el eje (M6.8, bot). */
    axisReachM: 0.1,
    /** Llegada a los puntos de la ruta planificada en la bodega (m): ajustada para no cortar esquinas (M6.8, bot). */
    planReachM: 0.15,
    /** Pie junto a la caja de tablas: distancia hacia popa desde su centro (m). */
    chestStandOffsetM: 1.3,
    /** Rejilla de búsqueda de puntos de pie en la bodega (m) y margen desde la barrera de banco y caja (m). */
    standGridM: 0.2,
    standMarginM: 0.1,
    /** Holgura del alcance al elegir un pie (m): el bot llega hasta el alcance menos esto, porque llega con tolerancia. */
    standReachMarginM: 0.1,
    /** Llegada precisa a un pie desde el que se mira algo (m): con la tolerancia normal el bot puede quedar fuera de alcance. */
    preciseArriveM: 0.1,
    /** Escalera: punto de paso a cada extremo de la rampa, fuera de ella (m), y distancia para darlo por pasado (m). */
    stairMarginM: 0.2,
    waypointReachM: 0.5,
    /** Llegada a un punto de paso (m) y, al desviar la mirada, giro máximo por tick (rad). */
    arriveM: 0.35,
    walkYawStepRad: 0.25,
    lookStepRad: 0.3,
    /** Sin avanzar en este tiempo, el bot da el objetivo por inalcanzable (s). */
    stuckS: 4,
    /** Tablas que hay que tener para cerrar cada tamaño de agujero: se rellena en la caja si faltan. */
    plankRefillBelow: 3,
    /** Cubo en el suelo de la bodega al empezar el escenario de prueba (x, z en m): lo recoge el bot cuando hace falta. */
    bucketStartX: 0,
    bucketStartZ: 0,
    /** Tope de duración de una partida simulada (min). Por encima se corta y cuenta como no ganada. */
    maxRunMin: 40,
    /** Explorador (PLAN.md M7.6): islas que visita (las más cercanas a la ruta salida→puerto). */
    explorerIslands: 2,
    /** Radio (m) desde el desembarco dentro del que recoge todo lo visible. */
    lootRadiusM: 40,
    /** Fondeo: distancia (m) del punto de anclaje a la orilla de la isla y holgura mínima a otros obstáculos (m). */
    anchorOffsetM: 30,
    anchorClearM: 20,
    /** Un fondeo no queda a menos de esta desviación del viento de frente desde la salida (en ceñida no llega). */
    anchorUpwindDeg: 70,
    /** El barco fondea al estar a menos de esta distancia (m) del punto y con menos de anchorSpeedMs (m/s). */
    anchorArriveM: 25,
    /** Explorador: a esta distancia del fondeo se arría la vela para frenar (M7.6). */
    anchorSlowM: 60,
    anchorSpeedMs: 3,
    /** Llegada al desembarco desde el agua (m) y alcance para recoger un objeto o abrir un cofre (m). */
    landTolM: 3,
    lootReachM: 1.2,
    /** Tope de salto desde la borda (s) antes de reintentar; tope de sostener E en un cofre (s). */
    jumpMaxS: 4,
    /** Explorador: se salta desde la regala al pasar de este x (m, desde el eje); con 1.7 no llega a saltar (M7.6). */
    jumpFromX: 1.2,
    chestHoldS: 1.5,
  },
  /** Combate cuerpo a cuerpo (PLAN.md §2.7, M8.1–M8.3). Longitudes en m, tiempos en s. */
  combat: {
    /** Radio de la esfera de barrido del arma (m). El alcance del arma es la distancia de su punta. */
    sweepRadiusM: 0.35,
    /** Ventana activa del golpe (s), y en qué fracción del swing empieza (§2.7). */
    activeS: 0.12,
    activeStartFrac: 0.45,
    /** Arco del barrido (grados) centrado en la mirada. */
    arcDeg: 100,
    /** Muestras del barrido dentro de la ventana activa. */
    sweepSamples: 5,
    /** Radio del saco de arena y del cuerpo de un objeto suelto (m) a efectos del golpe. */
    dummyRadiusM: 0.3,
    looseObjectRadiusM: 0.25,
    /** Saco de práctica (M8.3): anclaje en reposo sobre la cubierta (coordenadas locales), altura del centro del saco
     * sobre la cubierta (m), periodo del balanceo (s) y amortiguación (fracción del amortiguamiento crítico). El
     * desplazamiento se acota a maxSwayM. */
    dummy: { x: -1.3, z: -1.0, centerHeightM: 1.4, periodS: 1.4, damping: 0.9, maxSwayM: 1.4 },
    /** Restos (astillas, huesos): máximo en el pool, vida (s), y cuántos salen por golpe (rango entero). */
    debrisMax: 40,
    debrisLifeS: 20,
    debrisPerHit: { min: 2, max: 4 },
    /** Velocidad de salida de un resto (m/s, aleatoria en [0, debrisSpeedMs]). */
    debrisSpeedMs: 3,
    /** Efectos de golpe (M8.4, solo vista): pausa visual (s), trauma por golpe, decaimiento (1/s), partículas por
     * golpe, tamaño del pool, vida de cada partícula (s), probabilidad del texto cómico y su duración (s). */
    hitstopS: 0.06,
    traumaPerHit: 0.25,
    traumaDecayPerS: 1.5,
    fxParticlesPerHit: 8,
    fxPoolSize: 48,
    fxParticleLifeS: 0.4,
    comicChance: 0.2,
    comicTextS: 0.6,
    /** Fallo del golpe: traspié (s) e inclinación de la cámara (grados). */
    missStumbleS: 0.35,
    missTiltDeg: 4,
  },
  /** Enemigos de isla (PLAN.md §2.6, M9). Números de §2.6 salvo lo marcado como decisión en NOTES.md. */
  enemies: {
    /** Navegación por isla (M9.1): celda (m), pendiente máxima (°), altura mínima (m), replanificación por agente (s),
     * búsquedas A* por tick en total, ventana de atasco (s), desplazamiento mínimo en la ventana (m) y paso lateral (m). */
    navCellM: 2,
    navMaxSlopeDeg: 35,
    navMinHeightM: -0.8,
    navReplanS: 0.5,
    navSearchesPerTick: 2,
    stuckWindowS: 2,
    stuckMinMoveM: 0.3,
    stuckStepM: 1.5,
    /** Cuerpo de un enemigo a efectos del golpe (m): radio y altura del centro sobre el suelo. */
    bodyRadiusM: 0.4,
    bodyCenterM: 0.9,
    /** Dormidos (M9.4): un enemigo sin jugador a menos de `dormantM` no se simula. Máximo de activos a la vez. */
    dormantM: 120,
    /** Teletransporte de atasco solo si ningún jugador está a menos de `teleportUnseenM` (aproximación de "nadie mira"). */
    teleportUnseenM: 30,
    maxActive: 40,
    /** Serpiente: §2.6. Pierde al jugador a `loseM` (decisión). Lanzamiento: alcance, cadencia, duración (s) y velocidad. */
    serpent: {
      hp: 20,
      biteDmg: 8,
      biteIntervalS: 1.4,
      reachM: 1.2,
      lungeReachM: 2,
      lungeCooldownS: 3,
      lungeS: 0.33,
      speedMs: 3,
      detectM: 7,
      loseM: 15,
      stunS: 1.5,
    },
    /** Esqueleto: §2.6. `cooldownS` tras cada golpe es decisión (el plan no lo fija). */
    skeleton: {
      hp: 45,
      hitDmg: 12,
      windupS: 0.6,
      reachM: 1.8,
      cooldownS: 1.2,
      speedMs: 3.4,
      aggroM: 18,
      loseM: 35,
      waterMaxDepthM: 0.8,
      bones: 12,
      recomposeChance: 0.3,
      recomposeS: 40,
      recomposeNearM: 25,
    },
  },
  /** Director (PLAN.md M10.1): kraken a t = 720 s (50 %, stream 'director'), ritmo de tiburones (§2.6) y tormentas. */
  director: {
    krakenTimeS: 720,
    krakenChance: 0.5,
    /** Aviso del kraken antes de llegar al barco (s): burbujas, música y mar oscurecido. */
    krakenWarnS: 20,
    /** Ninguna tormenta puede empezar ni acabar dentro de ±guardS de la aparición del kraken. */
    krakenGuardS: 60,
    /** Primer intento de ataque de tiburón (min 3 = 180 s) y separación entre intentos (s). */
    sharkFirstMinS: 180,
    sharkIntervalMinS: 70,
    sharkIntervalMaxS: 120,
    /** Intentos de ataque pregenerados por partida (1 h de juego sobra con la separación mínima). */
    sharkScheduleCount: 60,
  },
  /** Tiburón (PLAN.md §2.6 y M10.2). Movimiento en el plano del agua, sin Rapier. Decisiones marcadas. */
  shark: {
    hp: 40,
    /** Círculo alrededor del barco (m) y velocidad de ronda (m/s). */
    circleRadiusM: 12,
    circleSpeedMs: 3,
    chargeSpeedMs: 6,
    /** Distancia al centro del barco (m) a la que cuenta como embestida. */
    ramReachM: 4,
    maxRamsPerAttack: 3,
    /** Pausa (s) entre dos embestidas del mismo ataque, rondando (decisión). */
    regroupS: 3,
    /** Probabilidad de agujero pequeño bajo flotación por embestida, y estructura que resta. */
    holeChance: 0.35,
    ramStructureDmg: 2,
    /** Mordisco a nadadores: daño y cadencia (s), alcance (m). */
    biteDmg: 18,
    biteIntervalS: 2,
    biteReachM: 2,
    /** Huye al recibir al menos fleeDmg, durante fleeS (s). */
    fleeDmg: 10,
    fleeS: 60,
    /** Se va tras una tanda de embestidas durante leaveS (s), y nunca entra a menos de islandMinM de una isla. */
    leaveS: 90,
    islandMinM: 150,
    /** Aparece a spawnDistM del barco, en mar abierto. */
    spawnDistM: 200,
    maxActive: 3,
  },
  /** Kraken (PLAN.md §2.6 y M10.3). Tentáculos en el espacio local del barco; decisiones marcadas. */
  kraken: {
    tentacles: 4,
    maxActive: 2,
    hp: 40,
    /** Cadencia de golpe de cada tentáculo (s, uniforme en [min, max]) y aviso antes de golpear (s). */
    strikeIntervalMinS: 10,
    strikeIntervalMaxS: 14,
    warnS: 1.2,
    /** Tras golpear, el tentáculo se oculta esta cantidad de segundos (decisión). */
    retractS: 1,
    /** Estructura que resta un golpe (y agujero grande bajo flotación). */
    strikeStructureDmg: 10,
    /** Se retira con este número de tentáculos a 0 HP, o tras retreatS desde que llegó (s). */
    retreatDeadCount: 2,
    retreatS: 80,
    /** Tentáculo: altura de la punta sobre la cubierta al alzarse (m) y separación lateral fuera del casco (m). */
    liftM: 1.4,
    outsideM: 0.6,
  },
} as const;
