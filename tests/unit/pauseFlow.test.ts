import { describe, expect, it } from 'vitest';
import { nextPhase } from '../../src/client/ui/pause';
import { parseSeed } from '../../src/client/ui/menu';

describe('fases de la aplicación', () => {
  it('Zarpar empieza la partida; el título ignora lo que no sea Zarpar', () => {
    expect(nextPhase('menu', 'start')).toBe('playing');
    expect(nextPhase('menu', 'escape')).toBe('menu');
    expect(nextPhase('menu', 'toggle')).toBe('menu');
  });

  it('Esc y la pérdida del bloqueo pausan; P alterna', () => {
    expect(nextPhase('playing', 'escape')).toBe('paused');
    expect(nextPhase('playing', 'lockLost')).toBe('paused');
    expect(nextPhase('playing', 'toggle')).toBe('paused');
    expect(nextPhase('playing', 'resume')).toBe('playing');
  });

  it('en pausa, P y Seguir reanudan; Esc no reanuda por error', () => {
    expect(nextPhase('paused', 'toggle')).toBe('playing');
    expect(nextPhase('paused', 'resume')).toBe('playing');
    expect(nextPhase('paused', 'escape')).toBe('paused');
    expect(nextPhase('paused', 'lockLost')).toBe('paused');
  });

  it('Menú vuelve al título desde la pausa', () => {
    expect(nextPhase('paused', 'toMenu')).toBe('menu');
    expect(nextPhase('playing', 'toMenu')).toBe('menu');
  });
});

describe('semilla del título', () => {
  it('vacía es aleatoria; un número se usa tal cual', () => {
    expect(parseSeed('')).toBeNull();
    expect(parseSeed('   ')).toBeNull();
    expect(parseSeed(' 4242 ')).toBe(4242);
  });

  it('otro texto da un hash estable dentro del rango de semillas', () => {
    const a = parseSeed('la ballena');
    expect(a).toBe(parseSeed('la ballena'));
    expect(a).toBeGreaterThanOrEqual(1);
    expect(a).toBeLessThanOrEqual(2 ** 31 - 2);
    expect(parseSeed('0')).toBeGreaterThanOrEqual(1);
  });
});
