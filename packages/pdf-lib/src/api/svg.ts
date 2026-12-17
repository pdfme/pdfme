import {
  parse as parseHtml,
  HTMLElement,
  Attributes,
  Node,
  NodeType,
} from 'node-html-better-parser';
import { colorString, type Color, type RGB } from './colors.js';
import { Degrees, degreesToRadians } from './rotations.js';
import PDFFont from './PDFFont.js';
import PDFPage from './PDFPage.js';
import { PDFPageDrawSVGElementOptions } from './PDFPageOptions.js';
import { LineCapStyle, LineJoinStyle, FillRule } from './operators.js';
import { TransformationMatrix, identityMatrix } from '../types/matrix.js';
import { Coordinates, Space } from '../types/index.js';

interface Position {
  x: number;
  y: number;
}

interface Size {
  width: number;
  height: number;
}

type Box = Position & Size;

type SVGStyle = Record<string, string>;

/** A dash length as written in SVG, resolved against the viewport where it is used. */
type DashLength = { value: number; percent: boolean };

type InheritedAttributes = {
  width: number;
  height: number;
  fill?: Color;
  // Track explicit no-paint values separately from missing paint for polylines.
  fillDisabled?: boolean;
  strokeDisabled?: boolean;
  fillOpacity?: number;
  stroke?: Color;
  strokeWidth?: number;
  strokeOpacity?: number;
  strokeLineCap?: LineCapStyle;
  // Unresolved stroke-dasharray / stroke-dashoffset, see resolveDashPattern.
  dashArray?: DashLength[];
  dashOffset?: DashLength;
  fillRule?: FillRule;
  strokeLineJoin?: LineJoinStyle;
  fontFamily?: string;
  fontStyle?: string;
  fontWeight?: string;
  fontSize?: number;
  rotation?: Degrees;
  viewBox: Box;
};

type PaintKind = 'fill' | 'stroke';

type ColorParserOptions = Pick<PDFPageDrawSVGElementOptions, 'mapColor'>;

type ParsedColor = {
  rgb: Color;
  alpha?: string;
};

type SVGAttributes = {
  rotate?: Degrees;
  scale?: number;
  skewX?: Degrees;
  skewY?: Degrees;
  width?: number;
  height?: number;
  x?: number;
  y?: number;
  cx?: number;
  cy?: number;
  r?: number;
  rx?: number;
  ry?: number;
  x1?: number;
  y1?: number;
  x2?: number;
  y2?: number;
  d?: string;
  src?: string;
  textAnchor?: string;
  preserveAspectRatio?: string;
  strokeWidth?: number;
  strokeDashArray?: number[];
  strokeDashOffset?: number;
  dominantBaseline?: string;
  points?: string;
};

type TransformAttributes = {
  matrix: TransformationMatrix;
  clipSpaces: Space[];
};

export type SVGElement = HTMLElement & {
  svgAttributes: InheritedAttributes & SVGAttributes & TransformAttributes;
};

interface SVGElementToDrawMap {
  [cmd: string]: (a: SVGElement) => Promise<void>;
}

const combineMatrix = (
  [a, b, c, d, e, f]: TransformationMatrix,
  [a2, b2, c2, d2, e2, f2]: TransformationMatrix,
): TransformationMatrix => [
  a * a2 + c * b2,
  b * a2 + d * b2,
  a * c2 + c * d2,
  b * c2 + d * d2,
  a * e2 + c * f2 + e,
  b * e2 + d * f2 + f,
];

const applyTransformation = (
  [a, b, c, d, e, f]: TransformationMatrix,
  { x, y }: Coordinates,
): Coordinates => ({
  x: a * x + c * y + e,
  y: b * x + d * y + f,
});

type TransformationName =
  | 'scale'
  | 'scaleX'
  | 'scaleY'
  | 'translate'
  | 'translateX'
  | 'translateY'
  | 'rotate'
  | 'skewX'
  | 'skewY'
  | 'matrix';
const transformationToMatrix = (name: TransformationName, args: number[]): TransformationMatrix => {
  switch (name) {
    case 'scale':
    case 'scaleX':
    case 'scaleY': {
      // [sx 0 0 sy 0 0]
      const [sx, sy = sx] = args;
      return [name === 'scaleY' ? 1 : sx, 0, 0, name === 'scaleX' ? 1 : sy, 0, 0];
    }
    case 'translate':
    case 'translateX':
    case 'translateY': {
      // [1 0 0 1 tx ty]
      const [tx, ty = tx] = args;
      // -ty is necessary because the pdf's y axis is inverted
      return [1, 0, 0, 1, name === 'translateY' ? 0 : tx, name === 'translateX' ? 0 : -ty];
    }
    case 'rotate': {
      // [cos(a) sin(a) -sin(a) cos(a) 0 0]
      const [a, x = 0, y = 0] = args;
      const t1 = transformationToMatrix('translate', [x, y]);
      const t2 = transformationToMatrix('translate', [-x, -y]);
      // -args[0] -> the '-' operator is necessary because the pdf rotation system is inverted
      const aRadians = degreesToRadians(-a);
      const r: TransformationMatrix = [
        Math.cos(aRadians),
        Math.sin(aRadians),
        -Math.sin(aRadians),
        Math.cos(aRadians),
        0,
        0,
      ];
      // rotation around a point is the combination of: translate * rotate * (-translate)
      return combineMatrix(combineMatrix(t1, r), t2);
    }
    case 'skewY':
    case 'skewX': {
      // [1 tan(a) 0 1 0 0]
      // [1 0 tan(a) 1 0 0]
      // -args[0] -> the '-' operator is necessary because the pdf rotation system is inverted
      const a = degreesToRadians(-args[0]);
      const skew = Math.tan(a);
      const skewX = name === 'skewX' ? skew : 0;
      const skewY = name === 'skewY' ? skew : 0;
      return [1, skewY, skewX, 1, 0, 0];
    }
    case 'matrix': {
      const [a, b, c, d, e, f] = args;
      const r = transformationToMatrix('scale', [1, -1]);
      const m: TransformationMatrix = [a, b, c, d, e, f];
      return combineMatrix(combineMatrix(r, m), r);
    }
    default:
      return identityMatrix;
  }
};

