import { act, fireEvent, waitFor } from '@testing-library/react';
import type { Schema, Template } from '@pdfme/common';
import { line, text } from '@pdfme/schemas';
import Designer from '../../src/Designer.js';
import { DESIGNER_CLASSNAME } from '../../src/constants';
import { setupUIMock } from '../assets/helper';

// The other tests alias form-render to a mock that ignores the schema. Loading the real entry by
// its resolved path bypasses that alias, so `hidden` is evaluated and rendered as in production.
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

const field = (name: string, y: number, overrides: Partial<Schema> = {}): Schema => ({
  ...text.propPanel.defaultSchema,
  name,
  position: { x: 20, y },
  ...overrides,
});

const getTemplate = (): Template => ({
  basePdf: { width: 210, height: 297, padding: [10, 10, 10, 10] },
  schemas: [
    [
      field('editable', 20, { required: true }),
      field('readOnly', 40, { readOnly: true }),
      field('sibling', 60),
      { ...line.propPanel.defaultSchema, name: 'line', position: { x: 20, y: 80 } },
    ],
  ],
});

const originalMatchMedia = Object.getOwnPropertyDescriptor(window, 'matchMedia');
const originalFontFace = Object.getOwnPropertyDescriptor(window, 'FontFace');
const originalResizeObserver = Object.getOwnPropertyDescriptor(globalThis, 'ResizeObserver');
let designer: Designer;
let domContainer: HTMLElement;
// For each committed template, the names of the fields saved as both read-only and required.
let commits: string[][];

const wait = (ms: number) =>
  act(async () => {
    await new Promise((resolve) => setTimeout(resolve, ms));
  });

