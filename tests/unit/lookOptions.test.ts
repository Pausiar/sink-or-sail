import { describe, expect, it } from 'vitest';
import { LocalInput } from '../../src/client/input/localInput';

describe('ajustes de mirada (M13.3)', () => {
  it('la sensibilidad escala el giro y invertir Y cambia su signo', () => {
    const input = new LocalInput(() => new Set<string>(), 0.0022);
    input.onMouseMove(10, 20);
    const normal = input.sample(0);
    expect(normal.lookYawDelta).toBeCloseTo(-10 * 0.0022, 10);
    expect(normal.lookPitchDelta).toBeCloseTo(-20 * 0.0022, 10);

    input.setLookOptions(0.004, true);
    input.onMouseMove(10, 20);
    const inverted = input.sample(1);
    expect(inverted.lookYawDelta).toBeCloseTo(-10 * 0.004, 10);
    expect(inverted.lookPitchDelta).toBeCloseTo(20 * 0.004, 10);
  });
});
