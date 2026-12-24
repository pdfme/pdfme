import { act, fireEvent, waitFor } from '@testing-library/react';
import { DEFAULT_FONT_NAME, type Plugin, type Schema, type Template } from '@pdfme/common';
import { line, multiVariableText, text } from '@pdfme/schemas';
import Designer from '../../src/Designer.js';
import { DESIGNER_CLASSNAME } from '../../src/constants';
import { setupUIMock } from '../assets/helper';

// The other tests alias form-render to a mock that renders no fields. Loading the real entry by
// its resolved path bypasses that alias, so the watcher gets the same values as in production.
const { importInstalled } = vi.hoisted(() => ({
  importInstalled: async (specifier: string) => {
    const { createRequire } = await import('node:module');
    return await vi.importActual(createRequire(import.meta.url).resolve(specifier));
  },
}));
vi.mock('form-render', () => importInstalled('form-render/es/index.js'));
vi.mock('lucide-react', () => importInstalled('lucide-react'));

// Longer than the 100 ms debounce of the property panel, so a second commit would show up.
const SETTLE_TIME = 200;

// Hides the Editable checkbox, because its default schema sets readOnly, and offers its own.
const lockable: Plugin = {
  ui: () => undefined,
  pdf: () => undefined,
  propPanel: {
    schema: {
      note: { title: 'Note', type: 'string' },
      readOnly: { title: 'Locked', type: 'boolean' },
    },
    defaultSchema: {
      name: '',
      type: 'lockable',
      content: '',
      position: { x: 0, y: 0 },
      width: 20,
      height: 10,
      readOnly: false,
    },
  },
};

// Shows the Editable checkbox, because its default schema does not set readOnly.
const plain: Plugin = {
  ui: () => undefined,
  pdf: () => undefined,
  propPanel: {
    schema: { note: { title: 'Note', type: 'string' } },
    defaultSchema: {
      name: '',
      type: 'plain',
      content: '',
      position: { x: 0, y: 0 },
      width: 20,
      height: 10,
    },
  },
};

const field = (plugin: Plugin, name: string, overrides: Partial<Schema> = {}) => ({
  ...plugin.propPanel.defaultSchema,
  // The property panel stores this default on the first edit, which is not under test here.
  ...(plugin === text || plugin === multiVariableText ? { fontName: DEFAULT_FONT_NAME } : {}),
  content: plugin.propPanel.defaultSchema.content ?? '',
  name,
  position: { x: 20, y: 20 },
  ...overrides,
});

const getTemplate = (): Template => ({
  basePdf: { width: 210, height: 297, padding: [10, 10, 10, 10] },
  schemas: [
    [
      field(text, 'editable', { required: true }),
      field(text, 'optional'),
      field(text, 'readOnly', { readOnly: true }),
      field(text, 'markdown', { readOnly: true, textFormat: 'inline-markdown' }),
      field(text, 'lastText'),
      field(text, 'lastReadOnly', { readOnly: true }),
      field(line, 'line'),
      field(line, 'editableLine', { readOnly: false }),
      field(line, 'lastLine'),
      field(multiVariableText, 'mvt', { required: true }),
      field(multiVariableText, 'readOnlyMvt', { readOnly: true }),
      field(multiVariableText, 'lastMvt'),
      field(lockable, 'unlocked', { required: true }),
      field(lockable, 'locked', { readOnly: true }),
      field(lockable, 'lastUnlocked'),
      field(plain, 'plain', { required: true }),
      field(plain, 'lastPlain', { readOnly: true }),
      field(text, 'endText', { readOnly: true, textFormat: undefined }),
    ],
  ],
});

const originalMatchMedia = Object.getOwnPropertyDescriptor(window, 'matchMedia');
const originalFontFace = Object.getOwnPropertyDescriptor(window, 'FontFace');
const originalResizeObserver = Object.getOwnPropertyDescriptor(globalThis, 'ResizeObserver');
let designer: Designer;
let domContainer: HTMLElement;
let initialSchemas: Schema[];
let commitCount: number;

const wait = (ms: number) =>
  act(async () => {
    await new Promise((resolve) => setTimeout(resolve, ms));
  });

const waitForCommits = async (count: number) => {
  await waitFor(() => expect(commitCount).toBeGreaterThanOrEqual(count), { timeout: 5000 });
  await wait(SETTLE_TIME);
  expect(commitCount).toBe(count);
};