const combineTransformation = (
  matrix: TransformationMatrix,
  name: TransformationName,
  args: number[],
) => combineMatrix(matrix, transformationToMatrix(name, args));

const StrokeLineCapMap: Record<string, LineCapStyle> = {
  butt: LineCapStyle.Butt,
  round: LineCapStyle.Round,
  square: LineCapStyle.Projecting,
};

const FillRuleMap: Record<string, FillRule> = {
  evenodd: FillRule.EvenOdd,
  nonzero: FillRule.NonZero,
};

const StrokeLineJoinMap: Record<string, LineJoinStyle> = {
  bevel: LineJoinStyle.Bevel,
  miter: LineJoinStyle.Miter,
  round: LineJoinStyle.Round,
};

// TODO: Improve type system to require the correct props for each tagName.
/** methods to draw SVGElements onto a PDFPage */
const runnersToPage = (
  page: PDFPage,
  options: PDFPageDrawSVGElementOptions,
): SVGElementToDrawMap => ({
  async text(element) {
    const anchor = element.svgAttributes.textAnchor;
    const dominantBaseline = element.svgAttributes.dominantBaseline;
    const text = element.text.trim().replace(/\s/g, ' ');
    const fontSize = element.svgAttributes.fontSize || 12;

    /** This will find the best font for the provided style in the list */
    function getBestFont(style: InheritedAttributes, fonts: { [fontName: string]: PDFFont }) {
      const family = style.fontFamily;
      if (!family) return undefined;
      const isBold = style.fontWeight === 'bold' || Number(style.fontWeight) >= 700;
      const isItalic = style.fontStyle === 'italic';
      const getFont = (bold: boolean, italic: boolean, family: string) =>
        fonts[family + (bold ? '_bold' : '') + (italic ? '_italic' : '')];
      const matchingFontFamily = Object.keys(fonts).find((fontFamily) =>
        fontFamily.startsWith(family),
      );
      return (
        getFont(isBold, isItalic, family) ||
        getFont(isBold, false, family) ||
        getFont(false, isItalic, family) ||
        getFont(false, false, family) ||
        (matchingFontFamily ? fonts[matchingFontFamily] : undefined)
      );
    }

    const font = options.fonts && getBestFont(element.svgAttributes, options.fonts);
    const textWidth = (font || page.getFont()[0]).widthOfTextAtSize(text, fontSize);

    const textHeight = (font || page.getFont()[0]).heightAtSize(fontSize);
    const offsetX = anchor === 'middle' ? textWidth / 2 : anchor === 'end' ? textWidth : 0;

    const offsetY =
      dominantBaseline === 'text-before-edge'
        ? textHeight
        : dominantBaseline === 'text-after-edge'
          ? -textHeight
          : dominantBaseline === 'middle'
            ? textHeight / 2
            : 0;

    page.drawText(text, {
      x: -offsetX,
      y: -offsetY,
      font,
      // TODO: the font size should be correctly scaled too
      size: fontSize,
      color: element.svgAttributes.fill,
      opacity: element.svgAttributes.fillOpacity,
      matrix: element.svgAttributes.matrix,
      clipSpaces: element.svgAttributes.clipSpaces,
    });
  },
  async line(element) {
    page.drawLine({
      start: {
        x: element.svgAttributes.x1 || 0,
        y: -element.svgAttributes.y1! || 0,
      },
      end: {
        x: element.svgAttributes.x2! || 0,
        y: -element.svgAttributes.y2! || 0,
      },
      thickness: element.svgAttributes.strokeWidth,
      color: element.svgAttributes.stroke,
      opacity: element.svgAttributes.strokeOpacity,
      lineCap: element.svgAttributes.strokeLineCap,
      dashArray: element.svgAttributes.strokeDashArray,
      dashPhase: element.svgAttributes.strokeDashOffset,
      matrix: element.svgAttributes.matrix,
      clipSpaces: element.svgAttributes.clipSpaces,
    });
  },
  async path(element) {
    if (!element.svgAttributes.d) return;
    // See https://jsbin.com/kawifomupa/edit?html,output and
    page.drawSvgPath(element.svgAttributes.d, {
      x: 0,
      y: 0,
      borderColor: element.svgAttributes.stroke,
      borderWidth: element.svgAttributes.strokeWidth,
      borderOpacity: element.svgAttributes.strokeOpacity,
      borderLineCap: element.svgAttributes.strokeLineCap,
      borderDashArray: element.svgAttributes.strokeDashArray,
      borderDashPhase: element.svgAttributes.strokeDashOffset,
      color: element.svgAttributes.fill,
      opacity: element.svgAttributes.fillOpacity,
      fillRule: element.svgAttributes.fillRule,
      matrix: element.svgAttributes.matrix,
      clipSpaces: element.svgAttributes.clipSpaces,
    });
  },
  async image(element) {
    const { src } = element.svgAttributes;
    if (!src) return;
    const isPng = src.match(/\.png(\?|$)|^data:image\/png;base64/gim);
    const img = isPng ? await page.doc.embedPng(src) : await page.doc.embedJpg(src);

    const { x, y, width, height } = getFittingRectangle(
      img.width,
      img.height,
      element.svgAttributes.width || img.width,
      element.svgAttributes.height || img.height,
      element.svgAttributes.preserveAspectRatio,
    );
    page.drawImage(img, {
      x,
      y: -y - height,
      width,
      height,
      opacity: element.svgAttributes.fillOpacity,
      matrix: element.svgAttributes.matrix,
      clipSpaces: element.svgAttributes.clipSpaces,
    });
  },
  async rect(element) {
    if (!element.svgAttributes.fill && !element.svgAttributes.stroke) return;
    page.drawRectangle({
      x: 0,
      y: 0,
      width: element.svgAttributes.width,
      height: element.svgAttributes.height * -1,
      borderColor: element.svgAttributes.stroke,
      borderWidth: element.svgAttributes.strokeWidth,
      borderOpacity: element.svgAttributes.strokeOpacity,
      borderLineCap: element.svgAttributes.strokeLineCap,
      borderDashArray: element.svgAttributes.strokeDashArray,
      borderDashPhase: element.svgAttributes.strokeDashOffset,
      color: element.svgAttributes.fill,
      opacity: element.svgAttributes.fillOpacity,
      matrix: element.svgAttributes.matrix,
      clipSpaces: element.svgAttributes.clipSpaces,
    });
  },
  async ellipse(element) {
    page.drawEllipse({
      x: element.svgAttributes.cx || 0,
      y: -(element.svgAttributes.cy || 0),
      xScale: element.svgAttributes.rx,
      yScale: element.svgAttributes.ry,
      borderColor: element.svgAttributes.stroke,
      borderWidth: element.svgAttributes.strokeWidth,
      borderOpacity: element.svgAttributes.strokeOpacity,
      borderLineCap: element.svgAttributes.strokeLineCap,
      borderDashArray: element.svgAttributes.strokeDashArray,
      borderDashPhase: element.svgAttributes.strokeDashOffset,
      color: element.svgAttributes.fill,
      opacity: element.svgAttributes.fillOpacity,
      matrix: element.svgAttributes.matrix,
      clipSpaces: element.svgAttributes.clipSpaces,
    });
  },
  async circle(element) {
    return runnersToPage(page, options).ellipse(element);
  },
});

