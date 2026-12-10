# PLAN — "¿Llegamos Ya, Capitán?" (juego de barco en primera persona)

> Documento de arquitectura y ejecución. Lo ejecuta un agente **Haiku** tarea a tarea; un agente **Sonnet** revisa cada hito.
> Este documento NO contiene el código del juego. Todo número de diseño está fijado aquí; si un número cambia, se cambia en `src/shared/tuning.ts` y en este documento a la vez (ver §5.3).

---

## 0. Resumen del diseño (cerrado)

- Primera persona, 1 jugador (v1), partidas de 20–30 min, sin guardado, cada partida desde cero, tono cómico-caótico.
- Meta: llegar al **puerto final** con el barco entero. Derrota: barco **hundido** (inundación) o **destruido** (estructura a 0).
- Mundo marino generado por **semilla**, islas opcionales con botín y enemigos, puerto final lejano.
- Velero mediano caminable (cubierta + bodega). Timón, vela con viento variable, ancla que frena en seco.
- Caos: choques abren **agujeros** visibles; el agua sube en la bodega; parchear con **tablas**, achicar con **cubo**. Tormentas.
- Enemigos: esqueletos y serpientes (islas), tiburones (mar), kraken (50 % a los 12:00).
- Combate cuerpo a cuerpo torpe con armas improvisadas, físico y cómico.
- Objetos: reparación, mejoras, instrumentos ruidosos, cosméticos. Todo sobre **estado + eventos deterministas** y una **capa de jugador abstracta** (co-op futuro, sin red en v1).
- Visual realista estilizado, 100 % procedural. Audio 100 % WebAudio generado.
- Vite + TypeScript + three.js (WebGLRenderer) + Rapier (`@dimforge/rapier3d-compat`). PC teclado+ratón, 60 fps en portátil normal.

Skills de referencia (en `/home/user/.agents/skills/`): `opengame-world-physics`, `opengame-maps`, `opengame-enemies`, `opengame-game-feel`, `opengame-audio`, `opengame-lighting`, `opengame-look`, `opengame-performance`, `opengame-stability`, `opengame-verification`, `opengame-depth`, `opengame-front-end`, `opengame-quality-bar`, `opengame-scene-audit`, `opengame-capture`. Cada hito indica qué skill debe leer Sonnet (y Haiku, solo la sección indicada) antes de revisar.

---

## 1. Arquitectura

### 1.1 Decisión principal: simulación separada del cliente

La simulación (`src/sim/`) es **pura, determinista y ejecutable en Node sin DOM ni WebGL**. El cliente (`src/client/`) solo lee el estado, interpola y dibuja/suena. Motivos:

1. Pruebas rápidas y numéricas en Node (Vitest) y bots que juegan partidas completas sin render (`npm run sim`).
2. Co-op futuro: la simulación ya es "el servidor/autoridad"; el cliente ya es "una vista".
3. Captura/tests repetibles (skill `opengame-capture`: el host avanza un único reloj).

Regla dura: **nada en `src/sim/` ni `src/shared/` importa** de `src/client/`, `three/examples`, ni usa `window`, `document`, `performance.now`, `Date`, `Math.random`, `requestAnimationFrame`, `AudioContext`. Se permite importar clases matemáticas de `three` (`Vector3`, `Quaternion`, `Matrix4`, `Euler`) y `@dimforge/rapier3d-compat`. Lo comprueba `scripts/check-sim-purity.mjs` (M0).

### 1.2 Estructura de carpetas

```
ship-game/
  PLAN.md
  package.json  tsconfig.json  vite.config.ts  vitest.config.ts  playwright.config.ts  index.html
  scripts/
    check-sim-purity.mjs     # grep de imports/globales prohibidos en src/sim y src/shared
    check-all.sh             # typecheck + purity + unit + build + e2e (el "gate" de cada tarea)
    sim-run.ts               # partida headless en Node con un bot; imprime JSON de métricas
    capture.ts               # capturas deterministas (seed, tick, cámara) con Playwright
    perf-probe.ts            # mide tiempos de sim y de frame en Chromium
    soak.ts                  # partida larga automatizada buscando errores/fugas
  src/
    shared/
      tuning.ts              # TODOS los números de diseño (§2). Único sitio.
      types.ts               # tipos compartidos (ids, vectores serializables, enums)
      waves.ts               # parámetros Gerstner + función CPU; fuente de verdad de olas
      math.ts                # clamp, lerp, damp exponencial, ángulos
    sim/
      core/
        rng.ts               # PRNG sfc32 con streams con nombre
        clock.ts             # tick, tiempo de sim (s), dt fijo
        events.ts            # bus de eventos de dominio (cola por tick)
        commands.ts          # comandos de jugador (intenciones) validados
        state.ts             # GameState serializable + hashState()
        entityIds.ts         # ids incrementales deterministas
      players/
        playerSlot.ts        # PlayerSlot {id, inputSource, entityId, cosmetics}
        inputFrame.ts        # PlayerInputFrame (estructura por tick)
      physics/
        physicsWorld.ts      # init Rapier, mundo principal ("mar")
        deckWorld.ts         # mundo Rapier en espacio local del barco (cubierta/bodega)
        buoyancy.ts          # boyancia por puntos de muestreo
        shipBody.ts          # cuerpo rígido del barco, arrastre, quilla
        character.ts         # controlador de personaje (ambos mundos)
        waterQuery.ts        # altura del agua en (x,z,t) con inversión Gerstner
      world/
        worldGen.ts          # semilla -> islas, rocas, puerto, spawns
        islands.ts           # heightfield procedural por isla
        weather.ts           # viento + tormentas (director meteorológico)
      ship/
        sail.ts  rudder.ts  anchor.ts  hull.ts (agujeros)  flooding.ts  shipSystem.ts
      player/
        playerSystem.ts  interaction.ts  inventory.ts  health.ts  swim.ts  boarding.ts
      items/
        itemDefs.ts  lootTables.ts  upgrades.ts  instruments.ts  cosmetics.ts  pickups.ts
      combat/
        weapons.ts  melee.ts  damage.ts  debris.ts
      enemies/
        enemyCommon.ts  snake.ts  skeleton.ts  shark.ts  kraken.ts  spawner.ts  islandNav.ts
      director/
        director.ts          # kraken a las 12:00, tormentas, ritmo de tiburones
        rules.ts             # victoria / derrota
      bots/
        sailorBot.ts         # bot que navega al puerto (para sim-run y pruebas de ritmo)
      simulation.ts          # clase Simulation: new(seed), step(inputs), state, drainEvents()
    client/
      main.ts                # arranque, bucle rAF, acumulador de tiempo fijo
      testHooks.ts           # window.__game (solo DEV o VITE_TEST=1)
      input/  localInput.ts  pointerLock.ts  bindings.ts
      render/
        renderer.ts  camera.ts  sky.ts  ocean.ts  oceanShader.ts  lighting.ts  post.ts
        materials.ts  proceduralTextures.ts  fog.ts
        views/ shipView.ts islandView.ts rockView.ts portView.ts playerHandsView.ts
               enemyViews.ts itemViews.ts holeView.ts floodView.ts debugView.ts
        fx/ splash.ts rain.ts lightning.ts waterJets.ts particles.ts
      audio/
        audioEngine.ts  buses.ts  ocean.ts  wind.ts  creaks.ts  music.ts  instruments.ts  sfx.ts
      ui/
        hud.ts  compass.ts  menu.ts  pause.ts  settings.ts  results.ts  styles.css
  tests/
    unit/          # Vitest, Node, sobre src/sim y src/shared
    e2e/           # Playwright + Chromium
      helpers/launch.ts  helpers/game.ts
```

### 1.3 Bucle de juego con reloj fijo

- `TICK_HZ = 60`, `DT = 1/60` s. La simulación SOLO avanza por `Simulation.step(inputs)`; cada llamada = 1 tick.
- Cliente (`client/main.ts`): acumulador clásico. `acc += min(frameDelta, 0.25)`; `while (acc >= DT && steps < 5) { sim.step(inputsDelTick); acc -= DT; steps++ }`; si se alcanzan 5 pasos, se descarta el resto del acumulador (evita espiral de la muerte). Render con `alpha = acc/DT` interpolando transformaciones previas/actuales (barco, jugador, enemigos).
- Modo test/captura: `window.__game.pause()` detiene el acumulador; `__game.step(n)` avanza n ticks exactos y luego renderiza 1 frame. Ninguna lógica de juego lee el reloj de pared.
- Orden fijo de sistemas dentro de `step` (no cambiar sin actualizar el plan):
  1. `commands` (traducir `PlayerInputFrame` → comandos validados)
  2. `weather` (viento, tormenta)
  3. `director` (kraken, ritmo de tiburones)
  4. `ship` (vela, timón, ancla → fuerzas)
  5. `physicsWorld.step` (Rapier, mundo mar) + boyancia aplicada antes del paso
  6. `hull/collisions` (leer eventos de contacto → agujeros, estructura)
  7. `flooding` (entrada/salida de agua, masa añadida)
  8. `deckWorld` sincronización + jugador (movimiento, interacción, natación)
  9. `enemies` (IA, ataques)
  10. `combat` (resolución de golpes)
  11. `items/pickups`
  12. `rules` (victoria/derrota)
  13. `events` (cerrar la cola del tick; el cliente la drena)

### 1.4 Estado, comandos y eventos

- `GameState` es un objeto plano serializable: `tick`, `timeS`, `seed`, `phase` ('playing'|'won'|'lost'), `ship` (pose, velocidad, holes[], floodL, structure, sail, rudder, anchor, upgrades[]), `players[]`, `enemies[]`, `items[]` (en el mundo), `weather`, `director`, `stats`. Los objetos de Rapier NO están en el estado; se reconstruyen (en v1 basta con que existan en paralelo, el estado guarda las poses copiadas tras cada paso).
- `hashState(state)`: FNV-1a de 32 bits sobre un recorrido ordenado del estado con números cuantizados a 1e-4. Se usa en pruebas de determinismo.
- **Comandos** (intención del jugador, origen único de cambios por jugador): `move`, `look`, `jump`, `interact(targetId)`, `useHeld` (golpear/achicar/tocar), `drop`, `throw`, `selectSlot(n)`, `toggleAnchor`, `setSail(delta)`, `steer(delta)`. Cada comando lleva `playerId`. Validación en sim (distancia ≤ `INTERACT_RANGE`, objeto existe, etc.).
- **Eventos de dominio** (salida; el cliente los usa para audio/FX/HUD; en co-op se replicarán): `ShipCollided{speed,point}`, `HoleOpened{holeId,size,slot,cause}`, `HolePatched{holeId,playerId}`, `FloodChanged{liters}`, `StructureChanged{value,cause}`, `AnchorDropped/Raised`, `SailChanged`, `ItemPickedUp`, `ItemDropped`, `UpgradeApplied`, `NoiseEmitted{pos,radius,instrument,playerId}`, `EnemySpawned`, `EnemyAggro`, `EnemyHit{dmg,weapon}`, `EnemyKilled`, `PlayerHit`, `PlayerDowned`, `PlayerRespawned`, `SharkBite`, `KrakenWarning`, `KrakenArrived`, `TentacleSlam`, `KrakenLeft`, `StormStarted/Ended`, `LightningStrike`, `CosmeticEquipped`, `Victory`, `Defeat{reason}`.
- `events.ts`: `emit(e)` añade `{tick, seq, ...e}` a la cola del tick; `drain()` devuelve y vacía. Los sistemas de sim también pueden suscribirse (p. ej. `NoiseEmitted` → IA enemiga), pero el procesamiento es síncrono y en orden de emisión.

### 1.5 Capa de jugador abstracta

- `PlayerSlot { id: PlayerId; entityId; inputSource: InputSource; cosmetics; isLocal }`.
- `interface InputSource { sample(tick): PlayerInputFrame }`. Implementaciones: `LocalKeyboardMouseInput` (cliente), `ScriptedInput` (tests: lista de frames por tick), `BotInput` (bots). Futuro: `NetworkInput` (no se implementa).
- `PlayerInputFrame` = `{ moveX, moveZ (−1..1), lookYawDelta, lookPitchDelta (rad), jump, sprint, crouch, primary, secondary, interact, drop, throw, slot (0–4 o −1), anchorToggle, sailDelta (−1/0/1), steerDelta (−1/0/1) }`. Todo booleano/número, sin objetos de DOM.
- Ninguna parte de la sim asume "el jugador" en singular: todo itera `state.players`. El cliente elige el `localPlayerId` para cámara y HUD.

### 1.6 RNG con semilla

- `sfc32` sembrado con `hash32(seed + ':' + streamName)`. Streams con nombre: `world`, `loot`, `weather`, `director`, `enemies`, `combat`, `fx` (este último solo cliente y no afecta al estado).
- Prohibido `Math.random` en `src/sim` y `src/shared` (lo vigila `check-sim-purity`).
- La semilla de la partida: número entero 1..2^31−1; menú permite escribirla; por defecto aleatoria (el cliente puede usar `Math.random` SOLO para elegir semilla).

### 1.7 Física

**Motor:** `@dimforge/rapier3d-compat` (WASM embebido en JS, sin config de Vite especial; `await RAPIER.init()` una vez). Justificación: character controller incluido, eventos de contacto, varios mundos, buen rendimiento. El determinismo en la misma máquina/navegador es suficiente para v1 (pruebas de replay); para co-op futuro se usará autoridad de host, no lockstep, así que no se necesita la variante `-deterministic`.

**Olas coherentes (visual = física):**
- `src/shared/waves.ts` define `WAVES: {dirX, dirZ, wavelength, amplitude, steepness, speed}[]` (4 olas Gerstner) y `waveScale` (multiplicador por meteorología).
- CPU: `gerstnerDisplace(x0, z0, t) → {dx, dy, dz}`; `waterHeightAt(x, z, t)`: invierte el desplazamiento horizontal con 3 iteraciones de punto fijo (`x0 = x − dx(x0,z0)`), devuelve `dy`.
- GPU: `oceanShader.ts` genera el GLSL **iterando el mismo array `WAVES`** (uniforms `uWaveA[4]`, `uWaveB[4]` empaquetados) y la misma fórmula. `uTime` = `state.timeS` (tiempo de sim, no de pared) + `alpha*DT`.
- Prueba de coherencia (M1): render de la superficie a un render target float con una variante del shader que escribe la Y del mundo; comparar con `waterHeightAt` en ≥ 64 píxeles; error máx. ≤ 0,05 m.

