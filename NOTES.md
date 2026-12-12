# NOTAS

## Pendiente
- AVISO M3.5: los bloques M3.5 de más abajo con k_lin 300, Cdrive 45° = 0,26 o diámetro 107,6/129,1 m están SUPERADOS por el bloque "M3.5 estado final" al final de Decisiones.
- RESUELTO (M3.4): el frenado de 5 m/s a <0,3 m/s en ≤3,0 s no era posible con cuerda de 25 m (el ancla no tensa hasta 25 m; medido 6,93 s). Ver la decisión M3.4 de cuerda de 5 m en Decisiones.
- M2.4 (c) y (d) NO pasan (ver M2.3 en Decisiones): (c) el centro baja hasta -3,16 m respecto al agua local en las crestas de tormenta (límite -2); (d) 3000 kg hunden 0,056 m (límite 0,4-0,9 m, inalcanzable con la línea de flotación de 52 m²). Pendiente de revisión: definir la métrica de (c) y el rango de (d).
- RESUELTO (M1.5b-fix): `HEIGHT_OUTPUT` calculaba la altura por vértice e interpolaba por triángulos de 2 m (error máx. 0,127 m en tormenta). Ahora el fragment evalúa la altura exacta por píxel. Medido con 64 puntos (semilla fija, ±30 m): clear y storm en t = 0, 3,7 y 11,2 s, error máx. 0,0045 m (storm) y 0,0006 m (clear), todo <= 0,05 m.
- Pendiente M1.2/M1.5c: en las capturas `ocean-high` se ve una costura horizontal entre anillos LOD (clear y dusk a y≈240 px; overcast, storm y dusk a y≈90 px) y motas de espuma blancas sueltas sobre el agua (umbral del jacobiano en `oceanShader.ts`).
- RESUELTO (M2.5b): el suelo de la bodega y sus imbornales se recortan a la piel del casco en la vista (`addHoldFloor`; los imbornales se entran con `room` en el constructor). SHAPE no cambia; queda como limitación de datos para M6.
- RESUELTO (M2.5b): la vista del barco tiene prueba en `tests/e2e/ship-float.spec.ts` (flotación, sin NaN, coste por tick y capturas `captures/M2/{outside,deck,hold}.png` no de un solo color).

- RESUELTO (M3.5): los bloques de viento, vela, timón y ancla están en `src/shared/tuning.ts`; los 4 ficheros temporales se borraron.
- M3.5 (estado tras aplicar §1.7 con arrastre cuadrático): la causa raíz de abajo se atacó ajustando el arrastre; ver el bloque "M3.5 arrastre" en Decisiones. Históricamente: causa raíz en el arrastre de M2.3. `TUNING.ship.dragLongNsPerM` = 4000 N·s/m es lineal; con vela 100 % y viento 8 m/s la fuerza de vela (~1650 N) se equilibra con el arrastre a ~0,40 m/s en todos los rumbos. §1.7 pide además el término cuadrático `k_quad·v|v|` y el código no lo tiene. No se ha cambiado física ni tuning (la instrucción era reportar); decidir si se añade el término cuadrático antes de M4.
- M3.5 medido (sim completa, tuning actual, agua plana, viento 8 m/s, 90 s): obtenido final / objetivo polarSpeedTarget: 45° 0,396 / 2,8 m/s; 90° 0,395 / 4,6; 135° 0,391 / 5,2; 180° 0,391 / 4,0 (desviación 86–93 %).
- M3.5 medido (viento 0,6 m/s a 20°): velocidad máxima 0,002 m/s, sin NaN (criterio de zona muerta ≤ 0,3 m/s: cumple).
- M3.5 e2e `sailing.spec.ts` (viento 8 m/s, vela 100 %, 3600 ticks): desplazamiento 24,1 m (criterio > 150 m: NO cumple, misma causa). Las pruebas de teclado R/F/X sí pasan.
- M3.5 diámetro de giro (sim completa, rueda a tope, a través del viento): NO medible con el tuning actual. Al empezar el giro la velocidad es 0,40 m/s y en 300 s solo cambia 72,6° de rumbo (objetivo: 4,5 m/s y 70,8 m).
- M3.5 diagnóstico (NO aplicado, solo para entender la causa): con `dragLongNsPerM` = 300 (y lateral ×12) la polar da, a 45°/90°/135°/180°: 0,81 / 4,30 / 3,11 / 2,24 m/s (objetivo 2,8 / 4,6 / 5,2 / 4,0). Solo 90° cae dentro de ±15 %. Con ese arrastre el diámetro de giro a 3,95 m/s sale 107,6 m (frente a 70,8 m): el modelo 2-D de M3.3 no tenía arrastre lateral ni vela durante el giro. Con 1000 N·s/m el barco no completa 180° en 300 s.

## Decisiones
- M2.2: APIs Rapier 0.21 usadas (verificadas en `dist/*.d.ts`): `new World(gravity)`, `world.integrationParameters.dt` (setter), `world.step()`, `world.createRigidBody`, `world.createCollider(desc, body)`, `RigidBodyDesc.dynamic()`, `.setTranslation/.setRotation/.setLinearDamping/.setAngularDamping`, `.setAdditionalMassProperties(mass, com, inertia, frame)`, `ColliderDesc.convexHull(Float32Array)` (devuelve null si es degenerada), `ColliderDesc.setDensity(0)`, `body.translation()/rotation()/linvel()/angvel()/mass()`.
- M2.2: masa total = masa adicional (12 t) porque los colisores tienen densidad 0; sin densidad 0 Rapier sumaría la masa de los colisores. Inercia = m·k² con k de `TUNING.ship` (cabeceo 4 m, guiñada 4 m, balanceo 5,5 m). GM estimado 4,8 m (KB 1,41 m, BM 5,82 m, CoM 2,4 m sobre la quilla) da periodo de balanceo ≈ 5 s; con radios de giro "realistas" (~2 m) saldría ≈ 2 s. Revisar en M2.3.
- M2.2: 3 colisores convexos por tramos de eslora (proa, centro, popa), como en §1.7, con puntos de `hullHalfWidthAt` sobre todo el alto del casco. La bodega no tiene colisor propio (el casco es sólido). La envolvente convexa sobrestima el fondo (la sección t^4,8 queda como un chaflán): afecta solo a contactos futuros, no a la masa.
- M2.2: `Simulation.spawnShip()` crea el barco (quilla en y = 0,5, rumbo +z, identidad). `state.ship` se actualiza tras cada `step`. `ShipPose` vive en `state.ts`.
- M2.1: origen del barco = quilla en la sección central (y = calado sobre la quilla; flotación en reposo en y = 1,6). Con 12 t en 14×4,2×1,6 m el casco sale muy esbelto (coef. de bloque ≈ 0,12): `sectionExp` 4,8 da 11,2 m³ (−4 % frente a 11,7). La bodega (suelo en y = 1,2) queda bajo la flotación donde el casco es estrecho: sus esquinas inferiores pueden sobresalir del casco; se comprueba solo la parte alta. Por revisar en M2.5/M6.
- M1.5c: `tests/e2e/waves-coherence.spec.ts` compara 64 puntos (semilla fija, ±30 m) en clear y storm, t = 0 (en el timeS real, ya que hay ticks antes del pause), 3,7 y 11,2 s; umbral máx. 0,05 m, media < 0,01 m y rango CPU > 0,1 m. Si falta EXT_color_buffer_float se marca skip. `scripts/capture.ts` (`npm run capture -- --milestone M1`) genera `captures/<hito>/` (versionadas, no están en .gitignore).
- M1.5b-fix: en `HEIGHT_OUTPUT` el vértice no se desplaza (queda en el plano de reposo, la cobertura es la misma rejilla) y el fragment usa `vWorldPos.xz` como punto de reposo, con el mismo punto fijo de 3 iteraciones que `waterHeightAt` y devuelve `disp.y`. El modo normal no cambió (captura idéntica píxel a píxel). `ocean.ts` no se tocó.
- M1.5a: `sampleWaterGPU` interpola bilinealmente entre centros de píxel (256² sobre 64×64 m). Los puntos fuera de ±32 m lanzan RangeError. Escena en `main.ts`: cúpula de cielo sigue a la cámara; el cubo y el spinner visual se retiran (el spinner sigue en la sim).
- M1.5a: el vuelo debugFly arranca activado (solo DEV o VITE_TEST) mientras no exista el barco; el HUD de ayuda se quita en el primer clic. `ocean.update` recibe el tiempo de la sim (`state.timeS`) y `windDir` 0 fijo hasta M3.
- M1.5a: constantes de cámara movidas a `TUNING.camera`; `camera.ts` las reexporta con sus nombres anteriores (el test no cambia).
- M0.1: `package.json` con `"type": "module"`. Scripts de §1.10 definidos; `purity`, `sim`, `check`, `e2e` apuntan a archivos que crean tareas posteriores.
- M0.3: `EventBus.drain()` entrega los eventos a los `on(type)` al drenar (no al emitir) y devuelve la lista; `TICK_HZ` vive en `clock.ts` (no en `tuning.ts`) por indicación de la tarea. `hashState` omite claves `undefined`. `GamePhase` = lobby|playing|ended (elección simple, ampliar en su hito).
- M0.4: `PlayerInputFrame` sigue la lista de PLAN.md §1.5 (moveX, moveZ, lookYawDelta, lookPitchDelta, jump, sprint, crouch, primary, secondary, interact, drop, throw, slot, anchorToggle, sailDelta, steerDelta), no la lista mínima de la tarea (moveY no existe; el plan usa moveZ). `InputSource` y `ScriptedInput` viven en `inputFrame.ts`. El ángulo del spinner se guarda en `SimulationState` (extiende `GameState` dentro de `simulation.ts`, sin tocar `state.ts`). Constantes en `src/shared/tuning.ts` (`TUNING.spinnerSpeedRadPerS`, `TUNING.gravityY`).
- M0.5: `main.ts` usa `MAX_STEPS_PER_FRAME=5` y `MAX_FRAME_DELTA_S=0.25` como constantes locales (guardas del bucle del plan §1.3, no números de diseño). `events()` devuelve `[]` porque `Simulation` aún no expone cola de eventos. `ready` se pone a true tras el primer render. El 404 de `/favicon.ico` en consola es del `index.html` (sin icono), pendiente de añadir `<link rel="icon" href="data:,">`.
- M1.1 (olas): amplitudes fijadas por §2.2 (ola mayor calma 0,25 · normal 0,55 · tormenta 1,55 m), no por el "0,9 m en clear" de la nota de tarea. Presets: clear = calma, overcast = normal, storm = tormenta, dusk = normal (el plan no lo fija: decisión). Decisión: el chop horizontal usa `min(waveScale, 1)`, así la pendiente total no pasa de 0,8 en tormenta (sin bucles); la altura sí escala. El GLSL debe copiar esta regla. `windDir` en radianes sobre (x, z).
- M0.7: `scripts/sim-run.ts` declara localmente el tipo mínimo de `process` porque `@types/node` no está instalado (no se instaló: fuera de alcance). Si se quiere, añadir `@types/node` en una tarea aparte y quitar la declaración.
- M1.3: los presets de look (`clear|overcast|storm|dusk`), `SKY_LOOK` (constantes de render del cielo y sombras) y `sunDirection` viven en `src/shared/lookPresets.ts`, no en `tuning.ts`, para no pisar a otro agente. Los presets de overcast/dusk/storm tienen valores propios (no especificados en el plan) y la elevación solar de dusk es 6°. `updateSky(sky, preset, sunDir)` recibe la cúpula como primer argumento.
- M1.3: el cielo no aplica tone mapping: en three r187 la niebla se aplica después de `tonemapping_fragment` y `colorspace_fragment`, así que el color del horizonte del cielo solo coincide con la niebla (sin línea dura) si el cielo también sale sin tone mapping. Medido en captura.
- M1.3: `PCFSoftShadowMap` está retirado en r187; se usa `PCFShadowMap`.
- M1.3: `lighting.ts` activa `castShadow` y configura el frustum de 60×60 m y mapa 2048, pero el frustum aún no sigue al barco (pendiente de la integración).
- M1.2 (océano): `ocean.ts` usa anillos cuadrados de 64x64 celdas (celda 2 m a 128 m, extensión 128 m a 8 km), sin solapes: el anillo i descarta su hueco (cuadrado del anillo i-1 encogido una celda) con uniforms propios por anillo. Con solapes y `polygonOffset` aparecían placas. Decisión: el snap es a la celda de cada anillo (2 m solo en el anillo 0), y no hay faldones. Decisión: el GLSL invierte el desplazamiento (3 iteraciones, como `restPoint`), así la altura de GPU coincide con `waterHeightAt` (medido: media 9 mm, máx. 4,7 cm). Uniforms extra: `uZenithColor` y `uSunVisibility` (reflejo del cielo). Niebla aplicada en lineal tras el tonemapping para que el horizonte coincida con el cielo. `uEnvMap` no se implementa: se usa el cielo analítico.
- M1.F1: normal, jacobiano y espuma se calculan por fragmento a partir del reposo x0 de cada píxel (3 iteraciones + muestra final, mismo helper GLSL que el vertex para la altura). El vertex solo desplaza y. Espuma: banda 0,3-0,6 del jacobiano con ruido de valor de amplitud 0,15 sobre x0. Coste medido: +65-75 % de tiempo de frame en swiftshader (no cumple el 25 %); pendiente decidir (p. ej. punto de reposo interpolado desde el vertex con una sola muestra por fragmento).
- M2.3 (boyancia): constantes en TUNING.ship: `buoyDampNsPerM` (BUOY_DAMP, N·s/m por punto a sumersión total), `dragLongNsPerM` (DRAG_LONG), `dragLatNsPerM` (DRAG_LAT), `dragAngNmsPerRad` (DRAG_ANG). Fuerza por punto = rho·g·V·fracción (base medida en mundo) + reserva entre flotación de diseño y cubierta (`reserveVolumeM3`, `reservePosition` añadidos a `BuoyancyPoint` en shipShape; los tests de M2.1 siguen verdes).
- M2.3 ajuste 1: `comZM = -0,55` (centro de masas longitudinal en el centro de carena). Con CoM en z=0 el barco se asentaba con 1,37° de asiento a popa (LCB calculado -0,556 m) y calado 1,561 m en vez de 1,609 m: el asiento falseaba el resultado de (d) (0,108 m en vez de 0,056 m).
- M2.3 ajuste 2: `rollRadiusM` 5,5 → 4,5 m. Con 5,5 m el periodo de balanceo (~5 s) coincidía con la ola de 38 m (4,9 s) y en tormenta se llegaba a 46°. Con 4,5 m el periodo es ~4,1 s (dentro de 4-6 s de §1.7) y la escora máx. en tormenta es 22°. Supera la decisión de M2.2 (periodo 5 s).
- M2.3 ajuste 3: `buoyDampNsPerM` 2000 → 4000 y `dragAngNmsPerRad` 20000 → 100000. Con los valores previos el balanceo desde 25° quedaba a 3,9° a los 15 s (límite 3°); ahora 0,01°. El arrastre lineal (DRAG_LONG/LAT) no se mide en ningún caso de M2.4.
- M2.3: `Simulation` guarda `waveScale` y `windDir` en `SimulationState` (defaults clear y 0; `setWeather`). `addMassKg(kg)` sube la masa y baja el CoM hacia el centro de la bodega. `spawnShip({keelYM, rollRad})` permite arrancar fuera de equilibrio.
- M2.3: `tests/unit/shipBody.test.ts` (caída libre) pasó a quilla a 10 m (`spawnShip({ keelYM: 10 })`): su premisa 'sin boyancia' ya no vale desde M2.3; la comprobación ½·g·t² (±5 %) no cambia.
- M2.3 (d) física: con la línea de flotación de 52,4 m² (rigidez de calado 527 kN/m, medida con el barco nivelado), 3000 kg = 2,93 m³ hunden 0,056 m. Un hundimiento de 0,4-0,9 m exigiría una línea de flotación de ~3-7 m², imposible con este casco. Hito M6.2 (`hunde el casco con masa extra`) debe revisar su criterio: con 3 t no se hunde el casco.
- M2.3 (c): el límite inferior [-2, +3] se mide respecto al agua local en el origen. El casco promedia la ola a lo largo de sus 14 m y sube ~2/3 de la amplitud local, así que en crestas de 2,7-3 m el centro queda a -3,1 m. El superior se cumple (máx. +0,99 m) y la escora máx. es 22°. Probado sin efecto: radio de cabeceo (4, 2,5, 1,5 m) y arrastre/amortiguación.
- M2.5b (máscara anti-agua): el océano descarta sus fragmentos dentro del volumen del casco (`insideHull` en `oceanShader.ts`, con las mismas fórmulas que `hullHalfWidthAt`/`keelHeightAt` y las constantes de `TUNING.ship`; la inversa de la matriz del barco entra por uniform `uHullInverse`). No se usa tapa de solo profundidad: desde dentro de la bodega el mar queda entre la cámara y cualquier tapa horizontal, así que una tapa no lo oculta. No se usa stencil: el test analítico es exacto y barato (una multiplicación de matriz y comparaciones por fragmento).
- M2.5b: la cuña de agua. Con 28 muestras verticales en la piel, las facetas abultan unos 3 mm respecto a la forma analítica en la sentina y dejan ver agua por delante de la piel dentro de la bodega (1428 píxeles azules en la captura `ship-hold` con margen 0). Solución: piel con 40 muestras y 64 estaciones (`SHIP_LOOK`, solo vista) y margen de la máscara de 0,01 m (`OCEAN_LOOK.hullMaskMarginM`); con eso la captura queda en 0 píxeles azules. El margen deja ver 1 cm de piel submarina en la línea de flotación (irregularidad de pocos píxeles).
- M2.5b: la lectura de altura de prueba (`HEIGHT_OUTPUT`) no aplica la máscara y oculta el barco (`WaterProbeContext.occluders`), para que el casco no falsee `sampleWaterGPU`.
- M2.6: `ShipView.pushTick(pose)` se llama una vez por tick desde `stepOnce` y `ShipView.update(alpha)` se llama por frame. En vez de `update(pose, alpha)`: un frame puede cubrir hasta 5 ticks y la interpolación necesita la pose del tick anterior, no la del frame previo. `render(alpha)` usa `acc/DT`; `__game.step()` dibuja con alpha 1 (pose actual).
- M2.6: el océano toma olas y viento de la sim (`state.waveScale`, `state.windDir`), para que el barco flote sobre la misma altura que se dibuja. `__game.look(name)` también llama a `sim.setWeather(WAVE_SCALE[name], windDir)`. Viento inicial: `TUNING.waves.startWindDirRad = 0.3`.
- M2.6: la cámara arranca en `ship-side` con debugFly activo. Los presets `ship-*` son fijos en el mundo: en M2 el barco no se traslada (solo cabecea y oscila). Revisar cuando el barco se mueva (M3).
- M2.6 medidas: calado medido 1,53–1,55 m con el diseño 1,6 m (tolerancia 0,5). Coste de sim: 0,13 ms/tick en Chromium (`perf()` del spec de 600 ticks) y 0,11 ms/tick en Node (3600 ticks, script temporal fuera del repo).
- M3.1 (viento): `src/sim/world/weather.ts` y constantes en `src/shared/tuningWeather.ts` (`WEATHER_TUNING`), archivo propio por el trabajo en paralelo; **pendiente fusionar en `tuning.ts`**. Convención: `dirRad` es hacia donde sopla (como `windDir` de waves.ts). Decisión: la restricción de §2.2 se aplica a la dirección de la que viene el viento (base + PI) frente al rumbo al puerto (si no, la restricción impediría el viento de popa y dejaría el de frente); si cae a menos de 40°, se gira 60° alejándose. El paseo ±25° puede acercarse a menos de 40° de esa zona (la restricción solo afecta a la base). Decisión: la fuerza base se sortea por semilla U(4, 11) y solo varían las ráfagas (±25 %, sinusoide de periodo 6–14 s). Decisión: el paseo interpola linealmente en 20 s, o más si el cambio pasa de 2°/s.
- M3.1: el calendario de tormentas no conoce al kraken: la separación de ±1 min de §2.2 se aplicará en M10.1 (director), que lo conoce.
- M3.3 (timón): constantes en `src/shared/tuningRudder.ts` (`RUDDER_TUNING`, temporal: se fusionará en `tuning.ts`). Ángulo ±35°, rueda 60°/s, mínimo 0,15 m/s. `steerDelta` en [-1, 1] es la velocidad de la rueda como fracción de 60°/s (0 mantiene la posición, sin centrado automático). Decisión: el ángulo de la rueda es el del timón, sin retardo mecánico.
- M3.3 ajuste de ganancia: par = 1110 · v_long² · sin(ángulo). Estimación en régimen: D = 2·c/(K·v·sin δ) con c = `dragAngNmsPerRad` (100 000) y K = 1111 para D = 70 m. Medido con el modelo 2-D de `tests/unit/rudder.test.ts` (Iz = m·k² de `TUNING.ship`, rumbo fijo en v): **diámetro 70,8 m a 4,5 m/s** (radio 35,4 m, dentro de ±15 %); a 2 m/s, 157 m (el par cae con v²).
- M3.3: el par usa v_long² tal cual (§1.7): marcha atrás no invierte el giro. Sin fuerza lateral en el timón (§1.7 no la pide). Pendiente para M3.5: el modelo de la sim completa incluirá arrastre lateral, que puede alargar el diámetro medido (no comprobado).
- M3.2 (vela): constantes en `src/shared/tuningSail.ts` (`SAIL_TUNING`, temporal: se fusionará en `tuning.ts`). Incluye área 42 m², densidad del aire, centro vélico a 5 m, escora 0,25, cap 7,5 m/s y tablas de Cdrive y polar.
- M3.2: la zona muerta de Cdrive es 0–40° (§2.3), no ~30° como indicaba la tarea; se sigue el plan. Cdrive: 0 hasta 40°, 0,9 a 70°, 1,0 en 100–130°, 0,75 a 180°, interpolado linealmente.
- M3.2: `polarSpeedTarget` solo tiene la polar de §2.3 a 8 m/s. Para otras velocidades de viento escala linealmente (`windSpeed / 8`); no verificado (el plan no lo fija). Entre 40° y 45° interpola de 0 a 2,8 m/s (la tabla no da punto a 40°). La comprobación dinámica de la polar queda para M3.5.
- M3.2: cap suave = 1 − smoothstep(0,8·7,5; 7,5) sobre la velocidad horizontal del barco (0,8 es constante propia de `SAIL_TUNING`). Escora: la fuerza lateral empuja a sotavento, con magnitud 0,25 veces la de avance.
- M3.4: `ANCHOR_TUNING` vive en `src/shared/tuningAnchor.ts` (archivo propio, no en tuning.ts, para no pisar a otros agentes). Se fusionará en `tuning.ts` más adelante. `shipMassKg` es una copia de §2.3 (12 000 kg) para convertir fuerza en aceleración del evento ShipJolt.
- M3.4: `computeAnchorForce(state, shipPos, shipVel, dt, bus?)` añade un 5.º parámetro opcional `bus` para emitir `AnchorDropped` y `ShipJolt` (EventBus no sabe de tipos de dominio). Tipos de eventos definidos en `anchor.ts`; `events.ts` no cambió (no hay unión central). Cuerda que solo tira: F = -(k·estiramiento + c·v_radial)·n, acotada a `maxForceN`. Fuerza activa en `down` y `raising`, nula en `up` y `dropping`.
- M3.4: el reloj de fase usa una tolerancia de 1e-9 s; 90 ticks de 1/60 s no suman exactamente 1,5 s.
- M3.4 (decisión, por indicación del coordinador): la cuerda de 25 m del plan es incompatible con frenar de 5 m/s a <0,3 m/s en ≤3,0 s. Se usa holgura de cuerda `ropeLengthM` = 5 m, rigidez 20 000 N/m y amortiguación 20 000 N·s/m (antes 2000 y 6859). Medido: frenado 2,93 s tras tocar fondo (sonda con el integrador de test, arrastre 4000 N·s/m); fuerza máx de la cuerda 27,5 kN (acotada a 60 kN); aceleración de la cuerda máx 2,30 m/s² (total con arrastre 2,75 m/s²); con viento 11 m/s y vela 100 %, distancia máxima al punto 5,3 m (≤27 m). Margen del frenado solo 0,07 s: si cambian masa o arrastre, repetir. La cuerda de 5 m sigue llamando a `ropeLengthM` en el código; el nombre `ANCHOR_TUNING` se mantiene (el encargo decía `ANCLA_TUNING`).
- M3.5 (fusión): `TUNING.weather`, `TUNING.sail`, `TUNING.rudder` y `TUNING.anchor` en `tuning.ts` (mismos valores). `PiecewiseTable` se exporta desde `tuning.ts`. Añadidos `TUNING.sail.hoistStep` (0,25: pasos de izado) y `TUNING.weather.courseToPortRad` (π/2, +Z; temporal hasta M5; retirado en M6.8, ahora el rumbo sale del mundo con `courseToPortRad(spec)`). Los tests se actualizaron a los nuevos nombres; 115 verdes antes de añadir pruebas.
- M3.5 (`src/sim/ship/shipSystem.ts`, archivo nuevo): une viento (Weather por semilla; `setWind` lo anula para pruebas), izado en pasos enteros, timón con `stepRudder`/`computeRudderTorque` (par en el eje vertical del barco) y ancla. Sin Rapier: devuelve fuerzas y `ShipBody.applyControlForces` las aplica. Orden en `Simulation.step`: viento → hidrostática (resetea fuerzas) → fuerzas de control → paso Rapier → `controls`.
- M3.5: `sailDelta` y `steerDelta` de todos los jugadores se suman y se acotan a ±1; `anchorToggle` alterna si alguno lo pide ("de momento cualquier jugador"). Los campos de `PlayerInputFrame` ya existían: no se añadió ninguno.
- M3.5 (`src/client/input/bindings.ts`): R/F/X son pulsaciones que se acumulan y consumen una por tick (no se pierden entre ticks). Flechas: mantenidas = rueda; un toque corto se entrega en el tick siguiente.
- M3.5: `state().controls` = {wind {dirRad, speed}, hoist, rudderAngleRad, anchor, speedMs, headingRad}. `headingRad` = atan2(z, x) en el plano, mismo convenio que `dirRad` (0 = +X). El HUD (`src/client/ui/debugHud.ts`, archivo nuevo) muestra brújula (0 = +Z, sentido horario). Ángulos de viento: "viene de" = sentido opuesto a dirRad.
- M3.5: el viento de las olas (`windDir`) NO se enlaza con Weather: el enlace no existía y no se tocó. Con `setWind` el barco usa el viento fijado, las olas siguen con `setWeather`.
- M3.5: `events()` del hook devuelve `sim.drainEvents()` (AnchorDropped, ShipJolt). El hook `cmd()` del plan §1.11 no se implementó: la descripción de M3.5 no lo pide y el e2e usa teclado real.
- M3.5 (`tests/unit/polarFull.test.ts`): el rumbo lo lleva un controlador P-D de PRUEBA (no de juego) sobre el ángulo de rueda que lee la sim. Agua plana (waveScale 0), semilla 1, `spawnShip({keelYM: -draft})` como `main.ts`. Criterio de zona muerta: 0,3 m/s (criterio de prueba, no de diseño).
- M3.5 arrastre (decisión del coordinador: §1.7 tal cual). `buoyancy.ts` aplica F = −(k_lin·v + k_quad·v|v|) por eje (longitudinal y lateral). Constantes nuevas `TUNING.ship.dragLongQuad` y `dragLatQuad` (N·s²/m²). Valores cambiados, antes → después:
  - `dragLongNsPerM`: 4000 → 300 N·s/m
  - `dragLatNsPerM`: 48000 → 3600 N·s/m (sigue ×12 del longitudinal)
  - `dragLongQuad`: nuevo, 0 · `dragLatQuad`: nuevo, 0
  Barrido (sim completa, viento 8 m/s, vela 100 %, polar final, desviación vs `polarSpeedTarget`): con k_quad 0 y k_lin 300, 45°: 0,81 (−71 %), 90°: 4,30 (−6 %), 135°: 3,11 (−40 %), 180°: 2,24 (−44 %). Ninguna combinación de k_lin en {0..300} y k_quad en {0..40} deja los cuatro rumbos en ±15 %; la mejor peor desviación es ~33 %. Por eso se eligió k_lin = 300 (sugerido por el coordinador) y k_quad = 0 (k_quad sube la desviación de 90°, 135° y 180°).
  Causa de los rumbos que no entran (NO corregida, requiere cambio en `sail.ts`): el Cdrive de §2.3 usa el ángulo del viento APARENTE. Con el barco en marcha, el viento aparente a 45° verdadero cae por debajo de 40° cuando v > ~1,1 m/s, y entonces Cdrive = 0 (zona muerta). El objetivo de 2,8 m/s a 45° es, por tanto, inalcanzable con esta tabla. A 180° el objetivo (4,0 m/s) pide un arrastre total ~77 N·s/m y a 90° (4,6 m/s) ~283 N·s/m: no hay un par (k_lin, k_quad) positivo que cumpla ambos. Propuesta para decidir (no aplicada): o la zona muerta se aplica al viento real (TWA) en vez de al aparente, o se revisa la tabla polar de §2.3 para que sea consistente con Cdrive.