const styleOrAttribute = (
  attributes: Attributes,
  style: SVGStyle,
  attribute: string,
  def?: string,
): string => {
  const value = style[attribute] || attributes[attribute];
  if (!value && typeof def !== 'undefined') return def;
  return value;
};

const parseStyles = (style: string): SVGStyle => {
  const cssRegex = /([^:\s]+)\s*:\s*([^;]+)/g;
  const css: SVGStyle = {};
  let match = cssRegex.exec(style);
  while (match != null) {
    css[match[1]] = match[2];
    match = cssRegex.exec(style);
  }
  return css;
};

const stripImportantSuffix = (value: string): string => {
  const suffix = '!important';
  const trimmed = value.trim();
  return trimmed.toLowerCase().endsWith(suffix)
    ? trimmed.slice(0, -suffix.length).trimEnd()
    : trimmed;
};

const splitFontFamilies = (fontFamily: string): string[] => {
  const families: string[] = [];
  let current = '';
  let quote: '"' | "'" | undefined;

  for (const char of fontFamily) {
    if ((char === '"' || char === "'") && (!quote || quote === char)) {
      quote = quote ? undefined : char;
      continue;
    }
    if (char === ',' && !quote) {
      if (current.trim()) families.push(current.trim());
      current = '';
      continue;
    }
    current += char;
  }

  if (current.trim()) families.push(current.trim());
  return families.map(stripImportantSuffix).filter(Boolean);
};

const normalizeFontFamily = (fontFamily: string): string => {
  return splitFontFamilies(fontFamily)[0] || fontFamily.trim();
};

const DASH_LENGTH_REGEX = /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?(px|%)?$/i;

/** Parses one dash length. The whole token must be a finite number, optionally in px or %. */
const parseDashLength = (token: string): DashLength | undefined => {
  const match = DASH_LENGTH_REGEX.exec(token);
  if (!match) return undefined;
  const value = parseFloat(token);
  if (!Number.isFinite(value)) return undefined;
  return { value, percent: match[1] === '%' };
};

