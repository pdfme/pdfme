import { spawnSync } from 'node:child_process';
import * as path from 'node:path';
import { fileURLToPath } from 'node:url';

const packageRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const banEvalFlag = '--disallow-code-generation-from-strings';

type ZodConfig = { jitless?: boolean };

type JitlessReport = { isSet: boolean; value: boolean | null };

const toReport = (config: ZodConfig): JitlessReport => ({
  isSet: 'jitless' in config,
  value: config.jitless ?? null,
});

const jitlessStates: [string, ZodConfig][] = [
  ['unset', {}],
  ['false', { jitless: false }],
  ['true', { jitless: true }],
];

/**
 * Runs `body` in a fresh Node process that can import src/schema.ts. Zod caches its eval probe
 * per process and reads its configuration while schemas are constructed, so an in-process test
 * could not tell the cases apart. `banEval` uses the V8 flag, not a mock.
 */
const runInNode = <T>(body: string, { banEval = false, config = {} as ZodConfig } = {}): T => {
  const script = `
    import { registerHooks } from 'node:module';
    import { pathToFileURL } from 'node:url';
    import { z } from 'zod';
    const src = pathToFileURL(${JSON.stringify(path.join(packageRoot, 'src'))}).href + '/';
    registerHooks({
      resolve: (specifier, context, next) =>
        next(
          context.parentURL?.startsWith(src) && specifier.startsWith('./')
            ? specifier.replace(/\\.js$/, '.ts')
            : specifier,
          context,
        ),
    });
    const importSchemas = () => import(src + 'schema.ts');
    z.config(${JSON.stringify(config)});
    ${body}
  `;
  const { status, stdout, stderr } = spawnSync(
    process.execPath,
    [...(banEval ? [banEvalFlag] : []), '--input-type=module', '--eval', script],
    {
      cwd: packageRoot,
      encoding: 'utf8',
      env: { ...process.env, NODE_OPTIONS: '' },
      timeout: 20000,
    },
  );
  if (status !== 0) throw new Error(stderr || 'the Node process did not finish');
  return JSON.parse(stdout) as T;
};

const countFunctionCalls = `
  const NativeFunction = Function;
  let evalAllowed = true;
  try { new NativeFunction(''); } catch { evalAllowed = false; }
  let calls = 0;
  let compiled = 0;
  const count = (args) => {
    calls++;
    // Zod's eval probe has an empty body.
    if (args.at(-1)) compiled++;
  };
  globalThis.Function = new Proxy(NativeFunction, {
    apply: (target, self, args) => (count(args), Reflect.apply(target, self, args)),
    construct: (target, args) => (count(args), Reflect.construct(target, args)),
  });
`;

// JSON drops undefined, so the presence of the key is reported on its own.
const reportJitless = `({
  isSet: Object.hasOwn(z.config(), 'jitless'),
  value: z.config().jitless ?? null,
})`;

describe('PDFme schemas under a policy that forbids eval (#1738)', { timeout: 30000 }, () => {
  test.each([
    ['allowed', false],
    ['forbidden', true],
  ])('construct and validate without calling Function when eval is %s', (_, banEval) => {
    const report = runInNode(
      `${countFunctionCalls}
      const { Template, UIOptions } = await importSchemas();
      const callsAtImport = calls;
      const field = { name: 'a', type: 'text', position: { x: 0, y: 0 }, width: 1, height: 1 };
      const parseTemplate = (schema) => Template.safeParse({
        basePdf: { width: 1, height: 1, padding: [0, 0, 0, 0] },
        schemas: [[schema]],
      });
      const issue = ({ error }) => error?.issues[0].path.join('.') ?? 'valid';
      const results = [
        parseTemplate(field),
        parseTemplate({ ...field, width: '1' }),
        UIOptions.safeParse({ zoomLevel: 1, lang: 'en' }),
        UIOptions.safeParse({ zoomLevel: 'big' }),
      ].map(issue);
      console.log(JSON.stringify({ evalAllowed, callsAtImport, results, calls }));`,
      { banEval },
    );

    expect(report).toEqual({
      evalAllowed: !banEval,
      callsAtImport: 0,
      results: ['valid', 'schemas.0.0.width', 'valid', 'zoomLevel'],
      calls: 0,
    });
  });

  test.each(jitlessStates)('leave jitless as it was when it is %s', (_, config) => {
    const after = runInNode<JitlessReport>(
      `await importSchemas();
      console.log(JSON.stringify(${reportJitless}));`,
      { config },
    );

    expect(after).toEqual(toReport(config));
  });

  test.each(jitlessStates)(
    'leave jitless as it was when it is %s and constructing a schema throws',
    (_, config) => {
      const report = runInNode<{ message: string; seen: unknown; after: JitlessReport }>(
        `let seen;
        const postProcessor = () => {
          seen = z.config().jitless;
          throw new Error('construction failed');
        };
        z.config({ postProcessor });
        const message = await importSchemas().then(() => 'imported', (error) => error.message);
        console.log(JSON.stringify({ message, seen, after: ${reportJitless} }));`,
        { config },
      );

      expect(report).toEqual({
        message: 'construction failed',
        seen: true,
        after: toReport(config),
      });
    },
  );

  test.each(jitlessStates)(
    'load when the application has frozen its configuration and jitless is %s',
    (_, config) => {
      const report = runInNode<{ valid: boolean; after: JitlessReport }>(
        `z.object({}); // Zod registers its memoizer with the first object schema.
        Object.freeze(z.config());
        const { Size } = await importSchemas();
        const valid = Size.safeParse({ width: 1, height: 1 }).success;
        console.log(JSON.stringify({ valid, after: ${reportJitless} }));`,
        { config },
      );

      expect(report).toEqual({ valid: true, after: toReport(config) });
    },
  );

  test("do not turn off JIT for the application's own schemas", () => {
    const compiledByOwnSchema = (config: ZodConfig) =>
      runInNode<number>(
        `${countFunctionCalls}
        await importSchemas();
        compiled = 0;
        z.object({ own: z.string() }).parse({ own: 'x' });
        console.log(compiled);`,
        { config },
      );

    expect(compiledByOwnSchema({})).toBe(1);
    expect(compiledByOwnSchema({ jitless: true })).toBe(0);
  });
});