- M3.5 medido con k_lin 300 / k_quad 0 (sim completa, `tests/unit/polarFull.test.ts`): 45°: 0,809 m/s (objetivo 2,8, −71 %); 90°: 4,30 (obj. 4,6, −6 %, dentro de ±15 %); 135°: 3,11 (5,2, −40 %); 180°: 2,24 (4,0, −44 %). Zona muerta 20° con 0,6 m/s: máx 0,002 m/s.
- M3.5 diámetro de giro (sim completa, a través del viento, rueda a tope): velocidad al iniciar 3,95 m/s (objetivo 4,5, −12 %, dentro de ±15 %); 180° en 59 s; diámetro táctico 107,6 m frente a 70,8 m (+52 %, fuera de la tolerancia provisional ±40 %). El modelo 2-D de M3.3 no tenía arrastre lateral ni vela durante el giro.
- M3.5 e2e `sailing.spec.ts` con k_lin 300: los 7 e2e pasan. Desplazamiento de 3600 ticks (viento 8, vela 100 %): > 150 m (réplica en Node ~155 m; el valor exacto del e2e no se imprime).
- M3.5 anchor: el integrador de `tests/unit/anchor.test.ts` usa ahora el mismo modelo de arrastre (lineal + cuadrático de `TUNING.ship`). Criterios sin cambios; pasan.
- M3.5 test de giro: tolerancia del diámetro ±40 % (provisional, decisión del coordinador); la de polar sigue en ±15 %.
- M3.5 DECISIÓN DE DISEÑO (errata sobre §2.3, decidida por el coordinador): Cdrive se indexa por el ÁNGULO DEL VIENTO VERDADERO (TWA, lo que ve el jugador en el HUD). El viento aparente solo da la magnitud de la fuerza. Motivo: con el aparente, el viento a 45° verdadero cae en la zona muerta (0–40°) en cuanto el barco avanza más de ~1,1 m/s, y la polar a 45° es inalcanzable. Código: `sail.ts` (`trueWindAngleRad`).
- M3.5 Cdrive: nudo nuevo `[45°, 0,26]` en `TUNING.sail.cdriveKnotsDeg` (antes 45° = 0,15 por interpolación 40–70). Motivo: fuerza estática a 8 m/s ≈ 0,26 × 1645 N ≈ 428 N (≈ 1,7×), la cifra pedida (~420 N). `tests/unit/sail.test.ts` `expectedCdrive` actualizado a ese nudo (no se relajó ningún criterio).
- M3.5 arrastre, valores antes → después (`TUNING.ship`):
  - `dragLongNsPerM`: 4000 (original M2.3) → 300 (paso 1) → 20 (final)
  - `dragLatNsPerM`: 48000 → 3600 → 240 (×12 del longitudinal)
  - `dragLongQuad`: 0 → 60 (N·s²/m²)
  - `dragLatQuad`: 0 → 720 (N·s²/m², ×12)
  - `TUNING.sail.cdriveKnotsDeg`: + nudo [45, 0,26]
  - `TUNING.rudder.torqueGainNmPerM2S2`: 1110 (sin cambio; ver diámetro)
- M3.5 barrido (sim completa, viento 8 m/s, vela 100 %, Cdrive por TWA): con k_quad 40–90 y k_lin 0–300 y lateral ×12–×40 la peor desviación de la polar es ≥ ~29 %. Ninguna combinación pone los cuatro rumbos en ±15 %. Motivo: la fuerza de la vela por unidad de velocidad que pide cada objetivo no es monótona (45°: 247 N·s/m, 90°: ~475, 135°: ~159, 180°: ~77), y el arrastre es isótropo en velocidad. No hay (k_lin, k_quad) que cumpla todos. Pendiente de decisión (no aplicado): revisar la tabla polar de §2.3 o el Cdrive de 90–135°.
- M3.5 polar final (`polarFull.test.ts`, criterio ±15 % sin tocar): 45°: 3,338 m/s (objetivo 2,8, +19 %, NO); 90°: 5,504 (4,6, +20 %, NO); 135°: 3,571 (5,2, −31 %, NO); 180°: 2,763 (4,0, −31 %, NO). Controlador de rumbo de prueba sigue el rumbo (error < 1°).
- M3.5 diámetro de giro (a través del viento, rueda a tope): velocidad al iniciar 4,84 m/s (objetivo 4,5, dentro de ±15 %); 180° en 62,5 s; diámetro táctico 129,1 m frente a 70,8 m (+82 %, NO entra en ±25 %). Barrido de `torqueGainNmPerM2S2` en la sim completa: 1600 → 99,7 m; 2000 → 86,2; 2400 → 77,0; 2800 → 70,2 (a 4,88 m/s); 3000 → 67,5; 3200 → 65,0. Entrar en ±25 % exige ganancia ~2800 (≈ ×2,5), pero ese valor rompe el test 2-D de `rudder.test.ts` (calibrado a 70,8 m con 1110: con 2800 daría ~28 m). Por eso NO se cambió la ganancia; decisión pendiente.
- M3.5 tests tras el cambio: `npm test` → 116 pasan, 5 fallan (los 4 rumbos de polar y el diámetro, todos de `polarFull.test.ts`). Pasan M2.4 (floating), anchor (integrador con el mismo modelo lineal+cuadrático), rudder, sail (con la referencia de Cdrive actualizada), weather y shipBody.
- M3.5 e2e: 7 de 7 pasan (sailing 3600 ticks > 150 m, teclas R/F/X y el resto).
- M3.5 estado final (coordinador, mensaje 3). Arrastre fijo: `dragLongNsPerM` 20, `dragLatNsPerM` 240, `dragLongQuad` 60, `dragLatQuad` 720 (lateral ×12). Angular: `dragAngNmsPerRad` 100000 (roll/pitch, M2.4 sin cambios) y nuevo `TUNING.ship.dragAngYawNmsPerRad` 50000 (solo guiñada).
- M3.5 Cdrive calibrado (`scripts/calibrate-polar.ts`, sim completa headless, actualización multiplicativa `Cdrive_i *= (obj/obt)^2`, 6 iteraciones, viento 8 m/s, vela 100 %). Nudos antes → después: 45° 0,15 (interp.) → 0,179; 90° 0,967 (interp.) → 0,742; 135° 0,975 (interp.) → 2,626; 180° 0,75 → 2,533. Resto sin cambio: [0,0], [40,0], [70,0.9], [100,1], [130,1]. Nuevo `cdriveKnotsDeg` = [[0,0],[40,0],[45,0.179],[70,0.9],[90,0.742],[100,1],[130,1],[135,2.626],[180,2.533]].
- M3.5 CRITERIO INCUMPLIDO (reportado): los nudos de 135° y 180° superan 1,6 y la curva no es suave (salto 1,0 → 2,63 entre 130° y 135°; valle a 90°). No se ha probado si una forma de Cdrive más suave cumple también la polar; queda pendiente de decisión del coordinador.
- M3.5 polar en sim completa (`tests/unit/polarFull.test.ts`, ±15 %, criterio sin tocar): 45° 2,80 (obj. 2,8); 90° 4,60 (4,6); 135° 5,20 (5,2); 180° 3,99 (4,0). Los cuatro dentro de ±15 %; `npx vitest run tests/unit/polarFull.test.ts` → 6/6.
- M3.5 viento lineal a 90° (sin cambio de tabla): 4 m/s → 1,725 m/s (objetivo lineal 2,30); 12 m/s → 6,431 m/s (objetivo 6,90). Escalado lineal de `polarSpeedTarget` no verificado por el plan.
- M3.5 diámetro de giro (sim completa, a través del viento, rueda a tope, ganancia 1110): barrido de `dragAngYawNmsPerRad` 100000 → 113,8 m; 60000 → 79,8; 55000 → 75,2; 50000 → 70,4 (v0 4,07 m/s); 40000 → 59,8; 20000 → 25,2. Valor aplicado 50000. Diámetro objetivo 70,8 m ±25 %: el test pasa. Ganancia del timón NO cambiada.
- M3.5 `tests/unit/rudder.test.ts`: el modelo 2-D usa ahora `dragAngYawNmsPerRad`. ERRATA: la aserción 60–80 m (70,8 m) se sustituye por una comprobación de escala: al duplicar el arrastre de guiñada el diámetro 2-D crece ×1,76 (rango aceptado 1,5–2,1). El 70,8 m de M3.3 se calculó con 100000 y no es la referencia; la verdad del diámetro es la sim completa.
- M3.5 `tests/unit/sail.test.ts`: `expectedCdrive` usa la interpolación a mano sobre los nudos calibrados (índices 2, 4, 7, 8). Los criterios no cambian; 13/13.
- M3.5 anclas: `tests/unit/anchor.test.ts` sigue verde con el modelo lineal+cuadrático (frenado ≤ 3 s).
- M3.5 verificación final: typecheck limpio; purity OK (23 archivos); `npm test` 121/121; `npm run e2e` 7/7 (sailing > 150 m, teclas R/F/X, ship-float, smoke, coherencia de agua). Capturas `captures/M2/*` restauradas con `git checkout --`.
- M3.5 decisiones pendientes para el coordinador: (1) nudos de 135° y 180° > 1,6 y curva no suave; (2) revisar la tabla polar de §2.3 o la forma de Cdrive para que 90–135° sea suave; (3) el escalado lineal de la polar por viento no está verificado (4 y 12 m/s dan −25 % y −7 %).

## M4.1 y M4.2 (cubierta y jugador a pie)
- Decisión: constantes de M4 en `tuning.ts` (`TUNING.deck`, `TUNING.player`), porque PLAN.md dice que todo número de diseño vive ahí. Se tocó `tuning.ts`, que no estaba en el encargo. Las dimensiones estructurales (grosores de losa, barandilla, paredes, radio de mástil y poste) son constantes con nombre en `deckWorld.ts`, como en `shipShape.ts`.
- Decisión: `Simulation.addPlayer` coloca al jugador en cubierta (`TUNING.player.spawnLocal`). No se crea solo al construir la sim, porque los tests existentes llaman a `addPlayer` y rechazan ids repetidos.
- Decisión: la escotilla es la franja de la escalera (ancho `stairWidthM`); la barandilla de popa tiene un hueco del mismo ancho para la escalera de abordaje. La escalera es una rampa de 40° de 2,8 m de longitud inclinada, con la misma cota que la forma del barco.
- Decisión: `moveX` positivo es +x (derecha del barco según el comentario de `shipShape.ts`); `yaw` 0 mira a proa (+z).
- Decisión: deslizamiento en cubierta. La gravedad lateral solo se aplica con escora mayor que 12° y escalada por 0,35 (lectura de PLAN.md §1.7). Por debajo de 12° la cubierta no desliza. La velocidad de deslizamiento se limita a la de carrera.
- Decisión: el controlador usa el radio de la cápsula como `minWidth` del autostep (el plan no lo fija).
- Decisión: el término de aceleración del barco (×0,3, §1.7) NO está implementado; queda para M4.5.
- Decisión: el agachado solo cambia la velocidad (2,0 m/s); la cápsula no cambia de altura.
- Medido: el controlador deja los pies a su offset (0,02 m) sobre cualquier superficie; los tests lo tienen en cuenta.
- Medido: `world.step()` es necesario tras crear colisores para que los rayos los vean (sin él los rayos fallan).
- Medido: el rayo desde (0,3,0) está exactamente en la cubierta; impacta con toi = 0. Se añade el mismo rayo desde (0,3.5,0) (toi 0,5, impacto a y = 3,0).
- Medido: costura de cubierta. Al cruzar z ≈ -3,07 (entre la losa de popa y la franja de la escotilla) se pierden ~0,008 m en 1 s (caminar da 4,192 m/s, no 4,2).
- Medido: el jugador en la tormenta (120 s, semilla 11, `storm`): escora máxima 22,3°, altura de los pies entre 3,000 y 3,0205 m, 0 ticks en el aire, 0 ticks fuera del casco.
- Medido: caminar 5 s hacia proa (desde z = -4, x = 1) para en z = 6,58 por el casco que se cierra en proa: recorre 10,58 m, no 21 m (el barco mide 14 m). Se queda pegado a la barandilla con la holgura del offset (0,0201 m). Criterio cumplido por la rama de la barandilla.
- PENDIENTE (criterio INCUMPLIDO, reportado): bajar por la escalera a la bodega con W en ≤ 4 s NO se cumple. El jugador se queda en z = -1,25, pies a y = 1,586 (0,39 m por encima del suelo de la bodega, que está a 1,2), y no baja en 4 s. Causa: el techo de la bodega (cara inferior de la losa de cubierta de proa, y = 2,8) deja 1,6 m libres sobre el suelo (1,2), y la cápsula de §2.5 mide 1,8 m. Comprobado: desde el suelo de la bodega en z = 0 subir 0,5 m aplica 0,0 m (techo); en z = -2 (bajo la escotilla) aplica 0,5 m. Soluciones posibles (decisión del coordinador): bajar `SHIP_SHAPE.hold.floorY` 0,2 m (cambia `shipShape.ts`, datos de M2) o aumentar la altura de bodega; o reducir la cápsula, pero §2.5 fija 1,8 m. No se ha cambiado la forma del barco.
- Desviación del encargo: la aceptación de M4.2 "21 m ±1" no es alcanzable en un barco de 14 m; el criterio se cumple por la rama de la barandilla.
- Tests: `tests/unit/deckWorld.test.ts` 9/9; `tests/unit/character.test.ts` 9/10 (falla solo la escalera). Cada test de personaje usa su propio `DeckWorld`: compartirlo deja personajes de tests anteriores como colisores.

## M4.2 RESUELTO: altura de bodega (decisión 1 del coordinador)
- Cambio: `TUNING.ship.holdHeightM` 1,8 → 2,2 m. `floorY` pasa de 1,2 a 0,8 m (derivado de `shipShape.ts`). Libre bajo la losa de cubierta: 1,6 → 2,0 m (≥ 1,8 m de la cápsula).
- Causa del bloqueo, comprobada: el borde de la losa de proa empezaba justo en el pie de la rampa. Con los pies entre 1,0 y 1,8 m la cabeza tocaba ese borde antes de llegar al suelo. Solución: `DECK_LAYOUT.hatchZToM` se alarga `capsuleRadiusM + characterOffsetM` (0,32 m) más allá del pie de la rampa. Es un cambio de `deckWorld.ts`, derivado de la forma del barco; la forma de la escalera (40°, 3,4 m de recorrido inclinado) no cambia.
- Escalera (criterio): bajar con W desde la cubierta a la bodega en 0,833 s (50 ticks), pies a y = 0,820 m (suelo 0,80 + offset 0,02), z = -0,507. Sigue en ≤ 4 s.
- Vista (`src/client/render/views/shipView.ts`): la escotilla dibujada usa ahora los límites de `DECK_LAYOUT` (antes `stair.zM ± 0,4`, que no coincidía con la rampa física). Solo cambia la vista; la sim no.
- M2 antes/después (mismos escenarios que `floating.test.ts`, medidos con script): (a) calado tras 20 s 1,6092 → 1,6092 m; (b) escora tras 15 s 0,0088° → 0,0088°; (c) tormenta 120 s: escora máx 22,32° → 22,32°, centro entre −1,5605 y +2,5883 m → sin cambio; (d) hundimiento con 3000 kg 0,0563 → 0,0563 m. Ningún valor de M2 cambia a 4 decimales; los rangos del test se mantienen sin tocar.
- `shipShape.test.ts`: el valor de `hold.heightM` (1,8 fijo en el test) pasa a `TUNING.ship.holdHeightM`, y se añade la comprobación de altura libre ≥ capsuleHeightM. Es un dato de diseño, no un criterio físico.
- E2E: ship-float calado 1,534 m (sin cambio); sim 0,210 ms/tick (antes 0,228, ruido de medida).
- Erratas aceptadas (también en PLAN.md, Erratas): (1) «caminar 5 s» no puede recorrer 21 m en un barco de 14 m; el criterio válido es parar en la barandilla de proa (medido 10,58 m, holgura 0,0201 m). (2) bodega de 2,2 m (ver arriba).
- Los tests de la escalera y del personaje ya no tienen errores: `npm test` 140/140.

## M4.4 (interacción y puestos)
- Decisión: detección solo por rayo desde los ojos (alcance `TUNING.interaction.rangeM` = 2 m) contra una esfera por objeto; no hay detección por proximidad. Posiciones derivadas de `SHIP_SHAPE.rudder`, `SHIP_SHAPE.capstan` y `DECK_LAYOUT` (`interaction.ts`, `DECK_INTERACTABLES`).
- Decisión: E sobre el cabrestante ocupa el puesto y alterna el ancla en el mismo tick; E de nuevo suelta sin alternar; alejarse más de `releaseRadiusM` (1,5 m) también suelta. Escala y escotilla se detectan pero no ocupan nada (M4.5).
- Decisión: en el timón, steerDelta = moveX (A/D) y sailDelta = flanco de W/S (un paso de izado por pulsación; mantener W no iza cuatro pasos seguidos). Estado nuevo en `PlayerState`: `station`, `interactHeld`, `helmSailDir`.
- Decisión: al ocupar un puesto, el jugador se planta en su punto `stand` (a 0,8 m del objeto); su cápsula de Rapier se mueve con él.
- Pendiente: `ShipSystem` sigue sumando los sailDelta/steerDelta de entrada directa de cualquier jugador. Así lo necesita `tests/e2e/sailing.spec.ts` (R/F y flechas sin puesto). El plan de M3.5 pedía que en M4 solo mande quien está en el puesto: eso exige cambiar ese e2e y `src/client/input/bindings.ts`.
- Medido (`tests/unit/interaction.test.ts`, 8/8): D durante 2 s desde el timón → rueda 31° a 0,52 s y tope de 35° a 0,6 s; el jugador no cambia de posición mientras está en el puesto. E con el jugador lejos no hace nada (rueda 0). Con dos jugadores, el segundo no ocupa el timón. El jugador pulsa E a 1,11 m horizontales del timón. Mismo guion, mismo hash.

## M4.3 (cámara en primera persona)
- Decisión: la cámara = pose interpolada del barco (`shipView.group`, mismo alpha) ∘ vista local del jugador interpolada (`lerpPlayerView`). Roll del barco al 50 % solo en la orientación (Euler YXZ, eje z); la posición usa la pose completa.
- Decisión: sentido de los ejes. Ratón a la derecha da yaw negativo. D da `moveX = -1` porque en la cámara (yaw 0 mira a +z) la derecha es -x. El comentario de `playerSystem.ts` («moveX positivo = +x, derecha del barco») no coincide con eso: su +x es la izquierda vista desde la cámara. No lo he tocado (archivo del otro agente).
- Decisión: `setPreset` fija la cámara (`CameraRig.isPinned`) para las capturas; F1 la libera. Sin preset, el modo por defecto es primera persona también en DEV.
- Medido: `tests/e2e/walk.spec.ts` 4/4 (W con teclado real: >3 m en 1 s de sim y hacia la mirada; D hacia la derecha de la cámara; ratón: Δyaw = -Σ movementX·sens con tolerancia 1e-6; jitter). Unit: `firstPerson.test.ts` y `localInput.test.ts`, todo verde.
- Medido jitter (barco a 4,75 m/s con viento 8 m/s y vela al 100 %, jugador quieto, 105 frames en vivo): segunda diferencia pico 5,2e-14 m (criterio ≤ 0,01 m).
- Medido con defecto plantado (cámara con la pose del barco sin interpolar, revertido después): pico 2,6e-4 m. La medida lo detecta, pero ese pico queda por debajo del umbral de 0,01 m, así que el umbral no atrapa este defecto.
- Interfaz: `localInput.sample` consume el ratón acumulado en cada tick; `pointerLock.ts` ya no acumula, solo emite eventos.

