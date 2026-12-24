import { z } from 'zod';

/**
 * Constructs Zod schemas with JIT turned off. Zod otherwise probes for eval and compiles parsers
 * with `new Function`, which a Content Security Policy without 'unsafe-eval' reports as a
 * violation even when Zod catches the error.
 *
 * Zod reads `jitless` when a schema is constructed, and keeps it in one object on `globalThis`
 * that every Zod copy on the page shares. The previous value is therefore restored right away,
 * also when `build` throws, so the application's own schemas keep their JIT setting.
 *
 * This does not cover `zod/compile`: an application that imports it opts every schema in to
 * code generation, and has to set `jitless` itself.
 */
export const withoutZodJit = <T>(build: () => T): T => {
  const config = z.config();
  const wasSet = Object.prototype.hasOwnProperty.call(config, 'jitless');
  const { jitless } = config;
  try {
    z.config({ jitless: true });
  } catch {
    // The application has locked its configuration (Object.freeze), so its own setting applies.
    return build();
  }
  try {
    return build();
  } finally {
    if (wasSet) z.config({ jitless });
    else delete config.jitless;
  }
};