**Barco:** cuerpo rígido dinámico en el mundo "mar".
- Colisor: compuesto de 3 `cuboid`/`convexHull` (casco proa, centro, popa) — no trimesh dinámico.
- Masa 12 000 kg (vacío), centro de masa bajado 0,6 m bajo cubierta (estabilidad). Tensor de inercia escalado para que el balanceo natural tenga periodo ≈ 4–6 s.
- **Boyancia por puntos:** 24 puntos de muestreo (grid 3×8) en el fondo del casco, cada uno con volumen `V_i`. Fuerza vertical por punto `F = ρ·g·V_i·clamp((waterY − pY)/h_i, 0, 1)` con `ρ = 1025`, `g = 9,81`. Amortiguación vertical por punto `−c·v_y·sumergido`. Se aplican con `addForceAtPoint` antes de cada paso.
- El agua de la bodega añade masa: `masaExtra = floodL` kg (1 L = 1 kg), aplicada como fuerza descendente en el centro de la bodega (no se cambia la masa del cuerpo cada tick).
- Arrastre: local, anisótropo (quilla). `F_drag = −(k_lin·v + k_quad·v|v|)` por eje local con `k` longitudinal pequeño y lateral ×12. Arrastre angular para no girar como peonza.

**Jugador en barco móvil (decisión clave): "mundo de cubierta" local.**
- Un segundo mundo Rapier `deckWorld` contiene la geometría caminable del barco (cubierta, barandillas, escalera, bodega, mástil, timón) como colisores **estáticos en coordenadas locales del barco**, y la cápsula del jugador cuando está a bordo, movida con `KinematicCharacterController`.
- La posición del jugador a bordo se guarda en local; su pose mundial = `shipTransform · local`. Así no hay jitter por perseguir un cuerpo en movimiento y la cubierta es "suelo quieto".
- Gravedad local: `g_local = R⁻¹·(0,−9,81,0)`. La componente vertical local se aplica tal cual; la lateral se multiplica por `DECK_SLIDE_FACTOR = 0,35` y solo cuando la escora > 12° (resbalones cómicos en tormenta). Además se aplica la aceleración del barco cambiada de signo ×0,3 (empujón en choques y frenazo de ancla: el jugador sale despedido hacia proa).
- Objetos sueltos a bordo (cubos, tablas, barriles, botín) son cuerpos dinámicos en `deckWorld` con la misma gravedad local. Máx. 24.
- Cámara: hereda yaw/pitch del ratón + rotación del barco, pero el **roll del barco se aplica al 50 %** (comodidad), configurable en ajustes (0–100 %).
- Salir del barco: si la cápsula sale del volumen del barco (saltar por la borda) o se usa la escala de cuerda, el jugador se transfiere al mundo "mar"/isla (pose mundial calculada) y viceversa al tocar el volumen de abordaje (escala en popa, radio 1,5 m). Transferencia = destruir cápsula en un mundo y crearla en el otro en el mismo tick.

**Islas:** heightfield de Rapier (`ColliderDesc.heightfield`) por isla, desde el mismo array de alturas que genera la malla visual (regla "una colocación, dos capas" de `opengame-world-physics`). Rocas: `ball`/`convexHull` en el mundo mar; casco del barco colisiona con rocas e isla (eventos de contacto con `ActiveEvents.CONTACT_FORCE_EVENTS`).

**Natación:** si el jugador está fuera del barco y `pies < waterHeightAt − 0,3`, modo nadar: gravedad anulada, flotabilidad mantiene la cabeza en `waterY + 0,25`, velocidad `SWIM_SPEED`.

### 1.8 Render (cliente)

- `WebGLRenderer` (no WebGPU en v1), `ACESFilmicToneMapping`, `SRGBColorSpace`, exposición fija por meteorología (tabla), sombras `PCFSoftShadowMap` con una `DirectionalLight` cuya cámara de sombra sigue al barco (frustum 60×60 m, mapa 2048).
- Cielo: `Sky` analítico propio (shader de Preetham/Hosek simplificado escrito en el proyecto, no el de `three/examples` para no depender de su API) + `PMREMGenerator` regenerado al cambiar meteorología (máx. 1 vez cada 10 s).
- Océano: malla de rejilla radial centrada en la cámara (anillos LOD: 0–150 m denso, 150–1500 m medio, horizonte plano), desplazada en vertex shader con Gerstner; fragment: Fresnel con reflejo del cielo (envMap), color de absorción profundo/somero, espuma por pendiente (Jacobiano aproximado) y orilla (distancia a isla desde un mapa de distancia por isla), niebla exponencial que se funde con el horizonte.
- Niebla: `FogExp2` con densidad por meteorología; en tormenta + lluvia (partículas instanciadas en un cilindro alrededor de la cámara).
- Todo asset es procedural: casco por perfiles (Lathe/extrusiones), velas por `PlaneGeometry` deformado por el viento, islas por heightfield + ruido, palmeras con cilindros curvos + hojas planas, esqueletos con primitivas, serpientes con `TubeGeometry` animado, tiburón con `LatheGeometry` deformada, kraken con tentáculos `TubeGeometry` con skinning procedural simple (desplazamiento por shader), texturas por canvas (madera, tela, arena).

### 1.9 Audio (cliente)

WebAudio puro, un `AudioContext` desbloqueado en el primer clic (el de "Zarpar"). Buses: `master → [music, sfx, ambience, ui]` con compresor/limitador en master. Fuentes generadas: ruido filtrado (olas, viento, lluvia), osciladores + envolventes (crujidos, golpes, instrumentos), secuenciador simple para música (shanty en modo dórico, tempo 96). El audio reacciona SOLO a eventos de dominio y al estado (velocidad de viento, inundación).

### 1.10 Comandos npm (fijados en M0)

| Comando | Qué hace |
|---|---|
| `npm run dev` | Vite en `http://localhost:5173` |
| `npm run build` | `tsc --noEmit && vite build` |
| `npm run typecheck` | `tsc --noEmit` |
| `npm run purity` | `node scripts/check-sim-purity.mjs` |
| `npm test` | `vitest run` (unitarias, Node) |
| `npm run e2e` | `playwright test` (construye y sirve `vite preview` en 4173) |
| `npm run sim -- --seed 42 --bot sailor --minutes 35` | partida headless en Node |
| `npm run check` | `scripts/check-all.sh`: typecheck + purity + test + build + e2e |

**Chromium para Playwright:** usar el paquete `playwright` como devDependency (misma versión mayor que la global, 1.63). En `playwright.config.ts`: `launchOptions.executablePath = process.env.PW_CHROMIUM ?? (existe navegador de Playwright ? undefined : '/usr/bin/google-chrome')`, `args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', '--autoplay-policy=no-user-gesture-required']`, `headless: true`. Los tests e2e NUNCA dependen de fps reales (swiftshader es lento): avanzan la sim con `__game.step(n)`.

### 1.11 Ganchos de prueba (`window.__game`, solo con `import.meta.env.DEV || import.meta.env.VITE_TEST === '1'`)

`ready: boolean`, `seed`, `pause()`, `resume()`, `step(n)`, `state()` (copia JSON), `hash()`, `events()` (eventos desde la última lectura), `cmd(playerId, frame, ticks)` (inyecta input), `teleportShip(x,z,yawRad)`, `teleportPlayer(x,y,z)`, `setWind(dirRad, speed)`, `spawn(kind, x,y,z)`, `giveItem(itemId)`, `setTime(seconds)` (solo avanza director, no física), `camera(preset)`, `debug(flag, on)`, `perf()` (tiempos de sim/render). El build de producción sin `VITE_TEST` no contiene `__game` (prueba en M14).

---

## 2. Números de diseño (fijados; viven en `src/shared/tuning.ts`)

Unidades: metros, segundos, kilogramos, litros, radianes en código (grados aquí por legibilidad).

### 2.1 Mapa y ritmo

| Parámetro | Valor |
|---|---|
| Mundo | disco de radio 3000 m centrado en (0,0) |
| Borde | desde r = 2800 m: niebla densa + corriente que empuja hacia dentro 1,5 m/s; nunca mata |
| Salida | (0, −2100), proa hacia +Z |
| Puerto | (±U(0,600), +2100) → distancia en línea recta 4200–4240 m |
| Zona de victoria | círculo de radio 80 m alrededor de la bocana del puerto |
| Islas | 14: 6 pequeñas (r 35–60 m), 5 medianas (r 70–110 m), 3 grandes (r 120–170 m) |
| Separación islas | Poisson-disc, mínimo 380 m entre centros; ninguna a < 300 m de salida ni puerto |
| Pasillo | al menos 3 islas a ≤ 500 m de la recta salida→puerto (para que valga la pena parar) |
| Rocas | 70 grupos: 40 alrededor de islas (anillo r_isla+20..+90 m), 30 sueltos en mar abierto; 0 en un radio de 250 m de la salida |
| Arrecife del puerto | 1 banda de 6–10 rocas a 300–450 m del puerto con hueco navegable ≥ 60 m |
| Velocidad media efectiva (bordos incluidos) | 4,5 m/s → ~15,5 min de navegación pura |
| Paradas en islas esperadas | 2–3 × 3–4 min → total partida 22–28 min |

### 2.2 Viento y tormentas

| Parámetro | Valor |
|---|---|
| Dirección base | U(0,360°) por semilla; camino aleatorio ±25° cada 90 s, cambio suave (interpolado en 20 s) |
| Restricción | la dirección base nunca a < 40° del rumbo directo al puerto (evita partidas imposibles; si cae ahí, se gira 60°) |
| Fuerza normal | 4–11 m/s, media 7,5; ráfagas ±25 % con periodo 6–14 s |
| Tormentas | 1 garantizada + 50 % una segunda; inicio U(6, 22) min, sin solapar con kraken ±1 min; duración 120–180 s; aviso 30 s antes (cielo, trueno lejano) |
| En tormenta | viento 18–24 m/s, olas ×2,8, entrada de agua ×1,5, rayos cada 8–20 s (solo FX + 5 % de golpear el mástil: agujero pequeño sobre la línea de flotación + 3 estructura), "golpes de mar" en cubierta cada 15–30 s (empujón lateral 3 m/s al jugador, 60 L al agua de bodega) |
| Olas (amplitud de la mayor) | calma 0,25 m · normal 0,55 m · tormenta 1,55 m |

### 2.3 Barco

| Parámetro | Valor |
|---|---|
| Eslora / manga / calado | 14 m / 4,2 m / 1,6 m |
| Cubierta | a 1,4 m sobre la línea de flotación; bodega de 9 m × 3,4 m × 1,8 m bajo cubierta |
| Masa vacío | 12 000 kg |
| Vela | 1 vela mayor de 42 m², izado 0 %–100 % en pasos de 25 % (tecla), escota automática (orientación óptima automática; el jugador controla solo cuánto izar) |
| Modelo de empuje | fuerza = `0,5·1,225·A·izado·v_aparente²·Cdrive(ángulo)`; `Cdrive`: 0 en 0–40° (zona muerta, "proa al viento"), sube lineal a 0,9 en 70°, 1,0 en 100–130°, 0,75 en 180° (popa) |
| Polar objetivo (viento real 8 m/s, vela 100 %) | ceñida 45°: 2,8 m/s · través 90°: 4,6 · largo 135°: 5,2 · popa 180°: 4,0 |
| Velocidad máxima | 7,5 m/s (cap duro; tormenta incluida). Prueba numérica en M3 con tolerancia ±15 % |
| Timón | ±35°, velocidad de giro de rueda 60°/s; radio de giro a 4,5 m/s ≈ 35 m |
| Ancla | bajar: 1,5 s de caída; luego resorte-amortiguador a un punto con cuerda 25 m; detiene el barco de 5 m/s a < 0,3 m/s en ≤ 3,0 s; "frenazo en seco" = sacudida de cámara + jugador empujado 2 m/s a proa; subir: 4 s (2 s con mejora) manteniendo E en el cabrestante. Funciona a cualquier profundidad (licencia cómica) |
| Con > 60 % de inundación | empuje × 0,6 y timón × 0,7 |

### 2.4 Casco, agujeros, inundación (el corazón del caos)

| Parámetro | Valor |
|---|---|
| Estructura | 100 puntos. 0 → "el barco se parte en dos" → derrota |
| Ranuras de agujero | 24 predefinidas en el casco (16 bajo la línea de flotación, 8 sobre ella). Un choque elige la ranura libre más cercana al punto de contacto |
| Tamaños | pequeño 0,12 m² · mediano 0,30 m² · grande 0,65 m² |
| Entrada de agua (bajo flotación) | pequeño 5 L/s · mediano 13 L/s · grande 30 L/s (×1,5 en tormenta) |
| Entrada (sobre flotación) | 20 % de lo anterior (salpicaduras); 0 si el barco está quieto y sin tormenta |
| Capacidad de hundimiento | 6000 L. A 6000 L comienza secuencia de hundimiento de 6 s → derrota |
| Umbrales visuales/jugables | 1500 L agua a los tobillos (jugador en bodega −15 % velocidad); 3600 L (60 %) agua a la cintura (−40 %), penalización de vela; 4800 L (80 %) alarma y cubierta salpica |
| Agujeros máximos simultáneos | 24 (todas las ranuras). Si no queda ranura libre, el golpe resta el doble de estructura |
| Tiempo de supervivencia de referencia | 1 mediano: 7,7 min · 3 medianos: 2,6 min · 2 grandes: 1,7 min (sin achicar) |

**Daño por choque** (componente normal de la velocidad relativa en el contacto, `v_n`; enfriamiento 0,8 s entre eventos de daño del mismo par de colisores):

| `v_n` (m/s) | Efecto |
|---|---|
| < 1,0 | rozamiento: crujido, sin daño |
| 1,0–2,5 | 1 agujero pequeño, −2 estructura |
| 2,5–4,5 | 1 agujero mediano, −6 estructura |
| > 4,5 | 1 grande + 1 pequeño, −14 estructura |
| Mejora "Casco reforzado" | umbrales +0,8 m/s y daño estructural −25 % |

**Reparar y achicar:**