/**
 * Parses `stroke-dasharray`. Returns `undefined` when the value is missing or
 * invalid so that the inherited pattern applies, and an empty array for a
 * solid stroke.
 */
const parseDashArray = (value: string | undefined): DashLength[] | undefined => {
  if (!value) return undefined;
  const trimmed = value.trim();
  if (trimmed.toLowerCase() === 'none') return [];
  const dashes = trimmed
    .split(/\s*,\s*|\s+/)
    .filter((dash) => dash.length > 0)
    .map(parseDashLength);
  if (dashes.length === 0) return undefined;
  if (dashes.some((dash) => dash === undefined || dash.value < 0)) return undefined;
  const lengths = dashes as DashLength[];
  // A zero-length pattern renders as a solid stroke.
  if (lengths.every((dash) => dash.value === 0)) return [];
  // An odd number of values is repeated to yield an even number of values.
  return lengths.length % 2 === 1 ? [...lengths, ...lengths] : lengths;
};

/** Parses `stroke-dashoffset`. Returns `undefined` when the value is missing or invalid. */
const parseDashOffset = (value: string | undefined): DashLength | undefined =>
  value ? parseDashLength(value.trim()) : undefined;

/**
 * Resolves the dash pattern of a stroked element. Percentages refer to the
 * normalized diagonal of the element's nearest viewport, and the offset is
 * wrapped into the PDF dash phase range [0, pattern length).
 */
const resolveDashPattern = (
  dashArray: DashLength[] | undefined,
  dashOffset: DashLength | undefined,
  viewBox: Box,
): { strokeDashArray?: number[]; strokeDashOffset: number } => {
  if (!dashArray) return { strokeDashArray: undefined, strokeDashOffset: 0 };
  const reference = Math.sqrt((viewBox.width ** 2 + viewBox.height ** 2) / 2);
  const resolve = (length: DashLength) =>
    length.percent ? (length.value * reference) / 100 : length.value;
  const lengths = dashArray.map(resolve);
  const patternLength = lengths.reduce((sum, dash) => sum + dash, 0);
  if (patternLength <= 0 || !Number.isFinite(patternLength)) {
    return { strokeDashArray: [], strokeDashOffset: 0 };
  }
  const offset = dashOffset ? resolve(dashOffset) : 0;
  return {
    strokeDashArray: lengths,
    strokeDashOffset: ((offset % patternLength) + patternLength) % patternLength,
  };
};

const parseColor = (
  color: string,
  kind: PaintKind,
  options: ColorParserOptions,
  inherited?: { color?: Color; opacity?: number },
): ParsedColor | undefined => {
  if (!color || color.length === 0) return undefined;
  if (['none', 'transparent'].includes(color)) return undefined;
  if (color === 'currentColor') {
    if (inherited?.color) {
      return { rgb: inherited.color, alpha: inherited.opacity?.toString() };
    }
    return parseColor('#000000', kind, options);
  }
  const parsedColor = colorString(color);
  const parsed = {
    rgb: parsedColor.rgb as RGB,
    alpha: parsedColor.alpha,
  };
  const mappedColor = options.mapColor?.({
    color,
    parsed,
    kind,
    inherited,
  });
  if (mappedColor) {
    return {
      rgb: mappedColor.color,
      alpha:
        mappedColor.alpha !== undefined
          ? mappedColor.alpha.toString()
          : parsedColor.alpha !== undefined
            ? parsedColor.alpha.toString()
            : undefined,
    };
  }

  return {
    rgb: parsedColor.rgb,
    alpha: parsedColor.alpha !== undefined ? parsedColor.alpha.toString() : undefined,
  };
};

type ParsedAttributes = {
  inherited: InheritedAttributes;
  tagName: string;
  svgAttributes: SVGAttributes;
  matrix: TransformationMatrix;
};