const restoreProperty = (target: object, key: string, descriptor?: PropertyDescriptor) => {
  if (descriptor) Object.defineProperty(target, key, descriptor);
  else Reflect.deleteProperty(target, key);
};

beforeEach(async () => {
  Object.defineProperty(globalThis, 'ResizeObserver', {
    configurable: true,
    value: class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  });
  Object.defineProperty(window, 'matchMedia', {
    configurable: true,
    value: (media: string) => ({
      addEventListener: () => undefined,
      addListener: () => undefined,
      matches: false,
      media,
      removeEventListener: () => undefined,
      removeListener: () => undefined,
    }),
  });
  setupUIMock();
  domContainer = document.createElement('div');
  Object.defineProperty(domContainer, 'clientHeight', { configurable: true, value: 1200 });
  Object.defineProperty(domContainer, 'clientWidth', { configurable: true, value: 1200 });
  document.body.appendChild(domContainer);
  const template = getTemplate();
  designer = new Designer({
    domContainer,
    template,
    plugins: { text, line, multiVariableText, lockable, plain },
  });
  await act(async () => {
    designer.updateTemplate(template);
  });
  initialSchemas = structuredClone(designer.getTemplate().schemas[0]);
  commitCount = 0;
  designer.onChangeTemplate(() => {
    commitCount += 1;
  });
});

afterEach(() => {
  act(() => {
    designer.destroy();
  });
  domContainer.remove();
  restoreProperty(window, 'matchMedia', originalMatchMedia);
  restoreProperty(window, 'FontFace', originalFontFace);
  restoreProperty(globalThis, 'ResizeObserver', originalResizeObserver);
});

const queryInput = (label: string) =>
  Array.from(
    domContainer.querySelectorAll<HTMLElement>(`.${DESIGNER_CLASSNAME}detail-view .fr-field`),
  )
    .find((element) => element.textContent?.trim() === label)
    ?.querySelector<HTMLInputElement>('input') ?? null;

const getInput = (label: string) => {
  const input = queryInput(label);
  if (!input) throw new Error(`${label} input was not found`);
  return input;
};

const setInput = (label: string, value: string) =>
  fireEvent.change(getInput(label), { target: { value } });

const toggle = (label: string) => fireEvent.click(getInput(label));

// The active field, whose values the property panel shows, is the last one in template order.
const select = async (...names: string[]) => {
  await act(async () => {
    designer.selectSchemas(names.map((name) => ({ name })));
  });
  await waitFor(() => {
    const values = Array.from(
      domContainer.querySelectorAll<HTMLInputElement>(`.${DESIGNER_CLASSNAME}detail-view input`),
    ).map(({ value }) => value);
    expect(values).toContain(names.at(-1));
  });
  await wait(20);
};

const changeType = async (label: string) => {
  const select = domContainer.querySelector(`.${DESIGNER_CLASSNAME}detail-view .ant-select input`);
  if (!select) throw new Error('Type select was not found');
  fireEvent.mouseDown(select);
  const option = await waitFor(() => {
    const element = document.querySelector(`.ant-select-item-option[title="${label}"]`);
    if (!element) throw new Error(`${label} option was not found`);
    return element;
  });
  fireEvent.click(option);
};

const getInlineMarkdownCheckbox = () => {
  const label = Array.from(domContainer.querySelectorAll('label')).find(
    // jsdom has no innerText, so the widget's label text is read from the property it sets.
    (element) => element.querySelector('span')?.innerText === 'Use Inline Markdown',
  );
  const input = label?.querySelector('input');
  if (!input) throw new Error('Inline markdown checkbox was not found');
  return input;
};

const getSchema = (name: string) =>
  designer.getTemplate().schemas[0].find((schema) => schema.name === name);

const pressShortcut = async (key: string) => {
  if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
  const init = { key, code: `Key${key.toUpperCase()}`, ctrlKey: true };
  await act(async () => {
    fireEvent.keyDown(document.body, init);
    fireEvent.keyUp(document.body, init);
  });
  await wait(20);
};

// Every property that differs from the loaded template, so an unexpected write fails the test.
const getChanges = () => {
  const changes: Record<string, Record<string, unknown>> = {};
  designer.getTemplate().schemas[0].forEach((schema, index) => {
    const initial = initialSchemas[index];
    const keys = new Set([...Object.keys(initial), ...Object.keys(schema)]);
    const changed = [...keys].filter(
      (key) => JSON.stringify(schema[key]) !== JSON.stringify(initial[key]),
    );
    if (changed.length > 0) {
      changes[initial.name] = Object.fromEntries(changed.map((key) => [key, schema[key]]));
    }
  });
  return changes;
};

