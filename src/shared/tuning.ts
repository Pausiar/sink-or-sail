/** Constantes de diseño ajustables. Ningún sistema debe usar números de diseño sueltos. */
export const TUNING = {
  /** Velocidad del sistema de prueba "spinner" (rad/s). */
  spinnerSpeedRadPerS: 0.5,
  /** Gravedad vertical del mundo físico (m/s^2). */
  gravityY: -9.81,
  /** Cámara de depuración (debugFly, PLAN.md §1.4 y M1.4). */
  camera: {
    /** Velocidad de vuelo normal (m/s). */
    debugFlySpeedMs: 10,
    /** Velocidad de vuelo con Shift (m/s). */
    debugFlySpeedFastMs: 40,
    /** Límite de inclinación vertical (grados, ±). */
    pitchLimitDeg: 89,
    /** Radianes de giro por píxel de ratón con pointer lock. */
    mouseLookSensitivity: 0.002,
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
    holdHeightM: 1.8,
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
    holeBelowZFromM: -5.6,
    holeBelowZToM: 5.6,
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
    plankBoxX: 0.9,
    plankBoxZ: 2.5,
    plankBoxSizeM: [1, 0.6, 0.6] as const,
    /** Espejo de la bodega: posición z (pared de popa) y tamaño ancho x alto (m). */
    mirrorZM: -4.4,
    mirrorSizeM: [1.2, 1.0] as const,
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
    dragLongNsPerM: 4000,
    /** Arrastre horizontal lateral (N·s/m a sumersión total) (DRAG_LAT). Unas 12 veces el longitudinal (quilla). */
    dragLatNsPerM: 48000,
    /** Arrastre angular (N·m·s/rad a sumersión total) en los tres ejes (DRAG_ANG). */
    dragAngNmsPerRad: 100000,
  },
} as const;