const parseAttributes = (
  element: HTMLElement,
  inherited: InheritedAttributes,
  matrix: TransformationMatrix,
  options: ColorParserOptions,
): ParsedAttributes => {
  const attributes = element.attributes;
  const style = parseStyles(attributes.style);
  const widthRaw = styleOrAttribute(attributes, style, 'width', '');
  const heightRaw = styleOrAttribute(attributes, style, 'height', '');
  const fillValue = styleOrAttribute(attributes, style, 'fill');
  const strokeValue = styleOrAttribute(attributes, style, 'stroke');
  const isDisabledPaint = (value: string | undefined) =>
    value !== undefined &&
    ['none', 'transparent'].includes(stripImportantSuffix(value).toLowerCase());
  const fillDisabled = isDisabledPaint(fillValue);
  const strokeDisabled = isDisabledPaint(strokeValue);
  const fillRaw = parseColor(fillDisabled ? 'none' : fillValue, 'fill', options, {
    color: inherited.fill,
    opacity: inherited.fillOpacity,
  });
  const fillOpacityRaw = styleOrAttribute(attributes, style, 'fill-opacity');
  const opacityRaw = styleOrAttribute(attributes, style, 'opacity');
  const strokeRaw = parseColor(strokeDisabled ? 'none' : strokeValue, 'stroke', options, {
    color: inherited.stroke,
    opacity: inherited.strokeOpacity,
  });
  const strokeOpacityRaw = styleOrAttribute(attributes, style, 'stroke-opacity');
  const strokeLineCapRaw = styleOrAttribute(attributes, style, 'stroke-linecap');
  const strokeLineJoinRaw = styleOrAttribute(attributes, style, 'stroke-linejoin');
  const fillRuleRaw = styleOrAttribute(attributes, style, 'fill-rule');
  const strokeWidthRaw = styleOrAttribute(attributes, style, 'stroke-width');
  const strokeDashArrayRaw = styleOrAttribute(attributes, style, 'stroke-dasharray');
  const strokeDashOffsetRaw = styleOrAttribute(attributes, style, 'stroke-dashoffset');
  const fontFamilyRaw = styleOrAttribute(attributes, style, 'font-family');
  const fontStyleRaw = styleOrAttribute(attributes, style, 'font-style');
  const fontWeightRaw = styleOrAttribute(attributes, style, 'font-weight');
  const fontSizeRaw = styleOrAttribute(attributes, style, 'font-size');

  const width = parseFloatValue(widthRaw, inherited.width);
  const height = parseFloatValue(heightRaw, inherited.height);
  const x = parseFloatValue(attributes.x, inherited.width);
  const y = parseFloatValue(attributes.y, inherited.height);
  const x1 = parseFloatValue(attributes.x1, inherited.width);
  const x2 = parseFloatValue(attributes.x2, inherited.width);
  const y1 = parseFloatValue(attributes.y1, inherited.height);
  const y2 = parseFloatValue(attributes.y2, inherited.height);
  const cx = parseFloatValue(attributes.cx, inherited.width);
  const cy = parseFloatValue(attributes.cy, inherited.height);
  const rx = parseFloatValue(attributes.rx || attributes.r, inherited.width);
  const ry = parseFloatValue(attributes.ry || attributes.r, inherited.height);

  const newInherited: InheritedAttributes = {
    fontFamily: fontFamilyRaw || inherited.fontFamily,
    fontStyle: fontStyleRaw || inherited.fontStyle,
    fontWeight: fontWeightRaw || inherited.fontWeight,
    fontSize: parseFloatValue(fontSizeRaw) ?? inherited.fontSize,
    fill: fillRaw?.rgb || inherited.fill,
    fillDisabled: fillDisabled || (!fillRaw && inherited.fillDisabled),
    strokeDisabled: strokeDisabled || (!strokeRaw && inherited.strokeDisabled),
    fillOpacity:
      parseFloatValue(fillOpacityRaw || opacityRaw || fillRaw?.alpha) ?? inherited.fillOpacity,
    fillRule: FillRuleMap[fillRuleRaw] || inherited.fillRule,
    stroke: strokeRaw?.rgb || inherited.stroke,
    strokeWidth: parseFloatValue(strokeWidthRaw) ?? inherited.strokeWidth,
    strokeOpacity:
      parseFloatValue(strokeOpacityRaw || opacityRaw || strokeRaw?.alpha) ??
      inherited.strokeOpacity,
    strokeLineCap: StrokeLineCapMap[strokeLineCapRaw] || inherited.strokeLineCap,
    strokeLineJoin: StrokeLineJoinMap[strokeLineJoinRaw] || inherited.strokeLineJoin,
    // Dash lengths stay unresolved here: percentages refer to the viewport where they are used.
    dashArray: parseDashArray(strokeDashArrayRaw) ?? inherited.dashArray,
    dashOffset: parseDashOffset(strokeDashOffsetRaw) ?? inherited.dashOffset,
    width: width || inherited.width,
    height: height || inherited.height,
    rotation: inherited.rotation,
    viewBox:
      element.tagName === 'svg' && element.attributes.viewBox
        ? parseViewBox(element.attributes.viewBox)!
        : inherited.viewBox,
  };

  const svgAttributes: SVGAttributes = {
    src: attributes.src || attributes['xlink:href'],
    textAnchor: attributes['text-anchor'],
    dominantBaseline: attributes['dominant-baseline'],
    preserveAspectRatio: attributes.preserveAspectRatio,
  };

  let transformList = attributes.transform || '';
  // Handle transformations set as direct attributes
  [
    'translate',
    'translateX',
    'translateY',
    'skewX',
    'skewY',
    'rotate',
    'scale',
    'scaleX',
    'scaleY',
    'matrix',
  ].forEach((name) => {
    if (attributes[name]) {
      transformList = attributes[name] + ' ' + transformList;
    }
  });

  // Convert x/y as if it was a translation
  if (x || y) {
    transformList = transformList + `translate(${x || 0} ${y || 0}) `;
  }
  let newMatrix = matrix;
  // Apply the transformations
  if (transformList) {
    const regexTransform = /(\w+)\((.+?)\)/g;
    let parsed = regexTransform.exec(transformList);
    while (parsed !== null) {
      const [, name, rawArgs] = parsed;
      const args = (rawArgs || '')
        .split(/\s*,\s*|\s+/)
        .filter((value) => value.length > 0)
        .map((value) => parseFloat(value));
      newMatrix = combineTransformation(newMatrix, name as TransformationName, args);
      parsed = regexTransform.exec(transformList);
    }
  }

  svgAttributes.x = x;
  svgAttributes.y = y;

  if (attributes.cx || attributes.cy) {
    svgAttributes.cx = cx;
    svgAttributes.cy = cy;
  }
  if (attributes.rx || attributes.ry || attributes.r) {
    svgAttributes.rx = rx;
    svgAttributes.ry = ry;
  }
  if (attributes.x1 || attributes.y1) {
    svgAttributes.x1 = x1;
    svgAttributes.y1 = y1;
  }
  if (attributes.x2 || attributes.y2) {
    svgAttributes.x2 = x2;
    svgAttributes.y2 = y2;
  }
  if (attributes.width || attributes.height) {
    svgAttributes.width = width ?? inherited.width;
    svgAttributes.height = height ?? inherited.height;
  }

  if (attributes.d) {
    newMatrix = combineTransformation(newMatrix, 'scale', [1, -1]);
    svgAttributes.d = attributes.d;
  }

  if (newInherited.fontFamily) {
    // Handle complex fontFamily like `"Linux Libertine O", serif`
    newInherited.fontFamily = normalizeFontFamily(newInherited.fontFamily);
  }

  if (newInherited.strokeWidth) {
    svgAttributes.strokeWidth = newInherited.strokeWidth;
  }

  return {
    inherited: newInherited,
    svgAttributes,
    tagName: element.tagName,
    matrix: newMatrix,
  };
};

