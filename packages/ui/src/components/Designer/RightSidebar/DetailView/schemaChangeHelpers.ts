import type { ChangeSchemaItem, SchemaForUI } from '@pdfme/common';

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