## M4.6 (manos y mira)
- Decisión: E no llegaba nunca a la sim (`localInput.ts` no fijaba `interact`); los puestos y la escala solo funcionaban con ScriptedInput. Ahora una pulsación de E es un tick con `interact` (la sim detecta el flanco). Prueba: `tests/unit/localInput.test.ts`.
- Decisión: el texto de interacción (`src/client/ui/hud.ts`, `interactPrompt`) usa `pickInteractable` y `ladderInReachFromSea` de la sim, sin geometría propia. En cubierta no se anuncia la escotilla ni la escala (sin acción en M4); desde el mar, "E: Subir" si la escala está a alcance.
- Decisión: las manos son una escena propia dibujada tras `clearDepth`, en un grupo raíz con la pose de la cámara de cada frame (sin retraso). Solo se muestran en primera persona (ni F1 ni con preset fijado).
- Decisión: la caña del timón gira con `rudderAngleRad` (pivote en `shipView.ts`; antes era fija). El signo visual no está comprobado frente a la fuerza del agua.
- Decisión: `__game.placePlayer` (solo DEV o VITE_TEST) → `Simulation.placePlayer` → `PlayerSystem.place`: recrea el personaje físico en el marco indicado. Lo usan solo las capturas de M4.
- Limitación: la caña (1 m desde el poste) termina a unos 0,2 m del punto donde se planta el jugador. En primera persona se ve delante del ojo, pero el cuerpo del jugador la atraviesa (no se ve en primera persona).
- Pendiente: la bodega solo recibe luz por la escotilla; la escalera se distingue mal en `captures/M4/hold.png`. Sin tocar la iluminación (afectaría a las capturas de M2).
- Pendiente: `captures/M2/*` cambian en cada `npm run e2e` (la semilla sale de `Math.random` en `main.ts`); dos ejecuciones del mismo código no dan la misma imagen. Restaurar con `git checkout -- captures/M2`.

## M5.1 y M5.2 (mundo por semilla e islas)
- Decisión: `src/sim/world/worldGen.ts` genera un `WorldSpec` JSON puro desde el stream `world`. Cada intento toma una sub-semilla `Rng` del mismo stream; si el intento no cumple §2.1 (separaciones, ruta, arrecife, pasillo) se reintenta, hasta 500 veces.
- Decisión: las 3 primeras islas de un orden aleatorio de tipos se colocan en la franja ±400 m junto a la recta salida-puerto (pasillo). Es una decisión de diseño para que el criterio de pasillo no dependa del azar (no medí cuántos reintentos daría sin ella).
- Decisión: «ninguna isla/roca a < 250 m de la salida» se aplica al borde (centro − radio), y las islas además a ≥ 300 m del centro de salida y puerto. Las rocas no tocan islas (holgura 10 m) ni otras rocas.
- Decisión: punto de desembarco = radio (r − 7,5 m) de la isla en la dirección del punto de la recta salida-puerto más cercano a su centro (mitad de la playa).
- Decisión: spawns y botín dentro de 0,2–0,6 r del centro (tierra adentro), con ≥ 12 m del desembarco para los enemigos y ≥ 6 m entre puntos. Mediana: 1 cofre `chestSmall`; grande: 1 cofre `chestLarge`. Objetos sueltos: `loose`. Sin ids de objetos.
- Decisión: el arrecife va en línea recta perpendicular a la recta a 300–450 m del puerto (sin jitter a lo largo), con hueco entre las rocas interiores de 64 m (≥ 60).
- Decisión: la ruta usa A* de 8 vecinos en grilla de 20 m con obstáculos inflados 15 m, sin cortar esquinas. La holgura real se mide muestreando el polígono de ruta cada 2 m (no solo las celdas).
- Decisión: `islands.ts` usa heightfield 65×65 columna-mayor (índice = ix·65 + iz). Rapier pide `nrows = ncols = 64` (celdas), no 65; con 65 el constructor da panic WASM. La interpolación de `sampleIslandHeight` replica la triangulación de Rapier (diagonal u+v=1), comprobada contra raycast en la prueba.
- Decisión: fuera del cuadrado de la isla, el muestreo es analítico (fondo −4 m con rampa de 8 m). Dentro del cuadrado de la isla, la altura sale del array.
- Medido, 200 semillas (1–200), intentos por semilla: 173 con 1 intento, 22 con 2, 4 con 3, 1 con 4. Ninguna falla.
- Medido, 200 semillas: separación mínima entre centros 380,5 m; mínima distancia borde-salida de isla 253,4 m; de roca 250,9 m; mínimo 3 islas en el pasillo; hueco del arrecife 64,0 m; holgura mínima de ruta 15,01 m (corredor 30,0 m, al límite); longitud de ruta 4231–4496 m.
- Desviación: la distancia salida-puerto es 4200–4243 m, no 4200–4240, porque §2.1 da ±U(0,600) en x y eso da hasta 4242,6 m. Se respeta U(0,600) y el test usa 4243.
- Medido, isla de semilla 1: error máximo rayo Rapier vs muestreo 7,7e-5 m (200 puntos por isla, 14 islas, 0 fallos); altura central mínima 4,35 m; r+10 m = −4,00 m; cima máx. pequeña 5,70 m, mediana 9,99 m, grande 18,80 m (máximos de §2.1: 6, 12, 22).
- Pendiente (M5.3): `createIslandCollider` existe pero no está integrado en `Simulation`. RESUELTO en M5.3.

## M5.3 (colisores del mundo y contactos)
- Decisión: `src/sim/world/worldPhysics.ts` (`WorldColliders`) crea rocas (bolas, cuerpo fijo a y = `TUNING.worldPhysics.rockCenterYM` = 0, o sea la mitad emergida), islas (con `createIslandCollider` de islands.ts, sin cambiarlo), muelle y escollera (cuboides). Se construye en `Simulation.create` desde `generateWorld(seed)`. Expuesto como `Simulation.getWorldSpec()`.
- Decisión: muelle = cuboide centrado en el puerto, eje largo en X (±20 m), ±4 m en Z, cara superior a 1 m. Escollera = muro de 120 m en Z a 50 m al este del puerto, cara superior a 2 m. Constantes en `TUNING.worldPhysics` (al final de `TUNING`). Son decisiones de diseño, no números de PLAN.md.
- Decisión: el barco nace en `WorldSpec.start` con la proa hacia el puerto (rumbo = atan2(dx, dz); en semilla 1 ≈ −6,4°). `spawnShip` cambia la pose del cuerpo tras `ShipBody.create` (no se tocó `shipBody.ts`, fuera del encargo). `ShipSpawnOptions` sigue solo con `keelYM` y `rollRad`.
- Cambio en un test existente: `tests/unit/shipBody.test.ts` comprobaba que el cuaternión de salida era identidad (w ≈ 1). Ahora comprueba la posición de salida del WorldSpec y el cuaternión de rumbo al puerto. No se relajó: es más estricto. Ningún otro test existente cambió; no hizo falta una opción de "mundo vacío" en `create`.
- Decisión: eventos de contacto. Los colisores del barco (`registerShip`) y los de rocas, islas, muelle y escollera tienen `ActiveEvents.CONTACT_FORCE_EVENTS`. `PhysicsWorld` usa un `EventQueue` (autoDrain) y `world.step(queue)`. Tras cada paso se emite `ShipContact` en un bus propio (`contactBus`). `drainEvents()` devuelve primero los de ancla/barco y después los de contacto, cada grupo en orden de emisión (no hay orden cronológico global).
- Decisión: `normal` = dirección de la fuerza sobre el barco. Rapier da la dirección sobre el colisor 2, así que se invierte cuando el barco es el colisor 1. Verificado: contra una roca de proa, normal z ≈ −0,97. Defecto plantado (signo invertido): el test de la roca falla en `normal.z < 0` (valor 0,970). Revertido.
- Decisión: `relVelNormal` = velocidad del barco en el punto de contacto proyectada sobre `normal`, usando el movimiento ANTES del paso físico (`shipMotion`). Negativa = se acerca. Leída después del paso daba ~0 (ya resuelto el choque); corregido.
- Decisión: `point` = media de `solverContactPoint` del par (mundo) vía `world.contactPair`.
- Solo pruebas: `Simulation.placeShipForTest(x, z, yaw, speed)` coloca el barco con velocidad. El escenario de los tests usa 4 m/s.
- Medido (semilla 1): roca en mar abierto a 4 m/s: distancia mínima del origen del barco al centro 10,28 m (r roca 3,30 + semi-manga 2,1 − 0,5 = 4,9 como mínimo); impacto con normal z −0,97, velocidad de impacto −3,04 m/s, fuerza 2,1 MN; detiene el barco. Isla mediana: contacto a 107 m del centro, impacto −3,04 m/s, velocidad final 0,06 m/s. Muelle: impacto −3,06 m/s, origen a z 2088,7 (la cara del muelle está en z 2096), velocidad final 0,26 m/s.
- Medido: paso por el hueco del arrecife (semilla 1, 9 rocas): 0 eventos de contacto en 60 s; distancia mínima del origen al centro del hueco 0,19 m; margen lateral mínimo a las rocas 32 m.
- Coste por tick (procesos en paralelo con el otro agente; cifras orientativas): antes, sin mundo y barco en el origen, 0,131 / 0,149 / 0,148 ms/tick (semillas 1, 2, 3, 3000 ticks). Después, con 14 islas, 70 grupos de rocas y muelle, semilla 2: 0,123 ms/tick.
- Creación de la sim: ~165 ms en la primera llamada (incluye init WASM de Rapier).

## M5.4 (vistas de islas, rocas y puerto)
- Decisión: las vistas usan coordenadas de la sim, sin desplazamiento. Antes de que el barco naciera en `WorldSpec.start` (M5.3) se probó un desplazamiento de vista −start para que la salida cayera en el origen; se quitó al integrar el spawn.
- Decisión: `main.ts` toma el mundo con `sim.getWorldSpec()`, el mismo `WorldSpec` que usan los colisores de M5.3. Vistas: `islandView.ts` (`IslandsView`), `rockView.ts` (`RocksView`), `portView.ts` (`PortView`).
- Decisión: muelle, escollera y cara superior del puerto salen de `TUNING.worldPhysics` (M5.3), la misma fuente que el colisor, para que lo que se ve sea lo que choca. La vista añade casetas, banderines y el faro sobre la escollera, en su extremo sur (`lighthouseBase`).
- Decisión: colores, reglas de vegetación y periodos son constantes visuales en `ISLAND_VIEW`, `ROCK_VIEW` y `PORT_VIEW`, no en `tuning.ts` (no son números de juego). Palmeras: pendiente < 20°, altura 1,5–8 m, base = `sampleIslandHeight` exacto. Reparto por isla pequeña/mediana/grande: 3/6/10 palmeras, 4/8/12 arbustos. Semilla 1: 14 islas, 78 palmeras, 100 arbustos (ambos en el máximo del reparto), 80 rocas.
- Decisión: la malla del terreno usa los mismos triángulos que `sampleIslandHeight` (diagonal entre (i+1,j) y (i,j+1)). Color por vértice: arena bajo 0,6 m (se funde con hierba hasta 1,8 m), roca por pendiente de 28° a 38°, variación de brillo ±4 % determinista.
- Decisión: espuma de orilla. `shoreCircles` pasa al océano las 8 islas más cercanas (≤ 2600 m) en el uniform `uShore[8]`. La línea de costa es el círculo de radio r porque la playa baja linealmente a 0 m en r (islands.ts). Franja de 5 m con ruido, pulso lento. La rama HEIGHT_OUTPUT no cambia.
- Decisión: la sonda de altura del agua (`sampleWaterHeightsGPU`) oculta islas, rocas y puerto mediante `occluders`. Sin eso, una isla o roca dentro de la ventana de 64 m del origen se leía como altura del mar: en el e2e (semilla aleatoria) waves-coherence dio 0,99 m de error en `clear`. Tras el cambio: 0,0004–0,0005 m (clear) y 0,0024–0,0039 m (storm), en dos ejecuciones seguidas. La causa es la que se deduce del código de la sonda; no se reprodujo con una semilla concreta.
- Decisión: `renderer.compile(scene, camera)` antes del primer frame. Sin ello, en swiftshader el primer frame omitía islas, rocas y puerto mientras sus programas compilaban.
- Decisión: `?seed=N` fija la semilla solo en DEV o VITE_TEST; en producción se ignora. `perf().drawCalls` = `renderer.info.render.calls` leído tras la escena principal (incluye sombras, sin las manos).
- Decisión: única luz real extra = `PointLight` del faro (60 cd, alcance 60 m). El halo del faro (sprite sin niebla) es 70 m con opacidad base 0,5: con 40 m y 0,2 la linterna era un punto casi invisible a 1500 m.
- Medido: draw calls en `captures/M5` (semilla 1, con sombras): salida 62, isla mediana 41, puerto 37, aérea 64. Límite de M5.5: 250.
- Medido: `renderMs` medio de 40 pasos con `ocean-high` (tiempo de envío de la CPU, no de la GPU): HEAD 0,87 y 0,69 ms; con M5.4 0,66 y 1,01 ms. Sin diferencia medible frente al ruido. No medí el coste con las islas en pantalla por separado.
- Medido: faro visible a 1500 m (cámara a 6 m sobre el mar, linterna a 17 m): halo y silueta de la torre sobre el horizonte, con las rocas del arrecife al lado.
- Limitación: desde la salida el puerto no se ve (a 4,2 km, la niebla FogExp2 de 0,0009 lo cubre). No se cambió el look.
- Limitación: en la vista aérea el océano llega solo a ±4096 m (anillo LOD máximo) y a 4600 m de altura se ve el borde de la malla como una franja celeste a los lados. Pendiente de M5.5.
- Limitación: el reflejo especular del sol deja una mancha blanca en el primer plano de `captures/M5/port.png`. No es espuma de orilla (está también con la lista de orilla desactivada). No se tocó.
- Verificación: typecheck, purity, test (25 ficheros, 229 pruebas, incluidas 5 nuevas en `tests/unit/islandView.test.ts`), build, e2e 11/11. `captures/M2` restaurado tras cada e2e.

## M5.6 (auditoría de escena)
- Decisión: `scripts/scene-audit.ts` audita con datos, sin navegador. Usa el mismo `WorldColliders` sobre un `PhysicsWorld` que `Simulation`, y las vistas reales `IslandsView`, `RocksView` y `PortView`. Exporta las comprobaciones y `auditSeed(seed, plant?)`; solo corre `main` al ejecutarse como script (el test importa el módulo).
- Decisión: `PortView` usa `document` para la textura del halo del faro. El script define un `document` nulo solo si no existe (`installHeadlessDom`). No cambia la vista.
- Decisión: no se extrajo la colocación de vegetación a `src/sim/world`. `placePalms`, `placeBushes`, `scatter` y `slopeDeg` ya son puras (no usan `three`) y se importan de `islandView.ts`, que es la misma función que usa la vista. No se tocó `islandView.ts`, que M5.5 edita en paralelo.
- Decisión: la comprobación de vegetación recorre todas las instancias de la vista y las compara como matrices completas (`plantMatrix`, tolerancia 1e-3) con las colocadas, sin depender de cómo agrupa las mallas la vista. Al cambiar M5.5 la vista a grupos por isla, la comprobación anterior por índices fallaba.
- Decisión: colisor frente a vegetación: rayo vertical desde 50 m sobre cada palmera, arbusto y 200 puntos aleatorios por isla, con tolerancia de 0,05 m. Hace falta un `step()` antes de lanzar rayos (índice de consultas). Rapier guarda posiciones en float32, así que el predicado reconoce el heightfield con 1 mm de tolerancia.
- Decisión: «puerto alcanzable» usa `measureWorld(spec)` de worldGen (A* de la ruta del WorldSpec): `routeFound` y margen de ruta ≥ `TUNING.world.route.marginM`. No se escribió un A* nuevo.
- Decisión: rocas. Se comprueba que la cima del colisor es `rockCenterYM + r` (rayo sobre el centro) y que la instancia de vista tiene el mismo centro `rockCenterYM` y radio `r`. Ver la forma visual de las rocas (resuelta) más abajo.
- Decisión: `scripts/check-all.sh` incluye la auditoría como paso 4/6 (~2 s, por debajo del límite de 20 s).
- Medido: 20 semillas, 0 defectos, `npx tsx scripts/scene-audit.ts` en 1,8 s (más ~0,5 s de arranque de tsx). Islas 14, palmeras 78, arbustos 100 y rocas 76–84 por semilla. Error máximo colisor frente a vegetación 0,0001 m.
- Medido, márgenes mínimos/máximos sobre las 20 semillas: roca a la salida mín 271,6 m (umbral 250); altura de spawn y desembarco mín 0,60 m (umbral 0,3); pendiente máx 17,9° (umbral 30°); ruta a obstáculo mín 15,23 m (umbral 15).
- Defectos plantados (cada uno con exit 1 y mensaje con isla y objeto): `palm-float` (palmera +2 m, 20/20 semillas), `spawn-water` (spawn 60 m fuera del borde, 20/20), `rock-near-start` (roca a 150 m de la salida, 20/20), `view-palm` (instancia de palmera de la vista +2 m, 40 hallazgos en semilla 1), `view-rock` (instancia de roca +1 m, 20/20), `view-dock` (tablero del muelle +0,5 m, 20/20). El defecto de colisor se prueba en `tests/unit/sceneAudit.test.ts`: colisor de la isla 0,2 m más alto que la vegetación (detectado).
- Decisión: los defectos plantados de datos (`palm-float`, `spawn-water`, `rock-near-start`) solo cambian las copias que audita la comprobación de datos. La vista y el colisor se construyen siempre sin defectos. Antes de la corrección, `spawn-water` elegía la isla 0 aunque no tuviera spawns (18/20).
- RESUELTO (M5.6, rocas): la forma visual de las rocas cabe en su colisor. Antes, `ROCK_VIEW` (`heightScale` 0,7 y deformación ±22 %) daba 1,149·r de radio y 0,743·r de cima frente a la esfera de radio r de M5.3 (medido con la geometría de `RocksView`). Ahora, en `rockView.ts`: el ruido sólo hunde la superficie (radio = 1 − 0,22·ruido, ruido en [0, 1]), la escala vertical es 1 y el vértice del polo no se mueve (el icosaedro se gira para que un vértice apunte a +Y). Medido con semillas 1, 2 y 3: radio máximo 1,000·r (sólo el polo), radio mínimo 0,80·r, cima 1,000·r. Los flancos quedan entre 0,80 y 1 r: la silueta toca la esfera sólo en la cima, no en todo el contorno.
- Decisión (M5.6): la cima se fija en r por el polo, así que la comprobación de cima pasa por construcción; la comprobación que de verdad limita la forma es la del radio. `checkRocks` mide cada instancia con su geometría (en metros: `radio visual ≤ r·(1+1e-3)` y `cima sobre el mar ≥ 0,9 r`) y falla si incumple. Antes sólo imprimía las medidas.
- Medido (`npx tsx scripts/scene-audit.ts`, 20 semillas): 0 defectos. Cima mínima 1,00 r (umbral 0,9), radio máximo 1,00 r (umbral 1,001). Planted: `heightScale` 0,7 → 239 hallazgos `vistaRoca` (cima 0,70 r) y exit 1; deformación hacia fuera (+22 %) → 239 hallazgos (radio 1,18 r) y exit 1. Ambos revertidos (copia byte a byte). Además `tests/unit/sceneAudit.test.ts` comprueba que la vista real pasa y que una geometría hacia fuera o aplastada falla.
- Limitación: la forma es una cúpula facetada con poca variación en la base (la parte visible de la roca sobre el mar es pequeña, sobre todo a 0,8 r en los flancos); no es fácil leerla como peñasco en la captura `captures/M5/rock-near.png`. Mejorar el aspecto (más deformación de cresta o una base más irregular) requiere mover el ruido sin salir de la esfera; queda como decisión de diseño visual.
- Verificación: `npm run typecheck` ok; `npm run purity` ok; `npm test` 28 ficheros, 255 pruebas (229 previas, 9 nuevas de `sceneAudit.test.ts` y 17 de los ficheros de M5.5 en curso); `npm run build` ok. No se ejecutó `npm run check` completo ni `npm run e2e` por el choque con el servidor de M5.5.

## M5.5 (brújula y LOD de islas)
- Decisión: `src/client/ui/compass.ts` separa `computeCompass` (pura: rumbo, posiciones y viento → marcadores con `x` 0..1 en la cinta) de `CompassHud` (solo DOM). Convención igual que `debugHud.ts`: 0° = +Z, 90° = +X; el viento se muestra por DONDE VIENE (`dirRad + π`) y usa `controls.wind`, la misma fuente que el HUD de depuración.
- Decisión: el rumbo es la dirección horizontal de la cámara (`atan2(fwd.x, fwd.z)`), también en vuelo libre (F1) y en la inspección con `lookFrom`. Se oculta solo con un preset fijado (`rig.isPinned`, capturas). Las constantes visuales van en `COMPASS_VIEW` (semiancho ±90°, islas ≤ 400 m, 360 px), no en `tuning.ts`, como `ISLAND_VIEW`.
- Decisión: la distancia a una isla es a su orilla (centro − radio, 0 dentro). El puerto usa distancia al centro y siempre aparece; fuera de la cinta se pega al borde con una flecha y conserva el ángulo real en `data-rel-deg`.
- Decisión: LOD con `ISLAND_VIEW.lodGridN = 17`, `lodNearM = 1200`, `hideFarM = 2200` (distancias a la orilla). La malla de 17×17 es un submuestreo de la de 65×65 (paso de 4 celdas): cada vértice copia posición, normal y color del vértice completo, así que el color no salta al cambiar de malla (solo cambia la triangulación). Sin vegetación a > 1200 m; isla oculta a > 2200 m.
- Decisión: la vegetación pasa a un grupo por isla (antes compartida). Así puede quitarse por isla: 4 llamadas por isla con vegetación en vez de 3 compartidas en total. Materiales y geometrías siguen compartidos.
- Decisión: los colisores no cambian (solo vista). `islands.update(camera.position)` corre en cada frame antes del render.
- Decisión: `perf().triangles` (nuevo, en `PerfSample`) para medir el efecto del LOD. Los draw calls ya estaban bajo 250 antes del LOD.
- Decisión: a 2200 m la niebla deja visible ~2 % del color de la isla con el look `clear` (densidad 0,0009: exp(−(0,0009·2200)²) ≈ 0,02). Con `dusk`, `overcast` y `storm` queda oculta casi del todo. El corte en clear produce un salto de color de ~2 %, no medido en captura.
- Medido (semilla 1, HEAD vs. cambios; sonda temporal borrada): draw calls 58 / 47 / 41 → 52 / 46 / 47 (salida mirando al puerto / junto a isla a 150 m / aérea 900 m). Triángulos 210 040 / 181 480 / 132 328 → 96 780 / 103 600 / 105 116.
- Medido fps (swiftshader, 4 s de rAF, dos ejecuciones por versión, con otro agente usando CPU): salida 3,7 / 3,6 antes y 3,2 / 3,6 después; isla 7,7 / 5,6 antes y 6,7 / 7,1 después; aérea 3,8 / 3,8 antes y 3,6 / 4,2 después. Sin diferencia distinguible: en swiftshader el coste está en el relleno de píxeles, no en los triángulos. No se ha medido en GPU real.
- Verificación visual: capturas de la misma isla a 1100 m (malla completa) y 1300 m (LOD), cámara a 120 m de altura. Forma y color coinciden a esa distancia; la isla ocupa pocos píxeles.
- Prueba: `tests/unit/compass.test.ts` (13 pruebas: rumbos, viento como en DebugHud, recorte de la cinta, propiedad del ángulo del marcador ±1e-9°, rango de islas por orilla). `tests/unit/islandLod.test.ts` (4 pruebas: identidad de vértices de la malla LOD con la completa, altura en vértices, distancia a la orilla). Defectos plantados: signo del rumbo relativo → 4 pruebas fallan; vértice de LOD desplazado un índice → 2 fallan. Revertidos.
- Prueba: `tests/e2e/world.spec.ts` (3 posiciones con `?seed=1`): draw calls ≤ 250; la brújula existe; el marcador del puerto está a ±2° del rumbo real (absoluto y relativo); junto a isla a 150 m aparece un marcador a 150 ± 3 m.
- Punto abierto: la cuenta de vértices del LOD depende de `(gridN − 1) % (lodGridN − 1) = 0`; si cambia `islands.gridN` el constructor de la malla lanza error (intencionado).
- Punto abierto: `debugHud.ts` tiene su propia copia de la fórmula del viento; no se tocó (fuera del encargo). `compass.ts` exporta `windFromDeg` con la misma expresión y el test la fija.