const getFittingRectangle = (
  originalWidth: number,
  originalHeight: number,
  targetWidth: number,
  targetHeight: number,
  preserveAspectRatio?: string,
) => {
  if (preserveAspectRatio === 'none') {
    return { x: 0, y: 0, width: targetWidth, height: targetHeight };
  }
  const originalRatio = originalWidth / originalHeight;
  const targetRatio = targetWidth / targetHeight;
  const width = targetRatio > originalRatio ? originalRatio * targetHeight : targetWidth;
  const height = targetRatio >= originalRatio ? targetHeight : targetWidth / originalRatio;
  const dx = targetWidth - width;
  const dy = targetHeight - height;
  const [x, y] = (() => {
    switch (preserveAspectRatio) {
      case 'xMinYMin':
        return [0, 0];
      case 'xMidYMin':
        return [dx / 2, 0];
      case 'xMaxYMin':
        return [dx, dy / 2];
      case 'xMinYMid':
        return [0, dy];
      case 'xMaxYMid':
        return [dx, dy / 2];
      case 'xMinYMax':
        return [0, dy];
      case 'xMidYMax':
        return [dx / 2, dy];
      case 'xMaxYMax':
        return [dx, dy];
      case 'xMidYMid':
      default:
        return [dx / 2, dy / 2];
    }
  })();
  return { x, y, width, height };
};

const getAspectRatioTransformation = (
  matrix: TransformationMatrix,
  originalWidth: number,
  originalHeight: number,
  targetWidth: number,
  targetHeight: number,
  preserveAspectRatio?: string,
): {
  clipBox: TransformationMatrix;
  content: TransformationMatrix;
} => {
  const scaleX = targetWidth / originalWidth;
  const scaleY = targetHeight / originalHeight;
  const boxScale = combineTransformation(matrix, 'scale', [scaleX, scaleY]);
  if (preserveAspectRatio === 'none') {
    return {
      clipBox: boxScale,
      content: boxScale,
    };
  }
  // TODO: the following code works for the 'meet' param but not for the 'slice'
  const scale = targetWidth > targetHeight ? scaleY : scaleX;
  const dx = targetWidth - originalWidth * scale;
  const dy = targetHeight - originalHeight * scale;
  const [x, y] = (() => {
    switch (preserveAspectRatio) {
      case 'xMinYMin':
        return [0, 0];
      case 'xMidYMin':
        return [dx / 2, 0];
      case 'xMaxYMin':
        return [dx, dy / 2];
      case 'xMinYMid':
        return [0, dy];
      case 'xMaxYMid':
        return [dx, dy / 2];
      case 'xMinYMax':
        return [0, dy];
      case 'xMidYMax':
        return [dx / 2, dy];
      case 'xMaxYMax':
        return [dx, dy];
      case 'xMidYMid':
      default:
        return [dx / 2, dy / 2];
    }
  })();

  const contentTransform = combineTransformation(
    combineTransformation(matrix, 'translate', [x, y]),
    'scale',
    [scale],
  );

  return {
    clipBox: boxScale,
    content: contentTransform,
  };
};

