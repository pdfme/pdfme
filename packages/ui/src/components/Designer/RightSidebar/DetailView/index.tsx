import { useForm } from 'form-render';
import type { Schema as FormRenderSchema } from 'form-render';
import React, { useRef, useContext, useEffect, useCallback, useMemo } from 'react';
import type {
  Dict,
  ChangeSchemaItem,
  SchemaForUI,
  PropPanelWidgetProps,
  PropPanelSchema,
  Schema,
} from '@pdfme/common';
import { isBlankPdf } from '@pdfme/common';
import { TEXT_OVERFLOW_EXPAND, TEXT_OVERFLOW_VISIBLE } from '@pdfme/schemas/texts';
import type { SidebarProps } from '../../../../types.js';
import { Menu } from 'lucide-react';
import { I18nContext, PluginsRegistry, OptionsContext } from '../../../../contexts.js';
import { debounce, isRotatableSchema } from '../../../../helper.js';
import { DESIGNER_CLASSNAME } from '../../../../constants.js';
import { theme, Typography, Button, Divider } from 'antd';
import AlignWidget from './AlignWidget.js';
import WidgetRenderer from './WidgetRenderer.js';
import ButtonGroupWidget from './ButtonGroupWidget.js';
import ColorWidget from './ColorWidget.js';
import type { ColorWidgetProps } from './ColorWidget.js';
import LineTitleWidget from './LineTitleWidget.js';
import type { LineTitleWidgetProps } from './LineTitleWidget.js';
import {
  expandSameTypeBulkUpdateChanges,
  getSameTypeBulkUpdateSchemas,
  stringifySorted,
  withFormDefaults,
} from './schemaChangeHelpers.js';
import { InternalNamePath, ValidateErrorEntity } from 'rc-field-form/es/interface.js';
import { SidebarBody, SidebarFrame, SidebarHeader, SIDEBAR_H_PADDING_PX } from '../layout.js';

// Import FormRender as a default import
import FormRenderComponent from 'form-render';

const { Text } = Typography;

const TEXT_OVERFLOW_EXPAND_SCHEMA_TYPES = new Set(['text', 'multiVariableText']);

type DetailViewProps = Pick<
  SidebarProps,
  | 'size'
  | 'schemas'
  | 'schemasList'
  | 'pageSize'
  | 'basePdf'
  | 'changeSchemas'
  | 'syncSchemas'
  | 'activeElements'
  | 'deselectSchema'
> & {
  activeSchema: SchemaForUI;
};

type WidgetMap = Record<string, (props: PropPanelWidgetProps) => React.JSX.Element>;
const getElementIds = (elements: HTMLElement[]) => elements.map(({ id }) => id);
// What a bulk edit reads from the other selected fields. An undo can change it on its own.
const getBulkUpdateState = ({ activeElements, schemas }: DetailViewProps) => {
  const ids = new Set(getElementIds(activeElements));
  return schemas
    .filter(({ id }) => ids.has(id))
    .map((schema) => [
      schema.type,
      schema.readOnly,
      (schema as Record<string, unknown>).textFormat,
    ]);
};