## M6.1 y M6.2 (agujeros por choque e inundación)
- Decisión: `src/sim/ship/hull.ts` (`applyShipContacts`). v_n = −`relVelNormal` (negativa = se acerca). Tabla de §2.4 en `TUNING.hull`. Un golpe ≥ 4,5 m/s abre grande + pequeño; daño de estructura por agujero: pequeño 2, mediano 6, grande 12 (grande + pequeño = 14, como §2.4). Sin ranura libre, el agujero que no cabe resta el doble.
- Decisión: enfriamiento por par barco-objeto = `objectHandle` del colisor fijo. Para tenerlo hubo que añadir `objectHandle` a `ShipContactData` (`events.ts`) y una línea en `worldPhysics.ts` (`collectShipContacts`). Fuera de la lista de archivos de la tarea, mínimo e imprescindible.
- Decisión: `ShipCollided` se emite solo para golpes con daño (v_n ≥ 1 y fuera de enfriamiento). El rozamiento sigue siendo solo `ShipContact`.
- Decisión: la tormenta sale de un `Weather` propio de `Simulation` con la misma semilla (mismo stream, mismo calendario que `ShipSystem`), porque `ShipSystem` no expone sus tormentas. No se tocó `shipSystem.ts`.
- Decisión: el estado del casco es `GameState.hull` (`HullState`: estructura, agujeros, enfriamientos, agua, `sinking`, `sinkStartS`). La estructura se acota a 0; la derrota es M6.5.
- Decisión: "bajo flotación" = altura real del agua en la ranura (mundo) por encima de la ranura. "Quieto" = |v| < `TUNING.flood.stillSpeedMs` (0,5 m/s, constante nueva). Entrada sobre el agua: 20 % de la tabla, 0 si quieto y sin tormenta.
- Decisión: masa del agua = L × 1,025 kg/L × `floodMassFactor` (8), con `setExtraMassKg` solo cuando cambia el agua. El hundimiento a 6000 L solo marca `sinking`; los 6 s de la secuencia y la derrota son M6.5.
- Decisión: `TUNING.hull` y `TUNING.flood` añadidos al final de `tuning.ts`, con `ankleL`, `waistL`, `alarmL` (umbrales de §2.4).
- Medido (semilla 1, sonda con el barco a 3 m de una roca, impacto en el primer segundo): 0,8 m/s → v_n 0,81, sin daño; 2,0 → 1,96, 1 pequeño; 3,5 → 3,51, 1 mediano; 5,5 → 5,53, grande + pequeño (estructura 100 → 86). Contacto sostenido 3 s a 2 m/s contra la roca: 2 golpes con daño (cooldown 0,8 s), 102 eventos ShipContact.
- Medido: 1 mediano bajo flotación 60 s → 780,000 L (±1 % = ±7,8 L). 3 medianos bajo flotación → 6000 L a los 153,85 s (2,564 min, −1,4 % frente a 2,6 min).
- Medido: calado con y sin agua en pareja (dos sims idénticas en paralelo). Cuando la de prueba llega a 3000 L, la media de los 10 s siguientes da un hundimiento de 0,58 m respecto a la de referencia (la ventana termina en 3600 L porque el agua sigue entrando). La altura del casco con el oleaje `clear` oscila ±0,3 m, por eso el test compara medias. Con el factor 8, la estimación de Erratas (≈0,45 m para 3000 L) queda algo corta: el casco es estrecho bajo la flotación.
- Desviación: el test de inundación con 780 L y 3 medianos inyecta los agujeros directamente en `getState().hull.holes` (en la ranura bajo flotación elegida), no por contacto. Los agujeros por contacto se prueban en `hull.test.ts`.
- Defectos plantados (revertidos, ficheros idénticos a la copia): signo de v_n → 9 de 18 pruebas de `hull.test.ts` fallan. Signo de la comparación agua-ranura → 6 de 12 de `flooding.test.ts` fallan.
- Pendiente (M6.3+): la mejora "Casco reforzado" (M11) no está implementada; la derrota por estructura 0 es M6.5.

## M6.3 (objetos de mano y caja de tablas)
- Decisión: la mano es el objeto de la ranura activa (`inventory.selected`). Coger (E) lo deja en la ranura activa si está vacía, o en la primera libre. Sin ranura libre no se coge.
- Decisión: `PlayerInputFrame` ya tenía `drop`, `throw` y `slot`: no se añadió ningún campo. E, G y Q se usan por flanco (`useHeld`, `dropHeld`, `throwHeld` en `PlayerState`), así que sirven tanto para pulsos como para teclas sostenidas.
- Decisión: tablas y brea son contadores aparte (§2.5). Pila de tablas = 4 tablas (`plankStackPlanks`), caja de la bodega = 6 tablas por uso (`plankBoxBatch`), tope 20. Brea: tope 20 (`tarMax`, el plan no lo fija). El contador del jugador empieza en 6 (aceptación M6.3); §2.4 dice "tablas iniciales 6 en una caja": se ha tomado el contador.
- Decisión: la caja solo da tablas con los pies bajo la cubierta. Es un interactuable más de `DECK_INTERACTABLES` con `centerY` propio (la caja está en la bodega, no a la altura de cubierta).
- Decisión: objeto lanzado = partícula balística en coordenadas locales con la gravedad local del barco. Cae al suelo de su nivel (cubierta o suelo de la bodega) y queda quieta: no rueda, no choca con el casco y no cae al mar. Si sale del perfil del barco se queda en su último punto. Simplificación explícita.
- Decisión: `Simulation.placeItem(defId, x, z, 'deck'|'hold')` coloca objetos en reposo (pruebas ahora; botín en M7).
- Desviación de cliente (NO tocado): `src/client/input/localInput.ts` no mapea G, Q ni 1–5, y E llega como pulso de un tick. Hasta que el cliente lo cambie, soltar, lanzar y cambiar de ranura solo funcionan con entradas guionizadas, y "mantener E" (M6.4) no se puede hacer desde teclado.
- Medido (`tests/unit/inventory.test.ts`, 6/6): caja 5 usos desde la bodega → contador 6, 12, 18, 20, 20, 20. Cubo: coger, ranura 2 (mano vacía), ranura 1 (cubo en mano). Defecto plantado (sin tope en `addCapped`): el test de la caja falla con 36 > 20; revertido, ficheros idénticos.
- Cambio mínimo fuera de la lista: `tests/unit/hud.test.ts` (fixture de `PlayerState`) recibe los campos nuevos con sus valores por defecto. `interaction.ts` exporta `raySphereT`.

## M6.4 (parchear y achicar)
- Decisión: `src/sim/ship/repair.ts` (`stepRepair`). El progreso es `PlayerState.work` (ticks seguidos con E). Soltar E lo borra. Se cambia de agujero, método o tipo de trabajo → de cero.
- Decisión: la E de parche es el nivel `interact` (mantener), no el flanco. El flanco de E solo sirve para coger objetos y la caja (`useHeld`). Un agujero apuntado no coge objetos (`aimsHole`).
- Decisión: tablas y brea se gastan al terminar, no al empezar. Medido: parche mediano cierra en el tick 150 (2,500 s), gasta 2 tablas (6 → 4). Soltar a 2,0 s (120 ticks): el agujero sigue, 6 tablas, y al volver a E cierra en el tick 280 = 131 + 150 − 1 (empieza de cero).
- Decisión: el parche usa tablas si hay suficientes; si no, brea: cierra un pequeño (1,0 s) o reduce un mediano a pequeño (1,0 s, `HolePatched` con `closed: false`). Grande: solo tablas. El plan no fija el orden de preferencia.
- Decisión: `HolePatched{holeId, playerId, closed}` (holeId = id de la ranura). `closed` distingue el cierre de la reducción con brea.
- Decisión: el agujero se apunta con el rayo desde los ojos, alcance 1,6 m (§2.4) y esfera de 0,4 m. Medido: el agujero de prueba a 1,44 m del ojo.
- Decisión: cubo llenar = E 0,6 s en la bodega con agua ≥ 100 L. No necesita mirar nada. Vaciar = E 0,5 s mirando un imbornal (en la bodega) o junto a la borda (≤ 1,5 m, en cubierta). El agua del cubo lleno que se suelta o se lanza en la bodega vuelve a la bodega. En cubierta se pierde. Lanzar un cubo lleno lo vierte en el momento del lanzamiento (decisión, no está en el plan).
- Decisión: `Simulation` ajusta la masa del barco cuando cambia el agua fuera del flujo de inundación (`floodBefore`), porque el cubo baja `floodL` en el mismo tick.
- Decisión (ciclo del cubo): el guion de 30 s lleva un paseo de 2,5 m hasta el imbornal y vuelta (1 tick de pausa entre acciones), con un giro de yaw solo para vaciar. Sin paseo, el ciclo de 1,1 s daría ~400 L; el rango 180–250 L corresponde a un ciclo de ~2,3 s, es decir, con desplazamiento. Medido: 13 llenados de 15 L en 30 s, 195 L retirados de la bodega, 13 vaciados, cubo vacío al final.
- Medido: `tests/unit/repair.test.ts` 4/4 (parche 150 ticks; soltar 120 ticks sin consumo; brea 60 ticks; ciclo 195 L).
- Defecto plantado (no reiniciar el progreso al soltar E en `stepRepair`): falla `soltar E a 2,0 s` con 30 < 149 ticks. Revertido, fichero idéntico al original.
- Observación no resuelta: en un diagnóstico temprano apareció `planksLeft=40` en el escenario de soltar a 2,0 s. Repetido con el mismo código y guion, sale 4 en dos ejecuciones iguales. Con el código actual el contador no puede superar 20 (`addCapped`). No se ha encontrado la causa de aquella lectura.
- Pendiente de cliente: `localInput.ts` manda E como pulso de un tick (M4.6), así que mantener E para parchear no llega desde el teclado hasta que el cliente envíe el estado sostenido. No se ha tocado `src/client`.

## M6.5 (reglas de victoria y derrota)
- Decisión: `src/sim/director/rules.ts` (`evaluateRules`), llamado al final de cada tick, con la pose, el casco y el agua ya integrados. Orden: 1) estructura ≤ 0 → derrota inmediata; 2) barco a ≤ 80 m de la bocana (`worldSpec.port`) → victoria; 3) hundimiento con 6 s → derrota. La victoria no tiene prioridad sobre una derrota del mismo tick por estructura.
- Decisión: la fase es `'playing' | 'won' | 'lost'` (PLAN.md §1.4). Antes era `'lobby' | 'playing' | 'ended'` sin uso fuera de `state.ts`. La partida empieza en `'playing'`.
- Decisión: con la fase distinta de `playing`, `Simulation.step` sustituye el mapa de entradas por uno vacío. Así los jugadores no actúan ni toman puestos, y el barco, el agua y el reloj siguen. Las reglas no vuelven a emitir fin.
- Eventos: `Victory` y `Defeat{reason: 'structure' | 'sinking'}` (`RuleEvent` en `events.ts`, bus propio, incluidos en `drainEvents`).
- Medido: hundimiento a 6000 L empieza en t = 0,0167 s; `lost` en t = 6,0167 s, es decir, 360 ticks y 6,0000 s exactos. Estructura a 0 → `lost` en el mismo tick (`reason: structure`). Teletransporte a 120 m de la bocana: sigue `playing`; a 30 m: `won` en el primer tick, con un solo `Victory`.
- Defecto plantado (umbral de hundimiento en 3 s en lugar de 6 s): falla `forzar 6000 L → lost tras 6 s` con 3 > 0,0167. Revertido, fichero idéntico.
- Pendiente: `director/` solo tiene reglas; el director de eventos de M10 no existe todavía.

## M6.6 (vistas de agujeros, agua interior y chorros)
- Decisión: `holeView.ts` dibuja cada agujero con decal oscuro astillado (contorno de 16 vértices, radio por área de §2.4) y astillas (una malla fusionada por cara). La cara interior de una ranura bajo la flotación es la piel; la de una ranura sobre la flotación es la pared interior de la bodega (la cavidad entre pared y piel no se ve desde dentro).
- Decisión: parche = 1/2/3 tablas (pequeño/mediano/grande) en cruz, solo por fuera. La sim no tiene el campo de parche (`HoleState` no lo incluye; M6.4 pendiente): `HoleView.setPatched` lo fija desde el hook `setPatched` (solo DEV o VITE_TEST). Cuando M6.4 añada el campo, `HoleView.update` debe leerlo.
- Decisión: `floodView.ts` construye el plano en coordenadas locales con y(x,z) = nivel − (nx·x + nz·z)/ny, donde n = q⁻¹·ŷ: es horizontal en mundo. Nivel = suelo + (floodL / sinkL)·(topY − 0,05 − suelo). Los vértices fuera de la sección del casco (`hullHalfWidthAt` − 0,03 m) se pliegan a x = 0 en el mismo plano. Sin agua si ny < 0,2.
- Medido (`floodCheck` en scratch, fuera del repo): 0 de 24 570 vértices fuera del casco con escoras 0–25°, cabeceos ±6° y 7 niveles (0 a 5900 L); margen mínimo 1,2 cm.
- Decisión: `waterJets.ts` solo para agujeros bajo la flotación. Presión = profundidad bajo el mar en el agujero (`waterHeightAt`, el mismo del océano). Velocidad v = √(2·g·d). Cilindro de entrada: radio = 0,7 · radio del agujero, longitud = min(1,4 m; 0,22 s · v). Gotas de entrada = 70·área·v por segundo; espuma = 90·área·v por segundo.
- Desviación: la espuma no sale de la superficie encima del agujero, porque ese punto cae dentro de la silueta del casco y no se vería desde fuera. Sale en la línea de flotación del costado, 0,2 m fuera, a la altura en z del agujero. Es visual, no física.
- Decisión: el chorro de entrada va hacia dentro del casco (el agua entra por el agujero); el cilindro es invisible desde fuera y se ve desde la bodega.
- Decisión: `splash.ts` salpica en `ShipContact` con |relVelNormal| ≥ 0,8 m/s (intensidad = velocidad / 4,5 m/s), como mucho una salpicadura por objeto cada 0,25 s de sim; y en `HoleOpened`, en la ranura. Consume los eventos en `stepOnce` (única lectura de `drainEvents`); el hook `events()` devuelve un registro acotado a 500 eventos.
- Decisión: todo lo cosmético usa `clientHash01` (RNG propio por índice, sin `Math.random`); la sim no cambia.
- Decisión: `?roll=<grados>` (solo DEV o VITE_TEST) pasa `rollRad` a `spawnShip` para la captura de escora.
- Decisión: `HOLE_LOOK.areaM2` copia las áreas de §2.4 (0,12 / 0,30 / 0,65 m²) para dibujar el radio. Es un duplicado de diseño; pasarlo a `tuning.ts` queda pendiente (fuera de la lista de archivos de M6.6).
- Medido, capturas `captures/M6`: draw calls 44 (hole-outside), 36 (hole-inside), 58 (flood-40), 36 (patched); límite 250. renderMs ≤ 3 ms (swiftshader). Escora real de flood-40: 8,3–8,5° (el roll inicial de 10° se corrige con la estabilidad de la sim).
- Limitación: las salpicaduras al chocar tienen código y compilan, pero no tienen captura ni prueba visual.
- Limitación: la bodega solo recibe luz por la escotilla; el agua se distingue por el shader, no por la iluminación.
- Pendiente: `npm run e2e` de verificación. La única ejecución de esta tanda falló por mi error: un `npm run build` sin `VITE_TEST=1` sobrescribió `dist/`, que el e2e reutiliza. Se rehízo `dist/` con `VITE_TEST=1`; falta una ejecución limpia.

## M6.7 (HUD mínimo de estado) y arreglo de entrada del cliente
- RESUELTO (pendiente de cliente de M6.3 y M6.4): `localInput.ts` manda ahora G (soltar), Q (lanzar) y 1–5 (ranura, pulso por pulsación). E va como nivel: `interact` mientras la tecla está pulsada. La sim ya detecta el flanco (`useHeld`, `interactHeld`) y el nivel (`repair.ts`), así que `PlayerInputFrame` no cambia. Una pulsación que se suelta antes del tick llega como un tick (pendiente), igual que antes.
- Decisión: G, Q y E son de nivel además de pulso (el flanco lo hace la sim). Un pulso de 1–5 se entrega una vez y no se repite mientras la tecla siga pulsada.
- Tests: `tests/unit/localInput.test.ts` (G, Q, 1–5, E sostenida, pulso corto, y que andar no se altera). Defecto plantado: quitar el mapeo de G en `localInput.ts` → fallan 2 de 18. Revertido, fichero idéntico al original.
- Decisión: la lógica del HUD está en `src/client/ui/hud.ts` y es pura salvo las clases DOM (`PlayerHud`, `EndScreen`). Umbrales de agua de `TUNING.flood` (1500/3600/4800, hundimiento 6000). Tiempo del aviso: 2 s de tiempo de sim (`LEAK_WARNING_S`), no de reloj de pared, para que sea reproducible.
- Decisión: la flecha usa la distancia horizontal al agujero abierto más cercano y el rumbo relativo a la mirada. Convención: derecha = `rightVector` de la cámara (−cos yaw, sin yaw); un test cruza ambas funciones.
- Decisión: el panel de estado va abajo a la derecha. Arriba a la izquierda se solapaba con el depurador (`debugHud.ts`, visible en DEV y en pruebas).
- Decisión: la pantalla de fin se oculta con cámara fijada o de inspección (capturas), igual que el resto del HUD. El motivo de derrota viene del evento `Defeat`; sin evento, se deduce del casco con la prioridad de las reglas (estructura antes que hundimiento).
- Decisión: R reinicia solo con la partida terminada. Con la partida en curso R sigue izando la vela (M3.5), así que no hay conflicto. Al reiniciar se crea una `Simulation` nueva con la misma semilla (decisión: lo más simple; el mundo y sus vistas no cambian). `restartGame` reutiliza las vistas: `HoleView` oculta los agujeros que ya no existen, y no se crea ninguna vista nueva.
- Decisión: gancho de prueba `placeShip(x, z, yaw, speed)` en `testHooks.ts`, que llama a `Simulation.placeShipForTest` (ya existía en la sim, no estaba expuesto).
- HALLAZGO (diseño, no tocado): el primer contacto de un choque recto cae en la punta de proa, z ≈ 5,6 m (ranuras 7 y 19 en semilla 7, y también con desplazamientos laterales de −5,5 a +6,5 m). Esa ranura no es alcanzable para parchear: desde la bodega, el ojo queda a 2,09 m del agujero y el alcance es 1,6 m (§2.4, `aimedHole`). Desde cubierta tampoco (el ojo está a 3,5 m verticales). Un agujero de proa solo se puede achicar por agua, no parchear. Lo reporto para decidir si el barco necesita otra forma o si el parche se permite desde fuera. No se ha cambiado la sim.
- Decisión (e2e): el parche usa `openHoles` sobre la ranura 2 (x −0,33, z −2,4, bajo flotación), alcanzable desde la bodega con el jugador en x = ±1,0 (medido: `aimedHole` acierta). Se documenta como desvío del guion del plan (que pedía parchear el agujero del choque).
- Pendiente (sim, fuera de mi alcance): R crea una `Simulation` nueva, pero `Simulation` no tiene `dispose()`, así que el mundo Rapier anterior (`PhysicsWorld`, `DeckWorld`) no se libera. Es una fuga de memoria WASM por cada reinicio. Hace falta un `Simulation.dispose()` en `src/sim` (no lo añado porque la tarea prohíbe tocar la sim).
- Medido: `tests/e2e/core-loop.spec.ts` 3/3 (tiempos de un run aislado: 18,0 s, 9,5 s, 11,3 s). Chocar a 4 m/s: `ShipCollided` vn 4,02 y `HoleOpened` ranura 19 (mediano, bajo flotación) en el tick 15; el aviso aparece; el agua sube de >0 a más (lectura del HUD). Parche: 160 ticks con E mantenida cierran la ranura 2 y bajan las tablas de 6 a 4 (texto del HUD `Tablas: 4 · Brea: 0`). Victoria a 40 m de la bocana: fase `won`, pantalla "VICTORIA". Derrota: `setFloodL(6000)`, `playing` a los 5 s de sim y `lost` a los 6 s; R → tick 0, fase `playing`, agua 0, pantalla oculta.
- Capturas (`captures/M6/`): `hud-leak.png` (aviso de vía de agua en cubierta, tick ~20: se lee el texto "¡VÍA DE AGUA!" en el centro superior); `hud-hold.png` (en la bodega, flecha "Agujero a 0,7 m" debajo del centro); `hud-won.png` y `hud-lost.png` (pantallas de fin). Vistas con el panel de depuración de fondo, en swiftshader.
- Limitación: `scripts/capture.ts` no se ha ampliado con la escena M6 'hud'; las capturas salen del e2e.
- Limitación: el panel de estado usa el texto "mano vacía" y "Tablas/Brea" del jugador local; la sim no tiene HUD para los otros jugadores (solo hay uno en M6).

## M6.8 — Bot marinero (`sailor`)

Estado: **criterio NO cumplido del todo**. Tras los ajustes autorizados por el coordinador (paso 1 a 3a, ver tabla), 30 semillas: 27/30 victorias (90,0 %, cumple justo), media 19,77 min (criterio 13–18: NO), máximo 40,00 min, 3 partidas > 26 min (criterio ninguna: NO). Verificado: typecheck, purity, build; `npm test` 350/350 (37 ficheros). Ajustes aplicados abajo; la primera medición (22/30) queda como referencia.

Cambios en el casco (M2, deliberados, aprobados en la orden de trabajo):
- `plankBoxX` 0,9 → 1,2: abre un corredor de 0,8 m entre el banco y la caja de tablas (antes, 0,5 m: no cabía una cápsula de 0,6 m).
- `holeBelowZFromM` / `holeBelowZToM` ±5,6 → ±4,0: las ranuras bajo la flotación quedan dentro de la bodega (|z| ≤ 4,0). Z antes: -5,6, -4,0, -2,4, -0,8, 0,8, 2,4, 4,0, 5,6. Z ahora: -4,0, -2,86, -1,71, -0,57, 0,57, 1,71, 2,86, 4,0.
- Medido con el grafo de pies transitables (KCC real): antes, 8 de 24 ranuras sin punto de reparación (0, 6, 7, 11, 12, 18, 19, 23), alcance transitable en z ∈ [-4,2; 2,0]. Después, 24/24 ranuras reparables (distancia menos radio 0,12–0,95 m), alcance en z ∈ [-4,2; 4,2].
- Prueba: `tests/unit/hullReach.test.ts` (12 pruebas). Con `plankBoxX` de nuevo a 0,9, las 12 fallan; restaurado a 1,2.
- Efecto colateral 1 (M6.4, `tests/unit/repair.test.ts`): la ranura elegida por `holeSpot()` pasó a ser la z = -1,71, bajo la rampa de la escalera (|x| < 0,4, z ∈ [-3,31; -0,69]). Los pies quedaban dentro de la rampa, el KCC los expulsaba a x = 0,72 y el agujero no se cerraba. Se cambió solo el helper de la prueba para elegir ranuras con z ≥ 0 (fuera de la rampa). Criterios y tiempos sin tocar; 4/4 pasan.
- Efecto colateral 2 (M6.7, `tests/unit/hud.test.ts`, NO modificado, es del otro agente): la prueba "elige el más cercano en horizontal" usa las ranuras 0 y 3 con "4,8 m de separación en z". Con el casco nuevo están a 3,43 m (-4,0 y -0,57), así que el más cercano es la 0 y falla (`expected +0 to be 3`). Hace falta decisión: o el dueño de M6.7 deriva la prueba de las posiciones reales de las ranuras, o se revierte el rango de ranuras (entonces las ranuras de los extremos no son reparables).

`dispose()` (Simulation): libera PhysicsWorld y DeckWorld; idempotente; después de liberar, cualquier método lanza `Simulation.<método>: la simulación ya fue liberada con dispose()`. Prueba: `tests/unit/simulationDispose.test.ts` (20 ciclos crear/paso/liberar, doble liberación, uso tras liberar, nueva simulación tras liberar otra).

