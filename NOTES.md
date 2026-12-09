# NOTAS

## Pendiente

## Decisiones
- M0.1: `package.json` con `"type": "module"`. Scripts de §1.10 definidos; `purity`, `sim`, `check`, `e2e` apuntan a archivos que crean tareas posteriores.
- M0.3: `EventBus.drain()` entrega los eventos a los `on(type)` al drenar (no al emitir) y devuelve la lista; `TICK_HZ` vive en `clock.ts` (no en `tuning.ts`) por indicación de la tarea. `hashState` omite claves `undefined`. `GamePhase` = lobby|playing|ended (elección simple, ampliar en su hito).
- M0.4: `PlayerInputFrame` sigue la lista de PLAN.md §1.5 (moveX, moveZ, lookYawDelta, lookPitchDelta, jump, sprint, crouch, primary, secondary, interact, drop, throw, slot, anchorToggle, sailDelta, steerDelta), no la lista mínima de la tarea (moveY no existe; el plan usa moveZ). `InputSource` y `ScriptedInput` viven en `inputFrame.ts`. El ángulo del spinner se guarda en `SimulationState` (extiende `GameState` dentro de `simulation.ts`, sin tocar `state.ts`). Constantes en `src/shared/tuning.ts` (`TUNING.spinnerSpeedRadPerS`, `TUNING.gravityY`).
- M0.5: `main.ts` usa `MAX_STEPS_PER_FRAME=5` y `MAX_FRAME_DELTA_S=0.25` como constantes locales (guardas del bucle del plan §1.3, no números de diseño). `events()` devuelve `[]` porque `Simulation` aún no expone cola de eventos. `ready` se pone a true tras el primer render. El 404 de `/favicon.ico` en consola es del `index.html` (sin icono), pendiente de añadir `<link rel="icon" href="data:,">`.
- M0.7: `scripts/sim-run.ts` declara localmente el tipo mínimo de `process` porque `@types/node` no está instalado (no se instaló: fuera de alcance). Si se quiere, añadir `@types/node` en una tarea aparte y quitar la declaración.
