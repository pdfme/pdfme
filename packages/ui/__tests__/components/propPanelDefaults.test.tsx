import { act, fireEvent, waitFor } from '@testing-library/react';
import { getDefaultFont, type Font, type Plugin, type Schema, type Template } from '@pdfme/common';
import {
  date,
  image,
  multiVariableText,
  select as selectPlugin,
  table,
  text,
} from '@pdfme/schemas';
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

const defaultFont = getDefaultFont();
const font: Font = { ...defaultFont, Custom: { data: defaultFont.Roboto.data } };

const custom: Plugin = {
  ui: () => undefined,
  pdf: () => undefined,
  propPanel: {
    schema: {
      note: { title: 'Note', type: 'string' },
      mode: { title: 'Mode', type: 'string', default: 'auto' },
      count: { title: 'Count', type: 'number', widget: 'inputNumber', default: 0 },
      computed: { title: 'Computed', type: 'string', default: '{{ "a" + "b" }}' },
      nested: {
        type: 'object',
        widget: 'card',
        properties: {
          first: { title: 'First', type: 'string', default: 'x' },
          second: { title: 'Second', type: 'string' },
        },
      },
      partlyHidden: {
        type: 'object',
        widget: 'card',
        properties: {
          shown: { title: 'Shown', type: 'string' },
          hidden: { title: 'Hidden', type: 'string', default: 'h', hidden: true },
        },
      },
      list: {
        title: 'List',
        type: 'array',
        widget: 'simpleList',
        items: { type: 'object', properties: { item: { title: 'Item', type: 'string' } } },
        default: [{ item: '{\n{ "c" + "d" }}' }],
      },
      readOnly: { type: 'boolean', hidden: true, default: true },
    },
    defaultSchema: {
      name: '',
      type: 'custom',
      content: '',
      position: { x: 0, y: 0 },
      width: 20,
      height: 10,
    },
  },
};

const plugins = {
  text,
  multiVariableText,
  date,
  select: selectPlugin,
  image,
  table,
  custom,
} as Record<string, Plugin>;

// Copied before a Designer runs, because it writes the fallback font into the default schemas.
const defaultSchemas = structuredClone(
  Object.fromEntries(
    Object.entries(plugins).map(([type, { propPanel }]) => [type, propPanel.defaultSchema]),
  ),
);

// The properties whose form fields have a default.
const DEFAULTED_KEYS = [
  'fontName',
  'overflow',
  'fontVariantFallback',
  'objectFit',
  'objectPosition',
];

const field = (type: string, name: string, overrides: Record<string, unknown> = {}) =>
  ({
    ...Object.fromEntries(
      Object.entries(defaultSchemas[type]).filter(([key]) => !DEFAULTED_KEYS.includes(key)),
    ),
    content: defaultSchemas[type].content ?? '',
    // Stored, so the test does not depend on how the panel handles the Editable flag.
    readOnly: false,
    ...overrides,
    name,
    position: { x: 20, y: 20 },
  }) as Schema;

const markdown = { readOnly: true, required: false, textFormat: 'inline-markdown' };
const { headStyles, bodyStyles } = defaultSchemas.table as unknown as Record<string, object>;

