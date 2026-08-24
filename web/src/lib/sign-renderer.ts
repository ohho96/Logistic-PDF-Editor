import { CURSIVE_FONT_STACK } from "./script-fonts";

export { CURSIVE_FONT_STACK, loadScriptFonts as loadCursiveFont } from "./script-fonts";

export const SIGN_INK_COLOR = "#000000";

export interface TextSize {
  width: number;
  height: number;
}

export interface GlyphBounds extends TextSize {
  left: number;
  ascent: number;
}

export function fitCursiveFontSize(options: {
  maxWidth: number;
  maxHeight: number;
  startSize: number;
  minSize?: number;
  measure: (fontSize: number) => TextSize;
}): number {
  const minSize = options.minSize ?? 4;
  if (options.maxWidth <= 0 || options.maxHeight <= 0) {
    return minSize;
  }

  let size = Math.max(minSize, options.startSize);
  for (let step = 0; step < 12; step += 1) {
    const { width, height } = options.measure(size);
    if (width <= options.maxWidth && height <= options.maxHeight) {
      return size;
    }
    const widthScale = width > 0 ? options.maxWidth / width : 1;
    const heightScale = height > 0 ? options.maxHeight / height : 1;
    const next = size * Math.min(widthScale, heightScale) * 0.98;
    if (!Number.isFinite(next) || next >= size) {
      return Math.max(minSize, size * 0.9);
    }
    size = Math.max(minSize, next);
  }
  return size;
}

function glyphBounds(
  ctx: CanvasRenderingContext2D,
  text: string,
  fontSize: number,
): GlyphBounds {
  const metrics = ctx.measureText(text);
  const left = metrics.actualBoundingBoxLeft;
  const right = metrics.actualBoundingBoxRight;
  const ascent = metrics.actualBoundingBoxAscent;
  const descent = metrics.actualBoundingBoxDescent;
  const hasBox =
    Number.isFinite(left) &&
    Number.isFinite(right) &&
    Number.isFinite(ascent) &&
    Number.isFinite(descent) &&
    left + right > 0 &&
    ascent + descent > 0;

  if (hasBox) {
    return {
      width: left + right,
      height: ascent + descent,
      left,
      ascent,
    };
  }

  return {
    width: metrics.width || fontSize * text.length * 0.6,
    height: fontSize * 1.35,
    left: 0,
    ascent: fontSize * 0.9,
  };
}

export function renderCursiveToDataUrl(
  text: string,
  options: {
    width: number;
    height: number;
    kind: "signature" | "initials";
    fontFamily?: string;
    fontWeight?: number;
  },
): string {
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(options.width));
  canvas.height = Math.max(1, Math.round(options.height));
  const ctx = canvas.getContext("2d");
  if (!ctx) {
    return "";
  }

  ctx.clearRect(0, 0, canvas.width, canvas.height);

  const trimmed = text.trim();
  if (!trimmed) {
    return "";
  }

  const padX = Math.max(1, Math.round(canvas.width * 0.04));
  const padY = Math.max(1, Math.round(canvas.height * 0.08));
  const maxWidth = Math.max(1, canvas.width - padX * 2);
  const maxHeight = Math.max(1, canvas.height - padY * 2);
  const family = options.fontFamily ?? CURSIVE_FONT_STACK;
  const weight = options.fontWeight ?? 700;
  const startSize =
    options.kind === "initials"
      ? Math.min(maxHeight, maxWidth / Math.max(trimmed.length * 0.55, 1))
      : Math.min(maxHeight * 0.9, maxWidth / Math.max(trimmed.length * 0.42, 1));

  ctx.textAlign = "left";
  ctx.textBaseline = "alphabetic";
  const fontSize = fitCursiveFontSize({
    maxWidth,
    maxHeight,
    startSize,
    measure: (size) => {
      ctx.font = `${weight} ${size}px ${family}`;
      const bounds = glyphBounds(ctx, trimmed, size);
      return { width: bounds.width, height: bounds.height };
    },
  });

  ctx.font = `${weight} ${fontSize}px ${family}`;
  const bounds = glyphBounds(ctx, trimmed, fontSize);
  const x = padX + (maxWidth - bounds.width) / 2 + bounds.left;
  const y = padY + (maxHeight - bounds.height) / 2 + bounds.ascent;

  ctx.save();
  ctx.beginPath();
  ctx.rect(0, 0, canvas.width, canvas.height);
  ctx.clip();
  ctx.fillStyle = SIGN_INK_COLOR;
  ctx.fillText(trimmed, x, y);
  ctx.restore();

  return canvas.toDataURL("image/png");
}
