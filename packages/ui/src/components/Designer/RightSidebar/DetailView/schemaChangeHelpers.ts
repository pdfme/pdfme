import type { ChangeSchemaItem, PropPanelSchema, SchemaForUI } from '@pdfme/common';

// Keep identity, content, type, and coordinates scoped to the active schema. Bulk-applying
// these can duplicate names, rewrite field values, replace schema shapes, or stack fields.
const singleSchemaOnlyChangeKeys = new Set(['id', 'name', 'type', 'content', 'position']);

export const getSameTypeBulkUpdateSchemas = ({
  activeSchema,
  activeSchemas,
}: {
  activeSchema: SchemaForUI;
  activeSchemas: SchemaForUI[];
}): SchemaForUI[] => {
  if (
    activeSchemas.length > 1 &&
    activeSchemas.every((schema) => schema.type === activeSchema.type)
  ) {
    return activeSchemas;
  }

  return [activeSchema];
};

export const isSingleSchemaOnlyChange = (key: string) =>
  singleSchemaOnlyChangeKeys.has(key) || key.startsWith('position.');

export const expandSameTypeBulkUpdateChanges = ({
  activeSchema,
  activeSchemas,
  changes,
}: {
  activeSchema: SchemaForUI;
  activeSchemas: SchemaForUI[];
  changes: ChangeSchemaItem[];
}): ChangeSchemaItem[] => {
  const targetSchemas = getSameTypeBulkUpdateSchemas({ activeSchema, activeSchemas });
  if (targetSchemas.length <= 1) return changes;

  const isActiveSchemaOnlyChange = changes.every((change) => change.schemaId === activeSchema.id);
  if (!isActiveSchemaOnlyChange) return changes;

  // Some widgets send dependent updates in one batch. If any part of that batch must stay
  // single-schema-only, keep the whole batch together to avoid partial cross-schema state.
  if (changes.some((change) => isSingleSchemaOnlyChange(change.key))) return changes;

  // A read-only field is never required, so Required of an editable field skips the read-only
  // ones, unless the same batch sets the read-only state of every field.
  const skipsReadOnly =
    activeSchema.readOnly !== true && !changes.some((change) => change.key === 'readOnly');

  return changes.flatMap((change) =>
    targetSchemas
      .filter((schema) => !(change.key === 'required' && skipsReadOnly && schema.readOnly === true))
      .map((schema) => ({ ...change, schemaId: schema.id })),
  );
};

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

// form-render evaluates `{{ }}` strings, also inside arrays and objects, so the value that the
// form shows is not known here.
const hasExpression = (value: unknown): boolean =>
  typeof value === 'object' && value !== null
    ? Object.values(value).some(hasExpression)
    : typeof value === 'string' && /^{\s*{/.test(value);

// The property panel shows a field's `default` while the schema stores no value for it.
export const withFormDefaults = (
  values: Record<string, unknown>,
  fields: Record<string, PropPanelSchema> = {},
): Record<string, unknown> => {
  const result = { ...values };
  for (const [key, field] of Object.entries(fields)) {
    const value = values[key];
    if (field.properties && (value === undefined || isRecord(value))) {
      const nested = withFormDefaults(value ?? {}, field.properties);
      if (Object.keys(nested).length > 0) result[key] = nested;
    } else if (
      value === undefined &&
      field.default !== undefined &&
      !hasExpression(field.default)
    ) {
      result[key] = field.default;
    }
  }
  return result;
};

// The form lists nested keys in panel order, which can differ from the stored order.
export const stringifySorted = (value: unknown) =>
  JSON.stringify(value, (_, item: unknown) =>
    isRecord(item)
      ? Object.fromEntries(Object.entries(item).sort(([a], [b]) => (a < b ? -1 : 1)))
      : item,
  );