Decisiones del bot:
- Entrada por el sistema real: `PlayerInputFrame` por tick. E (flanco) toma el timón; W alterna izado (25 % por flanco); `steer` por `moveX`. No modifica estado.
- Bordos: ±55° cada 300 m de odómetro cuando el puerto está a menos de 50° del viento; `keepOffWind` impide rumbos a menos de 50° del viento. Recuperación de barco clavado (velocidad < 0,3 m/s con vela izada 8 s: arriar y liberar 5 s).
- Achique con prioridad: `needBail` si el agua supera `bailStartL` (1500 L) aunque haya reparación pendiente, y siempre sobre `bailCriticalL` (3000 L). Corrige el bloqueo de achique que mantenía el agua subiendo.
- Escalera: planificador BFS sobre rejilla de 0,1 m (sin cortar esquinas, aproximación lateral a la rampa), waypoints del eje (`axisReachM` 0,1 m), y objetivo de reparación fijo (`repairHoleId`) para evitar el ciclo en el tope (semilla 12 ya gana a ~20 min).
- Navegación VMG (maximizar velocidad hacia el puerto con histéresis): probada y **revertida** por peor: 18/30 (60 %) con histéresis 0,2 m/s; 16/30 (53 %) con ángulo mínimo de 55°. Frente a 23/30 de los bordos literales en la misma semilla. Desviación del spec: ninguna en el código final.

Diagnóstico por semilla (run 8, código final):
- 22 victorias, 8 derrotas. Derrotas por límite de 40 min en `playing` con agujeros ≤ 2 y agua controlada: 4, 6, 11, 14, 21, 27, 28.
- Semilla 17: hundida (6 agujeros, 6030 L, 31,9 min).
- Semilla 21 (pedida explícitamente): 0 agujeros relevantes, timón al 100 %, velas bien. El bot no falla en la bodega; las bordadas de ±55° cada 300 m llevan el barco hasta x ≈ 1000 m antes de llegar al puerto (-254, 2100); distancia final 557 m.
- Semilla 27: encallada contra una isla hacia (246, -1331) con viento de 9 m/s desde 122°; en cara al viento a ~0,15 m/s el timón no gira el casco y el arriado de vela no la libera. Pendiente de solución de bot (no de tuning).
- Semilla 4 (373 m), 6 (365 m), 11 (1882 m), 14 (timeout), 28 (319 m): en su mayoría navegación (bordos) más que reparación.

Tiempos por partida (run 8): 12,7 s de reloj por partida; 380 s para 30 semillas.

Ajustes de tuning aplicados (aprobados por el coordinador; polar y física sin tocar). Medido con `npm run sim -- --seeds 1-30 --bot sailor` tras cada paso:

| Paso | Cambio | Victorias | Media (min) | Máx (min) | > 26 min |
|---|---|---|---|---|---|
| Ref. | código previo (rumbo provisional π/2) | 22/30 (73,3 %) | 25,09 | 40,00 | 10 |
| 1 | `courseToPortRad` derivado del mundo (`courseToPortRad(spec)`, sin constante) | 24/30 (80,0 %) | 23,82 | 40,00 | 8 |
| 2a | `portNoGoDeg` 40→65, `portNoGoTurnDeg` 60→70 | 26/30 (86,7 %) | 21,20 | 40,00 | 6 |
| 2b | además `walkAmplitudeDeg` 25→15 (REVERTIDO) | 23/30 (76,7 %) | 23,33 | 40,00 | 8 |
| 3a | `avoidDeviationDeg` 25→45 (FINAL) | 27/30 (90,0 %) | 19,78 | 40,00 | 3 |
| 3b | `tackTriggerDeg` 50→45 (REVERTIDO, sin efecto) | 27/30 | 19,77 | 40,00 | 3 |
| 3c | `tackAngleDeg` 55→65 (REVERTIDO, sin efecto) | 27/30 | 19,77 | 40,00 | 3 |

- Paso 1 (bug real): el rumbo al puerto era la constante π/2 para todas las semillas; el viento y el calendario de tormentas se derivaban de ella en `simulation.ts` y `shipSystem.ts`. Ahora `courseToPortRad(spec)` (`src/sim/world/worldGen.ts`) da `atan2(port.z - start.z, port.x - start.x)` y se pasa a ambos. Prueba: `tests/unit/weatherCourse.test.ts` (11 pruebas con `weather.test.ts`).
- Paso 2: la ceñida que alargaba las partidas venía de viento a 15–40° del rumbo al puerto. Con 65/70 el viento queda al menos a 40° tras la deriva. `weather.test.ts` no fijaba valores (usa `TUNING`); solo se corrigió el título de una prueba que decía "40°".
- Paso 3 (bot): semilla 11 medida con trayectoria: navegaba en bordada hacia el norte a 2,6–3 m/s, la isla de (424, 399) r=166 quedaba en su camino, el bot solo corregía 23° (81° → 104°) y el casco tocaba la costa a 900 s. La recuperación de barco clavado (velocidad < 0,3 m/s) se dispara, pero sin velocidad el timón no gira el casco. Conclusión: fallo de evitación del bot; la sim no lo causa, pero impide salir. La semilla 27, clavada en la ronda anterior, gana tras el paso 2a; no se ha analizado por qué.
- Causas de la media: la distancia salida→puerto es 4200–4240 m en todas las semillas; la velocidad media de las victorias es 4,08 m/s (media 17 min a esa velocidad). La media de 19,8 min viene de semillas a 5–6 kn. El criterio 13–18 min exige más velocidad media, que depende del polar (no tocado) y de la navegación.

Pérdidas restantes (run del paso 3a): semillas 9 (40 min, 2 agujeros, 136 L) y 11 (40 min, 1 agujero; no verificado tras el paso 3a si sigue clavada en la isla), 17 hundida (5 agujeros, 6030 L, 25,6 min). Pendiente: mirar la 9 y la 17 con trayectoria; el presupuesto de barridos (6) se agotó.

Tuning NO aplicado (para decidir): ninguno más. Candidatos si se quiere bajar la media: `tackSpacingM` (300) y velocidad de bordo, o la prueba de avoidance con `lookAheadM` (120). Polar y física de la sim: no se proponen sin preguntar.

## M7.1–M7.4: botín, cofres, consumibles y objetos en el mar

**M7.1 (tablas y botín).** `src/sim/items/itemDefs.ts` (definiciones de §2.7 y §2.8) y `src/sim/items/lootTables.ts` (tablas). Decisiones:
- Pesos de §2.8 en `lootTables.ts`. Los instrumentos se reparten uniformemente entre sus seis miembros, y las armas "raras" también (no hay pesos por miembro en el plan).
- `plankStack` (4 tablas, de M6) se mantiene junto a `planks2`/`planks3` de §2.8.
- Las mejoras ya obtenidas (`owned`) se excluyen de la tirada; el cofre grande da exactamente una mejora no repetida.
- Prueba de frecuencias: los pesos de §2.8 están copiados a mano en `tests/unit/loot.test.ts` (`SPEC_LOOSE_WEIGHTS`), no leídos de la tabla, para que la prueba no sea circular. Defecto plantado (planks2 30→40): falla (0,0625 frente a 0,01).
- Medido: 100 000 tiradas, desviación absoluta máxima 0,101 puntos; cofre pequeño con mejora 0,3473 sobre 20 000 (objetivo 0,35).

**M7.2 (botín en isla).** `src/sim/world/worldGen.ts`: `lootPoint` coloca botín sobre el heightfield con suelo ≥ 0,6 m y pendiente < 20° (ε = 1 m, misma fórmula que la vista). Los cofres además van altos (≥ 0,6 de la altura máxima) o detrás de la escala de salida (≥ 10 m), y ≥ 2 m entre sí. Reintentos sobre 200 semillas: {1:173, 2:22, 3:4, 4:1}, sin fallos (igual que antes de M7). `buildIslandField` acepta `Pick<IslandSpec,…>` y se exporta `slopeDegAt` (`src/sim/world/islands.ts`). Auditoría: `scripts/scene-audit.ts` añade la columna `botin` (base a ±0,1 m, suelo > 0,3 m, pendiente < 20°, cofres ≥ 2 m). Defecto plantado `loot-float` (+0,5 m): 20/20 semillas con defecto, salida 1. Medido sin defectos: 34–37 objetos y 8 cofres por semilla; suelo mínimo 1,16 m; pendiente máxima 17,76°; error de base 0,00 m.

**M7.3 (cofres y consumibles).** `src/sim/items/chests.ts` (mantener E 1,0 s = 60 ticks; el progreso va en `p.useWork`, separado del de reparación porque `stepRepair` borra `p.work` fuera de cubierta). `src/sim/items/consumables.ts`: banana +25 con tope 100, ron +40 con temporizador de "borrachera" de 10 s, kit de carpintero +25 de estructura en el banco (4 s, tope `TUNING.hull.structureMax`). La salud del jugador es 100 (`TUNING.player.healthMax`). Entrada `consume` en `PlayerInputFrame`; el clic derecho llega por `pointerLock.ts` → `localInput.ts` → `main.ts` (antes no había cableado de botones). Contenido del cofre tirado al abrir con el stream `loot`. Defectos plantados: curación sin tope → 2 pruebas fallan; abrir a 0,5 s → 2 fallan; objetos enterrados (centro − h/2) → 1 falla.
- Prueba cambiada: "un cofre abierto no se vuelve a abrir" comprobaba que el número de objetos no cambiaba. Con M7.4, E sobre un objeto suelto lo recoge y el número baja legítimamente. La prueba ahora comprueba que no aparece ningún objeto con id nuevo (mayor que los anteriores), que es lo que mide el reabrir. Mismo defecto plantado (reabrir): falla.

**M7.4 (objetos en el mar y transferencia al barco).** `src/sim/items/pickups.ts` (`stepSeaHand`, `stepWorldObjects`, `transferObjectsToDeck`), `src/sim/player/boarding.ts` (`isOverDeckVolume`: |y − cubierta| ≤ 0,5 m, |z| ≤ eslora/2, |x| ≤ manga de la línea de flotación). Cableado en `simulation.ts`.
- Flotación de 1 punto: muelle hacia la superficie con K = 60 s⁻², amortiguamiento C = 10 s⁻¹ (semi-implícito). Deriva = viento · 0,3 m/s (`TUNING.loot.driftMs`).
- Los objetos lanzados o caídos del barco al agua pasan a 'float'. Los que caen en el volumen de cubierta pasan a `items` con coordenadas locales y se mueven con el barco.
- Decisiones: un cubo lleno que se suelta o lanza en el mar pierde su agua. No hay colisión de objetos con el casco: un objeto lanzado desde el agua atraviesa la pared y entra por el volumen de cubierta.
- Desviación: en `PLAN.md` la prueba de "coger tabla" usa una tabla. Las tablas de M6 son contadores (no se llevan en la mano), así que la prueba usa un remo.
- Desviación: las islas están lejos del barco (semilla 3: la más cercana, isla 5, a unos 500 m del origen). La prueba coge el remo en la playa de la isla con E (sin saltar), y luego lo coloca en el agua junto a la popa con `placePlayer`. El trayecto isla→barco no se hace.
- Medido: remo a flote y = −0,0000 m con agua a 0 m; deriva 0,3000 m/s; remo lanzado llega a cubierta en 15 ticks, local (1,347; 3,000; 0,027); el barco se desplaza 0,568 m con oleaje de 1 y viento de 12 m/s, y el remo se mueve con él.
- Defectos plantados: `driftMs` 0,3→0,6: falla la prueba de deriva (la prueba usa `DRIFT_SPEC_MS = 0,3`, no el valor de la sim, para no ser circular). Sin transferencia al barco: falla la prueba de lanzamiento.
- Nado y escala (prueba existente de M4.5): nadada 9,60 m, subida 269 ticks, salto máximo en transferencias 0,1083 m, sin cambio.

## M7.5: vistas de objetos y barra de inventario (solo cliente)

- `src/client/render/views/itemViews.ts`: un modelo procedural por cada una de las 39 definiciones de `ITEM_IDS`, fusionado en UNA malla con colores de vértice. La geometría se cachea por definición y se comparte entre objetos: un objeto = una llamada de dibujo. Cofre con tapa articulada en su borde trasero (`chestView`, 2 mallas). `aimTarget` es la pregunta de "qué cogería E" con las mismas funciones de la sim (`pickWorldItem`, `pickWorldObject`, `aimedChest`); no cambia nada de la sim.
- Resaltado: el material de la pieza apuntada pasa a uno con emisión amarilla (intensidad 1); al dejar de apuntar vuelve el material original. Se eligió brillo y no contorno: un contorno inflado (1,12 y luego 1,3) no se veía en los objetos pequeños a 6 m.
- `src/client/ui/hud.ts`: barra de 5 ranuras abajo al centro (a 56 px del borde, para no tapar la línea de ayuda), con icono dibujado por canvas (forma según el tipo, tono propio por definición), nombre y cantidad. `inventoryBarView` es la parte pura.
- `__game.spawnShowcase()`, `__game.highlightShowcase(i|null)` y `__game.giveItems(ids)` (solo DEV/VITE_TEST). La estantería está a 40 m de altura sobre (300, −300): a nivel del mar una isla de la semilla aleatoria la tapaba.
- `scripts/capture.ts --milestone M7` → `captures/M7/showcase.png` (estantería con 40 piezas y la brea resaltada) y `captures/M7/inventory.png` (barra con remo, plátano, ron, tablas ×2 y brea).
- `tests/unit/itemViews.test.ts`: 9 pruebas (modelos de todas las definiciones, centrados en el origen, una malla por objeto, tapa del cofre, estantería, resaltado y restauración de material, barra con 5 ranuras y nombres).

Decisiones y desviaciones:
- El icono de cada objeto no es una imagen del objeto: es una forma por tipo con su color. Dos consumibles del mismo tipo (plátano y ron) se distinguen solo por el tono. No se han dibujado siluetas por objeto.
- El resaltado en la captura de la estantería se muestra en la brea, no en el remo, para que el brillo se vea sobre un fondo oscuro.
- Los objetos del mundo, los cofres y los de cubierta ya se dibujan (antes no se dibujaban). Es necesario para que el resaltado tenga sentido; no es un cambio de la sim.
- La semilla del mundo cambia en cada carga sin `?seed`, así que el fondo de la captura de la estantería varía (mar o isla). La estantería sí queda visible.
- Defecto plantado: quitar el modelo de `banana` → fallan 4 pruebas (modelo, centrado, estantería). Restaurado.

Medido:
- Draw calls en el e2e (M5.5): salida al puerto 102, isla a 150 m 93, vista aérea 64 (límite 250). Todas con los objetos ya dibujados.
- Gate: typecheck OK; purity OK (43 archivos); vitest 41 archivos, 391 pruebas; build OK; scene-audit 0 defectos (1,75 s); e2e 17/17 (3,4 min, una sola ejecución).
- Tras el e2e se restauraron con `git checkout` 7 archivos de `captures/M2` y `captures/M6` (cambiados por la ejecución); `captures/M7` es nuevo y se conserva.
- Sim sin cambios: `src/sim` no se ha tocado en M7.5.



## M7.6 — Bot explorador con paradas (criterio NO cumplido)

Estado: el explorador completa visitas completas (fondeo, cubierta, salto, nado, recogida, regreso y levado) en
algunas semillas, pero no de forma fiable. Ganadas 9/30; tiempo medio 36.90 min, fuera del criterio 20–28 min. No se
han relajado umbrales. El modo sailor no cambia (27/30, 19.78 min).

Implementado (código final):
- `sailorBot.ts`: modo `explorer`. Planifica 2 islas cercanas a la ruta con el viento del primer tick; fondeo en corona
  con tramo libre y barlovento filtrado (`anchorUpwindDeg`); arría la vela a `anchorSlowM` (60 m); fondea con
  `anchorSpeedMs` 3 m/s y `anchorArriveM` 25 m; fases de cubierta y de mundo (nado, recogida ≤40 m, regreso, levado).
- Código compartido, solo con efecto en cubierta cuando el tramo cruza el ramal: `crossesRamp` y `around` rodean la
  rampa por el costado; desde la rampa se sale por la cabeza de la escalera (`STAIR_TOP`). `walkTo` incluye en su clave
  si el jugador está en bodega (`inHold`) para recalcular la ruta al cambiar de nivel.
- Salto desde la regala: `jumpFromX` 1,2 m (antes 1,7 m, con el que no se llegaba a saltar).
- `tuning.ts` (bloque `sailorBot`): explorerIslands 2, lootRadiusM 40, anchorOffsetM 30, anchorClearM 20,
  anchorUpwindDeg 70, anchorArriveM 25, anchorSlowM 60, anchorSpeedMs 3, landTolM 3, lootReachM 1.2, jumpMaxS 4,
  jumpFromX 1,2.
- `scripts/sim-run.ts`: `--bot sailor|explorer`; resumen con visitas y objetos recogidos.
- `tests/unit/explorerBot.test.ts`: planificación de 2 islas en orden con fondeo fuera de cada isla; en seed 1 el bot
  completa al menos una visita, recoge al menos un objeto y vuelve a navegar.

Medido (30 semillas):
- sailor (regresión): 27/30, medio 19.78 min, mín 12.13, máx 40.00, 1 hundimiento. Tablas sobrantes mín 2, mediana 6,
  máx 6, media 5.40. Idéntico a la línea base.
- explorer: 9/30 victorias; medio 36.90 min, mín 20.50, máx 40.00; 28 partidas > 26 min; hundimientos causados por el
  bot 0. Visitas completas media 0.77 (de 2); objetos y cofres recogidos media 0.30. Tablas sobrantes mín 3, mediana 6,
  máx 8, media 5.67.
- Tabla por semilla (diagnóstico de fases, código final): 9 victorias (semillas 1, 4, 8, 11, 12, 16, 20, 26, 29).
  Causas de las 21 no ganadas:
  - `swimBack` sin llegar a la escalera de popa: 11 semillas (3, 5, 9, 10, 14, 18, 19, 21, 24, 27, 28). El nado de vuelta
    se queda pegado al casco o a la costa de la isla: el fondeo queda a ~5 m de la orilla (seed 16: isla a 1,6 m del
    nadador), y el movimiento a nado baja a ~0,1 m/s junto al casco. Probado sin efecto: otro lado del barco, rodeo a
    3–6 m y 4 m a popa, y elección del lado por holgura. Sin resolver.
  - Sin visitas completas y el barco sigue navegando hasta el final: 7 semillas (2, 6, 7, 13, 15, 25, 30), y 3 con
    una o dos visitas y el resto de partida navegando (17, 22, 23). La navegación a fondeos a barlovento sigue fallando.
- Tiempo por fase (seed 1, 29,7 min): navegación 25,8 min; cabrestante 0,1; salto ~0; nado a la isla 1,7; recogida
  0,5; nado de vuelta 1,3; levado 0,2. Las visitas en sí tardan ~2 min cada una; el tiempo lo consume la navegación, no
  la mecánica del desembarco.

Probado y descartado (medido en 30 semillas):
- Replanear el fondeo cada 10 s con el viento actual (`anchorRefreshS` 10): 4/30. Descartado y retirado.
- Subir `anchorSlowM` a 150 m: 1/30, junto con lo anterior. Se revirtió a 60 m.
- Proa al viento durante el fondeo y freno de helm hasta velocidad < 0,3 m/s antes de soltar el timón: 1/30. Descartado y retirado.
- Cambio de rodeo de popa en el nado de vuelta: sin efecto (1/30 también). Revertido a los dos waypoints originales.

Defecto plantado (bot que no recoge nada en `loot()`): `explorerBot.test.ts` falla (`expected 0 to be >= 1`); revertido
(md5 del fichero final sin marcador).

Gates (código final): typecheck OK; purity OK; vitest 42 archivos, 393 pruebas OK; build OK; scene-audit exit 0.

Pendiente: el nado de vuelta pegado a la costa o al casco (11 semillas) y la navegación a fondeos a barlovento (7
semillas sin visitas). Hasta resolverlo no se cumple el criterio 20–28 min.

## M8.1–M8.3 Combate cuerpo a cuerpo, daño y saco de práctica (PLAN.md §2.7)

Qué hay: `src/sim/combat/weapons.ts` (datos del arma desde `itemDefs`, tiempos del swing en ticks), `melee.ts`
(máquina idle→windup→active→recover y barrido de una esfera en un arco frente a la mirada), `damage.ts` (daño,
empuje, aturdimiento con el stream 'combat' y desgaste de la guitarra), `debris.ts` (restos en un pool de 40, vida
20 s, gravedad) y `items/dummy.ts` (saco en cubierta, balanceo amortiguado, vida infinita). La sim los conecta en
`Simulation.step` (tras los jugadores) y emite `MeleeHit` por `drainEvents`. El botón izquierdo (primario) llega por
`InputFrame.primary` (cliente: `localInput.ts` lo mapea; único cambio en `src/client`).

Desviaciones respecto al plan:
- Sin consulta de forma de Rapier para el golpe: el saco y los objetos sueltos no son cuerpos de Rapier (el saco vive
  en el marco de cubierta, fuera del mundo físico), así que el barrido es geométrico (esfera a lo largo del arco).
- No se emiten `EnemyHit`/`PlayerHit`: aún no hay enemigos ni jugadores golpeables (M9). Se emite `MeleeHit`.
- Los objetos sueltos del mar no tienen vida: reciben el empuje (`pushMs`) y pasan a `air`; no se rompen ni dan
  daño (`damage` 0 en el evento).
- El ancla (`carrySpeedFactor`, −25 % de velocidad) no está implementada.
- No hay barriles en el mundo; no se prueba el golpe contra ellos.
- Restos en el mar caen hasta y=0 (no hasta la superficie del agua real).
- `registerWeaponHit` cuenta golpes en cualquier arma en la mano (los puños no tienen objeto); solo la guitarra se rompe.

Tests (`tests/unit/melee.test.ts`, `tests/unit/damage.test.ts`): 27 pruebas. Remo a 2.0 m acierta y sartén no (y la
sartén sí a 1.6 m); ventana activa en los ticks de `swingTiming`; un golpe por objetivo y swing; el remo hasta dos
objetivos; mantener el botón no encadena swings; aturdimiento ~0.4 en 2000 tiradas; guitarra rota al 6.º golpe; 100
golpes nunca pasan de 40 restos; expiración a 20 s; el saco vuelve y no pasa de `maxSwayM`; la sim entrega `MeleeHit`
por `InputFrame` (remo acierta al saco, sartén no).

Defectos plantados (revertidos, md5 verificado):
- Alcance de la sartén +0.5 m en `melee.ts`: fallan "el remo alcanza… y la sartén no" y "el saco a 2.0 m no recibe
  golpe" con la sartén.
- Límite de restos +20 en `debris.ts`: falla "100 golpes no dejan nunca más de 40 restos".

Hallazgo: `applyDamage` daba NaN con vida infinita (Infinity − Infinity); se corrigió acotando el daño a la vida.

Gates: typecheck OK; purity OK (48 archivos); vitest 44 archivos, 420 pruebas OK; build OK; scene-audit exit 0.
No hay commit ni push.

## M8.4 Cliente: animación del golpe, FX de impacto y sacudida

Qué hay:
- `playerHandsView.ts`: `swingBlend(timing, k)` da la posición del brazo derecho en −1 (armado) … +1 (impacto): ease-in
  en windup, ease-out rápido en active (de −1 a +1 en 7 ticks) y retorno sinusal lento en recover. Usa `swingTiming` y
  las fases de `melee.ts`. Arma en la mano derecha: caja alargada (0,6 × alcance) sin modelo propio.
- `fx/hitFx.ts`: `SwingTracker` (el swing del cliente, mismo tick de inicio y misma regla `canSwing` que la sim) y
  `HitFx`: pausa visual de 60 ms (congela la pose de las manos y las partículas; la sim no se toca), trauma +0,25 por
  golpe, 8 partículas de un pool fijo de 48 (un `THREE.Points`, un draw call) y texto "¡CLONK!" en el 20 % de los golpes
  (hash del `seq` del evento, sin azar). Fallo: traspié de 0,35 s con la cámara inclinada 4°.
- `camera.ts`: `TraumaShake` (trauma² por oscilación del reloj de render, decae 1,5/s) y `CameraRig.applyFirstPerson`
  acepta ángulos extra (sacudida y traspié).
- `main.ts`: los efectos se disparan en `stepOnce`, en el mismo paso que `drainEvents` (`hitFx.onStep` con los eventos
  de ese paso). La pausa visual y los tiempos de render no tocan la sim.
- `views/dummyView.ts`: poste y saco en la posición de `dummyCenter` (la sim ya tenía el saco; faltaba verlo).
- Sim: solo `canSwing` exportada de `melee.ts` (sin cambio de comportamiento).
- Tuning: bloque `combat` ampliado (hitstopS, traumaPerHit, traumaDecayPerS, fxParticlesPerHit, fxPoolSize,
  fxParticleLifeS, comicChance, comicTextS, missStumbleS, missTiltDeg).
- Hooks (DEV/VITE_TEST): `primary(on)` pulsa el botón primario como clic izquierdo; `fx()` da contadores y registro
  `{kind, tick, seq, comic}` de los efectos disparados.

