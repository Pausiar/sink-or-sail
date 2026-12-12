import { describe, expect, it } from 'vitest';
import { alertsOf } from '../../src/client/ui/alerts';
import { RunStats, cinematicLine, formatClock, rankOf } from '../../src/client/ui/results';
import type { SimEvent } from '../../src/sim/simulation';

const ev = (type: string): SimEvent => ({ type, tick: 0, timeS: 0 }) as unknown as SimEvent;

describe('rango cómico (§2.9)', () => {
  it('la derrota siempre es "Comida de peces"', () => {
    expect(rankOf('lost', 100, 60)).toBe('Comida de peces');
  });

  it('victoria: Almirante con estructura ≥ 80 y menos de 25 min; si no, Capitán o Grumete', () => {
    expect(rankOf('won', 80, 1499)).toBe('Almirante');
    expect(rankOf('won', 80, 1500)).toBe('Capitán');
    expect(rankOf('won', 79, 600)).toBe('Capitán');
    expect(rankOf('won', 40, 600)).toBe('Capitán');
    expect(rankOf('won', 39, 600)).toBe('Grumete');
  });
});

describe('formato y textos', () => {
  it('el reloj es mm:ss sin pasarse de los segundos', () => {
    expect(formatClock(0)).toBe('00:00');
    expect(formatClock(59.9)).toBe('00:59');
    expect(formatClock(754)).toBe('12:34');
    expect(formatClock(-5)).toBe('00:00');
  });

  it('la cinemática dice lo que pasó', () => {
    expect(cinematicLine('won')).toBe('Llegada al puerto');
    expect(cinematicLine('lost')).toBe('El barco se hunde');
  });
});

describe('estadísticas de la partida', () => {
  it('cuenta agujeros, parches y enemigos abatidos a partir de los eventos', () => {
    const stats = new RunStats();
    stats.onEvents([ev('HoleOpened'), ev('HoleOpened'), ev('HolePatched'), ev('EnemyKilled'), ev('ShipContact')]);
    stats.onEvents([ev('EnemyKilled')]);
    expect(stats.holesOpened).toBe(2);
    expect(stats.holesPatched).toBe(1);
    expect(stats.enemiesKilled).toBe(2);
  });

  it('el kraken: no apareció, repelido (se retiró) o ganó (apareció y se perdió sin retirada)', () => {
    const none = new RunStats();
    expect(none.kraken('lost')).toBe('no apareció');
    const repelled = new RunStats();
    repelled.onEvents([ev('KrakenWarning'), ev('KrakenRetreat')]);
    expect(repelled.kraken('won')).toBe('repelido');
    const won = new RunStats();
    won.onEvents([ev('KrakenWarning')]);
    expect(won.kraken('lost')).toBe('ganó');
  });
});

describe('avisos del HUD', () => {
  it('tormenta y kraken con su texto; el kraken en el agua sustituye al aviso', () => {
    expect(alertsOf({ storm: false, krakenWarn: false, krakenOn: false })).toEqual([]);
    expect(alertsOf({ storm: true, krakenWarn: false, krakenOn: false })).toEqual([{ id: 'storm', text: 'TORMENTA' }]);
    expect(alertsOf({ storm: false, krakenWarn: true, krakenOn: false })).toEqual([{ id: 'kraken', text: 'AVISO: KRAKEN' }]);
    const both = alertsOf({ storm: true, krakenWarn: true, krakenOn: true });
    expect(both.map((a) => a.id)).toEqual(['storm', 'kraken']);
    expect(both[1]!.text).toBe('KRAKEN EN EL AGUA');
  });
});
