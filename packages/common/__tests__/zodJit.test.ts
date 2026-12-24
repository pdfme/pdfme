import { z } from 'zod';
import { withoutZodJit } from '../src/zodJit.js';

const original = { ...z.config() };

const resetConfig = (config: Record<string, unknown> = {}) => {
  const current = z.config() as Record<string, unknown>;
  Object.keys(current).forEach((key) => delete current[key]);
  Object.assign(current, config);
};

afterEach(() => resetConfig(original));

describe('withoutZodJit', () => {
  describe.each([
    ['unset', {}],
    ['undefined', { jitless: undefined }],
    ['false', { jitless: false }],
    ['true', { jitless: true }],
  ])('when jitless was %s', (_, initial) => {
    test('disables JIT during the build and restores the configuration afterwards', () => {
      resetConfig(initial);

      const seen = withoutZodJit(() => z.config().jitless);

      expect(seen).toBe(true);
      expect(z.config()).toStrictEqual(initial);
    });

    test('restores the configuration and rethrows when the build throws', () => {
      resetConfig(initial);
      const error = new Error('broken schema');

      expect(() =>
        withoutZodJit(() => {
          throw error;
        }),
      ).toThrow(error);
      expect(z.config()).toStrictEqual(initial);
    });
  });

  test('restores the configuration only after the outermost build when nested', () => {
    resetConfig({ jitless: false });

    const seen = withoutZodJit(() => {
      withoutZodJit(() => undefined);
      return z.config().jitless;
    });

    expect(seen).toBe(true);
    expect(z.config()).toStrictEqual({ jitless: false });
  });

  test('returns the built value and leaves other configuration alone', () => {
    const customError = () => 'custom';
    const localeError = () => 'locale';
    const built = {};
    resetConfig({ customError });

    const result = withoutZodJit(() => {
      // Zod itself registers settings while schemas are constructed.
      z.config({ localeError });
      return built;
    });

    expect(result).toBe(built);
    expect(z.config()).toStrictEqual({ customError, localeError });
  });
});