Desviaciones:
- El fallo no sale de la sim (no hay evento de fin de swing): el cliente lo deduce con `SwingTracker`, que replica
  `canSwing` y `swingTiming`. Si la sim rechazara un swing que el cliente acepta, el fallo no sería fiel; en este código
  ambas reglas son la misma función.
- `MeleeHit` no lleva id de jugador: con un solo jugador local, todo golpe se atribuye al swing local.
- Sin modelo de arma ni de saco: caja para el arma, poste y cilindro para el saco.
- Pruebas: el clic izquierdo real no llega en headless (no hay bloqueo de puntero); el e2e usa el hook `primary()`.
- La pausa visual congela la pose y las partículas, no el decaimiento de la sacudida (que va con el reloj de render).

Test: `tests/e2e/combat.spec.ts` (un paso cada vez: por paso, golpes de `events()` = efectos de `fx()`, y el tick del
efecto es el tick de sim del paso). `tests/unit/hitFx.test.ts` (9 pruebas: animación, seguimiento, texto cómico,
trauma, traspié).

Defecto plantado: el FX de golpe retrasado un paso de sim (en `main.ts`, cola de eventos). `combat.spec.ts` falla: en el
paso del golpe hay 1 golpe y 0 efectos (`expected 1, received 0` en la comparación por paso). Revertido (md5 del
`main.ts` original verificado).

Captura: `npm run capture -- --milestone M8` → `captures/M8/swing-windup.png` (brazo armado, remo atrás),
`swing-impact.png` (impacto: el remo llega adelante y el saco se ve a 2,0 m) y `swing-recover.png`. Draw calls de la
vista de primera persona: 37. No hay captura de vista aérea del golpe.

Gates: typecheck OK; purity OK (48 archivos); vitest 45 archivos, 429 pruebas OK; build OK; scene-audit exit 0 (0
defectos); e2e completo 18/18 (secuencial). Después `git checkout captures/M2 captures/M6`. No hay commit ni push.

## M9.1–M9.4 Enemigos de isla: navegación, serpiente, esqueleto, spawner y salud (solo sim)

Qué hay:
- `enemies/islandNav.ts`: rejilla por isla (celda 2 m; transitable si pendiente < 35°, altura > −0,8 m y dentro del
  disco). A* con 8 vecinos sin cortar esquinas. `NavBudget` = 2 búsquedas por tick para todos los enemigos. `NavAgent`
  replanifica como mucho cada 0,5 s y escala los atascos: paso lateral, replanificación y teletransporte al nodo
  transitable más cercano.
- `enemies/enemyCommon.ts`: `Enemy` (estados hidden/idle/aggro/attack/windup/stunned/dead), `hitEnemy` (daño con
  `applyDamage` de M8), `moveToward`/`displace` (movimiento solo a celdas transitables de su isla).
- `enemies/snake.ts` y `enemies/skeleton.ts`: §2.6. `enemies/spawner.ts`: enemigos desde `WorldSpec.islands[].spawns`
  y `awakeEnemies` (dormidos a > 120 m; como mucho 40 activos, los más cercanos primero).
- `player/health.ts`: daño, regeneración (1 HP/s tras 8 s), K.O. (8 s), reaparición en cubierta con 50 HP.
- Sim: `state.enemies`, paso de enemigos tras el combate, golpes del jugador a enemigos (en el mar), `PlayerHit`,
  `PlayerKo`, `PlayerRespawn`, `EnemyHit`, `EnemyKilled` por `drainEvents`. Stream nuevo `enemies` (recomposición).
  `dispose()` vacía enemigos y restos. Números en `TUNING.enemies` y `TUNING.player` (regen, K.O., reaparición).

Decisiones (no fijadas por el plan, o resueltas a favor de una cláusula):
- Aturdimiento de enemigos seguro (`stunChance` 1 para serpientes). §2.6 dice "1 golpe de sartén la aturde"; §2.7 da
  `stunChance` 0,4 para la sartén. Para enemigos se sigue §2.6. El resto de objetos conserva 0,4.
- Serpiente: pierde al jugador a 15 m (`loseM`). Esqueleto: enfriamiento de 1,2 s tras cada golpe (`cooldownS`).
- Progreso del atasco: reducción de la distancia al objetivo ≥ 0,3 m en 2 s, no desplazamiento total. Con el
  desplazamiento, el paso lateral contaba como avance y la escalada no llegaba a replanificar ni a teletransportar
  (detectado por `islandNav.test.ts`).
- Teletransporte invisible solo si ningún jugador está a menos de 30 m (`teleportUnseenM`): aproximación de "nadie mira".
- Golpe a enemigo: radio 0,4 m y centro a 0,9 m sobre el suelo. Se emite `MeleeHit` (targetKind 'enemy') y además
  `EnemyHit`. Al morir, el esqueleto suelta 12 huesos en el pool de restos; la serpiente no suelta restos.
- Recomposición del esqueleto: tirada al morir (30 %, stream 'enemies'); a los 40 s revive si el jugador está a < 25 m.
- K.O.: el objeto de la mano queda en el sitio (cubierta: en la rejilla de cubierta; mar: objeto suelto que cae).
- Con un solo jugador local, `EnemyHit` y `MeleeHit` se atribuyen al swing local. `PlayerHit` no lleva id de jugador.

Desviaciones:
- El esqueleto no es un cuerpo cinemático de Rapier con controlador de personaje: se integra en código sobre el
  heightfield. Así no hay colisión física con rocas ni con otros cuerpos, solo la rejilla de la isla.
- No hay vista de K.O. (la caída de cámara de 2 s es de M9.5/M13). El K.O. cuenta 8 s completos.
- Las rejillas se construyen al crear la sim: `Simulation.create` tarda ~183 ms en la semilla 3 (medido; no comparado con la versión anterior).

Medidas (semilla 3 y tests):
- Caminos desde cada spawn al desembarco: 20 semillas, todas las islas, sin fallos.
- Persecución de 5 min con jugador scripted (4,2 m/s), esqueleto 3,4 m/s: racha máxima de atasco ≤ 4 s (semillas 1–3,
  islas 0 y 2). Esta prueba no ejercita la recuperación: no hay atasco que recuperar. La recuperación se prueba con una
  pared sin ruta (`islandNav.test.ts`): 3 escalones y teletransporte en 25 s.
- Serpiente: aggro a 6 m; 1 m → mordisco cada 1,4 s (±1 tick); lanzamiento de 2 m; sartén aturde 1,5 s (20/20);
  no sale de la isla.
- Esqueleto: quieto a 1 m → aviso de 36 ticks (0,6 s) y 12 de daño por golpe; alejándose a 4,2 m/s → 0 golpes; 4
  golpes de remo (14) → 45 → 31 → 17 → 3 → 0; recomposición a 40 s con el jugador a 5 m, no con el jugador a 30 m.
- Spawner: un enemigo por spawn del mundo; con el jugador a > 120 m todos duermen; 60 enemigos con el jugador cerca
  despiertan 40. Coste de decidir quién duerme con 40 dormidos: menos de 0,1 ms por tick (medido en la prueba).
- Sim: jugador en el mundo junto a una serpiente real recibe ≥ 3 `PlayerHit` en 12 s. K.O. y reaparición en cubierta.

Defectos plantados (revertidos, md5 verificado):
- Mordisco de la serpiente con cadencia doble (`snake.ts`, `biteIntervalS * 0.5`): falla "a 1 m muerde 8 cada 1,4 s".
- Recuperación de atascos desactivada (`islandNav.ts`): falla "sin ruta y con una pared… escala". Con la métrica de
  distancia al objetivo, esta prueba es la que detecta el defecto.

Gates: typecheck OK; purity OK (54 archivos); vitest 49 archivos, 457 pruebas OK; build OK; scene-audit exit 0 (0
defectos). No se extendió scene-audit a enemigos. No se ejecutó e2e (no se tocó cliente). No hay commit ni push.


## M9.5 — Vistas de enemigos, daño y restos (cliente)

Archivos: `src/client/render/views/enemyViews.ts` (nuevo), `src/client/ui/hud.ts` (clase `DamageHud`), `src/client/main.ts`,
`src/client/testHooks.ts`, `scripts/capture.ts` (`captureEnemyScenes`, `--milestone M9`), `tests/e2e/enemies.spec.ts`.
Cambio fuera del cliente, necesario para el hook de prueba: `Simulation.spawnEnemyNearPlayer` en `src/sim/simulation.ts`.

- Esqueleto: cráneo (esfera) unido a la columna, costillas (toros) y huesos (cilindros) con `InstancedMesh` compartidos.
  Pose por fase en `skeletonPose` (función pura): zancada por distancia recorrida, brazo levantado en el aviso
  (θ = 0,3 + 2,5·progreso, llega a ~2,8 rad al final), traqueteo 0,05·sin(60t), golpe, quieto, muerto (oculto).
- Serpiente: `TubeGeometry` de 12 segmentos con ondulación; el salto estira el cuerpo y levanta la cabeza. Una malla
  por serpiente despierta, reconstruida cada frame.
- Tope: `SKELETON_CAP` y `SERPENT_CAP` = `TUNING.enemies.maxActive` (40). Ya no hay tope de 16. `EnemyViewStats.awake`
  y `skipped` cuentan los despiertos y los no dibujados; `skipped` debe ser 0 (la e2e lo comprueba).
- Restos: huesos y astillas en `InstancedMesh`, dos grupos (mar y cubierta).
- Daño: `DamageHud.flashDamage()` en el mismo paso de sim que `PlayerHit`. La viñeta decae 2,5/s por tick de sim (no por
  el reloj de render): en pausa no se mueve.
- Barra de vida: `DamageHud.setHealth` con `player.health / healthMax`.

Medidas (vista aérea ~45 m, semilla aleatoria por carga):
- 40 despiertos reales (client `awake` = 40, dibujados 20 esqueletos + 20 serpientes, omitidos 0).
- Draw calls: 53 (contador `renderer.info` de la escena principal; no cuenta el pase de manos). Triángulos: 121 904.
- Capturas de escena (con 1 enemigo cada una): 47 a 98 draw calls según la escena.

Bug de la captura `bones` (corregido, era de escena no de sim): el esqueleto de 3 m de la escena anterior seguía vivo,
golpeaba al jugador y la sim le quitaba el remo (soltar el objeto al recibir golpe). Los golpes siguientes eran a puño y
el esqueleto no moría. Ahora `bones` va primero, se da el remo antes de golpear, se detecta la muerte por `phase === 'dead'`
tick a tick, y cada enemigo se mata después de su captura (`swingUntilDead`). La sim verificada: el esqueleto muere con 5
golpes de remo (45 a 0) y deja 23 a 25 restos.

Capturas (`captures/M9/`), leídas y descritas:
- `skeleton-windup.png`: cuerpo entero a ~3,5 m, sin cortar. Brazo izquierdo levantado con claridad, derecho menos. Se
  lee como esqueleto; las costillas siguen siendo aros finos y el color es gris claro sobre hierba (contraste moderado).
- `snake-lunge-before.png`: serpiente antes del salto, vista desde el suelo. Sin contraste fuerte con el fondo.
- `snake-lunge.png`: serpiente en pleno salto, cuerpo curvado y cabeza alzada sobre el cielo. Se ve el salto.
- `bones.png`: encuadre a 2,6 m, 20 ticks después de la muerte. Se ven dos cráneos (esferas), costillas (medias arcadas)
  y huesos largos sobre la hierba. Se reconocen piezas, no un esqueleto entero: el cráneo se lee como bola y la costilla
  como aleta. Parcial.

Tests:
- `tests/e2e/enemies.spec.ts`: enemigo creado tiene vista; en el paso del primer golpe, viñeta > 0, contador de golpes
  igual a `hudState` y ningún enemigo despierto sin dibujar. Pasa en aislado y en la suite completa (19/19).
- Defecto plantado 1 (vista de serpiente desactivada con `e.id < 0`): falla en `serpents > before`. Restaurado, md5 OK.
- Defecto plantado 2 (viñeta retrasada un paso, `pendingFlashDefect`): falla en `vignette > 0` (recibido 0). Restaurado, md5 OK.
- Gates: tsc OK; purity OK (54 archivos); vitest 49 archivos / 457 tests OK; build OK; scene-audit exit 0; e2e completo
  19/19 OK. Después `git checkout captures/M2 captures/M6`. No hay commit ni push.

Restos (cambio visual, sin tocar sim ni tuning): los huesos de `spawnBones` se dibujan en tres mallas por tipo y lado
(cráneo esfera r 0,25; costilla media arcada r 0,2; hueso largo 0,5 m), 2 a 2,5 veces el tamaño anterior. El tipo sale de
`id % 3` (determinista, solo visual). Astillas sin cambios.

No hecho: `snake-lunge-before.png` tiene poco contraste; el cráneo y la costilla no son todavía reconocibles como esqueleto
completo; scene-audit no se extendió a enemigos.

## M9.6 — Explorador con remo (bot), sin cumplir criterio

Estado: NO cumple. Sailor idéntico (27/30, 19,78 min). Explorer: 14/30 victorias (46,7 %), tiempo medio 33,88 min,
K.O.s medios 0,00, golpes recibidos medios 0,20 (antes: 9/30, 36,90 min).

Cambios:
- `src/sim/player/swim.ts`: `SWIM_FLOOR_CLEARANCE_M` y `swimVelocity(..., floorY)`: la altura de nado no hunde los pies
  bajo un lomo de arena (el objetivo vertical es max(altura de nado, lecho + 0,05 m)). Antes el jugador quedaba
  empotrado en el talud y el controlador anulaba el avance. Defecto plantado (lecho -Infinity): falla
  `tests/unit/swimShoal.test.ts` (semilla 3, avance de 240 ticks). Restaurado con md5.
- `src/sim/player/swim.ts`: `SHORE_WALK_REACH_M` e `isOnFloor`. El modo `world` solo daba control horizontal al nadar
  (pies bajo agua menos 0,3 m). Con el lecho de la playa por encima de esa línea el jugador caía sin control y no podía
  andar por la arena seca. `playerSystem.ts` (`stepSea`) aplica el control también cuando los pies descansan sobre el
  lecho de una isla. Causa de la regresión de `explorerBot`: sin esta regla, el arreglo anterior dejaba al bot quieto
  en la playa. Prueba: `tests/unit/shoreWalk.test.ts` (camina 180 ticks hacia fuera sobre arena seca, >1,5 m).
  Defecto plantado (`isOnFloor` falso): falla. Restaurado.
- `src/sim/simulation.ts`: el contexto de mar incluye `floorY`, el lecho más alto de las islas cercanas (r + 8 m).
- `src/sim/bots/sailorBot.ts` (`fight()`): cura con plátano/ron si la vida baja de 40; ataca con el remo o los puños
  (un golpe cada 60 ticks, solo alineado); se acerca si el enemigo está a más de `CLOSE_IN_M` = 1 m (el alcance de los
  puños no llega a 2 m: `reachM` 1,2 menos el radio del barrido); retrocede mirando al esqueleto si está en aviso a menos
  de 3 m. `phaseName()` para diagnóstico.
- `scripts/sim-run.ts`: por partida, K.O.s (`kos`), golpes recibidos (`hits`) y fase final del bot (`botPhase`).
- `tests/unit/explorerCombat.test.ts`: un enemigo a 1,5 m recibe golpes del explorador (pasa). Defecto plantado
  (`f.primary = false`): falla. Restaurado.
- `tests/unit/explorerBot.test.ts`: pasa de nuevo (desembarca, recoge y vuelve). No se ha tocado la prueba.

Medidas (30 semillas, `npm run sim -- --seeds 1-30`):
- Explorer baseline (antes de M9.6): 9/30, 36,90 min.
- Explorer con todos los cambios: 14/30 (46,7 %), tiempo medio 33,88 min (mín 19,43, máx 40,00), K.O.s medios 0,00,
  golpes recibidos medios 0,20, visitas completas medias 1,30, objetos y cofres medios 0,47.
  Criterio: victorias ≥ 75 % (no), K.O.s 0,3–1,5 (no), tiempo 21–29 min (no).
- Sailor: 27/30 (90 %), 19,78 min (idéntico, hundimientos 1).

Diagnóstico (antes de los cambios de suelo y playa):
- `sail` (semillas 2, 6, 13): el barco no fondea. No investigado: es el fallo (b) de M7.6 (fondeo a barlovento). Sigue abierto.
- `swimBack` / `swimIsland` (semillas 3, 5, 9): el nadador se atascaba. Era el fallo (a) de M7.6, causado por el
  empotramiento en el lecho (`swimVelocity`) y la falta de control en la playa (`isOnFloor`), ya corregidos.
- Caso no resuelto: en (-91, -971) el jugador sigue parado con moveZ=1 (velocidad 0, pies a -1,55). Tras los arreglos
  no se ha vuelto a medir en ese punto. Posible empotramiento que necesita corrección de penetración en el controlador
  (`src/sim/player/character.ts`).

Intentos descartados (revertidos): esquivo de tierra al nadar (sondeo de 1,5–6 m, umbrales -1,0 y -1,9 m) y rodeo de 90°
tras 120 ticks sin avanzar. Ninguno liberó el atasco; el empeoramiento de la victoria venía del esquivo.

Prueba de retirada ante el aviso del esqueleto: la preparación de tests no la cubre (el jugador no se desplazaba en la
preparación de la playa). Con el control de playa ya debería poder probarse; queda sin escribir.

No hecho: (1) fallo (b) de fondeo; (2) comprobar el punto (-91, -971) con el controlador; (3) prueba de retirada;
(4) ajuste de números §2.6 (no se tocó tuning). Criterio sin cumplir: victorias ≥ 75 %, K.O.s 0,3–1,5, tiempo 21–29 min.

### M9.6 — ronda 2 (penetración, fondeo, medición final)

- Penetración (-91, -971), semilla 3: causa real. Con los pies bajo el lecho (-1,55 frente a -0,40) la cápsula queda
  dentro del terreno, el controlador no devuelve movimiento y la velocidad se anula. Arreglo en
  `src/sim/player/playerSystem.ts` (`stepSea`): depenetración explícita, los pies suben a lecho + 0,05 m antes de mover.
  El avance se conserva (2,40 m/s y sube por la playa). Prueba: `tests/unit/swimShoal.test.ts`, caso (-91, -971).
  Defecto plantado (sin depenetración): falla con 0 m de avance. Restaurado.
- Fondeo a barlovento (semillas 2, 6, 13). Diagnóstico:
  - Semilla 6: el barco llega a ~40 m del fondeo con la vela arriada. `nearAnchor` arría la vela a menos de 60 m y no
    la izaba después, así que se quedaba parado. Histéresis (arriar solo si va rápido, izar si va lento) lo desbloquea
    (visita 1 completada), pero en las 30 semillas no cambió el resultado global (14/30), así que se revirtió.
  - Semillas 2 y 13: el viento rota durante la partida (de 5° a 343°, de 349° a 202°) y el barco acaba proa al viento
    (en irons, velocidad ~0,02 m/s) a 116–132 m del fondeo. Es navegación con viento variable: los bordos de ±55° no
    lo corrigen. No resuelto.
  - Fondear a sotavento (primera pasada en `anchorFor`, dentro de 90° del rumbo del viento): empeoró a 8/30 (los barcos
    no llegaban a la primera isla). Revertido.
- Medidas finales (código actual, 30 semillas):
  - explorer: 14/30 (46,7 %), tiempo medio 33,86 min, K.O.s medios 0,00, golpes recibidos medios 0,20. Criterio NO cumplido.
  - sailor: 27/30 (90 %), 19,78 min. Sin cambios.
  - Tabla por semilla (no ganadas, fase final): 2 sail (visitas 0), 3 sail (1), 4 sail (2), 5 sail (1), 6 sail (0), 7 sail (0),
    9 sail (1), 13 sail (0), 14 sail (1), 15 sail (0), 18 sail (1), 19 sail (1), 23 sail (2), 25 sail (0), 28 swimBack (1),
    30 sail (0). En casi todas el bot se queda en `sail`: no llega a la primera isla o no fondea.
- Gates: tsc OK, purity OK, vitest 462/462, build OK, scene-audit exit 0. No se tocó cliente: no se ha vuelto a correr
  e2e en esta ronda.
- No hecho: fondeo a barlovento con bordos reales (la navegación con viento variable), elección de otra isla, prueba de
  retirada del esqueleto, ajuste de números §2.6 (no hay causa demostrada).

## M10.1–M10.3 — Director, tiburones y kraken (sim)

Estado: implementado en sim y verde en tests; no hay captura (M10.4) ni balance (M10.5). Sin commit.

Archivos nuevos: `src/sim/director/director.ts`, `src/sim/director/seaThreats.ts`, `src/sim/enemies/shark.ts`,
`src/sim/enemies/kraken.ts`, `tests/unit/{director,shark,kraken,seaThreats}.test.ts`. Cambios: `src/sim/simulation.ts`
(director, amenazas, tormenta en viento y olas, `setTime`), `src/sim/world/weather.ts` (`stormAvoid`), `src/sim/ship/shipSystem.ts`
(viento de tormenta, segundo parámetro de Weather), `src/sim/core/events.ts` y `state.ts` (eventos y campos nuevos),
`src/shared/tuning.ts` (bloques `director`, `shark`, `kraken`), `src/client/testHooks.ts` + `main.ts` (`setTime`).

Decisiones (no estaban fijadas en el plan):
- La tirada del kraken (stream `director`) se hace al crear la partida, no a t = 720 s, para que el calendario de tormentas
  pueda evitar la ventana ±60 s. La aparición sigue a 720 s; el aviso dura 20 s; el kraken llega a 740 s.
- Tormentas que tocan la ventana [660, 780] se desplazan a 781 s (misma duración). Es el único cambio al calendario de M3.1,
  y solo con kraken.
- Tormenta activa: el viento es al menos `windSpeed` de la tormenta y las olas se multiplican por `waveScale` (2,8).
  Antes solo afectaba a la inundación. Con `setWeather(0, …)` las olas siguen a cero.
- Tiburón: ronda a 12 m a 3 m/s; embestida a 6 m/s; pausa de 3 s entre embestidas de un mismo ataque (`regroupS`, nuevo en
  tuning); se va 90 s tras la última; huye 60 s tras 10 de daño; muerde 18 cada 2 s a nadadores a 2 m. Stream `shark`
  para el agujero y los ángulos de aparición (no es `director`).
- Kraken: los tentáculos salen en z = −3, −1, 1, 3 y lados alternados; al alzarse, el centro de la hitbox sube `liftM`/2 (0,7 m); golpe = agujero grande bajo flotación (la ranura libre más cercana) y −10 de estructura. Enfriamiento inicial
  aleatorio para que no golpeen a la vez. Retirada: 2 tentáculos a 0 HP o 80 s desde su llegada.
- Golpes a tentáculos desde cubierta (su hitbox es local al barco, igual que el objetivo de cubierta). Golpes a tiburones
  solo desde el agua (centro en mundo).

Números (medidos con los scripts de la sesión y con los tests):
- Kraken: 49,7 % sobre 1000 semillas (criterio 50 ±3 %). Tormentas que solapan la ventana: 0 en 497 semillas con kraken.
- Kraken ignorado 80 s, 30 semillas: 10–12 golpes, media 11,03 (criterio 10–14).
- Aviso: todos los golpes van precedidos de un aviso de 1,2 s en el mismo tentáculo (test sobre 30 semillas).
- Máximo 2 tentáculos alzados a la vez; hitbox siempre fuera de la cubierta (test).
- Tiburón: 34,35 % de agujeros en 2000 embestidas (criterio 35 ±3 %). Máx. 3 embestidas por ataque (test). Nunca a < 150 m
  del borde de una isla (test con 40 barcos cerca de isla; se rechaza el movimiento que entraría).
- Tick de sim con kraken y 3 tiburones activos: 0,176 ms medio (3600 ticks).
- Sailor (30 semillas, con amenazas y tormenta activas): 13/30 (43,3 %), tiempo medio 15,85 min. Antes 27/30 (19,78 min).
  Las derrotas por casco caen en 13,3–13,6 min: 14 de las 16 semillas con kraken de 1–30 terminan así (el sailor no se
  defiende del kraken; es el "ignorado → derrota casi segura" del plan). Tres hundimientos en semillas sin kraken (8, 17,
  30): no investigados; probablemente la tormenta (viento y olas ×2,8). Por verificar en M10.5.
- Explorer no se ha vuelto a medir con amenazas activas.