describe('Editable and Required flags of the selected fields', () => {
  test.each([
    { selection: ['editable', 'readOnly'], active: 'a read-only' },
    { selection: ['readOnly', 'lastText'], active: 'an editable' },
  ])('keep their values in a mixed edit with $active active field', async ({ selection }) => {
    await select(...selection);
    setInput('Spacing', '3');
    await waitForCommits(1);
    const expected = Object.fromEntries(selection.map((name) => [name, { characterSpacing: 3 }]));
    expect(getChanges()).toEqual(expected);

    await pressShortcut('z');
    await waitForCommits(2);
    expect(getChanges()).toEqual({});

    await pressShortcut('y');
    await waitForCommits(3);
    expect(getChanges()).toEqual(expected);
  });

  test.each(['editable', 'readOnly', 'optional'])(
    'are not written by an edit of the single field "%s"',
    async (name) => {
      await select(name);
      setInput('Spacing', '3');
      await waitForCommits(1);
      expect(getChanges()).toEqual({ [name]: { characterSpacing: 3 } });
    },
  );

  test('are not written by an edit that fails validation', async () => {
    await select('editable');
    setInput('Name', 'readOnly');
    await wait(SETTLE_TIME);
    expect(commitCount).toBe(0);

    // A valid edit next to the invalid name is still committed, so the watcher is running.
    setInput('Spacing', '3');
    await waitForCommits(1);
    expect(getChanges()).toEqual({ editable: { characterSpacing: 3 } });
  });

  test('change for the whole selection when Editable is toggled', async () => {
    await select('editable', 'optional', 'readOnly');
    toggle('Editable');
    await waitForCommits(1);
    const allEditable = {
      editable: { readOnly: false },
      optional: { readOnly: false },
      readOnly: { readOnly: false },
    };
    expect(getChanges()).toEqual(allEditable);

    toggle('Editable');
    await waitForCommits(2);
    const allReadOnly = {
      editable: { readOnly: true, required: false },
      optional: { readOnly: true, required: false },
      readOnly: { required: false },
    };
    expect(getChanges()).toEqual(allReadOnly);

    await pressShortcut('z');
    await waitForCommits(3);
    expect(getChanges()).toEqual(allEditable);

    await pressShortcut('z');
    await waitForCommits(4);
    expect(getChanges()).toEqual({});

    await pressShortcut('y');
    await waitForCommits(5);
    await pressShortcut('y');
    await waitForCommits(6);
    expect(getChanges()).toEqual(allReadOnly);
  });

  test('stay untouched when Editable is toggled back before the commit', async () => {
    await select('readOnly', 'lastText');
    toggle('Editable');
    expect(getInput('Editable').checked).toBe(false);
    toggle('Editable');
    expect(getInput('Editable').checked).toBe(true);
    await wait(SETTLE_TIME);
    expect(commitCount).toBe(0);

    setInput('Spacing', '3');
    await waitForCommits(1);
    expect(getChanges()).toEqual({
      readOnly: { characterSpacing: 3 },
      lastText: { characterSpacing: 3 },
    });
  });
});

describe('Read-only state after a type change', () => {
  test('is kept when the new type has an Editable checkbox', async () => {
    await select('readOnly');
    await changeType('plain');
    await waitForCommits(1);
    expect(getSchema('readOnly')).toMatchObject({ type: 'plain', readOnly: true, required: false });
  });

  test('comes from the new type for an editable field', async () => {
    await select('optional');
    await changeType('line');
    await waitForCommits(1);
    expect(getSchema('optional')).toMatchObject({ type: 'line', readOnly: true });
  });
});

test('A bulk edit uses the current types after an undo of a type change', async () => {
  await select('editableLine');
  await changeType('lockable');
  await waitForCommits(1);
  await select('editableLine', 'lastUnlocked');
  await pressShortcut('z');
  await waitForCommits(2);

  setInput('Note', 'x');
  await waitForCommits(3);
  expect(getChanges()).toEqual({ lastUnlocked: { note: 'x' } });
});

