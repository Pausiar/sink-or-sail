/** Entrada de un jugador en un tick. Solo datos planos: sin objetos de DOM. */
export interface PlayerInputFrame {
  /** Movimiento lateral (-1..1). */
  moveX: number;
  /** Movimiento hacia delante/atrás (-1..1). */
  moveZ: number;
  /** Giro de cámara en yaw (rad) en este tick. */
  lookYawDelta: number;
  /** Giro de cámara en pitch (rad) en este tick. */
  lookPitchDelta: number;
  jump: boolean;
  sprint: boolean;
  crouch: boolean;
  primary: boolean;
  secondary: boolean;
  interact: boolean;
  drop: boolean;
  throw: boolean;
  /** Consumir (clic derecho, M7.3): nivel mientras está pulsado; la sim usa el flanco para banana y ron. */
  consume: boolean;
  /** Slot de inventario a seleccionar (0–4), o -1 si no cambia. */
  slot: number;
  anchorToggle: boolean;
  /** Cambio de vela (-1/0/1). */
  sailDelta: number;
  /** Cambio de timón (-1/0/1). */
  steerDelta: number;
  /** Ranura cosmética a equipar o quitar en el espejo (0 cabeza, 1 cara, 2 manos; -1 ninguna) (M11.3). */
  cosmeticSlot: number;
}

/** Frame sin ninguna acción pulsada. */
export function emptyInputFrame(): PlayerInputFrame {
  return {
    moveX: 0,
    moveZ: 0,
    lookYawDelta: 0,
    lookPitchDelta: 0,
    jump: false,
    sprint: false,
    crouch: false,
    primary: false,
    secondary: false,
    interact: false,
    drop: false,
    throw: false,
    consume: false,
    slot: -1,
    anchorToggle: false,
    sailDelta: 0,
    steerDelta: 0,
    cosmeticSlot: -1,
  };
}

/** Fuente de entrada de un jugador: devuelve el frame de cada tick. */
export interface InputSource {
  sample(tick: number): PlayerInputFrame;
}

/** Fuente de pruebas: frames parciales indexados por tick; lo no indicado es frame vacío. */
export class ScriptedInput implements InputSource {
  constructor(private readonly frames: Record<number, Partial<PlayerInputFrame>>) {}

  sample(tick: number): PlayerInputFrame {
    return { ...emptyInputFrame(), ...this.frames[tick] };
  }
}