| Acción | Valor |
|---|---|
| Parchear con tablas | mantener E sobre el agujero (≤ 1,6 m). Pequeño 1 tabla 1,5 s · mediano 2 tablas 2,5 s · grande 3 tablas 4,0 s. Soltar E reinicia el progreso. Martillazos visibles/sonoros cada 0,5 s |
| Brea (consumible) | cierra un agujero pequeño en 1,0 s sin tablas, o reduce un mediano a pequeño |
| Tablas iniciales | 6 (en una caja en la bodega) |
| Cubo | capacidad 15 L, llenar 0,6 s (clic con agua ≥ 100 L en bodega), vaciar 0,5 s por un imbornal (2 en la bodega, uno a cada banda) o por la borda en cubierta (≤ 1,5 m). Achique realista ≈ 6–8 L/s |
| Si sueltas un cubo lleno en la bodega | los 15 L vuelven al agua |
| Bomba de achique (mejora) | 12 L/s mientras se mantiene E en ella (en la bodega) |
| Kit de carpintero (consumible) | +25 estructura, 4 s en el banco de la bodega (máx. 100) |

### 2.5 Jugador

| Parámetro | Valor |
|---|---|
| Vida | 100; regenera 1 HP/s tras 8 s sin daño |
| Caminar / correr / agachado | 4,2 / 6,5 / 2,0 m/s; salto 1,1 m |
| Nadar | 2,4 m/s; sin oxígeno (no se bucea en v1) |
| Altura ojos / cápsula | 1,65 m / radio 0,3 m, altura 1,8 m; escalón 0,35 m; pendiente máx. 45° |
| Muerte ("K.O.") | cámara al suelo 2 s, reaparece en cubierta a los 8 s con 50 HP; suelta lo que llevaba en la mano (queda en el sitio). No es derrota |
| Inventario | 5 ranuras (teclas 1–5) + mano; tablas, brea y doblones se apilan en contadores aparte (máx. 20 tablas) |
| Rango de interacción | 2,0 m (ray desde la cámara) |
| Distancia máxima ancla→orilla esperada | 30–80 m (nadar 15–35 s) |

### 2.6 Enemigos

| Enemigo | Números |
|---|---|
| Serpiente | HP 20 · mordisco 8 dmg, cada 1,4 s · alcance 1,2 m (lanzarse 2 m) · velocidad 3,0 m/s · detecta a 7 m (escondida en hierba hasta entonces) · no sale de la isla (para en la orilla) · 1 golpe de sartén la aturde 1,5 s |
| Esqueleto | HP 45 · golpe 12 dmg con aviso de 0,6 s (brazo levantado + traqueteo) · alcance 1,8 m · velocidad 3,4 m/s (siempre < caminar del jugador, regla de `opengame-enemies`) · aggro 18 m · pierde interés a 35 m · entra en el agua hasta 0,8 m de profundidad, no nada · al morir se desmonta en 12 huesos físicos; 30 % se recompone a los 40 s si el jugador sigue a < 25 m |
| Tiburón | HP 40 · solo en mar abierto (> 150 m de cualquier isla) y desde el min 3 · máx. 3 a la vez · intento de ataque al barco cada 70–120 s (stream `director`): se acerca, embiste: 35 % agujero pequeño bajo flotación, −2 estructura; máx. 3 embestidas y se va 90 s · a nadadores: mordisco 18 dmg cada 2 s · 2 golpes de cualquier arma desde la borda o el agua (≥ 10 dmg en total) lo ahuyentan 60 s; matarlo suelta "aleta de tiburón" (cosmético/trofeo) |
| Kraken | a t = 720 s se tira dado (stream `director`): 50 % aparece. Aviso 20 s (burbujas, música, mar oscurecido) y llega junto al barco esté donde esté el jugador. 4 tentáculos, HP 40 cada uno; atacan 2 a la vez; cada tentáculo golpea cada 10–14 s con aviso de 1,2 s (se alza sobre la borda): 1 agujero grande + −10 estructura. Se retira cuando 2 tentáculos llegan a 0 HP o tras 80 s. Si se ignora: ~12 golpes → derrota casi segura. Si se pelea: típicamente 3–5 golpes recibidos. Un tentáculo a 0 HP se retira chorreando tinta (FX) |

**Población por isla** (por tipo; colocación con `opengame-maps`: spawns en espacio abierto, nunca a < 12 m del punto de desembarco):

| Isla | Serpientes | Esqueletos | Botín |
|---|---|---|---|
| Pequeña (6) | 0–1 | 0 | 1–2 objetos sueltos |
| Mediana (5) | 2–3 | 1–2 | 3 objetos + 1 cofre pequeño |
| Grande (3) | 3 | 3–4 | 4 objetos + 1 cofre grande (garantiza 1 mejora) |
| Total aprox. | 22–26 | 14–22 | |

### 2.7 Armas (cuerpo a cuerpo torpe)

Todas son objetos del mundo que se cogen. Golpe = barrido de esfera (r 0,35 m) a lo largo de un arco frente a la cámara, activo en una ventana de 0,12 s que empieza al 45 % del swing. Retroceso físico (impulso) sobre enemigos y objetos sueltos. Golpear a un compañero (futuro) emite evento, sin daño en v1.

| Arma | Daño | Swing (s) | Alcance (m) | Empuje (m/s) | Notas |
|---|---|---|---|---|---|
| Puños | 5 | 0,45 | 1,2 | 1,5 | siempre disponible |
| Remo | 14 | 0,90 | 2,3 | 6,0 | inicial en cubierta; barre 2 objetivos |
| Sartén | 12 | 0,60 | 1,5 | 4,0 | "CLANG", aturde 1,5 s a serpientes/esqueletos con 40 % |
| Guitarra | 18 | 1,10 | 1,8 | 5,0 | se rompe tras 6 golpes → "mástil de guitarra" (8 dmg, 0,5 s); también es instrumento |
| Cucharón | 9 | 0,50 | 1,6 | 2,5 | rápido |
| Pez espada seco | 16 | 0,80 | 2,1 | 3,5 | raro |
| Ancla de mano | 26 | 1,50 | 1,6 | 9,0 | raro, −25 % velocidad al llevarla |
| Lanzar (Q) cualquier objeto | 10 (arma: su daño ×0,8) | — | parábola 12 m/s | — | el objeto cae al suelo y se puede recoger |

### 2.8 Objetos, mejoras, instrumentos, cosméticos

**Consumibles / reparación** (peso en tabla de botín suelta; cofres usan su tabla):

| Objeto | Efecto | Peso suelto |
|---|---|---|
| Tabla ×2 | +2 tablas | 30 |
| Tabla ×3 | +3 tablas | 12 |
| Brea | ver §2.4 | 14 |
| Kit de carpintero | +25 estructura | 6 |
| Plátano | +25 HP | 14 |
| Ron dudoso | +40 HP, cámara borracha 10 s | 6 |
| Doblones ×5–20 | solo puntuación | 18 |

**Mejoras** (permanentes en la partida; se aplican al soltarlas/usar en el barco; cofre grande garantiza una, cofre pequeño 35 %; no se repiten):

| Mejora | Efecto |
|---|---|
| Vela remendada XL | +15 % área de vela |
| Casco reforzado | §2.4 |
| Timón de bronce | +30 % velocidad de giro de rueda, −20 % radio de giro |
| Cabrestante engrasado | subir ancla 2 s |
| Bomba de achique | §2.4 |
| Catalejo | marca islas en la brújula (distancia + tipo) a 1200 m en vez de 400 m |
| Farol de proa | ilumina 40 m de noche/tormenta; los tiburones atacan 30 % menos a menudo |
| Caja de tablas mágica | +1 tabla cada 90 s (máx. 6 en la caja) |

**Instrumentos** (ranura de mano; clic izq. = tocar; emiten `NoiseEmitted`):

| Instrumento | Radio de ruido | Efecto v1 | Futuro co-op |
|---|---|---|---|
| Gaita | 60 m | todos los enemigos en radio pasan a aggro hacia la fuente; tiburones +1 ataque inmediato | molesta a compañeros (evento) |
| Tambor | 40 m | esqueletos en radio "bailan" 3 s (aturdidos) con 50 %, luego aggro | idem |
| Acordeón | 35 m | serpientes en radio se duermen 5 s con 40 %, resto aggro | idem |
| Trompeta | 70 m | ahuyenta tiburones 30 s; despierta todo en la isla | idem |
| Guitarra | 25 m | también arma; aggro en radio | idem |
| Ukelele | 20 m | nada útil; música alegre (cómico) | idem |

Tocar 3 s seguidos sin parar = "nota sostenida": +50 % radio. Los instrumentos van en la tabla de cofres (peso 15) y sueltos (peso 6, añadir a la tabla de §2.8 con reparto proporcional).

**Cosméticos** (en cofres, peso 20; equipar en el espejo de la bodega; visibles en el espejo, en la sombra proyectada y en manos/mangas en primera persona): tricornio, pañuelo rojo, gorro de lana, sombrero de pollo, parche, barba postiza, guantes de cocina, mangas a rayas, garfio de goma (reemplaza la mano izquierda visual). Guardados en `PlayerSlot.cosmetics` → futuro: visibles para otros jugadores.

**Tablas de cofre:**
- Cofre pequeño: 2 tiradas de {Tabla×3 25, Brea 15, Kit 10, Instrumento 15, Cosmético 20, Arma 15} + 35 % mejora.
- Cofre grande: 3 tiradas de la misma tabla + 1 mejora garantizada + 20–40 doblones.

### 2.9 Puntuación (pantalla de resultados)

`tiempo`, `agujeros abiertos/parcheados`, `litros achicados`, `enemigos noqueados`, `doblones`, `estructura final`, `kraken: no apareció / repelido / ganó`. Rango cómico: "Almirante" (estructura ≥ 80 y < 25 min), "Capitán", "Grumete", "Comida de peces" (derrota).

---

## 3. Reglas para Haiku (leer antes de CADA tarea)

1. **Una tarea = un objetivo.** Máximo ~1 archivo grande nuevo o ~200 líneas cambiadas en total. Si la tarea parece exigir más, termina la parte indicada y anota en `NOTES.md` (sección "Pendiente", 1–3 líneas) lo que falta. No empieces la siguiente tarea.
2. **Solo toca los archivos listados en la tarea** ("Archivos"). Excepciones permitidas: añadir una constante a `src/shared/tuning.ts` si la tarea lo dice, y añadir una línea a `NOTES.md`.
3. **No inventes APIs.** Antes de usar una función de `three` o `@dimforge/rapier3d-compat`, búscala en `node_modules/three/src/**/*.d.ts`/`node_modules/@types/three` o `node_modules/@dimforge/rapier3d-compat/*.d.ts` (`grep -rn "nombreFuncion" node_modules/@dimforge/rapier3d-compat/`). Si no existe, para y escríbelo en `NOTES.md`.
4. **Todos los números salen de `tuning.ts`.** Nunca un número de diseño suelto en un sistema (sí valores triviales como 0, 1, 0,5 en matemáticas).
5. **Sim pura:** en `src/sim` y `src/shared` nada de `Math.random`, `Date`, `performance`, `window`, `document`, ni imports de `src/client`. Usa `rng.stream('nombre')`.
6. **Antes de terminar** ejecuta, en este orden, y pega la salida final resumida en tu respuesta: `npm run typecheck`, `npm run purity`, `npm test`, `npm run build`, y `npm run e2e` si la tarea toca `src/client` o pide una prueba e2e. Todo en verde o la tarea no está terminada.
7. **Cada tarea que crea lógica añade su prueba** (archivo indicado). No borres ni debilites pruebas existentes para que pasen.
8. **No instales dependencias** fuera de M0 salvo que la tarea lo diga explícitamente.
9. **Nombres:** archivos camelCase `.ts`, clases PascalCase, una exportación principal por archivo, comentarios en español breves.
10. Si algo del plan es ambiguo, elige la opción más simple que cumpla los criterios de aceptación y anótalo en `NOTES.md` ("Decisión: …").
11. No cambies `PLAN.md`.

## 4. Proceso de revisión de Sonnet (en cada hito)

Al terminar las tareas de un hito, Sonnet:
1. Ejecuta `npm run check` desde cero (`rm -rf dist && npm ci` si cambió `package.json`).
2. Lee el diff del hito completo; verifica que se cumplen las reglas de §3 (pureza, números en `tuning.ts`, archivos fuera de alcance).
3. Ejecuta las pruebas de aceptación del hito y, si las hay, las capturas (`npx tsx scripts/capture.ts --milestone Mx`) y **mira las imágenes** (regla de `opengame-verification`: un test verde no prueba que se vea bien).
4. Revisa los riesgos listados del hito y la skill indicada (sección concreta).
5. Comprueba que cada prueba nueva **falla** si se rompe aposta lo que mide (planta un defecto: p. ej. cambia un signo, ejecuta, revierte). Al menos una por hito ("contadores probados contra un fallo conocido", `opengame-verification`).
6. Escribe `reviews/Mx.md`: veredicto **PASA / PASA CON NOTAS / NO PASA**, lista de defectos con archivo:línea, y tareas de corrección numeradas `Mx.Fn` con el mismo formato que las tareas de Haiku.
7. **Criterio para avanzar:** solo con PASA o PASA CON NOTAS (notas no bloqueantes, que se arrastran a M14). NO PASA → Haiku ejecuta las `Mx.Fn` y Sonnet re-revisa. Tras 3 rondas fallidas del mismo hito, Sonnet reescribe la tarea dividiéndola en dos más pequeñas.

Formato de cada tarea (Haiku): **ID · Archivos · Pasos · Aceptación · Prueba**.

---

## 5. Hitos

Orden ajustado respecto a la sugerencia: el **núcleo determinista (estado/eventos/RNG/jugador abstracto) entra en M0**, porque todo lo demás se apoya en él; el combate (M10 sugerido) va **antes** de enemigos de isla y del kraken (M8), porque matar/ahuyentar enemigos necesita combate y así cada hito de enemigos es jugable completo. Orden final:

M0 scaffold+núcleo · M1 agua/cielo/luz · M2 barco flota · M3 timón/vela/viento/ancla · M4 primera persona en cubierta · M5 mapa por semilla · M6 casco/inundación/victoria/derrota · M7 islas/objetos/inventario · M8 combate · M9 enemigos de isla · M10 tiburones y kraken · M11 instrumentos/mejoras/cosméticos/capa co-op · M12 audio · M13 menú/HUD/pausa/ajustes · M14 pulido/rendimiento/estabilidad/verificación.