const DetailView = (props: DetailViewProps) => {
  const { token } = theme.useToken();

  const {
    schemasList,
    changeSchemas,
    syncSchemas,
    deselectSchema,
    activeSchema,
    pageSize,
    basePdf,
  } = props;
  const formInstance = useForm();
  // form-render returns a new wrapper each render; keep one so schema updates do not reset focused fields.
  const formRef = useRef(formInstance);
  const form = formRef.current;

  const i18n = useContext(I18nContext);
  const pluginsRegistry = useContext(PluginsRegistry);
  const options = useContext(OptionsContext);

  const activeSchemas = useMemo(() => {
    const ids = new Set(props.activeElements.map((element) => element.id));
    return props.schemas.filter((schema) => ids.has(schema.id));
  }, [props.activeElements, props.schemas]);

  const changeSchemasWithSameTypeSelection = useCallback(
    (changes: ChangeSchemaItem[]) =>
      changeSchemas(
        expandSameTypeBulkUpdateChanges({
          activeSchema,
          activeSchemas,
          changes,
        }),
      ),
    [activeSchema, activeSchemas, changeSchemas],
  );

  // Define a type-safe i18n function that accepts string keys
  const typedI18n = useCallback(
    (key: string): string => {
      // Use a type assertion to handle the union type constraint
      return typeof i18n === 'function' ? i18n(key as keyof Dict) : key;
    },
    [i18n],
  );

  const widgets = useMemo<WidgetMap>(() => {
    const newWidgets: WidgetMap = {
      AlignWidget: (p) => (
        <AlignWidget
          {...p}
          {...props}
          changeSchemas={changeSchemasWithSameTypeSelection}
          options={options}
        />
      ),
      Divider: () => (
        <Divider style={{ marginTop: token.marginXS, marginBottom: token.marginXS }} />
      ),
      ButtonGroup: (p) => (
        <ButtonGroupWidget
          {...p}
          {...props}
          changeSchemas={changeSchemasWithSameTypeSelection}
          options={options}
        />
      ),
      // Override form-render's built-in `color` widget
      color: (p) => <ColorWidget {...(p as unknown as ColorWidgetProps)} />,
      // Override form-render's built-in `lineTitle` widget (section headers)
      lineTitle: (p) => <LineTitleWidget {...(p as unknown as LineTitleWidgetProps)} />,
    };
    for (const plugin of pluginsRegistry.values()) {
      const pluginWidgets = (plugin.propPanel.widgets ?? {}) as Record<
        string,
        (props: PropPanelWidgetProps) => void
      >;
      Object.entries(pluginWidgets).forEach(([widgetKey, widgetValue]) => {
        newWidgets[widgetKey] = (p) => (
          <WidgetRenderer
            {...p}
            {...props}
            changeSchemas={changeSchemasWithSameTypeSelection}
            options={options}
            theme={token}
            i18n={typedI18n}
            widget={widgetValue}
          />
        );
      });
    }
    return newWidgets;
  }, [changeSchemasWithSameTypeSelection, options, pluginsRegistry, props, token, typedI18n]);

  useEffect(() => form.resetFields(), [activeSchema.id, form]);

  useEffect(() => {
    // Create a type-safe copy of the schema with editable property
    const values = withFormDefaults(activeSchema, form.getSchema()?.properties);
    values.editable = activeSchema.readOnly !== true;
    form.setValues(values);
  }, [activeSchema, form]);

  useEffect(() => {
    if (isBlankPdf(basePdf) || !TEXT_OVERFLOW_EXPAND_SCHEMA_TYPES.has(activeSchema.type)) return;
    if ((activeSchema as Record<string, unknown>).overflow !== TEXT_OVERFLOW_EXPAND) return;

    // Non-blank PDFs cannot grow with the text, so expand is stored as visible.
    // This is a normalization, not a user edit: keep it off the history stack
    // or undo restores expand and this effect immediately commits it again.
    syncSchemas([{ key: 'overflow', value: TEXT_OVERFLOW_VISIBLE, schemaId: activeSchema.id }]);
  }, [activeSchema, basePdf, syncSchemas]);

  useEffect(() => {
    uniqueSchemaName.current = (value: string): boolean => {
      for (const page of schemasList) {
        for (const s of Object.values(page)) {
          if (s.name === value && s.id !== activeSchema.id) {
            return false;
          }
        }
      }
      return true;
    };
  }, [schemasList, activeSchema]);

  // Reference to a function that validates schema name uniqueness
  const uniqueSchemaName = useRef<(value: string) => boolean>(() => true);

  // Use proper type for validator function parameter
  const validateUniqueSchemaName = (_: unknown, value: string): boolean =>
    uniqueSchemaName.current(value);

  // Calculate padding values once
  const [paddingTop, paddingRight, paddingBottom, paddingLeft] = isBlankPdf(basePdf)
    ? basePdf.padding
    : [0, 0, 0, 0];

  // Cross-field validation: only checks when both fields are individually valid
  const validatePosition = (_: unknown, value: number, fieldName: string): boolean => {
    const formValues = form.getValues() as Record<string, unknown>;
    const position = formValues.position as { x: number; y: number } | undefined;
    const width = formValues.width as number | undefined;
    const height = formValues.height as number | undefined;

    if (!position || width === undefined || height === undefined) return true;

    if (fieldName === 'x') {
      if (value < paddingLeft || value > pageSize.width - paddingRight) return true;
      if (width > 0 && value + width > pageSize.width - paddingRight) return false;
    } else if (fieldName === 'y') {
      if (value < paddingTop || value > pageSize.height - paddingBottom) return true;
      if (height > 0 && value + height > pageSize.height - paddingBottom) return false;
    } else if (fieldName === 'width') {
      if (position.x < paddingLeft || position.x > pageSize.width - paddingRight) return true;
      if (value > 0 && position.x + value > pageSize.width - paddingRight) return false;
    } else if (fieldName === 'height') {
      if (position.y < paddingTop || position.y > pageSize.height - paddingBottom) return true;
      if (value > 0 && position.y + value > pageSize.height - paddingBottom) return false;
    }

    return true;
  };

  // Use explicit type for debounce function that matches the expected signature
  const handleWatch = debounce(function (...args: unknown[]) {
    const formSchema = args[0] as Record<string, unknown>;
    const formAndSchemaValuesDiffer = (formValue: unknown, schemaValue: unknown): boolean => {
      if (typeof formValue === 'object' && formValue !== null) {
        return stringifySorted(formValue) !== stringifySorted(schemaValue);
      }
      return formValue !== schemaValue;
    };

    // A default that the user did not change is no edit, so it is not written to the schema.
    // The form can already show another field, so its own schema is not used here.
    const valuesWithDefaults = withFormDefaults(activeSchema, propPanelSchema.properties);

    let changes: ChangeSchemaItem[] = [];
    for (const key in formSchema) {
      // `id` is UI-only and `content` is edited by schema renderers/widgets, not this form watcher.
      // Other active-schema-only keys are handled by expandSameTypeBulkUpdateChanges.
      if (['id', 'content'].includes(key)) continue;

      let value = formSchema[key];
      // `editable` exists only in the form, so it is compared with the stored `readOnly`,
      // which a type change removes. Hidden fields are not in the form, so a nested value can
      // match the stored value and still lack their defaults.
      const unchangedValues =
        key === 'editable'
          ? [activeSchema.readOnly !== true || formSchema.type !== activeSchema.type]
          : [(activeSchema as Record<string, unknown>)[key], valuesWithDefaults[key]];
      if (unchangedValues.every((unchanged) => formAndSchemaValuesDiffer(value, unchanged))) {
        // FIXME memo: https://github.com/pdfme/pdfme/pull/367#issuecomment-1857468274
        if (value === null && ['rotate', 'opacity'].includes(key)) {
          value = undefined;
        }

        if (key === 'editable') {
          const readOnlyValue = !value;
          changes.push({ key: 'readOnly', value: readOnlyValue, schemaId: activeSchema.id });
          if (readOnlyValue) {
            changes.push({ key: 'required', value: false, schemaId: activeSchema.id });
          } else if (
            activeSchema.type === 'text' &&
            getSameTypeBulkUpdateSchemas({ activeSchema, activeSchemas }).some(
              (schema) => (schema as Record<string, unknown>).textFormat === 'inline-markdown',
            )
          ) {
            changes.push({ key: 'textFormat', value: 'plain', schemaId: activeSchema.id });
          }
          continue;
        }

        changes.push({ key, value, schemaId: activeSchema.id });
        if (
          key === 'overflow' &&
          value === TEXT_OVERFLOW_EXPAND &&
          ['text', 'multiVariableText'].includes(activeSchema.type)
        ) {
          changes.push({
            key: 'dynamicFontSize',
            value: undefined,
            schemaId: activeSchema.id,
          });
        }
      }
    }

    if (changes.length) {
      // Only commit these schema changes if they have passed form validation
      form
        .validateFields()
        .then(() => changeSchemasWithSameTypeSelection(changes))
        .catch((reason: ValidateErrorEntity) => {
          if (reason.errorFields.length) {
            changes = changes.filter(
              (change: ChangeSchemaItem) =>
                !reason.errorFields.find((field: { name: InternalNamePath; errors: string[] }) =>
                  field.name.includes(change.key),
                ),
            );
          }
          if (changes.length) {
            changeSchemasWithSameTypeSelection(changes);
          }
        });
    }
  }, 100);

  const activePlugin = pluginsRegistry.findByType(activeSchema.type);
  if (!activePlugin) {
    throw Error(`[@pdfme/ui] Failed to find plugin used for ${activeSchema.type}`);
  }

  const activePropPanelSchema = activePlugin.propPanel.schema;
  const typeOptions: Array<{ label: string; value: string | undefined }> = [];

  pluginsRegistry.entries().forEach(([label, plugin]) => {
    typeOptions.push({ label, value: plugin.propPanel.defaultSchema?.type ?? undefined });
  });

  // Create a safe empty schema as fallback
  const emptySchema: Record<string, unknown> = {};

  // Safely access the default schema with proper null checking
  const defaultSchema: Record<string, unknown> = activePlugin?.propPanel?.defaultSchema
    ? // Create a safe copy of the schema
      (() => {
        const result: Record<string, unknown> = {};

        // Only copy properties that exist on the object
        for (const key in activePlugin.propPanel.defaultSchema) {
          if (Object.prototype.hasOwnProperty.call(activePlugin.propPanel.defaultSchema, key)) {
            result[key] = (activePlugin.propPanel.defaultSchema as Record<string, unknown>)[key];
          }
        }

        return result;
      })()
    : emptySchema;

  // Calculate max values considering padding
  const maxWidth = pageSize.width - paddingLeft - paddingRight;
  const maxHeight = pageSize.height - paddingTop - paddingBottom;

  // Create a type-safe schema object
  const propPanelSchema: PropPanelSchema = {
    type: 'object',
    column: 2,
    properties: {
      type: {
        title: typedI18n('type'),
        type: 'string',
        widget: 'select',
        props: { options: typeOptions },
        required: true,
        span: 12,
      },
      name: {
        title: typedI18n('fieldName'),
        type: 'string',
        required: true,
        span: 12,
        rules: [
          {
            validator: validateUniqueSchemaName,
            message: typedI18n('validation.uniqueName'),
          },
        ],
        props: { autoComplete: 'off' },
      },
      editable: {
        title: typedI18n('editable'),
        type: 'boolean',
        span: 8,
        hidden: typeof defaultSchema.readOnly !== 'undefined',
      },
      required: {
        title: typedI18n('required'),
        type: 'boolean',
        span: 16,
        hidden: '{{!formData.editable}}',
      },
      '-': { type: 'void', widget: 'Divider' },
      align: { title: typedI18n('align'), type: 'void', widget: 'AlignWidget' },
      position: {
        type: 'object',
        widget: 'card',
        properties: {
          x: {
            title: 'X',
            type: 'number',
            widget: 'inputNumber',
            required: true,
            span: 8,
            min: paddingLeft,
            max: pageSize.width - paddingRight,
            rules: [
              {
                validator: (_: unknown, value: number) => validatePosition(_, value, 'x'),
                message: typedI18n('validation.outOfBounds'),
              },
            ],
          },
          y: {
            title: 'Y',
            type: 'number',
            widget: 'inputNumber',
            required: true,
            span: 8,
            min: paddingTop,
            max: pageSize.height - paddingBottom,
            rules: [
              {
                validator: (_: unknown, value: number) => validatePosition(_, value, 'y'),
                message: typedI18n('validation.outOfBounds'),
              },
            ],
          },
        },
      },
      width: {
        title: typedI18n('width'),
        type: 'number',
        widget: 'inputNumber',
        required: true,
        span: 6,
        props: { min: 0, max: maxWidth },
        rules: [
          {
            validator: (_: unknown, value: number) => validatePosition(_, value, 'width'),
            message: typedI18n('validation.outOfBounds'),
          },
        ],
      },
      height: {
        title: typedI18n('height'),
        type: 'number',
        widget: 'inputNumber',
        required: true,
        span: 6,
        props: { min: 0, max: maxHeight },
        rules: [
          {
            validator: (_: unknown, value: number) => validatePosition(_, value, 'height'),
            message: typedI18n('validation.outOfBounds'),
          },
        ],
      },
      rotate: {
        title: typedI18n('rotate'),
        type: 'number',
        widget: 'inputNumber',
        disabled: !isRotatableSchema(defaultSchema),
        max: 360,
        props: { min: 0 },
        span: 6,
      },
      opacity: {
        title: typedI18n('opacity'),
        type: 'number',
        widget: 'inputNumber',
        disabled: typeof defaultSchema.opacity === 'undefined',
        props: { step: 0.1, min: 0, max: 1 },
        span: 6,
      },
    },
  };

  // Create a safe copy of the properties
  const safeProperties = { ...propPanelSchema.properties };

  if (typeof activePropPanelSchema === 'function') {
    // Create a new object without the schemasList property
    const { size, schemas, pageSize, basePdf, activeElements, deselectSchema, activeSchema } =
      props;
    const propPanelProps = {
      size,
      schemas,
      pageSize,
      basePdf,
      changeSchemas,
      activeElements,
      deselectSchema,
      activeSchema,
    };

    // Use the typedI18n function to avoid type issues
    const functionResult = activePropPanelSchema({
      ...propPanelProps,
      options,
      theme: token,
      i18n: typedI18n,
    });

    // Safely handle the result
    const apps = functionResult && typeof functionResult === 'object' ? functionResult : {};

    // Create a divider if needed
    const dividerObj =
      Object.keys(apps).length === 0 ? {} : { '--': { type: 'void', widget: 'Divider' } };

    // Assign properties safely - use type assertion to satisfy TypeScript
    propPanelSchema.properties = {
      ...safeProperties,
      ...(dividerObj as Record<string, Partial<Schema>>),
      ...(apps as Record<string, Partial<Schema>>),
    };
  } else {
    // Handle non-function case
    const apps =
      activePropPanelSchema && typeof activePropPanelSchema === 'object'
        ? activePropPanelSchema
        : {};

    // Create a divider if needed
    const dividerObj =
      Object.keys(apps).length === 0 ? {} : { '--': { type: 'void', widget: 'Divider' } };

    // Assign properties safely - use type assertion to satisfy TypeScript
    propPanelSchema.properties = {
      ...safeProperties,
      ...(dividerObj as Record<string, Partial<Schema>>),
      ...(apps as Record<string, Partial<Schema>>),
    };
  }

  return (
    <SidebarFrame className={DESIGNER_CLASSNAME + 'detail-view'}>
      <SidebarHeader>
        <Button
          className={DESIGNER_CLASSNAME + 'back-button'}
          style={{
            position: 'absolute',
            left: SIDEBAR_H_PADDING_PX,
            zIndex: 100,
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            transform: 'translateY(-50%)',
            top: '50%',
            paddingTop: '3px',
          }}
          onClick={deselectSchema}
          icon={<Menu strokeWidth={1.5} size={20} />}
        />
        <Text strong style={{ textAlign: 'center', width: '100%' }}>
          {typedI18n('editField')}
        </Text>
      </SidebarHeader>
      <SidebarBody>
        <FormRenderComponent
          form={form}
          schema={propPanelSchema as unknown as FormRenderSchema}
          widgets={widgets}
          watch={{ '#': handleWatch }}
          locale="en-US"
        />
      </SidebarBody>
    </SidebarFrame>
  );
};

const propsAreUnchanged = (prevProps: DetailViewProps, nextProps: DetailViewProps) => {
  return (
    JSON.stringify(prevProps.activeSchema) === JSON.stringify(nextProps.activeSchema) &&
    JSON.stringify(getElementIds(prevProps.activeElements)) ===
      JSON.stringify(getElementIds(nextProps.activeElements)) &&
    JSON.stringify(getBulkUpdateState(prevProps)) === JSON.stringify(getBulkUpdateState(nextProps))
  );
};

export default React.memo(DetailView, propsAreUnchanged);