Defectos plantados (revertidos, md5 y tests verdes tras restaurar):
1. Probabilidad del kraken 30 % en vez de 50 %: fallan 2 pruebas de director (50 % y ventana de tormenta).
2. Aviso del tentáculo 0,5 s en vez de 1,2 s: fallan 2 pruebas de kraken (aviso y regla del explorador).

Tests del criterio que no cubren lo que dice el plan:
- "Un bot que golpea al tentáculo con remo recibe ≤ 6 golpes": la prueba usa un golpeador scripted (remo de 14 cada 1 s
  sobre el tentáculo alzado más cercano). Ningún bot real pelea contra el kraken todavía.
- "Tiburón huye con ≥ 10": probado en el módulo (damageShark). No hay prueba de integración con un golpe melee real a un
  tiburón desde el agua.

No hecho: M10.4 (vistas, capturas `captures/M10/`), M10.5 (balance del explorador con todo activado), lluvia y rayos,
"golpes de mar" más allá de la ola ×2,8, y la lógica de pelea del bot contra el kraken.

## M10.4 · Vistas (cliente)

Hecho (sin commit):
- `src/client/render/views/enemyViews.ts`: `ThreatViews` (tiburones en pool de 3: aleta de ExtrudeGeometry y sombra;
  el cuerpo aparece al saltar si carga a menos de 10 m; tentáculos con `TubeGeometry` recalculada por frame desde
  `tentaclePoints(t, renderTimeS)`, función pura; ventosas por `InstancedMesh` 4×8; ojo que asoma a 20 m; burbujas
  por `InstancedMesh` durante los 20 s del aviso). `hash01` determinista para todo lo aleatorio del cliente.
- `src/client/render/fx/rain.ts`: 600 trazos en pool, posiciones por hash, `setDrawRange` según intensidad.
- `src/client/render/fx/lightning.ts`: destellos en instantes fijos del reloj de la sim (cada 4 s dentro de la
  tormenta, desplazados por hash), luz puntual de 0,25 s. `flashIntensity` es pura.
- `src/client/render/oceanShader.ts` / `ocean.ts`: uniform `uDread` (oscurecimiento 0,6). `main.ts` lo calcula en
  `dreadAt` (rampa de 20 s antes de la llegada; 0,6 con el kraken en el agua).
- `main.ts`: el oleaje del océano y el de la función de altura ya usan el factor de tormenta (`seaWaveScale`, misma
  cuenta que `Simulation.seaEnv`). Antes solo se usaba `st.waveScale`, así que la tormenta no se veía en el mar.
- `simulation.ts`: `stormAt(timeS)` de solo lectura para el cliente.
- `testHooks.ts`: `threatStats()` (solo DEV/VITE_TEST).
- `scripts/capture.ts`: `--milestone M10` → `captureThreatScenes`.
- `tests/e2e/threats.spec.ts` (2 pruebas, semilla 1).

Capturas (`captures/M10/`), revisadas a mano:
- `shark-fin.png`: aleta y sombra sobre el agua, legible.
- `kraken-warning.png`: aérea; burbujas visibles como puntos pequeños alrededor del barco. Sin tentáculos. El
  oscurecimiento del agua no se aprecia a simple vista: no lo confirmo.
- `kraken-rise.png`: tentáculo púrpura alzado en arco contra el casco, legible tras engrosarlo a radio 0,16 m.
- `kraken-slam.png`: tentáculo aplastado junto a la línea de flotación, con ventosas visibles; se distingue del alzado.
- `storm.png`: lluvia y olas altas, legibles. El destello (intensidad 3,3 en el hook) no se aprecia claramente en la
  imagen: no lo confirmo visualmente.

Draw calls medidas: 78–109 en las capturas (tope 250; el script falla por encima).

Pruebas: tsc, purity (58 archivos), vitest 56/485, build, scene-audit exit 0, e2e completo 21/21 una vez.
Defecto plantado: tentáculos nunca dibujados → falla la prueba del kraken ("dibujados antes del primer golpe"). Revertido.

No verificado / no hecho:
- El ojo del kraken no sale en ninguna captura (ángulo fijo a 20 m fuera de encuadre); `eyeVisible` solo se comprueba
  en el hook.
- Salto del tiburón al embestir: no hay captura (`sharkJumps` = 0 en las capturas, que son de círculo).
- El oscurecimiento del agua no está verificado visualmente.
- Sin cambios en `hud.ts`. Sin pruebas unitarias nuevas para `tentaclePoints` ni `flashIntensity`.
- M10.5 (balance) no empezado.

### M10.4 · Corrección tras revisión del coordinador

Cambios: sombra oscura del kraken bajo el agua (disco de 9 m que se acerca de 36 a 14 m durante el aviso), burbujas
de 120 instancias con radio de hasta ~0,6 m repartidas sobre la sombra, uDread con factor 0,55 (antes 0,6), ojo de
radio 2,2 m asomando a 20 m (EYE_DIST_M, EYE_ANGLE_RAD exportados), tentáculo de radio 0,16 m con ventosas de 0,12 m.
Rayo: destello normalizado 0..1 (sim), luz puntual de 900 cd y velo blanco en DOM con opacidad hasta 0,55 (solo cliente).
Capturas: el hook renderPose() da la pose del casco que se dibuja; las cámaras de cubierta van a popa y a un costado
(el centro del barco está dentro del rollo de vela y el palo).

Capturas actuales (`captures/M10/`):
- shark-fin.png: aleta y sombra sobre el agua. Legible.
- shark-lunge.png: tiburón con el cuerpo fuera del agua junto al casco durante la embestida. Legible, pero el salto es parcial.
- storm.png: lluvia y oleaje altos. El destello se ve como velo blanco-azulado en la imagen, no como rayo. Hook flash 0,88.
- kraken-warning.png (desde cubierta): disco oscuro bajo el agua con burbujas grandes encima. Legible como peligro.
- kraken-eye.png (desde cubierta): ojo blanco con pupila a 20 m. Legible.
- kraken-rise.png (desde cubierta): tentáculo morado alzado sobre la borda, pero parcialmente tapado por la borda y pequeño. Legible solo en parte.
- kraken-slam.png (desde el mar, lateral, no desde cubierta): rollo morado con ventosas blancas en la línea de flotación contra el casco. Legible pero pequeño. Desde cubierta no se veía: el golpe queda bajo la borda.

Pruebas: tsc, purity, vitest 56/485, build, scene-audit exit 0, e2e 21/21 (una vez). Draw calls 90-113 (tope 250).
No verificado: oscurecimiento del agua sin disco (solo se aprecia con la sombra); el destello no tiene una captura con
rayo visible.

## M10.5 · Balance completo (medición y ajuste)

Medición con todo activado (semillas 1-60, `npm run sim`). Causa atribuida = fuente del daño dominante en los últimos
3 min (`TentacleStrike` = kraken, `SharkRam` = tiburón, `HoleOpened` = mar).

Línea base (antes de la defensa del bot):
- explorer: 8/60 victorias (13,3 %); kraken apareció en 30; derrotas por kraken 17; medio 22,37 min.
- sailor: 13/30 en semillas 1-30 (M10.3); derrotas por kraken 14 de 16 con kraken presente.

Defensa del bot contra el kraken (`src/sim/bots/sailorBot.ts`, `defendTentacle`): en cubierta, al tentáculo golpeable
(warn|retract) del mismo costado; el bot va a la borda (`tentacleStandInM` 0,2 m por dentro) y golpea con el alcance.
Errores encontrados y corregidos al medir: (1) el bot oscilaba entre dos tentáculos (objetivo fijo por id y costado);
(2) `swingCd` solo bajaba en `fight()`; (3) `dist2` del bot es distancia euclídea, no al cuadrado (`tentacleReachM` 0,8 m);
(4) el bot golpea con puños (no lleva remo en el harness): 40 PV del tentáculo son ~10 golpes de puño, así que el
efecto es limitado. Con remo serían ~3.

Resultados finales (60 semillas, defensa corregida, tuning del director sin cambios):
| bot | victorias | causa de derrota (kraken / tiburón / mar) | kraken presente → derrotas por kraken | tiempo medio |
|---|---|---|---|---|
| explorer | 8/60 (13,3 %) | 16 / 3 / 20 (+13 por tiempo) | 30 presentes, 16 perdidas por kraken (53 %) | 22,35 min |
| sailor | 31/60 (51,7 %) | 6 / 3 / 20 | 28 presentes, 6 de 26 derrotas (23 %) | 15,99 min |

Llegada a la isla (explorer, medición final): 43 de 60 partidas con al menos una visita completa (72 %). El sailor no
visita islas (0).

Criterios (PLAN.md M10.5):
- victoria del bot 55–80 %: explorer 13,3 % (no), sailor 51,7 % (no, cerca).
- ≥ 40 % de las derrotas con kraken presente atribuibles al kraken: explorer 53 % (sí), sailor 23 % (no).
- tiempo medio 21–29 min: explorer 22,35 min (sí), sailor 15,99 min (no).

Hundimientos del sailor sin kraken (semillas 8, 17, 30): la causa es daño de tiburón (SharkRam: 39, 9 y 36 eventos de
daño por tiburón en los últimos 3 min y 12, 8 y 22 agujeros de mar en total). No hay tormenta atribuida: la tormenta
sube el oleaje pero el daño que hunde es de tiburón.

Ajuste de tuning: una iteración. Intervalo de tiburones 70–120 s → 100–160 s: sailor 31/60 (igual), daño de tiburón
691 → 530, sin mejora de victorias. Revertido (los valores vuelven a 70/120). No hubo más iteraciones: la causa
dominante de derrota ya no es el kraken ni el tiburón sino el mar (agujeros y agua en la bodega), y ese número está
fuera de §2.6 y del director.

Tuning añadido (bot, no §2.6): `sailorBot.tentacleStandInM` 0,2, `tentacleReachM` 0,8, `tentacleSwingTicks` 40.

Prueba: `tests/unit/sailorKraken.test.ts` (semilla 5: el bot golpea a un tentáculo antes de 16 min). Defecto plantado
(`defendTentacle` devuelve false): falla con 0 golpes. Revertido.

No hecho / no resuelto:
- Los criterios de victoria (55–80 %) y de tiempo del sailor (21–29 min) no se cumplen. No relajados.
- El bot no lleva remo: la defensa usa puños.
- El cruce de cubierta para llegar al tentáculo de otro costado no está resuelto.
- Las derrotas por mar (agua en la bodega) son la causa principal y quedan fuera de §2.6 y del director.
- Sin commit ni push. Gates: tsc OK; purity OK; vitest 57/486 OK; build OK; scene-audit exit 0. Cliente no tocado: sin e2e.

## M11.1 · Instrumentos (sim)

Hecho: `src/sim/items/instruments.ts`, `tests/unit/instruments.test.ts` (7 pruebas).
- `NoiseEmitted {playerId, instrument, x, z, radiusM, sustained}`: se emite al empezar la nota y cada segundo tocando (clic izq.). Radio = `noiseRadiusM` de la definición; nota sostenida (3 s, `SUSTAIN_S`) ×1,5 (`SUSTAIN_RADIUS_FACTOR`).
- Suscriptores (§2.8): gaita → todos los enemigos del radio a aggro y tiburones con ataque inmediato (`startAttack`); tambor → esqueletos bailan 3 s aturdidos con 50 % (`DRUM_DANCE_CHANCE`), si no aggro; acordeón → serpientes duermen 5 s con 40 %, si no aggro; trompeta → tiburones huyen 30 s y despierta a los enemigos del radio; guitarra → aggro; ukelele → nada.
- Oyentes jugadores: `listenPlayers` no-op; `noiseStats.annoyedTeammates` siempre 0.
- Stream de azar propio: `noise` (`RngStreams`).
Aceptación (medida): gaita a 50 m de esqueleto dormido → aggro; tambor 1000 pruebas dentro de 50 % ± 5 %; trompeta 30 s de huida.

Desviaciones v1 (honestas):
- Gaita "aggro hacia la fuente": es aggro (fase), no movimiento hacia la fuente; el enemigo persigue según su IA normal.
- Tambor: tras el baile no se fuerza aggro; vuelve a la IA normal.
- Acordeón "dormir": se implementa como `stunned` con `stunLeftS` = 5 s.
- Trompeta "despierta todo en la isla": despierta los enemigos dentro del radio de 70 m, no toda la isla.
- Instrumentos en las tablas de cofre y sueltas: ya estaban en `lootTables.ts` (M7.1); no se han retocado los pesos.

Defecto plantado (revertido): `SUSTAIN_RADIUS_FACTOR = 1` → falla "nota sostenida: 3 s seguidos dan +50 % de radio".

## M11.2 · Mejoras (sim)

Hecho: `src/sim/items/upgrades.ts`, `tests/unit/upgrades.test.ts` (12 pruebas). Base en `TUNING.upgradeBase` (solo lectura).
- `shipStatsFor(installed)`: `base ⊕ upgrades[]`. `*Factor` multiplica, `thresholdAddMs` suma, el resto reemplaza. Pura; nunca muta TUNING (prueba con instantánea al cargar el módulo).
- Instalación: `stepInstall`, `UpgradeInstalled`, `INSTALL_S` = 2 s de E sostenido sobre el punto de montaje (`DECK_INTERACTABLES` `upgradeMount`, en (-1,2; -5,0) m, radio del cabrestante). La mejora se saca de la mano (`takeHand`); no se repiten (`canInstall`). La mejora de un cofre grande (`rollUpgrade`) se puede instalar y cambia las estadísticas (prueba en 20 tiradas).
- `Simulation.shipStats()`: acceso a las estadísticas.
- Números por mejora (prueba cada una): vela XL ×1,15 área; casco ×0,75 daño y +0,8 ms umbral; timón ×1,3 giro y ×0,8 radio; cabrestante 2 s; bomba 12 L/s; catalejo 1200 m; farol 40 m y tiburones ×0,7; caja 90 s y máx. 6.

Cableado a los sistemas: ver «M11.2 · cierre» más abajo (la versión inicial de esta sección no tenía cableado).

Defecto plantado (revertido): `shipStatsFor` escribe en `TUNING.upgradeBase.bailLps` → fallan "nunca muta TUNING" y "mejoras de cofre grande".

## M11.4 · Auditoría co-op (sim)

Hecho: `tests/unit/multiplayerReady.test.ts` (4 pruebas, incluida la de replay de 5 min).
- Dos jugadores con `ScriptedInput`: jugador 0 toma el timón (`station.type === 'helm'`), jugador 1 se mueve; ambos en `players` y el mismo estado.
- Eventos: `NoiseEmitted` de jugador 1 con `playerId`; cada evento < 1 KB en JSON. Comprobado: los tipos de jugador (`PlayerHit`, `PlayerKo`, `HolePatched`, `NoiseEmitted`, `UpgradeInstalled`) llevan `playerId`.
- Grep: ningún `players[0]` en `src/sim` fuera de `bots/`.
- Replay: 5 min con `SailorBot` (18000 ticks), mismas entradas y semilla → mismo hash cada 600 ticks. Estado JSON < 200 KB y round-trip sin pérdida.

Límites:
- Eventos: no todos llevan `playerId` (p. ej. `EnemyHit`, `KrakenWarning`, `TentacleStrike`, `SharkRam`): la prueba solo exige `playerId` en los tipos de jugador. Retrofit completo no hecho.
- "Uno achicando": el jugador 1 no achica (toca un instrumento); el criterio de achique no está ejercido.

Defecto plantado (revertido): `players[0]` en `src/sim/items/instruments.ts` → falla la auditoría del grep.

Gates: tsc OK; purity OK (60 archivos); vitest 60 archivos OK (509 pruebas en la corrida completa); build OK; scene-audit exit 0. Cliente no tocado: sin e2e. `git checkout captures/M2 captures/M6` no aplicable (sin e2e).

No hecho: M11.3 (cosméticos, cliente). Cableado de mejoras a la física. `playerId` en todos los eventos. Achique en la prueba co-op.


## M11.2 · cierre: mejoras conectadas a los sistemas

Cada sistema lee `shipStats` (`sim.shipStats()`, `shipStatsFor(installedUpgrades)`) en cada tick. TUNING no se muta. Las
pruebas en partida están en `tests/unit/upgradesInGame.test.ts` (12 pruebas). Las mejoras se instalan con E en el punto
de montaje, como lo haría un jugador, salvo las de la gaita y la caja (ver límites).

Cableado:
- Vela (`sail.ts`, `shipSystem.ts`): `areaFactor` multiplica el área de la vela.
- Casco (`hull.ts`, `seaThreats.ts`): `thresholdAddMs` suma a los umbrales de choque; `structureDamageFactor` multiplica el daño estructural de choques, rocas y kraken.
- Timón (`rudder.ts`): `steerRateFactor` multiplica la velocidad de la rueda; `turnRadiusFactor` divide el par (radio ∝ 1/par).
- Cabrestante (`anchor.ts`): `raiseAnchorS` es el tiempo de subida del ancla.
- Bomba (`simulation.ts`, `interaction.ts`): interactuable `bilgePump` en la bodega (x = −1,2 m, z = 2,5 m, lado contrario a la caja de tablas). Con la mejora y E junto a ella saca `bailLps` L/s. Sin mejora, base 0 (no hay bomba; el cubo sigue igual).
- Catalejo: `sim.markedIslandIndices()` devuelve las islas a `markRangeM` (400 → 1200).
- Farol: `sim.lanternRadiusM()` devuelve 40 m con tormenta. La sim no tiene ciclo día/noche: "de noche" no existe aquí.
- Farol, tiburones: `sharkAttackFactor` descarta el 30 % de los ataques del director (stream `shark`, solo consume azar con la mejora).
- Caja mágica (`pickups.ts`, `upgrades.ts`): `plankBoxStock` (null sin mejora = sin límite) repone 1 tabla cada 90 s hasta 6; E saca hasta 6 de la reserva sin perder tablas.
- Gaita: el esqueleto atraído lleva `lure` (`enemyCommon.ts`); `stepLure` (`skeleton.ts`) lo lleva hacia la fuente 20 s como máximo, y se corta si un jugador entra a 18 m. Los esqueletos con señuelo siguen activos (`spawner.ts`).

Medidas (seed 3, `tests/unit/upgradesInGame.test.ts`, todas en verde):
- Vela remendada XL: velocidad en través con viento de través de 8 m/s, media de los últimos 10 s de 40: 3,568 → 3,963 m/s, **+11,1 %** (criterio +10–17 %). Fuerza de vela +11,4 %.
- Timón de bronce: rueda 0,2 s a tope: ángulo ×1,30 (criterio ×1,30). Radio de giro: ~0,87 de la base (criterio PLAN −20 %, **no alcanzado**; la prueba exige 0,75–0,92).
- Cabrestante engrasado: subida del ancla 4 s → **2 s**.
- Bomba de achique: 600 L → −12,0 L en 1 s (**12 L/s**); sin mejora, 0.
- Casco reforzado: con un choque mediano (vn = umbral mediano + 0,9): con +0,8 m/s el agujero pasa a pequeño; daño estructural exactamente **×0,75**.
- Catalejo: islas a 420–1150 m marcadas solo con el catalejo.
- Farol de proa: 40 m con tormenta, 0 sin tormenta; tiburones: **70 %** de los ataques (1000 eventos; criterio 70 %).
- Caja mágica: **1 tabla/90 s**, tope **6**; E saca tablas de la reserva.

Gaita: el movimiento del esqueleto hacia la fuente se prueba con `stepLure` en unidad (cae más de 25 m en 10 s, a 3,4 m/s). El cableado en `stepEnemies` (`else if (!stepLure(...))`) y el filtro de activos no tienen prueba en partida completa.

Eventos con `playerId`: `MeleeHit`, `EnemyHit` y `EnemyKilled` (los golpes de jugador a enemigos, tiburones y kraken) llevan `playerId` como campo obligatorio, así que tsc impide emitirlos sin él. Ya lo llevaban `HolePatched`, `PlayerHit`, `PlayerKo`, `NoiseEmitted` y `UpgradeInstalled`. Los eventos de amenaza del mar (`KrakenWarning`, `TentacleWarn`, `TentacleStrike`, `SharkRam`...) no lo llevan, por criterio del punto 4 del coordinador. `HoleOpened` no lo lleva: el parche no abre agujeros (solo emite `HolePatched`).

Sin mejoras, la sim no cambia:
- `scripts/sim-run.ts --seeds 1-30 --bot sailor`: las 30 partidas son idénticas a HEAD en todos los campos de juego (solo cambia `wallS`, el tiempo de pared).
- Hash de estado de la sim (3 semillas, 3 min, sin entradas): idéntico a HEAD al excluir los campos nuevos (`plankBoxStock`, `plankBoxTimerS`, `enemies[].lure`), que cambian la serialización aunque no el comportamiento.

Defectos plantados (revertidos, con `grep DEFECTO` = 0):
1. `areaFactor: 1` en lugar de `mods.sailAreaFactor` → falla "vela remendada XL: velocidad en través 10–17 %".
2. Se quita `structureDamageFactor` del casco → falla "casco reforzado ... ×0,75".

Gates: tsc OK; purity OK (60 archivos); vitest 61 archivos, 521 pruebas OK; build OK; scene-audit exit 0. Cliente no tocado: sin e2e, sin `git checkout captures/M2 captures/M6`.

No hecho (límites):
- Cliente (M11.3): el catalejo no pinta marcas en la brújula, el farol no ilumina, y la bomba no tiene aviso de interacción en HUD. La sim expone `markedIslandIndices()` y `lanternRadiusM()`.
- Sin día/noche en la sim: el farol solo se activa con tormenta.
- Caja mágica: arranca vacía al instalarla (la reserva se llena en 90 s por tabla).
- Radio de giro del timón de bronce ~0,87, no 0,80.
- Gaita: el señuelo no pasa por `stepEnemies` en partida completa en las pruebas.
- Posiciones de montaje (`upgradeMount` en (−1,2; −5,0) m) y de la bomba (en la bodega, (−1,2; 2,5) m): elegidas por mí, no vienen del PLAN.
- `playerId` no se añadió a los eventos de amenaza del mar, por criterio del coordinador.

## M11.3 · Cosméticos (cliente + sim)

- Sim: `src/sim/items/cosmetics.ts` (ranuras `head`, `face`, `hands`; `stepCosmetics`). Equipar/desequipar solo dentro del
  espejo; el objeto cambia de la mano a la ranura y el anterior vuelve a la mano. `PlayerState.equipped` por jugador;
  evento `CosmeticChanged` con `playerId`. Tests: `tests/unit/cosmetics.test.ts` (8).
- Cliente: E en el espejo abre el selector (`cosmetic-selector`); 1/2/3 eligen cabeza/cara/manos; E o Esc cierran.
  `src/client/render/views/mirrorView.ts`: avatar de primitivas en su propia escena, reflejado detrás del cristal,
  renderizado a un objetivo de render con la cámara del jugador; el cristal muestra esos píxeles. `playerHandsView`:
  guantes blancos y mangas a rayas (rojo liso) en primera persona.
- Sombra del jugador: el proyecto no tiene pase de sombra de jugador. El avatar no proyecta ni recibe sombras; no se
  ha inventado una.
- Capturas (`npx tsx scripts/capture.ts --milestone M11`): `captures/M11/mirror-1..3.png` y `hands-sleeves.png`
  (draw calls 22 y 105). Medidas del espejo (`mirrorSizeM` 1,2 x 1,0 m, centro a media altura de la bodega): el borde
  superior queda a la altura de los ojos del jugador. Por eso el sombrero de pollo y el tricornio, que están por
  encima, no se ven en el espejo; el gorro de lana asoma justo en el borde. Cara (parche, barba, pañuelo) y manos sí se
  ven. Para ver los sombreros hace falta cambiar la geometría del espejo en `shared/tuning` (decisión de tuning, no
  hecha aquí).
- Errores resueltos: la raíz del avatar con `matrixAutoUpdate=false` necesita `matrix` (no solo `matrixWorld`), porque
  el render recompone la matriz de mundo desde `matrix` y la dejaba a cero.
- Pendiente de M11.2 cosido en este hito: marcas del catalejo (`compass.ts`, `markRangeM` desde `shipStats`), aviso
  de la bomba como texto en el prompt (`E: Achicar con la bomba`, solo con la mejora), luz del farol (40 m, solo en
  tormenta; el sim no tiene ciclo día/noche). Sin indicador de bomba propio ni captura de tormenta.
- Gates: tsc OK; purity OK (61 archivos); vitest 62 archivos / 529 tests OK; build OK; scene-audit OK;
  playwright 22/22 (incluye `tests/e2e/cosmetics.spec.ts`, con defecto plantado y revertido).

### M11.3 · revisión (espejo más alto, farol, catalejo)