---

### M0 — Scaffold, núcleo determinista y prueba headless

**Objetivo jugable:** abre una página con un cubo girando a 60 Hz de sim; `window.__game` responde; la sim corre en Node.

**M0.1 · Scaffold**
- Archivos: `package.json`, `tsconfig.json`, `vite.config.ts`, `vitest.config.ts`, `index.html`, `src/client/main.ts`, `.gitignore`, `NOTES.md`.
- Pasos: `npm init -y`; instalar `three @dimforge/rapier3d-compat`; dev: `typescript vite vitest @types/three playwright tsx`. `tsconfig`: `strict: true`, `target ES2022`, `module ESNext`, `moduleResolution bundler`, `noUncheckedIndexedAccess: true`. Scripts de §1.10 (los que aún no existan pueden apuntar a archivos que crean las tareas siguientes). `index.html` con `<canvas id="game">` a pantalla completa. `main.ts` crea `WebGLRenderer`, escena, cubo, rAF. `git init` y primer commit.
- Aceptación: `npm run build` produce `dist/`; `npm run dev` sirve la página sin errores de consola.
- Prueba: `npm run build && ls dist/index.html`.

**M0.2 · RNG y hash**
- Archivos: `src/sim/core/rng.ts`, `src/shared/math.ts`, `tests/unit/rng.test.ts`.
- Pasos: `hash32(str)` (FNV-1a), `sfc32(a,b,c,d)`, clase `Rng { next(): number [0,1); range(a,b); int(a,b) inclusive; pick(arr); weighted(entries:{w,v}[]); chance(p) }`, `RngStreams(seed).stream(name)` cachea un `Rng` por nombre. `math.ts`: `clamp, lerp, damp(current,target,lambda,dt)= lerp(c,t,1-exp(-lambda*dt))`, `wrapAngle`.
- Aceptación: misma semilla+stream → misma secuencia; streams distintos → secuencias distintas; media de 100 000 `next()` en [0,49; 0,51]; `int(1,6)` cubre 1..6.
- Prueba: `npm test -- rng`.

**M0.3 · Reloj, eventos, estado y hash**
- Archivos: `src/sim/core/clock.ts`, `events.ts`, `state.ts`, `entityIds.ts`, `src/shared/types.ts`, `tests/unit/core.test.ts`.
- Pasos: `TICK_HZ=60`, `DT`. `EventBus { emit(e), drain(), on(type, fn) }` con `seq` incremental. `GameState` mínimo `{tick,timeS,seed,phase,players:[],ship:null,...}` (campos opcionales hasta que lleguen sus hitos). `hashState(obj)`: recorrido con claves ordenadas, números `Math.round(x*1e4)`, FNV-1a.
- Aceptación: `hashState` igual para objetos con mismas claves en distinto orden; distinto si cambia un número en 0,001.
- Prueba: `npm test -- core`.

**M0.4 · Capa de jugador y Simulation**
- Archivos: `src/sim/players/inputFrame.ts`, `playerSlot.ts`, `src/sim/simulation.ts`, `tests/unit/simulation.test.ts`.
- Pasos: `emptyInputFrame()`. `InputSource` interface; `ScriptedInput(frames: Record<tick, Partial<PlayerInputFrame>>)`. `Simulation.create(seed): Promise<Simulation>` (llama `await RAPIER.init()` una vez, global); `addPlayer(slot)`; `step(inputs: Map<PlayerId, PlayerInputFrame>)` incrementa tick y timeS; de momento un sistema de prueba "spinner" que gira un ángulo en estado con `0,5 rad/s`.
- Aceptación: 600 pasos → `timeS === 10` (±1e-9); dos sims con misma semilla e inputs → mismo `hashState` tras 600 pasos.
- Prueba: `npm test -- simulation`.

**M0.5 · Bucle de cliente y ganchos de test**
- Archivos: `src/client/main.ts`, `src/client/testHooks.ts`.
- Pasos: acumulador de §1.3 con interpolación; el cubo usa el ángulo del spinner interpolado. `testHooks` instala `window.__game` (ready, pause, resume, step, state, hash, events, perf) solo si `import.meta.env.DEV || import.meta.env.VITE_TEST==='1'`.
- Aceptación: en consola `__game.pause(); __game.step(60); __game.state().timeS` → 1 (más lo que ya corrió antes de pausar: comprobar diferencia = 1).
- Prueba: la de M0.6.

**M0.6 · Playwright y gate**
- Archivos: `playwright.config.ts`, `tests/e2e/helpers/launch.ts`, `tests/e2e/helpers/game.ts`, `tests/e2e/smoke.spec.ts`, `scripts/check-all.sh`, `scripts/check-sim-purity.mjs`.
- Pasos: config de §1.10 (webServer: `VITE_TEST=1 npm run build && npx vite preview --port 4173`). `game.ts`: `waitReady(page)` (espera `__game.ready` ≤ 20 s), `step(page,n)`, `state(page)`. `smoke.spec`: carga, sin `console.error`/`pageerror`, `step(120)` → `timeS` aumenta 2, captura `test-results/m0.png` y comprueba que no es un único color (lee el PNG con `page.screenshot` y compara bytes de 2 regiones, o usa `canvas.toDataURL` tras `preserveDrawingBuffer` en test). `check-sim-purity.mjs`: recorre `src/sim` y `src/shared`, falla (exit 1) si encuentra `Math.random`, `Date.`, `performance.`, `window`, `document`, `requestAnimationFrame` o `from '../../client` / `src/client`.
- Aceptación: `npm run check` verde; si añades `Math.random()` a `rng.ts`, `npm run purity` falla (pruébalo y revierte).
- Prueba: `npm run check`.

**M0.7 · Runner headless**
- Archivos: `scripts/sim-run.ts`.
- Pasos: `npx tsx scripts/sim-run.ts --seed N --minutes M` crea `Simulation`, sin jugador, avanza `M*60*60` ticks, imprime JSON `{seed, ticks, hash, msPerTick}` (aquí sí se permite `performance.now`).
- Aceptación: dos ejecuciones con misma semilla imprimen el mismo `hash`.
- Prueba: `npm run sim -- --seed 1 --minutes 1` dos veces.

**Riesgos:** WASM de Rapier en Vite/Node (usar `-compat`, `await init()`); WebGL en headless (flags swiftshader); `__game` filtrándose a producción.
**Sonnet revisa:** `opengame-capture` (§"The host steps one clock"), `opengame-verification` (gates que fallan cerrados). Comprobar que `check-sim-purity` detecta un defecto plantado y que el test e2e falla si la página lanza un error.
**Pasa si:** `npm run check` verde en limpio, determinismo probado en Node y en navegador.

---

### M1 — Agua, cielo y luz

**Objetivo jugable:** cámara libre (debug, WASD+ratón) sobre un mar Gerstner con cielo, sol, niebla y horizonte limpio. La altura del agua de la CPU coincide con la de la GPU.

**M1.1 · Olas compartidas** — Archivos: `src/shared/waves.ts`, `src/shared/tuning.ts`, `tests/unit/waves.test.ts`. Pasos: 4 olas (longitudes 38, 21, 13, 7 m; direcciones a 0°, 35°, −50°, 80° respecto a la dirección base del viento; amplitudes relativas 1, 0,55, 0,3, 0,15; steepness total ≤ 0,8 para que no se cierren bucles; velocidad `sqrt(g·2π/λ)/(2π/λ)`, dispersión de aguas profundas). `gerstnerDisplace`, `waterHeightAt` (3 iteraciones), `waterNormalAt`. `waveScale` por meteorología desde tuning. Aceptación: `waterHeightAt` en 1000 puntos aleatorios comparado con fuerza bruta (búsqueda densa de x0 que mapea a x) error ≤ 0,02 m; altura máx. ≤ suma de amplitudes. Prueba: `npm test -- waves`.

**M1.2 · Shader del océano** — Archivos: `src/client/render/oceanShader.ts`, `src/client/render/ocean.ts`. Pasos: `ShaderMaterial` con GLSL generado desde `WAVES`; uniforms `uTime`, `uWaveScale`, `uSunDir`, `uSunColor`, `uDeepColor (#0b3954)`, `uShallowColor (#2a9d8f)`, `uFogColor`, `uFogDensity`, `envMap`. Malla: anillos LOD de §1.8 que siguen la cámara en pasos de 2 m (snap para evitar nadar de vértices). Fragment: Fresnel (Schlick, F0 0,02), reflejo de cielo, especular del sol, espuma por cresta. `#define HEIGHT_OUTPUT` alternativo que escribe `worldPos.y` en el color. Aceptación: se ve agua animada; sin costuras visibles entre anillos (captura). Prueba: captura `m1-ocean.png` (M1.5).

**M1.3 · Cielo y luz** — Archivos: `src/client/render/sky.ts`, `lighting.ts`, `fog.ts`, `renderer.ts`. Pasos: cúpula de cielo con shader propio (gradiente físico simplificado + disco solar + halo), sol a 35° de elevación por defecto; `DirectionalLight` (intensidad 3,0, color cálido `#fff1dc`) + `HemisphereLight` (cielo `#bcd7ff`, suelo `#2a3b45`, 0,6); PMREM del cielo como `scene.environment`; `FogExp2` densidad 0,0009 (normal), 0,004 (tormenta); tone mapping ACES, exposición 0,9. Tabla de presets `clear|overcast|storm|dusk` en tuning. Aceptación: el horizonte funde agua y cielo sin línea dura; en `storm` todo más oscuro y cerrado. Prueba: capturas M1.5 de los 4 presets.

**M1.4 · Cámara libre de depuración** — Archivos: `src/client/render/camera.ts`, `src/client/input/pointerLock.ts`. Pasos: modo `debugFly` (tecla F1 en DEV), velocidades 10/40 m/s. Aceptación: se puede volar; `__game.camera('preset-name')` coloca la cámara en posiciones fijas (`ocean-low` (0,3,0) mirando +Z, `ocean-high` (0,60,−80) mirando al origen). Prueba: e2e M1.5.

**M1.5 · Prueba de coherencia GPU/CPU y capturas** — Archivos: `tests/e2e/waves-coherence.spec.ts`, `scripts/capture.ts`, `src/client/testHooks.ts` (añadir `sampleWaterGPU(points)`). Pasos: `sampleWaterGPU` renderiza el océano con `HEIGHT_OUTPUT` desde una cámara ortográfica cenital a un `WebGLRenderTarget` `FloatType` 256×256 cubriendo 64×64 m, lee con `readRenderTargetPixels`, devuelve alturas en los puntos pedidos. El test compara con `waterHeightAt` (expuesto en `__game.waterHeightCPU`) en 64 puntos a t=0, 3,7 y 11,2 s con `waveScale` normal y tormenta. `capture.ts --milestone M1` guarda `captures/M1/*.png` (4 presets × 2 cámaras). Aceptación: error máx. ≤ 0,05 m; si `EXT_color_buffer_float` no existe, el test se marca `skip` con motivo (no pasa en verde silencioso; Sonnet decide). Prueba: `npm run e2e -- waves-coherence`.

**Riesgos:** desfase CPU/GPU (signo de la fase, tiempo distinto), aliasing de olas pequeñas lejos, banding del cielo, costuras LOD.
**Sonnet revisa:** `opengame-look` (cielo, niebla y horizonte en todas las meteorologías; una curva de tono), `opengame-lighting` (exposición). Mira las 8 capturas; planta un defecto (fase de una ola con signo cambiado solo en GLSL) y confirma que el test de coherencia falla.
**Pasa si:** coherencia ≤ 0,05 m, capturas sin costuras ni horizonte duro, `check` verde.

---

### M2 — Barco flotando con física

**Objetivo jugable:** un casco procedural flota, cabecea y balancea con las olas, sin hundirse ni saltar; el agua no entra visualmente en la cubierta.

**M2.1 · Geometría del barco (datos)** — Archivos: `src/sim/ship/shipShape.ts`, `tests/unit/shipShape.test.ts`. Pasos: datos puros del casco: perfil de secciones (11 secciones a lo largo de 14 m: semi-manga y calado por sección), cubierta, posición de bodega, mástil (altura 11 m), timón (popa, 1,2 m sobre cubierta), cabrestante (proa), escalera (cubierta→bodega, centro-popa), 24 ranuras de agujero (posición local + normal + `belowWaterline`), 24 puntos de boyancia con su `V_i`, 2 imbornales, banco, espejo, caja de tablas, escala de abordaje. Aceptación: suma de volúmenes de boyancia sumergidos a calado 1,6 m ≈ desplazamiento necesario para 12 000 kg ±10 % (≈ 11,7 m³); 16 ranuras con `belowWaterline`. Prueba: `npm test -- shipShape`.

**M2.2 · Mundo físico y cuerpo del barco** — Archivos: `src/sim/physics/physicsWorld.ts`, `src/sim/physics/shipBody.ts`. Pasos: mundo Rapier con gravedad −9,81, `timestep = DT`. Cuerpo dinámico con 3 colisores convexos derivados de `shipShape`, masa y CoM de §1.7 (usar `setAdditionalMass`/densidades: comprobar API en el `.d.ts`). Copiar pose/velocidades al `GameState.ship` tras cada paso. Aceptación: el barco existe en estado con pose. Prueba: M2.4.

**M2.3 · Boyancia y arrastre** — Archivos: `src/sim/physics/buoyancy.ts`, `src/sim/physics/waterQuery.ts`. Pasos: §1.7 (puntos, amortiguación, arrastre anisótropo, arrastre angular). Constantes en tuning (`BUOY_DAMP`, `DRAG_LONG`, `DRAG_LAT`, `DRAG_ANG`). Aceptación y prueba: M2.4.

**M2.4 · Pruebas numéricas de flotación** — Archivos: `tests/unit/floating.test.ts`. Casos (en Node): (a) agua plana (`waveScale=0`): desde 3 m de altura cae y en 20 s se estabiliza con la línea de flotación a 1,6 m ±0,15 m bajo cubierta-1,4; velocidad vertical final < 0,05 m/s; (b) inclinado 25° de escora y soltado: vuelve a < 3° en 15 s (estabilidad); (c) olas tormenta 120 s: nunca vuelca (escora máx. < 50°), nunca `NaN`, altura del centro siempre en [−2, +3] m respecto a `waterHeightAt`; (d) masa extra de 3000 L: se hunde más 0,4–0,9 m. Prueba: `npm test -- floating`.