/** Parse SVG numbers, including adjacent signs and exponents, without skipping invalid text. */
const parsePolylinePoints = (points: string | undefined): number[] => {
  if (!points) return [];
  const input = points.trim();
  const number = /[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?/y;
  const coordinates: number[] = [];
  let offset = 0;
  while (offset < input.length) {
    number.lastIndex = offset;
    const match = number.exec(input);
    if (!match) return [];
    const coordinate = Number(match[0]);
    if (!Number.isFinite(coordinate)) return [];
    coordinates.push(coordinate);
    offset = number.lastIndex;
    let separated = false;
    while (offset < input.length && /[\t\n\r ]/.test(input[offset])) {
      separated = true;
      offset++;
    }
    if (input[offset] === ',') {
      separated = true;
      offset++;
      while (offset < input.length && /[\t\n\r ]/.test(input[offset])) offset++;
      if (offset === input.length) return [];
    }
    if (offset < input.length && !separated && !/[+.-]/.test(input[offset])) return [];
  }
  // An unmatched final coordinate does not form a point.
  if (coordinates.length % 2 !== 0) coordinates.pop();
  return coordinates;
};

const parseHTMLNode = (
  node: Node,
  inherited: InheritedAttributes,
  matrix: TransformationMatrix,
  clipSpaces: Space[],
  options: ColorParserOptions,
): SVGElement[] => {
  if (node.nodeType === NodeType.COMMENT_NODE) return [];
  else if (node.nodeType === NodeType.TEXT_NODE) return [];
  else if (node.tagName === 'g') {
    return parseGroupNode(
      node as HTMLElement & { tagName: 'g' },
      inherited,
      matrix,
      clipSpaces,
      options,
    );
  } else if (node.tagName === 'svg') {
    return parseSvgNode(
      node as HTMLElement & { tagName: 'svg' },
      inherited,
      matrix,
      clipSpaces,
      options,
    );
  } else {
    const isPolyline = node.tagName === 'polyline';
    if (node.tagName === 'polygon') {
      node.tagName = 'path';
      node.attributes.d = `M${node.attributes.points}Z`;
      delete node.attributes.points;
    } else if (isPolyline) {
      const coordinates = parsePolylinePoints(node.attributes.points);
      if (coordinates.length < 2) return [];
      node.tagName = 'path';
      node.attributes.d = `M${coordinates.join(' ')}`;
      delete node.attributes.points;
    }
    const attributes = parseAttributes(node, inherited, matrix, options);
    const svgAttributes = {
      ...attributes.inherited,
      ...attributes.svgAttributes,
      ...resolveDashPattern(
        attributes.inherited.dashArray,
        attributes.inherited.dashOffset,
        attributes.inherited.viewBox,
      ),
      matrix: attributes.matrix,
      clipSpaces,
    };
    if (isPolyline) {
      // Resolve SVG paint before passing the open path to drawSvgPath. Keep the
      // existing paint behavior for polygons and the other supported elements.
      const defaultFill =
        !svgAttributes.fillDisabled && !svgAttributes.fill
          ? parseColor('#000000', 'fill', options)
          : undefined;
      svgAttributes.fill = svgAttributes.fillDisabled
        ? undefined
        : (svgAttributes.fill ?? defaultFill?.rgb);
      svgAttributes.fillOpacity ??= parseFloatValue(defaultFill?.alpha);
      const strokeWidth = svgAttributes.strokeWidth ?? 1;
      if (
        svgAttributes.strokeDisabled ||
        !svgAttributes.stroke ||
        !Number.isFinite(strokeWidth) ||
        strokeWidth <= 0
      ) {
        svgAttributes.stroke = undefined;
        svgAttributes.strokeWidth = 0;
      } else {
        svgAttributes.strokeWidth = strokeWidth;
      }
      if (!svgAttributes.fill && !svgAttributes.stroke) return [];
    }
    Object.assign(node, { svgAttributes });
    return [node as SVGElement];
  }
};

const parseSvgNode = (
  node: HTMLElement & { tagName: 'svg' },
  inherited: InheritedAttributes,
  matrix: TransformationMatrix,
  clipSpaces: Space[],
  options: ColorParserOptions,
): SVGElement[] => {
  // if the width/height aren't set, the svg will have the same dimension as the current drawing space
  if (!node.attributes.width) {
    node.setAttribute('width', inherited.viewBox.width + '');
  }
  if (!node.attributes.height) {
    node.setAttribute('height', inherited.viewBox.height + '');
  }
  const attributes = parseAttributes(node, inherited, matrix, options);
  const result: SVGElement[] = [];
  const viewBox = node.attributes.viewBox
    ? parseViewBox(node.attributes.viewBox)!
    : node.attributes.width && node.attributes.height
      ? parseViewBox(`0 0 ${node.attributes.width} ${node.attributes.height}`)!
      : inherited.viewBox;
  const x = parseFloat(node.attributes.x) || 0;
  const y = parseFloat(node.attributes.y) || 0;

  let newMatrix = combineTransformation(matrix, 'translate', [x, y]);

  const { clipBox: clipBoxTransform, content: contentTransform } = getAspectRatioTransformation(
    newMatrix,
    viewBox.width,
    viewBox.height,
    parseFloat(node.attributes.width),
    parseFloat(node.attributes.height),
    node.attributes.preserveAspectRatio || 'xMidYMid',
  );

  const topLeft = applyTransformation(clipBoxTransform, {
    x: 0,
    y: 0,
  });

  const topRight = applyTransformation(clipBoxTransform, {
    x: viewBox.width,
    y: 0,
  });

  const bottomRight = applyTransformation(clipBoxTransform, {
    x: viewBox.width,
    y: -viewBox.height,
  });

  const bottomLeft = applyTransformation(clipBoxTransform, {
    x: 0,
    y: -viewBox.height,
  });

  const baseClipSpace: Space = {
    topLeft,
    topRight,
    bottomRight,
    bottomLeft,
  };

  // TODO: maybe this is the correct transformation
  // newMatrix = combineTransformation(newMatrix, 'translate', [-baseClipSpace.xMin, -baseClipSpace.yMin])
  newMatrix = combineTransformation(contentTransform, 'translate', [-viewBox.x, -viewBox.y]);

  node.childNodes.forEach((child) => {
    const parsedNodes = parseHTMLNode(
      child,
      { ...attributes.inherited, viewBox },
      newMatrix,
      [...clipSpaces, baseClipSpace],
      options,
    );
    result.push(...parsedNodes);
  });
  return result;
};

const parseGroupNode = (
  node: HTMLElement & { tagName: 'g' },
  inherited: InheritedAttributes,
  matrix: TransformationMatrix,
  clipSpaces: Space[],
  options: ColorParserOptions,
): SVGElement[] => {
  const attributes = parseAttributes(node, inherited, matrix, options);
  const result: SVGElement[] = [];
  node.childNodes.forEach((child) => {
    result.push(
      ...parseHTMLNode(child, attributes.inherited, attributes.matrix, clipSpaces, options),
    );
  });
  return result;
};

const parseFloatValue = (value?: string, reference = 1) => {
  if (!value) return undefined;
  const v = parseFloat(value);
  if (isNaN(v)) return undefined;
  if (value.endsWith('%')) return (v * reference) / 100;
  return v;
};

const parseViewBox = (viewBox?: string): Box | undefined => {
  if (!viewBox) return;
  const [xViewBox = 0, yViewBox = 0, widthViewBox = 1, heightViewBox = 1] = (viewBox || '')
    .split(' ')
    .map((val) => parseFloatValue(val));
  return {
    x: xViewBox,
    y: yViewBox,
    width: widthViewBox,
    height: heightViewBox,
  };
};

const parse = (
  svg: string,
  { width, height, fontSize, mapColor }: PDFPageDrawSVGElementOptions,
  size: Size,
  matrix: TransformationMatrix,
): SVGElement[] => {
  const htmlElement = parseHtml(svg).firstChild as HTMLElement;
  if (width) htmlElement.setAttribute('width', width + '');
  if (height) htmlElement.setAttribute('height', height + '');
  if (fontSize) htmlElement.setAttribute('font-size', fontSize + '');
  // TODO: what should be the default viewBox?
  return parseHTMLNode(
    htmlElement,
    {
      ...size,
      viewBox: parseViewBox(htmlElement.attributes.viewBox || '0 0 1 1')!,
    },
    matrix,
    [],
    { mapColor },
  );
};

export const drawSvg = async (
  page: PDFPage,
  svg: string,
  options: PDFPageDrawSVGElementOptions,
) => {
  if (!svg) return;
  const size = page.getSize();
  const firstChild = parseHtml(svg).firstChild as HTMLElement;

  const attributes = firstChild.attributes;
  const style = parseStyles(attributes.style);

  const widthRaw = styleOrAttribute(attributes, style, 'width', '');
  const heightRaw = styleOrAttribute(attributes, style, 'height', '');

  const width = options.width !== undefined ? options.width : parseFloat(widthRaw);
  const height = options.height !== undefined ? options.height : parseFloat(heightRaw);

  // it's important to add the viewBox to allow svg resizing through the options
  if (!attributes.viewBox) {
    firstChild.setAttribute('viewBox', `0 0 ${widthRaw || width} ${heightRaw || height}`);
  }

  if (options.width || options.height) {
    if (width !== undefined) style.width = width + (isNaN(width) ? '' : 'px');
    if (height !== undefined) {
      style.height = height + (isNaN(height) ? '' : 'px');
    }
    firstChild.setAttribute(
      'style',
      Object.entries(style)
        .map(([key, val]) => `${key}:${val};`)
        .join(''),
    );
  }

  const baseTransformation: TransformationMatrix = [1, 0, 0, 1, options.x || 0, options.y || 0];

  const runners = runnersToPage(page, options);
  const elements = parse(firstChild.outerHTML, options, size, baseTransformation);

  await elements.reduce(async (prev, elt) => {
    await prev;
    // uncomment these lines to draw the clipSpaces
    // elt.svgAttributes.clipSpaces.forEach(space => {
    //   page.drawLine({
    //     start: space.topLeft,
    //     end: space.topRight,
    //     color: parseColor('#000000')?.rgb,
    //     thickness: 1
    //   })

    //   page.drawLine({
    //     start: space.topRight,
    //     end: space.bottomRight,
    //     color: parseColor('#000000')?.rgb,
    //     thickness: 1
    //   })

    //   page.drawLine({
    //     start: space.bottomRight,
    //     end: space.bottomLeft,
    //     color: parseColor('#000000')?.rgb,
    //     thickness: 1
    //   })

    //   page.drawLine({
    //     start: space.bottomLeft,
    //     end: space.topLeft,
    //     color: parseColor('#000000')?.rgb,
    //     thickness: 1
    //   })
    // })
    return runners[elt.tagName]?.(elt);
  }, Promise.resolve());
};