- Espejo de la bodega (`shared/tuning`, `mirrorSizeM` 1,0 x 1,8 m, `mirrorBottomYM` 1,1; centro a 2,0 m): el borde
  superior queda en 2,9 m, bajo el techo de la bodega (3,0 m) y por encima de los ojos (~2,4 m). Así el sombrero de
  pollo y el tricornio se reflejan. `scene-audit` sigue en 0. Alcanzable con E (el punto del objeto va a la altura del centro).
- Avatar más legible: material con emisión tenue del mismo color y luces del espejo subidas.
- Capturas: `mirror-1` (sombrero de pollo), `mirror-2` (tricornio + parche), `mirror-3` (gorro de lana + barba + guantes).
- Farol: `storm-lantern-off` y `storm-lantern-on` (tormenta, mismo instante). No se aprecia un efecto claro a plena luz:
  la luz puntual del farol (40 m, 30 cd) queda por debajo del sol. La diferencia de píxeles abarca toda la imagen (oleaje
  y lluvia animados), así que no se puede atribuir al farol. Queda sin verificar visualmente.
- Catalejo: `compass-no-spyglass` (0 marcas) y `compass-spyglass` (1 marca: "isla 896 m"). Al verlo, la marca de isla se
  solapaba con la etiqueta del puerto (misma fila); se movió a su propia fila y la cinta pasó de 52 a 64 px.
- Hook de pruebas `installUpgrade(defId)` (solo pruebas): instala una mejora sin pasar por el montaje.

## M12.1–M12.2 · Motor de audio y ambiente (cliente, sin archivos)

- Motor (`src/client/audio/audioEngine.ts`): el `AudioContext` se crea en el primer `pointerdown` o `keydown` (no antes).
  Buses music/sfx/ambience/ui → máster (0,7) → limitador (compresor, umbral −1 dBFS, ratio 20; aproxima un limitador de
  cresta, no lo es). Un `AnalyserNode` por bus y en la salida. `NodeLedger` cuenta y libera cada nodo.
- Voces: `VoicePool` con tope 32; al llenarse roba la más silenciosa si la nueva suena más, si no no suena (`mix.ts`).
- Oyente: `AudioListener` en la cámara. Rompientes en un `PannerNode` HRTF en la isla más cercana.
- Ambiente: mar = ruido rosa (Paul Kellet) en paso banda 260 Hz con modulación de 0,08 Hz; rompientes = ruido grave
  en el panner, según la distancia a la orilla (`breakerGain`). Viento = ruido en paso banda (300–2000 Hz según el
  viento aparente) y silbido de jarcia por encima de 12 m/s. Crujidos = sierra FM + golpe de ruido, disparados con
  `creakIntensity` (escora y aceleración) y un generador determinista (mulberry32, semilla 1 en cliente).
- El audio solo lee estado (`controls.apparentWindSpeedMs`, `ship.quat`, `ship.linvel`, `stormAt`, `kraken`) y la
  cámara. No escribe en la sim ni usa su reloj.
- Medidas (e2e `tests/e2e/audio.spec.ts`, semillas 1 y 2): arranque tras el gesto `running`; RMS máster > 0 con el
  mar; nodos vivos y voces acotados en 60 s de sim con audio activo (lotes de 6 s); pico del máster en tormenta +
  kraken (semilla 2, t=800 s) −9,8 dBFS; RMS de ambiente en tormenta / calma = 3,96 (> 2).
- Unitarios: `tests/unit/audioMix.test.ts` (11): mapeos, tope de voces con robo, generador.
- Hook: `__game.audio()` (estado, nodos vivos, voces, storm/kraken del último frame, picos y RMS por bus) y
  `__game.audioRecord(s)` (WebM base64). Solo DEV/VITE_TEST.
- Grabación: `captures/M12/ambiente.webm` (30 s, opus estéreo, pico −8,9 dBFS según ffmpeg). La cabecera WebM no lleva
  duración (MediaRecorder no la escribe). PENDIENTE DE ESCUCHA HUMANA: no se ha evaluado si suena bien.
- Defectos plantados y revertidos: (1) fuga de nodos en `creaks.ts` (no libera): e2e de nodos falla (35 > 14).
  (2) pool sin tope en `mix.ts`: el unitario falla tras reforzar la prueba del tope (antes pasaba: no probaba la
  voz 33).
- Gates: tsc OK; purity OK (61 archivos); vitest 63 archivos / 540 tests OK; build OK; scene-audit 0; playwright 26/26.

## M12.3–M12.4 · SFX, lluvia, truenos, música e instrumentos (cliente)

- SFX (`src/client/audio/sfx.ts`): un generador por evento de `events.ts` más `AnchorDropped` y `ShipJolt` (`SFX_HANDLERS`,
  25 tipos). Variación de tono ±8 % con bolsa barajada (`ShuffleBag`, 9 pasos, determinista). Sonidos situados en
  `PannerNode` (HRTF): disparos, torretas, tentáculos, ancla. Agujeros: un bucle de chorro por agujero abierto, tamaño
  pequeño/mediano/grande = ganancia 0,08/0,16/0,25, se detiene al quedar parcheado (`reconcileHoles`).
- Sin evento en `events.ts`: cubo (campana) y cofre. No se implementan; no hay evento que los dispare.
- Síntesis común (`synth.ts`): `playShot` pasa por el `VoicePool` (tope 32), envolventes de ataque ≥ 5 ms
  (`MIN_ENVELOPE_S`). Los crujidos usan el mismo pool (`creaks.ts`).
- Instrumentos (`instruments.ts`): gaita (dron + melodía), tambor (seno con barrido + ruido), acordeón (3 sierras),
  trompeta (cuadrada), guitarra (Karplus-Strong con `DelayNode`). Se disparan desde `NoiseEmitted`. Envolventes:
  gaita 30/120 ms, tambor 5/200, acordeón 20/150, trompeta 30/100, guitarra 5/300.
- Lluvia (`weather.ts`): ruido en paso banda 3500 Hz, Q 0,4, ganancia 0,22 con tormenta (rampa τ = 1 s).
- Truenos: flashes de `render/fx/lightning.ts`; distancia = 400 + 2600·hash01(k+31) m; retardo = distancia/343 s;
  ganancia = 0,3 + 0,7·(1 − (d − 400)/2600); ruido paso bajo 120 Hz, 3,5 s. Máximo 3 por frame.
- Música (`music.ts`): secuenciador por compases, 96 bpm, Re dórico, acordes Dm–Dm–C–Am; lookahead 100 ms sobre
  `currentTime`, timer de 25 ms. Capas bajo/acordeón/percusión/kraken según `intensityOf`: 0 calma, 1 isla con
  enemigos (aproximado: `nearIsland` y orilla < 80 m), 2 tormenta, 3 kraken. El cambio se aplica en el downbeat del
  compás siguiente (`appliedAtS`). El aviso del kraken pasa la música a la capa 3 en un compás (e2e).
- Medidas (e2e `tests/e2e/sfx.spec.ts`):
  - Ceiling: semilla 2, t = 800 s, 12 agujeros, tormenta + kraken. Máster pico −5,98 dBFS (< −1).
  - Nodos (10 min de sim, 3 ventanas de 200 s, semilla 2, 12 agujeros): el residuo = nodos vivos − 4 × bucles de
    agujero se mide en REPOSO (sim pausada 13 s, para que acaben notas, truenos (hasta ~12 s) y crujidos).
    Base en reposo 34-36; ventanas 36, 44, 36; final = base ± 2. Pico transitorio en vuelo: 164 nodos. Voces ≤ 32.
  - Diagnóstico del +18 de la versión anterior: era transitorio, no fuga. Tras los 60 lotes y en reposo el residuo
    bajó 52 → 36 = base en ~4 s. El +8 de la ventana 2 cae en tormenta (intensidad de música 2, capa de tormenta con
    nodos fijos) y vuelve a la base al acabar la tormenta; no crece entre ventanas.
  - Criterios del e2e: residuo en reposo final − base con |Δ| ≤ 4; las tres ventanas de reposo no son
    monótonamente crecientes; pico transitorio − base ≤ 32·8; voces ≤ 32.
- Unitarios: `tests/unit/sfxCoverage.test.ts` (12): cada `readonly type` de `events.ts` y `anchor.ts` tiene handler;
  las claves coinciden con `SFX_EVENT_TYPES`; envolventes ≥ 5 ms; BPM, compases, capas, mapeo de intensidad,
  distancia/retardo/ganancia del trueno, rotación por cuaternión.
- Grabaciones en `captures/M12/` (30 s cada una, WebM opus, la cabecera no lleva duración): `sfx.webm`
  (semilla 2, t = 800 s, 12 agujeros; pico −2,4 dBFS según ffmpeg), `musica-calma.webm` (semilla 1, t = 100 s;
  −12,9 dBFS), `musica-kraken.webm` (semilla 1, t = 745 s; −8,1 dBFS). `ambiente.webm` se regrabó con el mismo
  script. PENDIENTE DE ESCUCHA HUMANA: no se ha evaluado si suenan bien.
- Defectos plantados y revertidos (tests comprobados en rojo):
  (1) sin handler: se renombra `ShipJolt` en `SFX_HANDLERS` → 3 tests fallan (cobertura, claves, envolventes no).
  (2) envolvente 0: `INSTRUMENT_ENV.bagpipe.attackS = 0` → falla el test de envolventes (`expected 0 ≥ 0,005`).
  (3) ganancia masiva: máster `0,7 → 20` → e2e de −1 dBFS falla (pico +4,42 dBFS).
  (4) fuga: `synth.ts` no libera los nodos de `playShot` (truenos, notas de sfx) → e2e de nodos falla
  (residuo en reposo 638 frente a ≤ 4).
- Gates: tsc OK; purity OK; vitest 64 archivos / 552 tests OK; build OK; scene-audit 0; playwright 29/29.
- NO hecho: cubo y cofre sin evento; colisión (`ShipCollided`) no se dispara en la escena ruidosa (los hooks solo
  escriben estado); parche → parada del bucle del agujero no tiene e2e; "isla con enemigos" aproximada por distancia;
  la variación ±8 % solo se prueba en unitario; sin escucha humana de las grabaciones.

## M13.1 y M13.3 · Título, pausa y ajustes (cliente)

- Modo de prueba: con `DEV` o `VITE_TEST=1` la partida arranca directa en `playing` (los e2e existentes no pasan por el
  título). `?menu=1` fuerza el título. Sin `VITE_TEST` (build de producción) siempre arranca en el título.
- Fases (`src/client/ui/pause.ts`, `nextPhase`, función pura con unitario): `menu` → `playing` con Zarpar; `playing` →
  `paused` con Esc, con la pérdida del bloqueo del puntero o con P; `paused` → `playing` con P o Seguir; Menú vuelve
  al título. La sim solo avanza en `playing`; en pausa el máster del audio baja a `TUNING.ui.pausedBusGain` (no mudo).
- Título (`src/client/ui/menu.ts`): fondo = el mundo real con la cámara orbitando el barco (`updateMenuOrbit` en
  `main.ts`, solo lee la sim y no la avanza), preset `dusk`. Botones Zarpar / Semilla / Ajustes / Cómo jugar. Flechas
  mueven el foco y Enter activa. Zarpar: `parseSeed` (vacío = aleatoria, número = ese número, texto = hash FNV-1a),
  pide el bloqueo del puntero con el gesto y crea la sim con `restartGame` (dispose de la anterior).
- Ajustes (`src/client/ui/settings.ts`): un esquema (`SETTINGS_SCHEMA`) que da rangos, valores por defecto, etiquetas
  y el panel. Persisten en `localStorage` con `sink-or-sail.settings` y versión 1; JSON roto, otra versión o
  almacenamiento que lanza → valores por defecto. Rangos y tabla de calidad en `src/shared/tuning.ts` (`ui`).
  Por defecto se mantienen sensibilidad 0,0022, FOV 75, balanceo 50 % (= rollFactor 0,5) y sacudida 100 %.
- Efectos de los ajustes: sensibilidad e invertir Y (`LocalInput.setLookOptions`), FOV (cámara), balanceo
  (`firstPersonPose`, parámetro `rollFactor`), sacudida (`TraumaShake.setStrength`), volúmenes por bus
  (`AudioEngine.setBusVolume`; si se piden antes del gesto se guardan y se aplican al crear los buses),
  calidad = pixel ratio y tamaño del mapa de sombras (aplicado en vivo).
- Bug encontrado y arreglado: con el bloqueo activo el navegador manda los clics al canvas, así que tras P (o Esc sin
  soltar el bloqueo) los botones de pausa no recibían clics. Ahora `syncPhase` suelta el bloqueo fuera de `playing`.
- Hooks nuevos: `__game.appPhase()`, `__game.pointerLockRequests()`, `__game.settings()`.
- Medidas (e2e `tests/e2e/menu.spec.ts`, 9 + 3 + 3 tests): carga en frío → Zarpar → `playing` y bloqueo pedido;
  Esc → la sim no avanza en 2 s (tick 30 → 30); P reanuda y el tick sube; Seguir reanuda; ajustes persisten tras
  recargar; JSON corrupto → valores por defecto; navegación por teclado; semilla 4242 → `seed === 4242`.
  Layout en 1280×720, 1920×1080 y 2560×1080: cajas del título y botones dentro de la ventana, sin solape, sin
  desbordar su texto; el panel de ajustes dentro de la ventana y las filas sin solapes.
- Unitarios: `tests/unit/settings.test.ts` (saneado, persistencia, calidad, esquema), `tests/unit/pauseFlow.test.ts`
  (fases y semilla), `tests/unit/lookOptions.test.ts` (sensibilidad e invertir Y).
- Capturas (1280×720, 1920×1080, 2560×1080): `captures/M13/menu-*.png`, `pausa-*.png`, `ajustes-*.png`. Escritas
  por el e2e. Vistas: el título se lee bien sobre el atardecer, el barco queda a la derecha del título; la pausa
  muestra el HUD de prueba (panel de depuración y línea de ayuda de VITE_TEST), que no es el de producción; en la
  línea de ayuda, el texto queda bajo la barra de vida (solape del HUD previo, no de M13). PENDIENTE DE REVISIÓN HUMANA.
- Defecto plantado y revertido: `simRunning` sin la comprobación de fase (la pausa no detiene la sim) → el e2e de
  pausa falla (tick 50 → 85 durante la pausa). Revertido; `main.ts` sin DEFECTO.
- Gates: tsc OK; purity OK; vitest 67 archivos / 569 tests OK; build OK; scene-audit 0.
- NO hecho (M13.1/M13.3):
  - "Cómo jugar" es un texto provisional ("Próximamente"); la pantalla de controles es M13.4.
  - Reasignación de teclas con intercambio: no hecha (los controles están fijos en `localInput.ts`/`bindings.ts`).
  - Subtítulos de sonidos importantes: no hay toggle ni subtítulos (no se añadió el ajuste para que no haga nada).
  - Calidad: densidad del océano y vegetación no son ajustables (la malla del océano y las palmeras se crean una vez
    al arrancar); solo se aplican pixel ratio y sombras.
  - Alta usa min(dpr, 1,5) según el plan; antes era min(dpr, 2). En pantallas de alta densidad se ve algo menos nítido.
  - Esc con el bloqueo activo lo consume el navegador: la pausa se activa al soltar el bloqueo (verificado en
    headless con el Esc del test, que llega a la página sin bloqueo).
  - Sin revisión humana de las capturas ni de la sensación del título.

## M13.2 y M13.4 · HUD, fin de partida, resultados y cómo jugar (cliente)

- Escala del HUD: `main.ts` fija `--hz = min(vw, vh) / 720` y `index.html` aplica `zoom: var(--hz)` a los elementos
  de partida colgados de `body` (no a los `.sos-ui`). El HUD usa px internos; con el zoom escala de forma uniforme.
  No se convirtió cada px a `--u`: es una decisión de implementación (ver NO hecho).
- Línea de ayuda: se mueve a `left:12px; bottom:12px; max-width:300px` (dos líneas), sin solapar la barra de vida.
  Es solo de modo prueba/DEV (`installHud` solo si `flyAllowed`), igual que el panel de depuración; en producción
  no se crea.
- Avisos (`src/client/ui/alerts.ts`): tormenta (`sim.stormAt`) y kraken (aviso `krakenArriveS` o kraken en el agua),
  con icono SVG y texto. La vía de agua también lleva icono. `alertsOf` es puro (unitario).
- Sin HUD (tecla H, solo en `playing`): alterna `body.no-hud`, que oculta los elementos de partida; los menús
  (`.sos-ui`) siguen.
- Fin de partida (`src/client/ui/results.ts`): al cambiar `st.phase` (won/lost) se muestra la cinemática de 5 s
  (texto sobre la escena, sin fuegos artificiales ni cámara especial: versión sencilla) y luego los resultados.
  `RunStats` cuenta agujeros abiertos/parcheados y enemigos (`EnemyKilled`) a partir de los eventos; el kraken:
  no apareció (sin `KrakenWarning`/`TentacleWarn`), repelido (`KrakenRetreat`) o ganó (aparece, pierde la partida,
  sin retirada). Doblones y estructura final salen del estado.
- Rango (`rankOf`): derrota = "Comida de peces"; victoria: "Almirante" si estructura ≥ 80 y tiempo < 1500 s; si no,
  "Capitán" con estructura ≥ 40, y "Grumete". Los umbrales de Capitán y Grumete no están en el plan: decisión propia
  (constantes en `tuning.ts`, `ui`).
- Botones: "Otra vez" (semilla nueva), "Misma semilla", "Menú" (título). Con los resultados visibles, la
  entrada se bloquea salvo R, y el puntero se libera. La pérdida del bloqueo no pausa mientras se ven.
- "Cómo jugar": pantalla con los controles y los cuatro consejos del plan (el primero es el del plan). Accesible desde
  el título y desde la pausa.
- Hooks nuevos (solo pruebas): `resultsVisible()`, `forceEnd('won'|'lost')` (derrota: estructura a 0 y un tick;
  victoria: `phase = 'won'` directo en el estado), `renderMemory()` (`renderer.info.memory`).
- Medidas e2e:
  - `tests/e2e/hud.spec.ts` (4): a 1280×720, 1920×1080 y 2560×1080, los textos del HUD están en la ventana, no
    cortados y no se solapan; con tormenta (semilla 1, t=500 s). Además, H oculta y muestra el HUD.
    Comprobado: con la posición antigua de la línea de ayuda el test falla ("Click: capturar ratón … solapa con 100 / 100").
  - `tests/e2e/flow.spec.ts` (4): título → jugar → derrota forzada → resultados → "Otra vez" con semilla distinta y sin
    recarga; "Misma semilla" y "Menú"; victoria forzada con "VICTORIA"; "Cómo jugar" con 4 consejos; tres reinicios
    con memoria dentro de ±5 %: geometrías 79 → 79/79/80, texturas 9 → 9, nodos de audio 36 → 38/38/36 (tolerancia 5 %
    o 10 nodos).
- Unitarios: `tests/unit/results.test.ts` (7): rango, reloj, cinemática, conteo de eventos, kraken y avisos.
- Defectos plantados y revertidos (comprobados en rojo):
  - (1) `restartGame` añade 20 geometrías sin liberar por reinicio → el test de fugas falla: geometrías 142 frente a
    base 122 (tolerancia 5 %). Revertido; `main.ts` sin DEFECTO.
  - (2) Línea de ayuda en su posición antigua → el test de solape de HUD falla. Revertido.
- Capturas en `captures/M13/`: `hud-1280x720.png`, `hud-1920x1080.png`, `hud-2560x1080.png` (con el aviso de
  tormenta), `resultados-derrota-1280x720.png`. Vistas: el aviso de tormenta se lee con icono y texto; la línea de
  ayuda ya no choca con la barra de vida; a 2560×1080 el HUD se ve más grande. PENDIENTE DE REVISIÓN HUMANA.
- NO hecho (M13.2 y M13.4):
  - Escala: el HUD escala con zoom desde `--hz`, pero los px internos no pasan a `--u`.
  - Cinemática: versión sencilla (texto de 5 s); no hay fuegos artificiales en el puerto ni cámara a la mástil.
  - Litros achicados (§2.9): no hay evento de achique en la sim; no se muestra.
  - Enemigos "noqueados": se cuentan `EnemyKilled` (abatidos), no un estado de noqueo.
  - Cómo jugar: los consejos 2-4 son propios (el plan solo da el primero); conviene revisarlos con diseño.
  - Solo se verifica el HUD en la escena con tormenta (semilla 1); no se prueba el aviso de kraken ni el de vía de agua
    en el mismo test de layout.

## M14.1 · Sonda de rendimiento

**Entorno.** Xeon 2,10 GHz, 4 CPU; Chromium 158.0.8127.88 headless; WebGL por software (ANGLE Vulkan, SwiftShader). Sin GPU real: los tiempos de render son CPU de software, no GPU; el objetivo de 60 fps en portátil sigue siendo una validación humana.

**Herramienta.** `npm run perf` (`scripts/perf-probe.ts`): construye con `VITE_TEST=1`, sirve en el 4180 (o `PERF_URL`), escribe `captures/M14/perf.json` y sale con código 1 si falla un presupuesto. Flags: `--short`, `PERF_SEED` (por defecto 1). Hooks nuevos solo en test: `perfDrain()` (muestras por tick de sim, `renderer.render` por frame, draw calls, triángulos).

**Ruta.** 60 s navegando (viento fijo 6 m/s, sin entrada); 30 s en la isla mayor de la semilla con 6 enemigos; 30 s de kraken (la sim avanza con `step()` hasta 745 s, porque `setTime` no mueve el reloj de la sim y la llegada del kraken es a 740 s); luego navegación hasta 600 s con memoria tras `gc` cada 5 s.

**Resultados finales** (semilla 1, sin defecto, `passed: true`):

| Presupuesto | Medido | Límite | Estado |
|---|---|---|---|
| sim p95 / p99 ms por tick | 0,9 / 1,2 | < 3 / < 5 | cumple |
| render CPU p95 ms por frame | 2,4 (p99 3,1; máx 350 en el primer frame) | < 6 | cumple |
| draw calls p95 | 150 | < 250 | cumple |
| triángulos máx | 111 552 | < 800 000 | cumple |
| kraken visible | 17 muestras con tentáculos, 39 con ojo | > 0 | cumple |
| memoria JS minuto 2 a 10 | 26,61 → 27,08 MB (+1,77 %) | ±10 % | cumple |

Por tramo, sim p95 es 0,6–0,9 ms y render p95 es 2,0–2,5 ms. Sin errores de página.

**Medición de memoria.** El avance del kraken consume unos 36 s de reloj de pared, así que la ventana de minuto 2 es [120, 150] s (la primera corrida, con [115, 125], quedó vacía y dio `null`).

**Defecto plantado.** Busy-wait de 4 ms en `Simulation.step` (`src/sim/simulation.ts`): sim p95 4,8 ms y p99 5,9 ms, la sonda sale con código 1. Revertido; sin diferencias con HEAD.

**Gates.** tsc limpio; purity OK (61 archivos); vitest 576 pasan; build OK (sin cadena `__game` en el bundle); scene-audit exit 0.

**E2E completo (una vez):** 43 pasan, 6 fallan. Los fallos no vienen de los cambios de M14.1 (solo añaden muestras y un hook de drenaje):
- `core-loop.spec.ts` (victoria y derrota): buscan `end-screen`, que M13.4 sustituyó por la pantalla de resultados (`EndScreen` sin uso).
- `menu.spec.ts` (teclado en el título y panel de ajustes en 3 resoluciones): `locator('.sos-panel')` resuelve a 2 elementos (ajustes y Cómo jugar comparten clase). Código de M13.

No está confirmado en HEAD sin cambios; el diagnóstico sale de los selectores y el código.

**Pendiente / no hecho:** perfil por sistema (sim, océano, vegetación, enemigos, audio) sin cronómetros; ninguna optimización (M14.2); verificación en GPU real; la sonda mide solo el lado del cliente con tiempo de pared; `captures/M13/*.png` quedan modificados por las pruebas e2e (no restaurados, no son de M14).

**Arreglo de e2e (M14.1).** Los 6 fallos de la corrida anterior eran selectores de M13: `core-loop` buscaba `end-screen` (retirado en M13.4) y `menu` tenía dos `.sos-panel`. Ahora `core-loop` usa la pantalla de resultados (testid `results`, encabezado VICTORIA/DERROTA, botón "Otra vez"), sin cambiar lo que comprueba; `menu` usa el testid nuevo `settings-panel`. Defecto plantado (título de derrota incorrecto): el test de derrota falla; revertido. e2e completo: 49 passed, E2E_EXIT=0.
