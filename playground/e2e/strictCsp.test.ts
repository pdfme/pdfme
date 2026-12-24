import fs from 'node:fs';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import puppeteer, { type Browser, type Page } from 'puppeteer';
import { build } from 'vite';
import type { StrictCspFixture } from './fixtures/strict-csp/main';

const fixtureRoot = path.join(
  path.dirname(fileURLToPath(import.meta.url)),
  'fixtures',
  'strict-csp',
);
const strictPolicy = "script-src 'self'; object-src 'none'; base-uri 'none'";
const contentTypes: Record<string, string> = { '.html': 'text/html', '.js': 'text/javascript' };
const COMMIT_DELAY = 600;

type FixtureWindow = Window & { fixture: StrictCspFixture; cspViolations: string[] };

let outDir: string;
let browser: Browser;

const serve = async (policy?: string) => {
  const server = http.createServer((request, response) => {
    const { pathname } = new URL(request.url ?? '/', 'http://localhost');
    const file = path.join(outDir, pathname === '/' ? 'index.html' : path.normalize(pathname));
    if (!fs.existsSync(file)) {
      response.writeHead(404).end();
      return;
    }
    response.writeHead(200, {
      'Content-Type': contentTypes[path.extname(file)] ?? 'application/octet-stream',
      ...(policy ? { 'Content-Security-Policy': policy } : {}),
    });
    fs.createReadStream(file).pipe(response);
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  return { server, url: `http://127.0.0.1:${(server.address() as AddressInfo).port}/` };
};

/**
 * DevTools lets code that runs inside `evaluate()` use eval in spite of the policy. A timer
 * callback runs under the policy, like the code of a real page.
 */
const run = (page: Page, action: keyof StrictCspFixture) =>
  page.evaluate(
    (name) =>
      new Promise<unknown>((resolve) => {
        setTimeout(resolve, 0);
      }).then(() => (window as unknown as FixtureWindow).fixture[name]()),
    action,
  );

const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

const select = async (page: Page, name: string) => {
  const element = await page.waitForSelector(`[title="${name}"]`, { visible: true });
  await element?.click();
  await page.waitForFunction(
    (value) =>
      Array.from(
        document.querySelectorAll<HTMLInputElement>('.pdfme-designer-detail-view input'),
      ).some((input) => input.value === value),
    {},
    name,
  );
  await pause(COMMIT_DELAY);
};

const findCheckbox = async (page: Page, label: string) => {
  const handle = await page.evaluateHandle(
    (text) =>
      Array.from(document.querySelectorAll('.pdfme-designer-detail-view .fr-field'))
        .find((element) => element.textContent?.trim() === text)
        ?.querySelector('input') ?? null,
    label,
  );
  return handle.asElement();
};

// Polls, because validation and rendering can outlast any fixed delay on a busy machine.
const patiently = { timeout: 15000 };

const waitForText = (page: Page, name: string, expected: string) =>
  page.waitForFunction(
    (title, content) =>
      Array.from(document.querySelectorAll(`[title="${title}"]`)).some((element) =>
        element.textContent?.includes(content),
      ),
    {},
    name,
    expected,
  );

const isChecked = async (page: Page, label: string) =>
  (await findCheckbox(page, label))?.evaluate((input) => (input as HTMLInputElement).checked) ??
  'hidden';

const toggle = async (page: Page, label: string) => {
  const checkbox = await findCheckbox(page, label);
  if (!checkbox) throw new Error(`${label} checkbox was not found`);
  await (checkbox as Awaited<ReturnType<Page['$']>>)?.click();
  await pause(COMMIT_DELAY);
};

const getEditableField = async (page: Page) => {
  const template = (await run(page, 'getTemplate')) as ReturnType<StrictCspFixture['getTemplate']>;
  const { readOnly, required } = template.schemas[0][0];
  return { readOnly, required };
};

describe('built packages in a browser (#1738)', () => {
  beforeAll(async () => {
    outDir = fs.mkdtempSync(path.join(os.tmpdir(), 'pdfme-strict-csp-'));
    await build({
      root: fixtureRoot,
      configFile: false,
      logLevel: 'error',
      build: { outDir, emptyOutDir: true, target: 'esnext', modulePreload: false },
      worker: { format: 'es' },
    });
    browser = await puppeteer.launch({
      headless: true,
      args: ['--no-sandbox', '--disable-setuid-sandbox'],
      defaultViewport: { width: 1366, height: 1000 },
    });
  });

  afterAll(async () => {
    await browser?.close();
    fs.rmSync(outDir, { recursive: true, force: true });
  });

  test.each([
    ['a policy without unsafe-eval', strictPolicy],
    ['no policy', undefined],
  ])('Designer, Form, Viewer and generate work with %s', async (_, policy) => {
    const { server, url } = await serve(policy);
    const page = await browser.newPage();
    const messages: string[] = [];
    page.on('console', (message) => messages.push(message.text()));
    const pageErrors: string[] = [];
    page.on('pageerror', (error) => pageErrors.push(String(error)));
    await page.evaluateOnNewDocument(() => {
      const violations: string[] = [];
      Object.assign(window, { cspViolations: violations });
      document.addEventListener('securitypolicyviolation', (event) => {
        violations.push(`${event.violatedDirective} ${event.blockedURI} line ${event.lineNumber}`);
      });
    });

    try {
      await page.goto(url);

      await select(page, 'editable');
      await expect.poll(() => isChecked(page, 'Editable'), patiently).toBe(true);
      await expect.poll(() => isChecked(page, 'Required'), patiently).toBe(true);
      await select(page, 'readOnly');
      await expect.poll(() => isChecked(page, 'Editable'), patiently).toBe(false);
      await expect.poll(() => isChecked(page, 'Required'), patiently).toBe('hidden');
      await select(page, 'rule');
      await expect.poll(() => isChecked(page, 'Required'), patiently).toBe('hidden');

      await select(page, 'editable');
      await toggle(page, 'Editable');
      await expect.poll(() => isChecked(page, 'Required'), patiently).toBe('hidden');
      await expect
        .poll(() => getEditableField(page), patiently)
        .toEqual({ readOnly: true, required: false });
      await toggle(page, 'Editable');
      await expect.poll(() => isChecked(page, 'Required'), patiently).toBe(false);
      await toggle(page, 'Required');
      await expect
        .poll(() => getEditableField(page), patiently)
        .toEqual({ readOnly: false, required: true });

      expect(await run(page, 'rejectInvalidTemplate')).toContain('schemas.0.0.width');
      expect(await run(page, 'generatePdf')).toBe('%PDF-');
      await run(page, 'showForm');
      await waitForText(page, 'editable', 'hello');
      await page.click('[title="editable"]');
      await page.keyboard.type('typed ');
      await page.mouse.click(5, 5);
      await expect
        .poll(async () => JSON.stringify(await run(page, 'getInputs')), patiently)
        .toContain('typed');
      await run(page, 'showViewer');
      await waitForText(page, 'editable', 'hello');
      await pause(COMMIT_DELAY);

      expect(await page.evaluate(() => (window as unknown as FixtureWindow).cspViolations)).toEqual(
        [],
      );
      expect(pageErrors).toEqual([]);
      expect(messages.filter((message) => /EvalError|unsafe-eval/.test(message))).toEqual([]);
      // Last, because the check itself is a violation: the browser really enforced the policy.
      expect(await run(page, 'canEval')).toBe(!policy);
    } finally {
      await page.close();
      server.close();
    }
  });
});
