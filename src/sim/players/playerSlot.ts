import type { PlayerId } from '../../shared/types';
import type { EntityId } from '../core/entityIds';
import type { InputSource } from './inputFrame';

/** Jugador conectado a la partida: identidad, entidad y de dónde llegan sus entradas. */
export interface PlayerSlot {
  id: PlayerId;
  entityId: EntityId;
  inputSource: InputSource;
  /** Ids de cosméticos equipados (visibles en el espejo y en primera persona). */
  cosmetics: string[];
  /** true si este jugador es el controlado por el cliente local (cámara y HUD). */
  isLocal: boolean;
}