**M2.5 · Vista del barco** — Archivos: `src/client/render/views/shipView.ts`, `src/client/render/proceduralTextures.ts`, `src/client/render/materials.ts`. Pasos: malla del casco desde secciones (BufferGeometry con tablones: textura de madera por canvas 512², vetas + juntas oscuras cada 0,25 m), cubierta, barandilla, mástil, vela (de momento recogida), timón, cabrestante, escotilla. Interior de bodega cerrado. **Máscara anti-agua en cubierta/bodega:** dibujar el interior del casco en el stencil y no pintar océano donde hay stencil (o render del océano con `depthWrite` y una "tapa" invisible a altura de borda que escribe solo profundidad, renderOrder antes del océano). Aceptación: desde dentro de la bodega no se ve agua de mar atravesando el suelo; desde fuera el casco corta el agua limpiamente. Prueba: capturas `captures/M2/{outside,deck,hold}.png` (presets de cámara nuevos `ship-side`, `ship-deck`, `ship-hold`).

**M2.6 · Interpolación y vista** — Archivos: `src/client/main.ts`. Pasos: el barco se dibuja interpolado (slerp de cuaterniones). Aceptación: en `perf()` la sim del barco < 0,5 ms/tick en Chromium. Prueba: `tests/e2e/ship-float.spec.ts`: `step(600)`, estado sin NaN, `ship.pos.y` en rango, capturas.

**Riesgos:** inestabilidad numérica (fuerzas grandes con dt fijo), barco que "baila" en olas cortas (subir número de puntos o filtrar), agua visible dentro del casco (el clásico), CoM mal puesto → vuelco.
**Sonnet revisa:** `opengame-world-physics` (una colocación, dos capas: los colisores salen de `shipShape`, igual que la malla); mira las 3 capturas; planta defecto (boyancia ×0,5) y verifica que el test (a) falla.
**Pasa si:** M2.4 completo verde y sin agua dentro del casco en capturas.

---

### M3 — Timón, vela, viento y ancla

**Objetivo jugable:** (todavía con controles de depuración desde la cámara libre: flechas = timón, R/F = izar/arriar, X = ancla) el barco navega con el viento según la polar, gira con el timón y el ancla frena en seco.

**M3.1 · Viento** — Archivos: `src/sim/world/weather.ts`, `tests/unit/weather.test.ts`. Pasos: §2.2 (dirección base, paseo aleatorio, ráfagas, restricción frente al rumbo al puerto — el rumbo se pasa como parámetro hasta que exista M5). Tormentas aún no (solo estructura de datos y calendario generado). Aceptación: en 30 min simulados, fuerza siempre en [3, 13,75] fuera de tormenta; cambio de dirección máx. ≤ 2°/s; mismo resultado con misma semilla. Prueba: `npm test -- weather`.

**M3.2 · Vela** — Archivos: `src/sim/ship/sail.ts`, `tests/unit/sail.test.ts`. Pasos: viento aparente = viento real − velocidad del barco; ángulo respecto a proa; `Cdrive` de §2.3; fuerza aplicada en el centro vélico (5 m sobre cubierta) en dirección de proa + pequeña fuerza lateral (0,25×) que produce escora. Cap de velocidad 7,5 m/s (reducir empuje a 0 por encima). Aceptación: test de polar en agua plana con viento 8 m/s: tras 90 s a rumbo fijo (timón bloqueado por un PD de prueba), velocidades ±15 % de §2.3 en 45°, 90°, 135°, 180°; a 20° (zona muerta) < 0,6 m/s. Prueba: `npm test -- sail`.

**M3.3 · Timón** — Archivos: `src/sim/ship/rudder.ts`, `tests/unit/rudder.test.ts`. Pasos: ángulo de rueda con velocidad de giro limitada; par de guiñada ∝ `v_long² · sin(ángulo)`; sin velocidad no gira (cómico pero realista) salvo un mínimo 0,15 m/s. Aceptación: a 4,5 m/s y timón a tope, diámetro de giro 60–80 m (radio ≈ 35 m ±15 %). Prueba: `npm test -- rudder`.

**M3.4 · Ancla** — Archivos: `src/sim/ship/anchor.ts`, `tests/unit/anchor.test.ts`. Pasos: estados `up|dropping|down|raising`; tiempos §2.3; resorte-amortiguador horizontal hacia el punto de anclaje en cuanto la distancia > longitud de cuerda; frenazo emite `AnchorDropped` y `ShipJolt{accel}`. Aceptación: a 5 m/s, de soltar a < 0,3 m/s en ≤ 3,0 s tras la caída; con ancla abajo y viento 11 m/s a vela 100 % el barco no se aleja > 27 m del punto; al subir, vuelve a navegar. Prueba: `npm test -- anchor`.

**M3.5 · Sistema del barco y controles de prueba** — Archivos: `src/sim/ship/shipSystem.ts`, `src/client/input/bindings.ts`. Pasos: une vela, timón, ancla; lee `sailDelta`, `steerDelta`, `anchorToggle` del input del jugador que "maneja" (de momento cualquier jugador; en M4 solo quien esté en el timón/cabrestante). Indicador de depuración en pantalla (velocidad, rumbo, viento). Aceptación: e2e: `setWind(0, 8)`, izar 100 %, `step(3600)` → el barco se ha desplazado > 150 m. Prueba: `tests/e2e/sailing.spec.ts`.

**M3.6 · Vela visual** — Archivos: `src/client/render/views/shipView.ts` (sección vela). Pasos: vela deformada (bolsa) según izado y viento aparente; gualdrapea (ondula) cuando está en la zona muerta; botavara rota al lado de sotavento. Aceptación: capturas con viento de través y en proa. Prueba: `capture.ts --milestone M3`.

**Riesgos:** barco que no puede ceñir (partidas bloqueadas), giro excesivo/insuficiente, el ancla que mete fuerzas enormes (explosión numérica).
**Sonnet revisa:** `opengame-depth` (§"Prove a natural win exists": la polar permite llegar con cualquier dirección de viento). Ejecuta el test de polar con un `Cdrive` roto plantado.
**Pasa si:** polar ±15 %, ancla en ≤ 3 s, nunca NaN.

---

### M4 — Primera persona caminando en cubierta móvil

**Objetivo jugable:** el jugador aparece en cubierta, camina, corre, salta, baja a la bodega, se agarra al timón (E) y controla el barco con A/D y W/S (vela), suelta con E; ancla con E en el cabrestante. Puede tirarse al agua y nadar; vuelve a subir por la escala.

**M4.1 · Mundo de cubierta** — Archivos: `src/sim/physics/deckWorld.ts`, `tests/unit/deckWorld.test.ts`. Pasos: segundo mundo Rapier con colisores estáticos de `shipShape` (cubierta, barandillas 1,0 m, bodega, escalera como rampa de 40° — colisión de escalera = rampa, regla de `opengame-world-physics`, mástil, timón, cajas). Gravedad local de §1.7 aplicada manualmente (el mundo con gravedad 0). Aceptación: se crea sin errores; un rayo hacia abajo desde (0,3,0) local impacta la cubierta a 1,4 m sobre flotación local. Prueba: `npm test -- deckWorld`.

**M4.2 · Controlador de personaje** — Archivos: `src/sim/physics/character.ts`, `src/sim/player/playerSystem.ts`, `tests/unit/character.test.ts`. Pasos: `KinematicCharacterController` (offset 0,02, autostep 0,35, snap to ground 0,3, pendiente 45°); movimiento a partir de `PlayerInputFrame` en el marco de yaw del jugador; velocidades §2.5; salto; gravedad local. El jugador guarda `frame: 'deck'|'world'`, `localPos`, `yaw`, `pitch`. Aceptación (Node, con barco quieto y luego con barco balanceando en tormenta): caminar 5 s hacia proa recorre 21 m ±1 o choca con la barandilla y no la atraviesa; en tormenta 120 s quieto el jugador no sale del barco ni atraviesa el suelo (posición local y dentro del volumen); bajar por la escalera a la bodega con W en ≤ 4 s. Prueba: `npm test -- character`.

**M4.3 · Cámara en primera persona** — Archivos: `src/client/render/camera.ts`, `src/client/input/localInput.ts`, `src/client/input/pointerLock.ts`. Pasos: pointer lock al hacer clic; sensibilidad 0,0022 rad/px por defecto; la cámara es el ratón (sin suavizado en yaw/pitch, regla de `opengame-game-feel`); roll del barco ×0,5; balanceo de cabeza al caminar 0,03 m; FOV 75°. `localInput` produce `PlayerInputFrame` acumulando los deltas de ratón entre ticks (ningún evento se pierde: se suman todos los `movementX/Y`). Aceptación: e2e con eventos reales de teclado (`page.keyboard.down('w')`) mueve al jugador. Prueba: `tests/e2e/walk.spec.ts`.

**M4.4 · Interacción y puestos** — Archivos: `src/sim/player/interaction.ts`, `tests/unit/interaction.test.ts`. Pasos: interactuables con id, posición, radio, tipo (`helm`, `capstan`, `ladder`, `hatch`). Rayo desde los ojos ≤ 2 m. Estar en `helm`: el input de movimiento se redirige a `steerDelta`/`sailDelta`; cámara libre de mirar. E de nuevo o alejarse suelta. Aceptación: test con `ScriptedInput`: caminar al timón, E, D 2 s → rueda > 30°. Prueba: `npm test -- interaction`.

**M4.5 · Saltar por la borda, nadar y subir** — Archivos: `src/sim/player/boarding.ts`, `src/sim/player/swim.ts`, `tests/unit/boarding.test.ts`. Pasos: §1.7 transferencia entre mundos; nadar; escala de abordaje en popa. Aceptación: jugador salta por la borda → `frame='world'`, nada, nada 10 m hasta la escala, E → `frame='deck'` en cubierta; ninguna teletransportación > 0,5 m en la transferencia (posición mundial continua). Prueba: `npm test -- boarding`.

**M4.6 · Manos y mira** — Archivos: `src/client/render/views/playerHandsView.ts`, `src/client/ui/hud.ts` (mínimo: punto de mira + texto de interacción "E: Timón"). Pasos: manos con primitivas (cajas redondeadas) atadas a la cámara, capa propia de render para no atravesar paredes (cámara de vista separada o `depthRange` corta). Aceptación: capturas `captures/M4/{deck,helm,hold,swim}.png`. Prueba: `capture.ts --milestone M4`.

**Riesgos:** jitter de cámara (interpolar pose mundial = barco interpolado ∘ local interpolado; nunca mezclar tick actual con previo), mareo (roll), tunelado al transferir, pérdida de input de ratón.
**Sonnet revisa:** `opengame-game-feel` ("Find the layer that jitters", "a camera that is the mouse", "input never dropped and proved with real events"); `opengame-world-physics` (escalones/escaleras). Mide el jitter: segunda diferencia de la posición de cámara con el jugador quieto en cubierta y barco navegando (debe ser suave, ≤ 0,01 m de pico frame a frame aparte del movimiento del barco). Planta defecto (usar pose del barco sin interpolar) y verifica que la medida lo detecta.
**Pasa si:** caminar/timón/escalera/nadar/subir funcionan con input real en e2e, sin jitter medible.

---

### M5 — Mapa por semilla, islas y colisiones

**Objetivo jugable:** mundo completo con 14 islas, rocas y puerto; brújula marca el puerto; se puede chocar contra rocas e islas (aún sin daño).

**M5.1 · Generador del mundo (datos)** — Archivos: `src/sim/world/worldGen.ts`, `tests/unit/worldGen.test.ts`. Pasos: §2.1 con stream `world`: posiciones de salida/puerto, Poisson-disc de islas con tipos, rocas, arrecife del puerto con hueco, puntos de desembarco por isla (playa más cercana a la ruta), listas de spawn de enemigos y botín por isla (de §2.6/§2.8; los ids de objetos son strings de `itemDefs` aún vacío: guardar solo `lootTableId`). Salida: `WorldSpec` serializable. Aceptación (sobre 200 semillas): siempre 14 islas; separación ≥ 380 m; ninguna isla/roca a < 250 m de la salida; existe ruta libre: un barrido de rayos/grilla 10 m confirma un camino del ancho de 30 m de salida a puerto (A* en grilla de 20 m marcando celdas con roca/isla+margen 15 m); ≥ 3 islas a ≤ 500 m de la recta; mismo `WorldSpec` para misma semilla. Prueba: `npm test -- worldGen`.

**M5.2 · Islas (heightfield)** — Archivos: `src/sim/world/islands.ts`, `tests/unit/islands.test.ts`. Pasos: heightfield 65×65 por isla (celda = 2r/64): forma = falloff radial suavizado × (fBm de 4 octavas con stream por isla); playa: altura 0–1,2 m en el anillo exterior 15 m; cima máx. pequeña 6 m, mediana 12 m, grande 22 m; fondo −4 m fuera (para que el barco encalle en la playa). Colisor Rapier heightfield desde el MISMO array. Aceptación: altura en el centro > 3 m; en r_isla+10 m < −1 m; un rayo de Rapier a (x,z) devuelve la misma altura que la función de muestreo ±0,05 m en 200 puntos. Prueba: `npm test -- islands`.

**M5.3 · Rocas y puerto (física)** — Archivos: `src/sim/world/worldPhysics.ts`. Pasos: colisores de rocas (bolas/convexos de radio 2–9 m, la mitad emergidas), muelle y escollera del puerto (cuboides). Integrar en `Simulation`. Aceptación: e2e/Node: barco lanzado a 4 m/s contra una roca se detiene/rebota (no la atraviesa) y Rapier emite un evento de fuerza de contacto. Prueba: `tests/unit/collisions.test.ts`.

**M5.4 · Vistas de islas, rocas y puerto** — Archivos: `src/client/render/views/islandView.ts`, `rockView.ts`, `portView.ts`. Pasos: malla del heightfield con color por altura/pendiente (arena `#d9c79a`, hierba `#5f8f3e`, roca `#6d6a63`), palmeras instanciadas (InstancedMesh) por reglas (pendiente < 20°, altura 1,5–8 m), arbustos instanciados, rocas con icosaedro deformado por ruido, puerto con muelle de madera, casetas de colores, faro con luz giratoria visible a 1500 m, banderines. Atributos de orilla para la espuma del océano (textura de distancia por isla o uniform array de círculos de islas próximas, máx. 8). Aceptación: capturas `captures/M5/{start,island-medium,port,aerial}.png`. Prueba: `capture.ts --milestone M5`.

