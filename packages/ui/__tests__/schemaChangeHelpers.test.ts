import assert from 'node:assert/strict';
import { describe, it } from 'vitest';
import type { ChangeSchemaItem, PropPanelWidgetProps, SchemaForUI } from '@pdfme/common';
import { TableColumns } from '../../schemas/src/tables/columnsWidget.js';
import {
  expandSameTypeBulkUpdateChanges,
  getSameTypeBulkUpdateSchemas,
  isSingleSchemaOnlyChange,
  withFormDefaults,
} from '../src/components/Designer/RightSidebar/DetailView/schemaChangeHelpers.js';

const schema = (id: string, type = 'text'): SchemaForUI => ({
  content: '',
  height: 6,
  id,
  name: id,
  position: { x: 10, y: 20 },
  type,
  width: 30,
});

describe('schema change helpers', () => {
  it('targets every selected schema when the selection has one schema type', () => {
    const activeSchema = schema('field-1');
    const activeSchemas = [activeSchema, schema('field-2')];

    assert.deepEqual(
      getSameTypeBulkUpdateSchemas({ activeSchema, activeSchemas }).map(({ id }) => id),
      ['field-1', 'field-2'],
    );
  });

  it('targets only the active schema when selected schema types are mixed', () => {
    const activeSchema = schema('field-1');
    const activeSchemas = [activeSchema, schema('field-2', 'image')];

    assert.deepEqual(getSameTypeBulkUpdateSchemas({ activeSchema, activeSchemas }), [activeSchema]);
  });

  it('expands bulk-safe active schema changes to the same-type selection', () => {
    const activeSchema = schema('field-1');
    const changes: ChangeSchemaItem[] = [
      { key: 'fontSize', value: 14, schemaId: activeSchema.id },
    ];

    assert.deepEqual(
      expandSameTypeBulkUpdateChanges({
        activeSchema,
        activeSchemas: [activeSchema, schema('field-2')],
        changes,
      }),
      [
        { key: 'fontSize', value: 14, schemaId: 'field-1' },
        { key: 'fontSize', value: 14, schemaId: 'field-2' },
      ],
    );
  });

  it('skips read-only fields when Required changes for an editable field', () => {
    const activeSchema = schema('field-1');
    const activeSchemas = [activeSchema, { ...schema('field-2'), readOnly: true }];
    const expand = (changes: Omit<ChangeSchemaItem, 'schemaId'>[]) =>
      expandSameTypeBulkUpdateChanges({
        activeSchema,
        activeSchemas,
        changes: changes.map((change) => ({ ...change, schemaId: activeSchema.id })),
      }).map(({ key, value, schemaId }) => [key, value, schemaId]);

    assert.deepEqual(
      expand([
        { key: 'required', value: true },
        { key: 'fontSize', value: 14 },
      ]),
      [
        ['required', true, 'field-1'],
        ['fontSize', 14, 'field-1'],
        ['fontSize', 14, 'field-2'],
      ],
    );
    // The same batch decides the read-only state of every field, so Required applies to all.
    assert.deepEqual(
      expand([
        { key: 'readOnly', value: false },
        { key: 'required', value: true },
      ]),
      [
        ['readOnly', false, 'field-1'],
        ['readOnly', false, 'field-2'],
        ['required', true, 'field-1'],
        ['required', true, 'field-2'],
      ],
    );
  });

  it('expands Required to read-only fields when the active field is read-only too', () => {
    const activeSchema = { ...schema('field-1', 'custom'), readOnly: true };
    const changes: ChangeSchemaItem[] = [
      { key: 'required', value: true, schemaId: activeSchema.id },
    ];

    assert.deepEqual(
      expandSameTypeBulkUpdateChanges({
        activeSchema,
        activeSchemas: [activeSchema, { ...schema('field-2', 'custom'), readOnly: true }],
        changes,
      }).map(({ schemaId }) => schemaId),
      ['field-1', 'field-2'],
    );
  });

  it('keeps identity, content, type, and position changes scoped to one schema', () => {
    ['id', 'name', 'type', 'content', 'position', 'position.x', 'position.y'].forEach((key) => {
      assert.equal(isSingleSchemaOnlyChange(key), true);
    });

    const activeSchema = schema('field-1');
    const changes: ChangeSchemaItem[] = [
      { key: 'name', value: 'renamed', schemaId: activeSchema.id },
      { key: 'position.x', value: 42, schemaId: activeSchema.id },
    ];

    assert.deepEqual(
      expandSameTypeBulkUpdateChanges({
        activeSchema,
        activeSchemas: [activeSchema, schema('field-2')],
        changes,
      }),
      changes,
    );
  });

  it('keeps a mixed batch scoped when it includes a single-schema-only change', () => {
    const activeSchema = schema('field-1');
    const changes: ChangeSchemaItem[] = [
      { key: 'fontSize', value: 14, schemaId: activeSchema.id },
      { key: 'name', value: 'renamed', schemaId: activeSchema.id },
    ];

    assert.deepEqual(
      expandSameTypeBulkUpdateChanges({
        activeSchema,
        activeSchemas: [activeSchema, schema('field-2')],
        changes,
      }),
      changes,
    );
  });

  it('keeps dependent widget batches scoped when content is updated with metadata', () => {
    const activeSchema = schema('field-1', 'multiVariableText');
    const changes: ChangeSchemaItem[] = [
      { key: 'content', value: '{"name":"Alice"}', schemaId: activeSchema.id },
      { key: 'variables', value: ['name'], schemaId: activeSchema.id },
      { key: 'readOnly', value: false, schemaId: activeSchema.id },
    ];

    assert.deepEqual(
      expandSameTypeBulkUpdateChanges({
        activeSchema,
        activeSchemas: [activeSchema, schema('field-2', 'multiVariableText')],
        changes,
      }),
      changes,
    );
  });

  it('does not expand changes that already target multiple schemas', () => {
    const activeSchema = schema('field-1');
    const changes: ChangeSchemaItem[] = [
      { key: 'alignment', value: 'center', schemaId: activeSchema.id },
      { key: 'alignment', value: 'center', schemaId: 'field-2' },
    ];

    assert.deepEqual(
      expandSameTypeBulkUpdateChanges({
        activeSchema,
        activeSchemas: [activeSchema, schema('field-2')],
        changes,
      }),
      changes,
    );
  });

  it('adds the form defaults of missing values, without empty objects', () => {
    const fields = {
      size: { type: 'number', default: 1 },
      style: { type: 'object', properties: { color: { type: 'string', default: 'black' } } },
      range: { type: 'object', properties: { min: { type: 'number' } } },
    };

    assert.deepEqual(withFormDefaults({ name: 'a' }, fields), {
      name: 'a',
      size: 1,
      style: { color: 'black' },
    });
    assert.deepEqual(withFormDefaults({ size: 0, style: { color: '' }, range: {} }, fields), {
      size: 0,
      style: { color: '' },
      range: {},
    });
  });

  it('does not restore cellType when the widget clears the last image column', () => {
    const stored = {
      alignment: { 1: 'center' },
      cellType: { 1: 'image' },
      imageHeightMode: { 1: 'fixed' },
      imageHeight: { 1: 20 },
    };
    const activeSchema = schema('table-1', 'table');
    Object.assign(activeSchema, {
      content: JSON.stringify([['Pen', 'photo', 'Blue']]),
      head: ['Item', 'Photo', 'Note'],
      showHead: true,
      columnStyles: stored,
    });

    const rootElement = document.createElement('div');
    const changeSchemas = vi.fn();
    TableColumns({
      rootElement,
      changeSchemas,
      activeSchema,
      i18n: (key: string) => key,
    } as unknown as PropPanelWidgetProps);

    const select = rootElement.querySelectorAll<HTMLSelectElement>(
      'select[data-control="cellType"]',
    )[1];
    select.value = 'text';
    select.dispatchEvent(new Event('change'));

    const payload = changeSchemas.mock.calls[0][0] as ChangeSchemaItem[];
    const expanded = expandSameTypeBulkUpdateChanges({
      activeSchema,
      activeSchemas: [activeSchema],
      changes: payload,
    });
    const columnStyles = expanded.find((change) => change.key === 'columnStyles')?.value as Record<
      string,
      unknown
    >;

    assert.equal(Object.hasOwn(columnStyles, 'cellType'), false);
    assert.equal(Object.hasOwn(columnStyles, 'imageHeightMode'), false);
    assert.equal(Object.hasOwn(columnStyles, 'imageHeight'), false);
    assert.deepEqual(columnStyles.alignment, { 1: 'center' });
  });
});
