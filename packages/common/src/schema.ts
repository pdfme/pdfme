import { z } from 'zod';
import { withoutZodJit } from './zodJit.js';

const langs = [
  'en',
  'zh',
  'zh-TW',
  'ja',
  'ko',
  'ar',
  'th',
  'tr',
  'pl',
  'it',
  'de',
  'es',
  'fr',
] as const;

/**
 * PDF / font bytes with a definite ArrayBuffer backing store.
 *
 * Printed by name in declaration emit so published .d.ts stays valid on
 * TypeScript ≤5.6, where Uint8Array is not generic. A generic typed-array
 * annotation poisons `z.infer` unions such as `Template['basePdf']` on
 * those compilers (see #1021).
 */
export interface PdfBytes extends Uint8Array {
  readonly buffer: ArrayBuffer;
}

// Schemas read Zod's JIT setting when they are constructed, so all of them are built in here.
export const {
  Lang,
  Dict,
  Mode,
  ColorType,
  Size,
  DynamicLayoutSplitRange,
  Schema,
  SchemaForUI,
  BlankPdf,
  CustomPdf,
  BasePdf,
  LegacySchemaPageArray,
  SchemaPageArray,
  Template,
  Inputs,
  Font,
  Plugin,
  CommonOptions,
  GeneratorOptions,
  GenerateProps,
  UIOptions,
  UIProps,
  PreviewProps,
  DesignerProps,
} = withoutZodJit(() => {
  const Lang = z.enum(langs);
  const Dict = z.object({
    // -----------------used in ui-----------------
    cancel: z.string(),
    close: z.string(),
    set: z.string(),
    clear: z.string(),
    field: z.string(),
    fieldName: z.string(),
    align: z.string(),
    width: z.string(),
    opacity: z.string(),
    height: z.string(),
    rotate: z.string(),
    edit: z.string(),
    required: z.string(),
    editable: z.string(),
    plsInputName: z.string(),
    fieldMustUniq: z.string(),
    notUniq: z.string(),
    noKeyName: z.string(),
    fieldsList: z.string(),
    editField: z.string(),
    type: z.string(),
    errorOccurred: z.string(),
    errorBulkUpdateFieldName: z.string(),
    commitBulkUpdateFieldName: z.string(),
    bulkUpdateFieldName: z.string(),
    addPageAfter: z.string(),
    removePage: z.string(),
    removePageConfirm: z.string(),
    zoomIn: z.string(),
    zoomOut: z.string(),
    fitWidth: z.string(),
    fitHeight: z.string(),
    // --------------------validation-------------------
    'validation.uniqueName': z.string(),
    'validation.hexColor': z.string(),
    'validation.dateTimeFormat': z.string(),
    'validation.outOfBounds': z.string(),

    // -----------------used in schemas-----------------
    'schemas.color': z.string(),
    'schemas.borderWidth': z.string(),
    'schemas.borderColor': z.string(),
    'schemas.backgroundColor': z.string(),
    'schemas.textColor': z.string(),
    'schemas.bgColor': z.string(),
    'schemas.horizontal': z.string(),
    'schemas.vertical': z.string(),
    'schemas.left': z.string(),
    'schemas.center': z.string(),
    'schemas.right': z.string(),
    'schemas.top': z.string(),
    'schemas.middle': z.string(),
    'schemas.bottom': z.string(),
    'schemas.padding': z.string(),
    'schemas.image.objectFit': z.string(),
    'schemas.image.fit.contain': z.string(),
    'schemas.image.fit.cover': z.string(),
    'schemas.image.objectPosition': z.string(),
    'schemas.image.position.left.top': z.string(),
    'schemas.image.position.center.top': z.string(),
    'schemas.image.position.right.top': z.string(),
    'schemas.image.position.left.center': z.string(),
    'schemas.image.position.center.center': z.string(),
    'schemas.image.position.right.center': z.string(),
    'schemas.image.position.left.bottom': z.string(),
    'schemas.image.position.center.bottom': z.string(),
    'schemas.image.position.right.bottom': z.string(),

    'schemas.text.fontName': z.string(),
    'schemas.text.size': z.string(),
    'schemas.text.spacing': z.string(),
    'schemas.text.textAlign': z.string(),
    'schemas.text.verticalAlign': z.string(),
    'schemas.text.lineHeight': z.string(),
    'schemas.text.min': z.string(),
    'schemas.text.max': z.string(),
    'schemas.text.fit': z.string(),
    'schemas.text.dynamicFontSize': z.string(),
    'schemas.text.overflow': z.string(),
    'schemas.text.overflowVisible': z.string(),
    'schemas.text.overflowExpand': z.string(),
    'schemas.text.format': z.string(),
    'schemas.text.plain': z.string(),
    'schemas.text.inlineMarkdown': z.string(),
    'schemas.text.markdownFonts': z.string(),
    'schemas.text.boldFont': z.string(),
    'schemas.text.italicFont': z.string(),
    'schemas.text.boldItalicFont': z.string(),
    'schemas.text.codeFont': z.string(),
    'schemas.text.variantFallback': z.string(),
    'schemas.text.synthetic': z.string(),
    'schemas.text.error': z.string(),
    'schemas.radius': z.string(),

    'schemas.mvt.typingInstructions': z.string(),
    'schemas.mvt.sampleField': z.string(),
    'schemas.mvt.variablesSampleData': z.string(),
    'schemas.mvt.placeholderDynamicVariable': z.string(),

    'schemas.barcodes.barColor': z.string(),
    'schemas.barcodes.includetext': z.string(),

    'schemas.table.alternateBackgroundColor': z.string(),
    'schemas.table.tableStyle': z.string(),
    'schemas.table.showHead': z.string(),
    'schemas.table.repeatHead': z.string(),
    'schemas.table.headStyle': z.string(),
    'schemas.table.bodyStyle': z.string(),
    'schemas.table.columnStyle': z.string(),
    'schemas.table.columnLabel': z.string(),
    'schemas.table.cellType.text': z.string(),
    'schemas.table.cellType.image': z.string(),
    'schemas.table.imageHeightMode.fixed': z.string(),
    'schemas.table.imageHeightMode.auto': z.string(),
    'schemas.table.imageCell.select': z.string(),
    'schemas.table.imageCell.remove': z.string(),
    'schemas.table.imageCell.placeholder': z.string(),

    'schemas.date.format': z.string(),
    'schemas.date.locale': z.string(),

    'schemas.select.options': z.string(),
    'schemas.select.optionPlaceholder': z.string(),

    'schemas.radioGroup.groupName': z.string(),

    'schemas.list.listStyle': z.string(),
    'schemas.list.bullet': z.string(),
    'schemas.list.ordered': z.string(),
    'schemas.list.markerWidth': z.string(),
    'schemas.list.markerGap': z.string(),
    'schemas.list.indentSize': z.string(),
    'schemas.list.itemSpacing': z.string(),
    'schemas.list.addItem': z.string(),
    'schemas.list.removeItem': z.string(),
    'schemas.list.indentItem': z.string(),
    'schemas.list.outdentItem': z.string(),
  });
  const Mode = z.enum(['viewer', 'form', 'designer']);

  const ColorType = z.enum(['rgb', 'cmyk']).optional();

  const Size = z.object({ height: z.number(), width: z.number() });

  const DynamicLayoutSplitRange = z.object({
    unit: z.string().min(1),
    start: z.number(),
    end: z.number().optional(),
  });

  const Schema = z
    .object({
      name: z.string(),
      type: z.string(),
      content: z.string().optional(),
      position: z.object({ x: z.number(), y: z.number() }),
      width: z.number(),
      height: z.number(),
      rotate: z.number().optional(),
      opacity: z.number().optional(),
      readOnly: z.boolean().optional(),
      required: z.boolean().optional(),
      __splitRange: DynamicLayoutSplitRange.optional(),
      __isSplit: z.boolean().optional(),
    })
    .passthrough();

  const SchemaForUIAdditionalInfo = z.object({ id: z.string() });
  const SchemaForUI = Schema.merge(SchemaForUIAdditionalInfo);

  const ArrayBufferSchema: z.ZodSchema<ArrayBuffer> = z
    .any()
    .refine((v) => v instanceof ArrayBuffer);
  const Uint8ArraySchema: z.ZodSchema<PdfBytes> = z
    .any()
    .refine((v) => v instanceof Uint8Array && v.buffer instanceof ArrayBuffer);

  const BlankPdf = z.object({
    width: z.number(),
    height: z.number(),
    padding: z.tuple([z.number(), z.number(), z.number(), z.number()]),
    staticSchema: z.array(Schema).optional(),
  });

  const CustomPdf = z.union([z.string(), ArrayBufferSchema, Uint8ArraySchema]);

  const BasePdf = z.union([CustomPdf, BlankPdf]);

  // Legacy keyed structure for BC - we convert to SchemaPageArray on import
  const LegacySchemaPageArray = z.array(z.record(z.string(), Schema));
  const SchemaPageArray = z.array(z.array(Schema));

  const Template = z
    .object({
      schemas: SchemaPageArray,
      basePdf: BasePdf,
      pdfmeVersion: z.string().optional(),
    })
    .passthrough();

  const Inputs = z.array(z.record(z.string(), z.any())).min(1);

  const Font = z.record(
    z.string(),
    z.object({
      data: z.union([z.string(), ArrayBufferSchema, Uint8ArraySchema]),
      fallback: z.boolean().optional(),
      subset: z.boolean().optional(),
    }),
  );

  const Plugin = z
    .object({
      ui: z.any(),
      pdf: z.any(),
      propPanel: z.object({
        schema: z.unknown(),
        widgets: z.record(z.string(), z.any()).optional(),
        defaultSchema: Schema,
      }),
      icon: z.string().optional(),
    })
    .passthrough();

  const CommonOptions = z.object({ font: Font.optional() }).passthrough();

  const CommonProps = z.object({
    template: Template,
    options: CommonOptions.optional(),
    plugins: z.record(z.string(), Plugin).optional(),
  });

  // -------------------generate-------------------

  const GeneratorOptions = CommonOptions.extend({
    colorType: ColorType,
    author: z.string().optional(),
    basePdfPassword: z.string().optional(),
    creationDate: z.date().optional(),
    creator: z.string().optional(),
    keywords: z.array(z.string()).optional(),
    lang: Lang.optional(),
    modificationDate: z.date().optional(),
    producer: z.string().optional(),
    subject: z.string().optional(),
    title: z.string().optional(),
  });

  const GenerateProps = CommonProps.extend({
    inputs: Inputs,
    options: GeneratorOptions.optional(),
  }).strict();

  // ---------------------ui------------------------

  const UIOptions = CommonOptions.extend({
    lang: Lang.optional(),
    labels: z.record(z.string(), z.string()).optional(),
    theme: z.record(z.string(), z.unknown()).optional(),
    icons: z.record(z.string(), z.string()).optional(),
    requiredByDefault: z.boolean().optional(),
    maxZoom: z.number().optional(),
    sidebarOpen: z.boolean().optional(),
    leftSidebarWidth: z.number().positive().finite().optional(),
    rightSidebarWidth: z.number().positive().finite().optional(),
    zoomLevel: z.number().optional(),
  });

  const HTMLElementSchema: z.ZodSchema<HTMLElement> = z
    .any()
    .refine((v) => v instanceof HTMLElement);

  const UIProps = CommonProps.extend({
    domContainer: HTMLElementSchema,
    options: UIOptions.optional(),
  });

  const PreviewProps = UIProps.extend({ inputs: Inputs }).strict();

  const DesignerProps = UIProps.extend({}).strict();

  return {
    Lang,
    Dict,
    Mode,
    ColorType,
    Size,
    DynamicLayoutSplitRange,
    Schema,
    SchemaForUI,
    BlankPdf,
    CustomPdf,
    BasePdf,
    LegacySchemaPageArray,
    SchemaPageArray,
    Template,
    Inputs,
    Font,
    Plugin,
    CommonOptions,
    GeneratorOptions,
    GenerateProps,
    UIOptions,
    UIProps,
    PreviewProps,
    DesignerProps,
  };
});