**M5.5 · Brújula y LOD** — Archivos: `src/client/ui/compass.ts`, `src/client/render/views/islandView.ts` (LOD). Pasos: brújula superior con N, dirección del viento y marcador de puerto (siempre) e islas a ≤ 400 m. Islas a > 1200 m: malla de 17×17 y sin vegetación; > 2200 m ocultas por niebla. Aceptación: draw calls en vista típica ≤ 250 (`renderer.info.render.calls` expuesto en `perf()`). Prueba: `tests/e2e/world.spec.ts` comprueba draw calls en 3 posiciones.

**M5.6 · Auditoría de escena** — Archivos: `scripts/scene-audit.ts`. Pasos: para 20 semillas, comprobar con datos: ningún árbol/palmera flotando (base dentro de ±0,3 m de la altura del heightfield), ninguna roca a < 250 m de la salida, puntos de spawn y desembarco sobre tierra (> 0,3 m) y en pendiente < 30°, puerto alcanzable. Aceptación: 0 defectos; plantar una palmera a +2 m y que el script lo detecte. Prueba: `npx tsx scripts/scene-audit.ts`.

**Riesgos:** semillas con puerto inaccesible, islas que se ven pero no colisionan o al revés, rendimiento con 14 islas + vegetación.
**Sonnet revisa:** `opengame-maps` (spec escrita y mundo probado como números), `opengame-scene-audit`, `opengame-performance` (draw calls). Mira las capturas aéreas de 3 semillas.
**Pasa si:** 200 semillas válidas, auditoría a 0, draw calls ≤ 250.

---

### M6 — Choques, agujeros, inundación, parches, achique; victoria y derrota

**Objetivo jugable:** el bucle central completo: navegar al puerto; si chocas se abren agujeros con chorros de agua; bajas, parcheas con tablas y achicas con el cubo; si te hundes o te partes pierdes; si llegas, ganas. A partir de aquí el juego ya es "un juego".

**M6.1 · Agujeros por choque** — Archivos: `src/sim/ship/hull.ts`, `tests/unit/hull.test.ts`. Pasos: leer eventos de fuerza de contacto del barco; calcular `v_n` con la velocidad del barco en el punto y la normal; tabla de §2.4 con enfriamiento por par; elegir ranura libre más cercana; emitir `ShipCollided`, `HoleOpened`, `StructureChanged`. Aceptación: chocar a 2,0 m/s → 1 pequeño; 3,5 → 1 mediano; 5,5 → grande + pequeño; 0,8 → nada; repetir contacto continuo 3 s contra una roca no genera más de 4 eventos de daño. Prueba: `npm test -- hull`.

**M6.2 · Inundación** — Archivos: `src/sim/ship/flooding.ts`, `tests/unit/flooding.test.ts`. Pasos: §2.4 (entrada por agujero según tamaño y sobre/bajo flotación —usa la altura real del agua en la ranura: si el agua local está por encima de la ranura, cuenta como bajo flotación—, multiplicador de tormenta, masa extra, umbrales, hundimiento a 6000 L). Aceptación: 1 mediano bajo flotación 60 s → 780 L ±1 %; 3 medianos → hundimiento en 2,6 min ±5 %; masa extra hunde el casco (reutiliza M2.4-d). Prueba: `npm test -- flooding`.

**M6.3 · Objetos de mano y caja de tablas** — Archivos: `src/sim/player/inventory.ts`, `src/sim/items/itemDefs.ts`, `src/sim/items/pickups.ts`, `tests/unit/inventory.test.ts`. Pasos: definiciones mínimas: `bucket`, `plankStack`, `tar`, `oar`. Inventario §2.5; coger (E), soltar (G), cambiar ranura (1–5), lanzar (Q) como cuerpo dinámico. Caja de tablas en bodega da tablas (E). Aceptación: coger cubo, cambiar a ranura 2 y volver; contador de tablas 6 al inicio y nunca > 20. Prueba: `npm test -- inventory`.

**M6.4 · Parchear y achicar** — Archivos: `src/sim/ship/repair.ts`, `tests/unit/repair.test.ts`. Pasos: §2.4 (mantener E con tablas mirando un agujero, progreso, reinicio al soltar, consumo de tablas, brea; cubo: llenar/vaciar por imbornal o borda; derrame si se suelta lleno). Emitir `HolePatched`. Aceptación (ScriptedInput): parchear un mediano consume 2 tablas y tarda 2,5 s ±1 tick; soltar a 2,0 s → sigue abierto y 0 tablas consumidas; ciclo de cubo junto al imbornal 30 s retira 180–250 L. Prueba: `npm test -- repair`.

**M6.5 · Reglas de victoria/derrota** — Archivos: `src/sim/director/rules.ts`, `tests/unit/rules.test.ts`. Pasos: §2.1 zona de victoria; derrota por hundimiento (6 s) o estructura ≤ 0; `phase` cambia; emite `Victory`/`Defeat{reason}`; tras cambio de fase la sim sigue corriendo (para cinemática) pero ignora comandos de juego. Aceptación: teletransportar el barco a la zona → `won`; forzar 6000 L → `lost` tras 6 s; estructura a 0 → `lost` inmediato. Prueba: `npm test -- rules`.

**M6.6 · Vistas de agujeros, agua interior y chorros** — Archivos: `src/client/render/views/holeView.ts`, `floodView.ts`, `src/client/render/fx/waterJets.ts`, `splash.ts`. Pasos: agujero = decal oscuro astillado + astillas (pequeñas cajas) en fuera y dentro; parche = 1–3 tablas clavadas en cruz; chorro = partículas instanciadas + cilindro de agua translúcido con fuerza ∝ tamaño; agua de bodega = plano con shader de agua sencillo que se mantiene horizontal en mundo (inclinado en local), altura por litros; salpicaduras al chocar. Aceptación: capturas `captures/M6/{hole-outside,hole-inside,flood-40,patched}.png`. Prueba: `capture.ts --milestone M6`.

**M6.7 · HUD mínimo de estado** — Archivos: `src/client/ui/hud.ts`. Pasos: barra de agua en bodega (litros/6000), estructura, tablas, objeto en mano, aviso de vía de agua ("¡VÍA DE AGUA!" 2 s al abrirse un agujero) y flecha de dirección al agujero abierto más cercano cuando estás en la bodega. Pantallas de fin provisionales (victoria/derrota + "R: reiniciar"). Aceptación: e2e: chocar (teleport contra roca a 4 m/s) → HUD muestra agua subiendo; `R` reinicia con nueva sim. Prueba: `tests/e2e/core-loop.spec.ts`.

**M6.8 · Bot de navegación y partida completa headless** — Archivos: `src/sim/bots/sailorBot.ts`, `scripts/sim-run.ts`. Pasos: bot que va al timón, iza 100 %, mantiene rumbo al puerto con bordos (si el ángulo al viento < 50°, alterna ±55° cada 300 m), esquiva obstáculos mirando 120 m por delante (desvío 25°), parchea agujeros (camina al agujero) y achica si > 1500 L, sin paradas en islas. `--bot sailor`. Métricas: `{won, timeMin, holes, maxFlood, structure}`. Aceptación: en 30 semillas: ≥ 90 % victorias, tiempo medio 13–18 min (navegación pura), ninguna partida > 26 min. Prueba: `npm run sim -- --seeds 1-30 --bot sailor`.

**Riesgos:** eventos de contacto duplicados (avalancha de agujeros), fugas de agua que no cuadran, agua interior visible desde fuera, el bot no ganando por mapas imposibles.
**Sonnet revisa:** `opengame-depth` ("Prove a natural win exists", ritmo en la unidad del jugador). Revisar que los tiempos del bot encajan con §2.1; si el tiempo medio sale fuera de 13–18 min, ajustar SOLO `Cdrive`/área de vela en tuning y documentarlo en la review.
**Pasa si:** todos los tests y el bot en rango; capturas legibles (un agujero se reconoce a 6 m en la bodega).

---

### M7 — Bajar a islas, objetos e inventario

**Objetivo jugable:** anclar cerca de una isla, nadar a la orilla, recoger objetos y abrir cofres, volver al barco y usar lo encontrado.

**M7.1 · Tabla de objetos completa** — Archivos: `src/sim/items/itemDefs.ts`, `lootTables.ts`, `tests/unit/loot.test.ts`. Pasos: todos los objetos de §2.7/§2.8 con id, nombre ES, tipo (`weapon|consumable|upgrade|instrument|cosmetic|currency|tool`), apilable, datos numéricos. Tablas de §2.8 con `rng.weighted` (stream `loot`). Aceptación: 100 000 tiradas de la tabla suelta → frecuencias ±1 % de los pesos; cofre grande siempre contiene 1 mejora no repetida. Prueba: `npm test -- loot`.

**M7.2 · Colocación de botín en islas** — Archivos: `src/sim/items/pickups.ts`, `src/sim/world/worldGen.ts` (solo la parte de botín). Pasos: objetos sueltos y cofres en el mundo de isla, posados en el heightfield (altura exacta + medio alto del objeto), en zonas planas; cofres en la parte alta o detrás de enemigos. Aceptación: auditoría (extender `scene-audit.ts`): ningún objeto flotando o enterrado (±0,1 m). Prueba: `npx tsx scripts/scene-audit.ts`.

**M7.3 · Cofres y consumibles** — Archivos: `src/sim/items/chests.ts`, `src/sim/items/consumables.ts`, `tests/unit/chests.test.ts`. Pasos: abrir cofre (mantener E 1,0 s) → saltan objetos físicos alrededor (impulsos aleatorios del stream `loot`); consumir con clic derecho (plátano, ron, kit en el banco). Aceptación: abrir cofre genera los objetos de su tirada; plátano cura 25 sin pasar de 100. Prueba: `npm test -- chests`.

**M7.4 · Llevar objetos entre isla y barco** — Archivos: `src/sim/player/boarding.ts` (extender). Pasos: lo que llevas en mano/inventario viaja contigo; los objetos soltados en el mar flotan (boyancia simple 1 punto) y derivan 0,3 m/s; los objetos lanzados a cubierta desde el agua entran al `deckWorld` si caen dentro del volumen del barco. Aceptación: test: coger tabla en isla, nadar, subir, soltarla en cubierta → está en `deckWorld` y se mueve con el barco. Prueba: `npm test -- boarding`.

**M7.5 · Vistas de objetos y UI de inventario** — Archivos: `src/client/render/views/itemViews.ts`, `src/client/ui/hud.ts` (inventario). Pasos: modelo procedural para cada objeto (remo, sartén, guitarra, cubo, tablas, brea, plátano, ron, cofre con tapa articulada, etc.); resaltado del objeto apuntado (contorno o brillo); barra de 5 ranuras con iconos dibujados por canvas y nombres. Aceptación: capturas de una "estantería" con todos los objetos (`__game.spawnShowcase()`), `captures/M7/showcase.png`. Prueba: `capture.ts --milestone M7`.

**M7.6 · Bot con paradas** — Archivos: `src/sim/bots/sailorBot.ts` (modo `--bot explorer`). Pasos: además de navegar, ancla junto a las 2 islas más cercanas a la ruta, baja, recoge todo lo visible a ≤ 40 m del desembarco, vuelve (sin enemigos aún). Aceptación: 30 semillas: tiempo medio 20–28 min. Prueba: `npm run sim -- --seeds 1-30 --bot explorer`.

**Riesgos:** objetos que se caen por el suelo al transferir de mundo, cofres que vomitan objetos dentro de la roca, ritmo fuera de 20–30 min.
**Sonnet revisa:** `opengame-depth` (economía por precios: ¿cuántas tablas por partida? objetivo: el explorer termina con 4–12 tablas sobrantes), `opengame-scene-audit`.
**Pasa si:** auditoría a 0, ritmo del explorer en 20–28 min.

---

### M8 — Combate cuerpo a cuerpo (antes que los enemigos)

**Objetivo jugable:** coger armas y golpear muñecos de prueba (sacos de arena físicos), barriles y objetos sueltos; golpes torpes y cómicos con peso.

**M8.1 · Datos de armas y swing** — Archivos: `src/sim/combat/weapons.ts`, `src/sim/combat/melee.ts`, `tests/unit/melee.test.ts`. Pasos: §2.7; máquina de estados `idle→windup→active→recover`; barrido de esfera con `world.castShape`/`intersectionsWithShape` (comprobar API) en el mundo correcto (deck o world) a lo largo del arco (5 muestras en la ventana activa); cada objetivo golpeado una vez por swing (remo hasta 2). Aceptación: un objetivo a 2,0 m frente al jugador recibe golpe del remo pero no de la sartén; ventana activa a los ticks correctos. Prueba: `npm test -- melee`.

**M8.2 · Daño y retroceso** — Archivos: `src/sim/combat/damage.ts`, `tests/unit/damage.test.ts`. Pasos: `applyDamage(targetId, amount, sourcePos, knockback, weaponId)` genérico para enemigos y objetos con `health`; impulso; aturdimiento con probabilidad (stream `combat`); emite `EnemyHit`/`PlayerHit`. Guitarra se rompe a los 6 golpes. Aceptación: test por arma. Prueba: `npm test -- damage`.

**M8.3 · Muñeco de práctica y restos** — Archivos: `src/sim/combat/debris.ts`, `src/sim/items/dummy.ts`. Pasos: saco de arena colgado en cubierta (HP infinito, se balancea con el impulso); pool de restos físicos (astillas, huesos) máx. 40, desaparecen a los 20 s o al salir del pool (el más viejo primero). Aceptación: golpear 100 veces no supera 40 restos; ningún error. Prueba: `npm test -- damage` (caso añadido).