const getTemplate = (): Template => ({
  basePdf: { width: 210, height: 297, padding: [10, 10, 10, 10] },
  schemas: [
    [
      field('text', 'editable', { fontName: 'Custom' }),
      field('text', 'expand', { overflow: 'expand' }),
      field('text', 'optional'),
      field('text', 'markdown', { ...markdown, fontVariantFallback: 'error' }),
      field('text', 'lastMarkdown', markdown),
      field('text', 'reordered', { padding: { left: 1, right: 2, top: 3, bottom: 4 } }),
      ...['multiVariableText', 'date', 'select'].flatMap((type) => [
        field(type, `${type}Font`, { fontName: 'Custom', locale: 'en', format: 'yyyy/MM/dd' }),
        field(type, `${type}Last`, { locale: 'en', format: 'yyyy/MM/dd' }),
      ]),
      field('image', 'cover', { objectFit: 'cover' }),
      field('image', 'topLeft', { objectFit: 'contain', objectPosition: 'top left' }),
      field('image', 'lastImage'),
      field('table', 'styledTable', {
        tableStyles: { borderWidth: 1, borderColor: '#111111' },
        headStyles: { ...headStyles, fontName: 'Custom', fontColor: '#222222' },
        bodyStyles: { ...bodyStyles, fontName: 'Custom', fontColor: '#333333' },
      }),
      field('table', 'lastTable'),
      field('custom', 'manual', {
        mode: 'manual',
        count: 5,
        computed: 'ab',
        nested: { first: 'y', second: 'z' },
        partlyHidden: { shown: 'a', hidden: 'b' },
        list: [{ item: 'e' }],
      }),
      field('custom', 'expression'),
      field('custom', 'lastCustom', {
        computed: 'ab',
        partlyHidden: { shown: 'c' },
        list: [{ item: 'cd' }],
      }),
      field('custom', 'withoutReadOnly', { computed: 'ab', list: [], readOnly: undefined }),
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
  designer = new Designer({ domContainer, template, plugins, options: { font, lang: 'en' } });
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

const getField = (label: string) => {
  const element = Array.from(
    domContainer.querySelectorAll<HTMLElement>(`.${DESIGNER_CLASSNAME}detail-view .fr-field`),
  ).find((item) =>
    // The label of a checkbox is not in its label element.
    [item, item.querySelector('label')].some((node) => node?.textContent?.trim() === label),
  );
  if (!element) throw new Error(`${label} field was not found`);
  return element;
};

const getInput = (label: string) => {
  const input = getField(label).querySelector<HTMLInputElement>('input');
  if (!input) throw new Error(`${label} input was not found`);
  return input;
};

const setInput = (label: string, value: string) =>
  fireEvent.change(getInput(label), { target: { value } });

// The active field, whose values the property panel shows, is the last one in template order.
const select = async (...names: string[]) => {
  await act(async () => {
    designer.selectSchemas(names.map((name) => ({ name })));
  });
  await waitFor(() => expect(getInput('Name').value).toBe(names.at(-1)));
  await wait(20);
};

const chooseOption = async (label: string, option: string) => {
  fireEvent.mouseDown(getInput(label));
  const element = await waitFor(() => {
    const item = document.querySelector(
      `.ant-select-dropdown:not(.ant-select-dropdown-hidden) .ant-select-item-option[title="${option}"]`,
    );
    if (!item) throw new Error(`${option} option was not found`);
    return item;
  });
  fireEvent.click(element);
};

// The placeholder shows the fallback font too, so the text of the field is not enough.
const getSelectedOption = (label: string) =>
  getField(label).querySelector('.ant-select-selection-item')?.textContent;

const undo = async () => {
  if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
  const init = { key: 'z', code: 'KeyZ', ctrlKey: true };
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

const changesOf = (names: string[], change: Record<string, unknown>) =>
  Object.fromEntries(names.map((name) => [name, change]));

describe('An edit of another property', () => {
  test.each([
    { names: ['editable', 'optional'], label: 'Spacing', change: { characterSpacing: 3 } },
    { names: ['expand', 'optional'], label: 'Spacing', change: { characterSpacing: 3 } },
    { names: ['markdown', 'lastMarkdown'], label: 'Spacing', change: { characterSpacing: 3 } },
    { names: ['cover', 'lastImage'], label: 'Width', change: { width: 3 } },
    { names: ['topLeft', 'lastImage'], label: 'Width', change: { width: 3 } },
    { names: ['manual', 'lastCustom'], label: 'Note', change: { note: '3' } },
    { names: ['lastCustom', 'withoutReadOnly'], label: 'Note', change: { note: '3' } },
    ...['multiVariableText', 'date', 'select'].map((type) => ({
      names: [`${type}Font`, `${type}Last`],
      label: 'Spacing',
      change: { characterSpacing: 3 },
    })),
  ])('does not copy form defaults to $names', async ({ names, label, change }) => {
    await select(...names);
    setInput(label, '3');
    await waitForCommits(1);
    expect(getChanges()).toEqual(changesOf(names, change));
  });

  test.each([
    { name: 'optional', label: 'Spacing', change: { characterSpacing: 3 } },
    { name: 'lastCustom', label: 'Note', change: { note: '3' } },
  ])('does not store form defaults in "$name"', async ({ name, label, change }) => {
    await select(name);
    setInput(label, '3');
    await waitForCommits(1);
    expect(getChanges()).toEqual({ [name]: change });
  });

  test('does not copy form defaults when another type is selected before the commit', async () => {
    await select('editable', 'optional');
    setInput('Spacing', '3');
    act(() => {
      designer.selectSchemas([{ name: 'lastImage' }]);
    });
    expect(commitCount).toBe(0);
    await waitForCommits(1);
    expect(getChanges()).toEqual(changesOf(['editable', 'optional'], { characterSpacing: 3 }));
  });

  test('does not copy the cell styles of a table', async () => {
    await select('styledTable', 'lastTable');
    fireEvent.click(getInput('Repeat Header'));
    await waitForCommits(1);
    expect(getChanges()).toEqual(changesOf(['styledTable', 'lastTable'], { repeatHead: true }));
  });

  test('does not copy a nested value that is stored in another key order', async () => {
    await select('editable', 'reordered');
    setInput('Spacing', '3');
    await waitForCommits(1);
    expect(getChanges()).toEqual(changesOf(['editable', 'reordered'], { characterSpacing: 3 }));
  });
});

describe('A font chosen on purpose', () => {
  test('applies to the whole selection, also when it is the fallback font', async () => {
    const names = ['editable', 'expand', 'optional'];
    await select(...names);
    await chooseOption('Font Name', 'Custom');
    await waitForCommits(1);
    expect(getChanges()).toEqual(changesOf(['expand', 'optional'], { fontName: 'Custom' }));

    await chooseOption('Font Name', 'Roboto');
    await waitForCommits(2);
    expect(getChanges()).toEqual(changesOf(names, { fontName: 'Roboto' }));
  });

  test('is not written again after an undo', async () => {
    await select('optional');
    await chooseOption('Font Name', 'Custom');
    await waitForCommits(1);
    expect(getSelectedOption('Font Name')).toBe('Custom');
    await undo();
    await waitForCommits(2);
    expect(getChanges()).toEqual({});
    expect(getSelectedOption('Font Name')).toBe('Roboto');

    setInput('Spacing', '3');
    await waitForCommits(3);
    expect(getChanges()).toEqual({ optional: { characterSpacing: 3 } });
  });
});

test('Expression defaults are still evaluated by the form', async () => {
  await select('expression');
  expect(getInput('Computed').value).toBe('ab');
  expect(getInput('Item').value).toBe('cd');
});
