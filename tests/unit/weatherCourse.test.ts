import { describe, expect, it } from 'vitest';
import { Simulation } from '../../src/sim/simulation';
import { Weather } from '../../src/sim/world/weather';
import { courseToPortRad, generateWorld } from '../../src/sim/world/worldGen';
import { TUNING } from '../../src/shared/tuning';

// Rumbo al puerto calculado desde el mundo (M5.1): el viento ya no usa una constante provisional.
describe('rumbo salida→puerto para el viento (M6.8)', () => {
  it('coincide con atan2 del vector salida→puerto en convenio (x, z)', () => {
    for (const seed of [1, 2, 7, 21]) {
      const spec = generateWorld(seed);
      const expected = Math.atan2(spec.port.z - spec.start.z, spec.port.x - spec.start.x);
      expect(courseToPortRad(spec)).toBeCloseTo(expected, 12);
    }
  });

  it('no es la constante provisional π/2 en las semillas de prueba', () => {
    const courses = [1, 2, 7, 21].map((seed) => courseToPortRad(generateWorld(seed)));
    expect(courses.some((c) => Math.abs(c - Math.PI / 2) > 1e-3)).toBe(true);
  });

  it('la constante provisional ya no existe en TUNING', () => {
    expect('courseToPortRad' in TUNING.weather).toBe(false);
  });

  it('la sim y una Weather independiente dan el mismo viento y el mismo calendario de tormentas', async () => {
    for (const seed of [1, 7]) {
      const sim = await Simulation.create(seed);
      const course = courseToPortRad(generateWorld(seed));
      const ref = Weather.create(seed, { courseToPortRad: course });
      const simWeather = (sim as unknown as { stormCalendar: Weather }).stormCalendar;
      expect(simWeather.calendar).toEqual(ref.calendar);
      expect(sim.getState().controls.wind.dirRad).toBeCloseTo(ref.wind().dirRad, 12);
      sim.dispose();
    }
  });
});