**M8.4 · Sensación de golpe (cliente)** — Archivos: `src/client/render/views/playerHandsView.ts` (animación del arma), `src/client/render/fx/hitFx.ts`, `src/client/render/camera.ts` (sacudida). Pasos: arma en mano con pose y animación procedural de swing (ease-in en windup, rápido en active, retorno lento); en el tick del impacto: hitstop 60 ms SOLO visual (decisión: la sim nunca se pausa por un golpe, para no romper el reloj fijo ni el futuro co-op), sacudida de cámara por trauma (0,25 por golpe, decae 1,5/s), partículas de impacto, texto cómico ocasional ("¡CLONK!") 20 % de los golpes. Fallar el golpe → el jugador da un traspié (cámara se inclina 4°). Aceptación: capturas/vídeo corto de golpes (Sonnet lo mira); los FX se disparan en el mismo frame que el evento `EnemyHit`. Prueba: `tests/e2e/combat.spec.ts` comprueba que el evento y el FX ocurren en el mismo `step`.

**Riesgos:** golpes que no conectan por usar el mundo equivocado (deck vs world), combate demasiado "preciso" (debe ser torpe pero justo), retroceso que lanza objetos al infinito.
**Sonnet revisa:** `opengame-game-feel` (feedback en el frame del golpe, springs, shake), `opengame-enemies` (§"danger set in counted blows" para preparar M9).
**Pasa si:** tests verdes y un golpe se "siente" (revisión de capturas/vídeo frame a frame con `capture.ts --frames`).

---

### M9 — Enemigos de isla (serpientes y esqueletos)

**Objetivo jugable:** las islas medianas y grandes están defendidas; esqueletos patosos te persiguen y te pegan; serpientes saltan desde la hierba; puedes noquearlos con armas o huir nadando.

**M9.1 · Navegación en isla** — Archivos: `src/sim/enemies/islandNav.ts`, `tests/unit/islandNav.test.ts`. Pasos: rejilla de navegación por isla desde el heightfield (celda 2 m; transitable si pendiente < 35° y altura > −0,8 m); A* con 8 vecinos; replanificación cada 0,5 s como máximo y presupuesto de 2 búsquedas por tick en total. Atasco: si se mueve < 0,3 m en 2 s queriendo moverse → paso de recuperación escalonado (desvío lateral, replanificar, teletransporte invisible al nodo válido más cercano si nadie mira) (regla de `opengame-enemies`). Aceptación: en 20 semillas, desde cada spawn existe camino al desembarco; ningún esqueleto atascado > 4 s en una simulación de 5 min persiguiendo a un jugador scripted. Prueba: `npm test -- islandNav`.

**M9.2 · Base de enemigo y serpiente** — Archivos: `src/sim/enemies/enemyCommon.ts`, `snake.ts`, `tests/unit/snake.test.ts`. Pasos: estados `hidden|idle|aggro|attack|stunned|dead`; números §2.6; serpiente con lanzamiento (salto de 2 m), no sale de la isla. Aceptación: jugador a 6 m → aggro; a 1 m recibe 8 cada 1,4 s; sartén aturde. Prueba: `npm test -- snake`.

**M9.3 · Esqueleto** — Archivos: `src/sim/enemies/skeleton.ts`, `tests/unit/skeleton.test.ts`. Pasos: §2.6 con aviso de 0,6 s (estado `windup` visible en estado), cuerpo como cápsula kinemática con el mismo controlador de personaje; entra en agua ≤ 0,8 m; al morir: `EnemyKilled` + 12 huesos en el pool de restos; recomposición 30 %. Aceptación: un jugador que se queda quieto recibe 12 de daño cada golpe con 0,6 s de aviso; uno que camina alejándose nunca es alcanzado (velocidad 3,4 < 4,2); 4 golpes de remo (14) lo matan (45 HP → 4). Prueba: `npm test -- skeleton`.

**M9.4 · Spawner y daño al jugador** — Archivos: `src/sim/enemies/spawner.ts`, `src/sim/player/health.ts`, `tests/unit/health.test.ts`. Pasos: crear enemigos al cargar el mundo según `WorldSpec` (inactivos/"dormidos" mientras el jugador esté a > 120 m: no gastan CPU); salud del jugador, regeneración, K.O. y reaparición (§2.5). Aceptación: K.O. → reaparece en cubierta a los 8 s con 50 HP; la sim con 40 enemigos dormidos cuesta < 0,1 ms/tick extra. Prueba: `npm test -- health`.

**M9.5 · Vistas de enemigos** — Archivos: `src/client/render/views/enemyViews.ts`. Pasos: esqueleto con primitivas (cráneo esfera deformada, costillas toros, huesos cilindros) y animación procedural (andares a su propia cadencia, brazos en windup claramente levantados, traqueteo); serpiente `TubeGeometry` de 12 segmentos con ondulación por shader/CPU; muerte: el esqueleto se desmonta en piezas físicas (las del pool). Indicador de daño al jugador (viñeta roja breve). Aceptación: capturas `captures/M9/{skeleton-windup,snake-lunge,bones}.png`. Prueba: `capture.ts --milestone M9`.

**M9.6 · Balance con bot** — Archivos: `src/sim/bots/sailorBot.ts` (modo `explorer` lucha con remo: ataca si el enemigo está a < 2 m, retrocede durante el windup). Aceptación: 30 semillas: explorer gana ≥ 75 %, K.O.s medios por partida 0,3–1,5, tiempo medio 21–29 min. Si no, ajustar SOLO números de §2.6 en tuning y anotarlo en la review. Prueba: `npm run sim -- --seeds 1-30 --bot explorer`.

**Riesgos:** enemigos atascados, enemigos que deslizan sin animar, rendimiento de A*, dificultad injusta (sin aviso).
**Sonnet revisa:** `opengame-enemies` (alcance medido, atasco, el jugador supera al más rápido, cada enemigo ataca con su reloj, aviso), `opengame-depth` (los rivales avisan).
**Pasa si:** métricas del bot en rango y capturas legibles (el windup se lee a 10 m).

---

### M10 — Tiburones y kraken

**Objetivo jugable:** en mar abierto aparecen aletas que embisten el barco; a los 12 min puede llegar el kraken (50 %): tentáculos sobre la borda que golpean el casco; hay que defenderse a golpes mientras se parchea.

**M10.1 · Director** — Archivos: `src/sim/director/director.ts`, `tests/unit/director.test.ts`. Pasos: calendario de tormentas (de M3.1, ahora activado: viento, olas ×2,8, golpes de mar, rayos), ritmo de tiburones (§2.6) y tirada del kraken a 720 s con stream `director`. `__game.setTime(s)` avanza el director para pruebas. Aceptación: sobre 1000 semillas, kraken aparece en 50 % ±3 %; tormenta nunca a ±60 s del kraken; mismo calendario para misma semilla. Prueba: `npm test -- director`.

**M10.2 · Tiburón** — Archivos: `src/sim/enemies/shark.ts`, `tests/unit/shark.test.ts`. Pasos: §2.6; movimiento en el plano del agua (sin física Rapier: cinemática con dirección suavizada, círculo de radio 12 m alrededor del barco, embestida a 6 m/s); colisión con barco = evento propio (no Rapier); mordisco a nadadores; huir al recibir ≥ 10 de daño. Aceptación: 3 embestidas máx. por ataque; probabilidad de agujero 35 % ±3 % en 2000 embestidas simuladas; nunca entra a < 150 m de una isla. Prueba: `npm test -- shark`.

**M10.3 · Kraken** — Archivos: `src/sim/enemies/kraken.ts`, `tests/unit/kraken.test.ts`. Pasos: §2.6; tentáculos como enemigos con hitbox en espacio local del barco (para que el combate en cubierta funcione en `deckWorld`): cápsulas kinemáticas que suben por la borda en 1,2 s de aviso, golpean (agujero grande en la ranura más cercana bajo flotación + −10 estructura), bajan; 2 activos a la vez de 4; retirada. Aceptación: ignorado 80 s → 10–14 golpes; un bot que golpea al tentáculo activo más cercano con remo recibe ≤ 6 golpes y el kraken se retira antes de 60 s. Prueba: `npm test -- kraken`.

**M10.4 · Vistas** — Archivos: `src/client/render/views/enemyViews.ts` (tiburón, kraken), `src/client/render/fx/rain.ts`, `lightning.ts`. Pasos: aleta visible sobre el agua y sombra bajo ella; tiburón al embestir salta parcialmente; tentáculos `TubeGeometry` con ventosas (instancias), animación procedural (ondulación + enrollarse en la borda), ojo gigante que asoma a 20 m del barco; aviso: burbujas y oscurecimiento del agua alrededor (uniform en shader del océano); lluvia y rayos en tormenta. Aceptación: capturas `captures/M10/{shark-fin,kraken-rise,kraken-slam,storm}.png`. Prueba: `capture.ts --milestone M10`.

**M10.5 · Balance completo** — Archivos: ninguno nuevo (solo tuning + script). Pasos: `npm run sim -- --seeds 1-60 --bot explorer` con todo activado. Aceptación: victoria del bot 55–80 % (las personas lo harán mejor que el bot torpe o peor por el caos; objetivo humano ~60–70 %); de las derrotas, ≥ 40 % atribuibles al kraken cuando apareció (el kraken debe dar miedo); tiempo medio 21–29 min. Ajustes solo en tuning, documentados.

**Riesgos:** kraken injusto (sin aviso), tentáculos que atraviesan cubierta/jugador, tiburones invisibles (aleta no legible), tormenta + kraken solapados (prohibido por director).
**Sonnet revisa:** `opengame-enemies` (§"The boss and every special attack telegraph, and a skill beats them"), `opengame-depth` ("Boss health comes from the damage a player can deal": 40 HP / ~14 de remo = 3 golpes por tentáculo).
**Pasa si:** métricas en rango, aviso del kraken legible en captura, sin solapes.

---

### M11 — Instrumentos, mejoras, cosméticos y capa de eventos para co-op

**Objetivo jugable:** tocar la gaita atrae a los esqueletos (y a los tiburones); el tambor los pone a bailar; las mejoras cambian el barco de forma visible; te pruebas un sombrero de pollo en el espejo.

**M11.1 · Instrumentos** — Archivos: `src/sim/items/instruments.ts`, `tests/unit/instruments.test.ts`. Pasos: §2.8; `NoiseEmitted` con radio (nota sostenida +50 %); suscriptores en enemigos (aggro, bailar, dormir, ahuyentar tiburones); `noiseListeners` para jugadores (en v1: no-op que registra el evento; contador `stats.annoyedTeammates` siempre 0). Aceptación: gaita a 50 m de un esqueleto dormido → aggro; tambor: 50 % ±5 % de "bailar" en 1000 pruebas; trompeta ahuyenta tiburones 30 s. Prueba: `npm test -- instruments`.

**M11.2 · Mejoras** — Archivos: `src/sim/items/upgrades.ts`, `tests/unit/upgrades.test.ts`. Pasos: §2.8: aplicar mejora = modificar parámetros del barco a través de una capa de modificadores (`shipStats = base ⊕ upgrades[]`), nunca mutando tuning. Instalar: llevar la mejora al barco y E sobre el punto de instalación (≈ 2 s). Aceptación: cada mejora tiene su test numérico (p. ej. vela XL: velocidad en través +10–17 %; bomba: 12 L/s). Prueba: `npm test -- upgrades`.

**M11.3 · Cosméticos** — Archivos: `src/sim/items/cosmetics.ts`, `src/client/render/views/playerHandsView.ts` (mangas/guantes), `src/client/render/views/mirrorView.ts`. Pasos: equipar en el espejo de la bodega (E abre selector simple de ranura: cabeza, cara, manos); el espejo muestra un avatar procedural del jugador (cuerpo de primitivas) con los cosméticos; la sombra del jugador usa ese mismo avatar (visible solo en la pasada de sombras). Aceptación: capturas del espejo con 3 combinaciones. Prueba: `capture.ts --milestone M11`.

**M11.4 · Auditoría de la capa co-op** — Archivos: `tests/unit/multiplayerReady.test.ts`, `src/sim/simulation.ts` (si hace falta). Pasos: test que crea la sim con **2 jugadores** (`ScriptedInput` cada uno): uno al timón, otro achicando; ambos ven el mismo estado; eventos llevan `playerId`; ningún sistema usa `players[0]` fijo (grep en el test: falla si encuentra `players[0]` en `src/sim` salvo en `bots/`). Test de replay: grabar inputs de una partida de 5 min con bot, re-ejecutar y comparar `hashState` cada 600 ticks. Serialización: `JSON.stringify(state)` < 200 KB y round-trip sin pérdida de datos relevantes. Aceptación: todo verde. Prueba: `npm test -- multiplayerReady`.

**Riesgos:** lógica atada a "el jugador local", mejoras que mutan constantes globales, cosméticos que se ven por dentro en primera persona.
**Sonnet revisa:** `opengame-multiplayer` (una autoridad decide; mensajes acotados: comprobar que cada evento es pequeño y serializable), `opengame-characters` (cuerpo en primera persona nunca transparente/atravesado).
**Pasa si:** test de 2 jugadores y replay verdes.

---

### M12 — Audio

**Objetivo jugable:** el mar suena y cambia con el tiempo; el viento silba más fuerte con la velocidad; el barco cruje; cada golpe, martillazo y chorro de agua se oye desde donde ocurre; música de shanty que se pone tensa con el kraken; los instrumentos suenan (mal, a propósito).

**M12.1 · Motor y buses** — Archivos: `src/client/audio/audioEngine.ts`, `buses.ts`. Pasos: `AudioContext` creado en el primer gesto; buses `music/sfx/ambience/ui` → `DynamicsCompressor` + limitador (ganancia master −1 dBFS techo); `PannerNode` HRTF para sonidos 3D con el oyente en la cámara; pool de voces máx. 32 (roba la más silenciosa); volumen por bus desde ajustes. Aceptación: e2e: tras un clic, `__game.audio.state === 'running'`; medidor (AnalyserNode en master) devuelve RMS > 0 con el océano sonando. Prueba: `tests/e2e/audio.spec.ts`.

**M12.2 · Ambiente** — Archivos: `src/client/audio/ocean.ts`, `wind.ts`, `creaks.ts`. Pasos: olas = ruido rosa filtrado paso-banda con modulación lenta + "rompientes" cerca de islas; viento = ruido filtrado con frecuencia y ganancia según viento aparente; silbido en jarcia > 12 m/s; crujidos de madera (osciladores con FM breve + ruido) disparados por escora/aceleración; lluvia y truenos (ruido grave con envolvente larga, retraso según distancia del rayo). Aceptación: el RMS del bus de ambiente en tormenta > 2× que en calma (medido). Prueba: `audio.spec.ts`.