const waitForCommits = async (count: number) => {
  await waitFor(() => expect(commits).toHaveLength(count), { timeout: 5000 });
  await wait(SETTLE_TIME);
  expect(commits).toHaveLength(count);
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
  designer = new Designer({ domContainer, template, plugins: { text, line } });
  await act(async () => {
    designer.updateTemplate(template);
  });
  commits = [];
  designer.onChangeTemplate(({ schemas }) => {
    commits.push(
      schemas
        .flat()
        .filter(({ readOnly, required }) => readOnly && required)
        .map(({ name }) => name),
    );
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

const queryCheckbox = (label: string) =>
  Array.from(
    domContainer.querySelectorAll<HTMLElement>(`.${DESIGNER_CLASSNAME}detail-view .fr-field`),
  )
    .find((element) => element.textContent?.trim() === label)
    ?.querySelector<HTMLInputElement>('input[type="checkbox"]') ?? null;

const getCheckbox = (label: string) => {
  const checkbox = queryCheckbox(label);
  if (!checkbox) throw new Error(`${label} checkbox was not found`);
  return checkbox;
};

const getNameInput = () => {
  const input = Array.from(
    domContainer.querySelectorAll<HTMLInputElement>(`.${DESIGNER_CLASSNAME}detail-view input`),
  ).find(({ value }) => designer.getSelectedSchemas().some(({ schema }) => schema.name === value));
  if (!input) throw new Error('Name input was not found');
  return input;
};

const select = async (...names: string[]) => {
  await act(async () => {
    designer.selectSchemas(names.map((name) => ({ name })));
  });
  await waitFor(() => expect(getNameInput().value).toBe(names.at(-1)));
  await wait(20);
};

const getFlags = (name: string) => {
  const schema = designer.getTemplate().schemas[0].find((candidate) => candidate.name === name);
  if (!schema) throw new Error(`${name} was not found`);
  return { readOnly: schema.readOnly ?? false, required: schema.required ?? false };
};

const pressShortcut = async (key: string) => {
  if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
  const init = { key, code: `Key${key.toUpperCase()}`, ctrlKey: true };
  await act(async () => {
    fireEvent.keyDown(document.body, init);
    fireEvent.keyUp(document.body, init);
  });
  await wait(20);
};

describe('Required checkbox of the property panel (#1738)', () => {
  test('is visible for an editable field and hidden for a read-only field', async () => {
    await select('editable');
    expect(getCheckbox('Editable').checked).toBe(true);
    expect(getCheckbox('Required').checked).toBe(true);

    await select('readOnly');
    expect(getCheckbox('Editable').checked).toBe(false);
    expect(queryCheckbox('Required')).toBeNull();

    await select('sibling');
    expect(getCheckbox('Required').checked).toBe(false);

    await select('line');
    expect(queryCheckbox('Editable')).toBeNull();
    expect(queryCheckbox('Required')).toBeNull();

    await select('editable');
    expect(getCheckbox('Required').checked).toBe(true);
    await waitForCommits(0);
  });

  test('follows the Editable checkbox and the required value is reset', async () => {
    await select('editable');

    fireEvent.click(getCheckbox('Editable'));
    await waitForCommits(1);
    expect(queryCheckbox('Required')).toBeNull();
    expect(getFlags('editable')).toEqual({ readOnly: true, required: false });

    fireEvent.click(getCheckbox('Editable'));
    await waitForCommits(2);
    expect(getCheckbox('Required').checked).toBe(false);
    expect(getFlags('editable')).toEqual({ readOnly: false, required: false });

    fireEvent.click(getCheckbox('Required'));
    await waitForCommits(3);
    expect(getFlags('editable')).toEqual({ readOnly: false, required: true });
  });

  // The events of the following tests are dispatched without yielding to the event loop, so the
  // second one always arrives while the debounced commit of the first one is pending.

  test('does not go stale when another field is selected before the commit', async () => {
    await select('editable');
    fireEvent.click(getCheckbox('Editable'));
    act(() => {
      designer.selectSchemas([{ name: 'sibling' }]);
    });
    expect(commits).toHaveLength(0);
    await waitForCommits(1);

    expect(getFlags('editable')).toEqual({ readOnly: true, required: false });
    expect(getFlags('sibling')).toEqual({ readOnly: false, required: false });
    expect(getNameInput().value).toBe('sibling');
    expect(getCheckbox('Editable').checked).toBe(true);
    expect(getCheckbox('Required').checked).toBe(false);
  });

  test('never commits a field that is both read-only and required', async () => {
    await select('sibling');
    fireEvent.click(getCheckbox('Editable'));
    // Still on screen, because the read-only change is not committed yet.
    fireEvent.click(getCheckbox('Required'));
    await waitForCommits(1);
    expect(getFlags('sibling')).toEqual({ readOnly: true, required: false });
    expect(queryCheckbox('Required')).toBeNull();

    await pressShortcut('z');
    await waitForCommits(2);
    expect(getFlags('sibling')).toEqual({ readOnly: false, required: false });

    fireEvent.click(getCheckbox('Required'));
    fireEvent.click(getCheckbox('Editable'));
    await waitForCommits(3);
    expect(getFlags('sibling')).toEqual({ readOnly: true, required: false });
    expect(commits).toEqual([[], [], []]);
  });

  test('keeps the required value and one undo step when Editable is toggled twice', async () => {
    await select('editable');
    fireEvent.click(getCheckbox('Editable'));
    expect(getCheckbox('Editable').checked).toBe(false);
    fireEvent.click(getCheckbox('Editable'));
    expect(getCheckbox('Editable').checked).toBe(true);
    await waitForCommits(1);
    expect(getFlags('editable')).toEqual({ readOnly: false, required: true });
    expect(getCheckbox('Required').checked).toBe(true);

    const committed = designer.getTemplate().schemas[0][0];
    expect(committed.readOnly).toBe(false);
    await pressShortcut('z');
    await waitForCommits(2);
    expect(designer.getTemplate().schemas[0][0].readOnly).toBeUndefined();
    await pressShortcut('z');
    await waitForCommits(2);
  });

  test('commits Editable together with an edit that follows as one undo step', async () => {
    await select('editable');
    fireEvent.click(getCheckbox('Editable'));
    fireEvent.change(getNameInput(), { target: { value: 'renamed' } });
    await waitForCommits(1);
    expect(getFlags('renamed')).toEqual({ readOnly: true, required: false });

    await pressShortcut('z');
    await waitForCommits(2);
    expect(getFlags('editable')).toEqual({ readOnly: false, required: true });
  });

  test('stays correct through multi-selection, undo and redo', async () => {
    await select('editable', 'sibling');
    fireEvent.click(getCheckbox('Editable'));
    await waitForCommits(1);
    expect(getFlags('editable')).toEqual({ readOnly: true, required: false });
    expect(getFlags('sibling')).toEqual({ readOnly: true, required: false });
    expect(queryCheckbox('Required')).toBeNull();

    await pressShortcut('z');
    await waitForCommits(2);
    expect(getFlags('editable')).toEqual({ readOnly: false, required: true });
    expect(getFlags('sibling')).toEqual({ readOnly: false, required: false });
    expect(getCheckbox('Required').checked).toBe(false);

    await pressShortcut('y');
    await waitForCommits(3);
    expect(getFlags('editable')).toEqual({ readOnly: true, required: false });
    expect(getFlags('sibling')).toEqual({ readOnly: true, required: false });
    expect(queryCheckbox('Required')).toBeNull();
  });

  test('never calls the Function constructor', async () => {
    const NativeFunction = globalThis.Function;
    const calls: string[] = [];
    const record = (args: unknown[]) => {
      calls.push(String(args.at(-1)).trim().slice(0, 40));
      throw new EvalError('blocked by the test');
    };
    globalThis.Function = new Proxy(NativeFunction, {
      apply: (_target, _self, args) => record(args),
      construct: (_target, args) => record(args),
    });

    try {
      await select('editable');
      fireEvent.click(getCheckbox('Editable'));
      await waitForCommits(1);
      await select('readOnly');
      fireEvent.change(getNameInput(), { target: { value: 'renamed' } });
      await waitForCommits(2);
    } finally {
      globalThis.Function = NativeFunction;
    }

    expect(calls).toEqual([]);
    expect(queryCheckbox('Required')).toBeNull();
  });
});