describe('Required checkbox of a mixed selection', () => {
  test('applies to the editable fields only', async () => {
    await select('editable', 'readOnly', 'lastText');
    toggle('Required');
    await waitForCommits(1);
    expect(getChanges()).toEqual({ lastText: { required: true } });

    toggle('Required');
    await waitForCommits(2);
    expect(getChanges()).toEqual({
      editable: { required: false },
      lastText: { required: false },
    });
  });

  test('uses the current flags after an undo that leaves the active field unchanged', async () => {
    await select('optional');
    toggle('Editable');
    await waitForCommits(1);
    await select('optional', 'lastText');
    await pressShortcut('z');
    await waitForCommits(2);

    toggle('Required');
    await waitForCommits(3);
    expect(getChanges()).toEqual({
      optional: { required: true },
      lastText: { required: true },
    });
  });
});

describe('Inline markdown', () => {
  test.each([
    { selection: ['markdown'] },
    { selection: ['readOnly', 'markdown'] },
    { selection: ['editable', 'markdown'] },
    { selection: ['markdown', 'lastText'] },
  ])('is kept by an edit of $selection', async ({ selection }) => {
    await select(...selection);
    setInput('Spacing', '3');
    await waitForCommits(1);
    expect(getChanges()).toEqual(
      Object.fromEntries(selection.map((name) => [name, { characterSpacing: 3 }])),
    );
  });

  test('is reset once when Editable is switched on', async () => {
    await select('markdown');
    toggle('Editable');
    await waitForCommits(1);
    expect(getChanges()).toEqual({ markdown: { readOnly: false, textFormat: 'plain' } });

    await pressShortcut('z');
    await waitForCommits(2);
    expect(getChanges()).toEqual({});
  });

  test('is reset for every selected field when Editable is switched on', async () => {
    await select('markdown', 'lastReadOnly');
    toggle('Editable');
    await waitForCommits(1);
    expect(getChanges()).toEqual({
      markdown: { readOnly: false, textFormat: 'plain' },
      lastReadOnly: { readOnly: false },
    });
  });

  test('of other fields has no effect when the selection has several types', async () => {
    await select('markdown', 'line', 'endText');
    toggle('Editable');
    await waitForCommits(1);
    expect(getChanges()).toEqual({ endText: { readOnly: false } });
  });

  test('is reset after an undo that leaves the active field unchanged', async () => {
    await select('markdown');
    fireEvent.click(getInlineMarkdownCheckbox());
    await waitForCommits(1);
    expect(getChanges()).toEqual({ markdown: { textFormat: 'plain' } });
    await select('markdown', 'lastReadOnly');
    await pressShortcut('z');
    await waitForCommits(2);
    expect(getChanges()).toEqual({});

    toggle('Editable');
    await waitForCommits(3);
    expect(getChanges()).toEqual({
      markdown: { readOnly: false, textFormat: 'plain' },
      lastReadOnly: { readOnly: false },
    });
  });
});

describe('Third-party plugins with the Editable checkbox', () => {
  test('keep the flags in a mixed edit and change them together on purpose', async () => {
    await select('plain', 'lastPlain');
    setInput('Note', 'x');
    await waitForCommits(1);
    expect(getChanges()).toEqual({ plain: { note: 'x' }, lastPlain: { note: 'x' } });

    toggle('Editable');
    await waitForCommits(2);
    expect(getChanges()).toEqual({
      plain: { note: 'x', readOnly: false },
      lastPlain: { note: 'x', readOnly: false },
    });
  });
});

describe('Plugins without the Editable checkbox', () => {
  test.each([
    { selection: ['line', 'editableLine'], label: 'Width', change: { width: 30 } },
    { selection: ['editableLine', 'lastLine'], label: 'Width', change: { width: 30 } },
    { selection: ['mvt', 'readOnlyMvt'], label: 'Spacing', change: { characterSpacing: 30 } },
    { selection: ['readOnlyMvt', 'lastMvt'], label: 'Spacing', change: { characterSpacing: 30 } },
    { selection: ['unlocked', 'locked'], label: 'Note', change: { note: '30' } },
    { selection: ['locked', 'lastUnlocked'], label: 'Note', change: { note: '30' } },
  ])('keep the flags of $selection', async ({ selection, label, change }) => {
    await select(...selection);
    expect(queryInput('Editable')).toBeNull();
    setInput(label, '30');
    await waitForCommits(1);
    expect(getChanges()).toEqual(Object.fromEntries(selection.map((name) => [name, change])));
  });

  test('can change readOnly from their own property panel', async () => {
    await select('locked', 'lastUnlocked');
    toggle('Locked');
    await waitForCommits(1);
    expect(getChanges()).toEqual({ lastUnlocked: { readOnly: true } });
  });
});