**M12.3 · Efectos** — Archivos: `src/client/audio/sfx.ts`. Pasos: un generador por evento de dominio: choque (golpe grave + astillas), `HoleOpened` (crack + chorro en bucle por agujero, volumen ∝ tamaño, se para al parchear), martillazos, cubo (chapoteo), ancla (cadena rápida + golpe seco), golpes por arma (sartén = "CLANG" metálico con parciales inarmónicos; remo = golpe de madera; guitarra = acorde roto), esqueleto (traqueteo de huesos), serpiente (siseo), tiburón (chapoteo), kraken (rugido grave sub-60 Hz + burbujas), UI. Variación ±8 % de tono y aleatorio de bolsa barajada (stream `fx` del cliente). Aceptación: cada tipo de evento de §1.4 relevante tiene sonido (test que recorre la lista y comprueba un handler registrado). Prueba: `npm test -- sfxCoverage` (unit sobre el mapa de handlers, sin AudioContext).

**M12.4 · Música e instrumentos** — Archivos: `src/client/audio/music.ts`, `instruments.ts`. Pasos: secuenciador por compases (lookahead 100 ms con `currentTime`): shanty en Re dórico, 96 bpm, capas (bajo, acordeón sintetizado, percusión) que entran según intensidad (0 calma, 1 isla con enemigos, 2 tormenta, 3 kraken); transiciones en el compás. Instrumentos tocables: gaita (dron + melodía de cuadradas con vibrato), tambor (ruido + seno grave), acordeón (dientes de sierra desafinados), trompeta (cuadrada filtrada con ataque), guitarra/ukelele (Karplus-Strong). Aceptación: ningún clic/pop audible (envolventes ≥ 5 ms); la música cambia de capa al emitirse `KrakenWarning` en ≤ 1 compás. Prueba: `audio.spec.ts` comprueba el cambio de estado del secuenciador.

**Riesgos:** audio que no arranca (autoplay), saturación, demasiados nodos (fugas), sonidos que no se oyen por distancia.
**Sonnet revisa:** `opengame-audio` ("Agents measure; a person listens": Sonnet NO puede declarar que suena bien; graba 30 s con `MediaRecorder` desde el master a `captures/M12/*.webm` para que lo escuche una persona y lo marca como pendiente humano). Comprueba picos < −1 dBFS y que el recuento de nodos no crece en 10 min.
**Pasa si:** medidas en rango y grabaciones disponibles; la escucha humana queda como nota de M14.

---

### M13 — Menú, HUD, pausa y ajustes

**Objetivo jugable:** pantalla de título sobre el mar vivo, "Zarpar" empieza la partida en ≤ 1 clic, semilla opcional, pausa con Esc/P, ajustes que persisten en `localStorage` (solo ajustes, no partidas), resultados al final con "Otra vez".

**M13.1 · Título** — Archivos: `src/client/ui/menu.ts`, `styles.css`. Pasos: el mundo real de fondo (cámara lenta orbitando el barco al atardecer), título "¿Llegamos Ya, Capitán?", botones Zarpar / Semilla / Ajustes / Cómo jugar; navegable con teclado (flechas + Enter) y ratón; el primer clic desbloquea audio y pointer lock. Aceptación: e2e: desde carga en frío, clic en "Zarpar" → `phase==='playing'` y pointer lock pedido. Prueba: `tests/e2e/menu.spec.ts`.

**M13.2 · HUD final** — Archivos: `src/client/ui/hud.ts`, `compass.ts`. Pasos: escalado desde una unidad (`--u = min(vw,vh)/100`); brújula, distancia al puerto, reloj de partida, agua (barra con umbrales), estructura, tablas, inventario, HP, indicador de interacción, avisos (vía de agua, tormenta, kraken) con texto + icono (no solo color); modo "sin HUD" (H). Aceptación: capturas a 1280×720, 1920×1080 y 2560×1080 sin texto cortado ni solapado (Playwright comprueba que las cajas de los elementos del HUD no se solapan y están dentro de la ventana). Prueba: `tests/e2e/hud.spec.ts`.

**M13.3 · Pausa y ajustes** — Archivos: `src/client/ui/pause.ts`, `settings.ts`. Pasos: Esc libera el pointer lock → pausa (sim detenida, audio atenuado); P también pausa. Ajustes desde un esquema único: sensibilidad (0,0005–0,006), invertir Y, FOV (60–100), roll de cámara (0–100 %), volúmenes por bus, calidad (Baja/Media/Alta: pixel ratio 0,75/1/min(dpr,1,5), sombras 1024/2048/2048, densidad del océano, vegetación 40/70/100 %), sacudida de cámara (0–100 %), subtítulos de sonidos importantes (on/off). Reasignación de teclas con intercambio si hay conflicto. Persistencia en `localStorage` con versión de esquema. Aceptación: cambiar FOV y recargar → persiste; asignar W a "saltar" intercambia con la acción anterior de saltar. Prueba: `tests/e2e/settings.spec.ts`.

**M13.4 · Resultados y "Cómo jugar"** — Archivos: `src/client/ui/results.ts`, `menu.ts`. Pasos: §2.9; cinemática de 5 s (victoria: banda de música en el puerto y fuegos artificiales; derrota: el barco se hunde con la cámara en el mástil) y luego resultados; "Otra vez" (nueva semilla), "Misma semilla", "Menú". Cómo jugar: 1 pantalla con controles y 4 consejos ("Las tablas tapan agujeros. Mantén E."). Aceptación: e2e completo: título → jugar → forzar derrota → resultados → "Otra vez" → `phase==='playing'` con semilla distinta, sin recarga de página y sin fugas (número de geometrías en `renderer.info.memory` vuelve al ±5 % tras 3 reinicios). Prueba: `tests/e2e/flow.spec.ts`.

**Riesgos:** clic que no inicia, pausa que no detiene la sim, fugas al reiniciar, HUD ilegible en ultrapanorámico.
**Sonnet revisa:** `opengame-front-end` (la pulsación que empieza el juego lo empieza; ajustes desde un esquema; texto nunca cortado; pausa/resultados/reintento), `opengame-accessibility` (subtítulos, color no como única señal, reducción de movimiento vía sacudida/roll).
**Pasa si:** flujo e2e completo verde y capturas de HUD limpias en 3 resoluciones.

---

### M14 — Pulido, rendimiento, estabilidad y verificación final

**M14.1 · Sonda de rendimiento** — Archivos: `scripts/perf-probe.ts`. Pasos: con Chromium (si hay GPU real en la máquina de prueba, `PW_CHROMIUM` con `--use-gl=egl`; si no, solo medir CPU), ruta fija: 60 s navegando + 30 s en isla con 6 enemigos + 30 s kraken; recoge tiempos de `sim` por tick y de CPU de render por frame (`performance.now` alrededor de `renderer.render`), draw calls, triángulos, geometrías/texturas. Presupuestos: sim p95 < 3 ms/tick, p99 < 5 ms; CPU de render p95 < 6 ms; draw calls p95 < 250; triángulos < 800 k; memoria JS estable (±10 % entre minuto 2 y 10). Aceptación: informe JSON en `captures/M14/perf.json` dentro de presupuesto. Nota: el objetivo de 60 fps en GPU de portátil lo valida una persona en hardware real con el overlay de `__game.perf()` (pendiente humano explícito).

**M14.2 · Optimización** — Archivos: según lo que diga la sonda (una tarea `M14.2x` por hallazgo, máx. 200 líneas cada una). Candidatos: instanciar vegetación/rocas, fusionar geometrías estáticas de cubierta, reducir anillos del océano en calidad Baja, precompilar materiales al cargar (`renderer.compile`), no regenerar PMREM más de 1 vez/10 s, pools para partículas y restos.

**M14.3 · Estabilidad y soak** — Archivos: `scripts/soak.ts`, `src/client/main.ts` (guardias). Pasos: 3 partidas completas seguidas con bot `explorer` en el navegador (VITE_TEST, step acelerado con `step(600)` por iteración) + pérdida de contexto WebGL simulada (`WEBGL_lose_context`) con recuperación o mensaje claro; cambio de pestaña (visibilitychange → pausa); redimensionado brusco 20 veces. Guardias: try/catch en el bucle que registra el error con estado (tick, semilla) en `localStorage` y muestra pantalla "Algo se rompió — semilla X, tick Y" (nunca recarga silenciosa); comprobaciones `NaN` en la pose del barco y del jugador cada tick (si aparece: evento `SimFault`, se cuenta como fallo en tests). Aceptación: 0 errores de consola, 0 `SimFault`, 0 recargas; memoria estable. Prueba: `npx tsx scripts/soak.ts`.

**M14.4 · Build de producción** — Archivos: `tests/e2e/prod.spec.ts`. Pasos: `npm run build` sin `VITE_TEST`; servir `dist/`; comprobar `window.__game === undefined`, que no hay `console.error`, que el tamaño de `dist/` < 3 MB (gzip) y que la página llega a menú en < 3 s en local. Aceptación: verde.

**M14.5 · Pasada de aspecto** — Archivos: `src/client/render/*` (una tarea por hallazgo). Pasos: Sonnet genera capturas de 12 momentos fijos (`capture.ts --milestone M14`: salida al amanecer, isla mediana de cerca, bodega inundada al 40 %, tormenta, kraken, puerto al llegar, etc.) y las puntúa contra la referencia escrita (§1.8 + "realista estilizado, luz cinematográfica, colores naturales limpios") siguiendo `opengame-quality-bar` y `opengame-look`; convierte cada "falla" en tarea `M14.5x`.

**M14.6 · Verificación final como jugador** — Archivos: `tests/e2e/full-playthrough.spec.ts`, `reviews/M14.md`. Pasos: partida completa con **input real** de teclado/ratón (Playwright) guiada por un guion que usa el estado solo para decidir (no para teletransportar): título → zarpar → ir al timón → navegar → anclar en una isla → nadar → coger un objeto → volver → choque provocado → parchear → achicar → llegar al puerto (si el guion tarda demasiado, permitido `teleportShip` SOLO en el tramo de mar vacío, documentado). Revisión de la lista de "pendiente humano": escucha del audio, 60 fps en portátil, sensación de mareo, gracia del combate.
- Aceptación final del proyecto: `npm run check` verde, soak limpio, perf dentro de presupuesto, playthrough real verde, 200 semillas válidas, métricas del bot en rango (§M10.5), `reviews/M14.md` con PASA y la lista de verificaciones humanas pendientes explícita.

**Riesgos:** optimizar a ciegas, "verde" que no prueba nada, regresiones de aspecto al optimizar.
**Sonnet revisa:** `opengame-performance`, `opengame-stability`, `opengame-verification`, `opengame-quality-bar`, `opengame-capture`.

---

## 6. Matriz rápida de pruebas por hito

| Hito | Unit (Node) | E2E (Chromium) | Capturas | Bot headless |
|---|---|---|---|---|
| M0 | rng, core, simulation | smoke | m0.png | hash estable |
| M1 | waves | waves-coherence | 8 presets | — |
| M2 | shipShape, floating | ship-float | outside/deck/hold | — |
| M3 | weather, sail, rudder, anchor | sailing | vela | — |
| M4 | deckWorld, character, interaction, boarding | walk (input real) | deck/helm/hold/swim | — |
| M5 | worldGen (200 semillas), islands, collisions | world (draw calls) | start/island/port/aerial | scene-audit |
| M6 | hull, flooding, inventory, repair, rules | core-loop | holes/flood | sailor 30 semillas |
| M7 | loot, chests, boarding | — | showcase | explorer 30 semillas |
| M8 | melee, damage | combat | golpes (frames) | — |
| M9 | islandNav, snake, skeleton, health | — | enemigos | explorer |
| M10 | director, shark, kraken | — | shark/kraken/storm | explorer 60 semillas |
| M11 | instruments, upgrades, multiplayerReady | — | espejo | replay |
| M12 | sfxCoverage | audio | grabaciones .webm | — |
| M13 | — | menu, hud, settings, flow | HUD 3 resoluciones | — |
| M14 | — | prod, full-playthrough | 12 momentos | soak, perf |

## 7. Lista de verificaciones que ningún agente puede cerrar (las firma una persona)

1. 60 fps estables en un portátil normal (GPU integrada) en calidad Media.
2. El audio suena bien, sin chasquidos, y la mezcla deja oír lo importante (chorro de agua, aviso del kraken).
3. La cámara en cubierta con oleaje no marea con el roll al 50 %.
4. El combate es torpe-gracioso y no frustrante.
5. Una partida real dura 20–30 min y se siente tensa al final.

---

## Erratas (decididas por Sonnet durante la ejecución)

- **M2.4(d):** el rango «0,4–0,9 m de hundimiento con 3000 L» es físicamente imposible para un casco de 14 m y 12 t (línea de flotación ≈ 52 m²: 3 m³ hunden ≈ 0,06 m). El test mide ahora 0,03–0,12 m. El hundimiento visible por inundación (M6.2) se logra con `TUNING.ship.floodMassFactor = 8`: el agua en la bodega cuenta como 8× su masa en la física, de modo que 3000 L hunden ≈ 0,45 m. Es una decisión de jugabilidad, no de física realista.
- **M2.4(c):** la altura del «centro» se mide con el punto de la flotación de diseño (quilla + 1,6 m), no con el origen en la quilla. Con ese punto, el rango [−2, +3] m se cumple (medido: −1,56 / +2,59).
- **M4.2 («caminar 5 s»):** «recorre 21 m ±1 o choca con la barandilla». Los 21 m no caben en un barco de 14 m. El criterio válido es recorrer lo que permite la cubierta hasta la barandilla de proa sin atravesarla (medido: 10,58 m y parada contra la barandilla, holgura 0,0201 m = offset del controlador). Decidido por el coordinador.
- **M4.2 (bodega):** la altura de la bodega `TUNING.ship.holdHeightM` sube de 1,8 a 2,2 m. Con 1,8 m y una losa de cubierta de 0,2 m quedaban 1,6 m libres, menos que la cápsula de 1,8 m de §2.5, y el jugador no podía bajar a la bodega. Con 2,2 m quedan 2,0 m y el suelo está en y = 0,8 m. El criterio de bajar con W en ≤ 4 s se mantiene: medido 0,83 s, pies a y = 0,820 m (suelo + offset 0,02). Decidido por el coordinador.
