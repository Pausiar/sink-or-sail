# NOTAS

## Pendiente

## Decisiones
- M0.1: `package.json` con `"type": "module"`. Scripts de §1.10 definidos; `purity`, `sim`, `check`, `e2e` apuntan a archivos que crean tareas posteriores.
- M0.3: `EventBus.drain()` entrega los eventos a los `on(type)` al drenar (no al emitir) y devuelve la lista; `TICK_HZ` vive en `clock.ts` (no en `tuning.ts`) por indicación de la tarea. `hashState` omite claves `undefined`. `GamePhase` = lobby|playing|ended (elección simple, ampliar en su hito).
