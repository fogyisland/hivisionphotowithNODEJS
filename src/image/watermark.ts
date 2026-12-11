/**
 * 图片水印。
 *
 * 对应上游 `hivision/plugin/watermark.py` 的斜向重复（STRIPED）样式：
 * 先把文字渲染到透明图层并裁掉空白边缘，再按「隔行错位」的方式平铺到
 * 覆盖整张图片对角线的正方形画布上，旋转指定角度后居中叠加到原图。
 *
 * 文字渲染使用 `@napi-rs/canvas`（Skia），字体文件取自上游项目。
 */
import { existsSync } from 'node:fs';
import { createCanvas, GlobalFonts, type Canvas, type SKRSContext2D } from '@napi-rs/canvas';
import { getConfig } from '../config.js';
import { AppError, ValidationError } from '../errors.js';
import { cloneRgbaImage, type RgbaImage } from './rgba.js';

const FONT_ALIAS = 'HivisionWatermark';
const HEX_COLOR_PATTERN = /^#?([0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/;

let fontRegistered = false;

function ensureFontRegistered(): string {
  if (!fontRegistered) {
    const fontPath = getConfig().watermarkFont;
    if (!existsSync(fontPath)) {
      throw new AppError('INTERNAL_ERROR', `水印字体文件不存在：${fontPath}`);
    }
    const key = GlobalFonts.registerFromPath(fontPath, FONT_ALIAS);
    if (key === null) {
      throw new AppError('INTERNAL_ERROR', `水印字体注册失败：${fontPath}`);
    }
    fontRegistered = true;
  }
  return FONT_ALIAS;
}

export interface WatermarkOptions {
  /** 水印文本 */
  text: string;
  /** 字体大小（像素），默认 50 */
  size?: number;
  /** 不透明度 0~1，默认 0.15 */
  opacity?: number;
  /** 旋转角度（度，逆时针），默认 45 */
  angle?: number;
  /** 颜色（十六进制），默认 #8B8B1B */
  color?: string;
  /** 水印间距（像素），默认 75 */
  space?: number;
  /** 文字图层高度相对字号的比例，默认 1.2 */
  fontHeightCrop?: number;
}

function assertOptions(options: WatermarkOptions): Required<WatermarkOptions> {
  const resolved: Required<WatermarkOptions> = {
    text: options.text,
    size: options.size ?? 50,
    opacity: options.opacity ?? 0.15,
    angle: options.angle ?? 45,
    color: options.color ?? '#8B8B1B',
    space: options.space ?? 75,
    fontHeightCrop: options.fontHeightCrop ?? 1.2,
  };

  if (typeof resolved.text !== 'string' || resolved.text.length === 0) {
    throw new ValidationError('水印文本不能为空');
  }
  if (!Number.isFinite(resolved.size) || resolved.size < 1 || resolved.size > 2000) {
    throw new ValidationError(`水印字体大小非法：${resolved.size}`);
  }
  if (!Number.isFinite(resolved.opacity) || resolved.opacity < 0 || resolved.opacity > 1) {
    throw new ValidationError(`水印不透明度非法：${resolved.opacity}，应在 0~1 之间`);
  }
  if (!Number.isFinite(resolved.angle) || resolved.angle < -360 || resolved.angle > 360) {
    throw new ValidationError(`水印角度非法：${resolved.angle}`);
  }
  if (!Number.isFinite(resolved.space) || resolved.space < 0 || resolved.space > 5000) {
    throw new ValidationError(`水印间距非法：${resolved.space}`);
  }
  if (!HEX_COLOR_PATTERN.test(resolved.color)) {
    throw new ValidationError(`水印颜色非法：${resolved.color}，应为十六进制颜色，如 #000000`);
  }
  return resolved;
}

/** 裁掉透明边缘，只保留有内容的部分；没有任何可见像素时返回 null */
function cropToContent(source: Canvas): Canvas | null {
  const { width, height } = source;
  const context = source.getContext('2d');
  const { data } = context.getImageData(0, 0, width, height);

  let minX = width;
  let minY = height;
  let maxX = -1;
  let maxY = -1;
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      if (data[(y * width + x) * 4 + 3] > 0) {
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
      }
    }
  }
  if (maxX < minX || maxY < minY) {
    return null;
  }

  const boxWidth = maxX - minX + 1;
  const boxHeight = maxY - minY + 1;
  const cropped = createCanvas(boxWidth, boxHeight);
  cropped
    .getContext('2d')
    .drawImage(source, minX, minY, boxWidth, boxHeight, 0, 0, boxWidth, boxHeight);
  return cropped;
}

function applyOpacity(canvas: Canvas, opacity: number): void {
  const context = canvas.getContext('2d');
  const imageData = context.getImageData(0, 0, canvas.width, canvas.height);
  const { data } = imageData;
  for (let offset = 3; offset < data.length; offset += 4) {
    data[offset] = Math.round(data[offset] * opacity);
  }
  context.putImageData(imageData, 0, 0);
}

function putRgbaImage(context: SKRSContext2D, image: RgbaImage): void {
  const imageData = context.createImageData(image.width, image.height);
  imageData.data.set(image.data);
  context.putImageData(imageData, 0, 0);
}

/** 为图像添加斜向重复水印，返回叠加后的图像 */
export function addWatermark(image: RgbaImage, options: WatermarkOptions): RgbaImage {
  const resolved = assertOptions(options);
  const family = ensureFontRegistered();

  // 1. 渲染文字图层，并裁掉空白边缘
  const textCanvas = createCanvas(
    Math.max(1, resolved.text.length * resolved.size),
    Math.max(1, Math.round(resolved.size * resolved.fontHeightCrop)),
  );
  const textContext = textCanvas.getContext('2d');
  textContext.font = `${resolved.size}px "${family}"`;
  textContext.textBaseline = 'top';
  textContext.fillStyle = resolved.color;
  textContext.fillText(resolved.text, 0, 0);

  const stamp = cropToContent(textCanvas);
  if (stamp === null) {
    return cloneRgbaImage(image);
  }
  applyOpacity(stamp, resolved.opacity);

  // 2. 平铺到覆盖整张图片对角线的正方形画布（隔行错位）
  const diagonal = Math.trunc(Math.sqrt(image.width ** 2 + image.height ** 2));
  const tileCanvas = createCanvas(diagonal, diagonal);
  const tileContext = tileCanvas.getContext('2d');
  const stepX = stamp.width + resolved.space;
  const stepY = stamp.height + resolved.space;
  let rowIndex = 0;
  for (let y = 0; y < diagonal; y += stepY) {
    let x = -Math.trunc(stepX * 0.5 * rowIndex);
    rowIndex = (rowIndex + 1) % 2;
    for (; x < diagonal; x += stepX) {
      tileContext.drawImage(stamp, x, y);
    }
  }

  // 3. 旋转（PIL 的 rotate 为逆时针，canvas 的 rotate 为顺时针，因此取负）
  const rotatedCanvas = createCanvas(diagonal, diagonal);
  const rotatedContext = rotatedCanvas.getContext('2d');
  rotatedContext.translate(diagonal / 2, diagonal / 2);
  rotatedContext.rotate((-resolved.angle * Math.PI) / 180);
  rotatedContext.drawImage(tileCanvas, -diagonal / 2, -diagonal / 2);

  // 4. 居中叠加到原图
  const outputCanvas = createCanvas(image.width, image.height);
  const outputContext = outputCanvas.getContext('2d');
  putRgbaImage(outputContext, image);
  outputContext.drawImage(
    rotatedCanvas,
    Math.trunc((image.width - diagonal) / 2),
    Math.trunc((image.height - diagonal) / 2),
  );

  const { data } = outputContext.getImageData(0, 0, image.width, image.height);
  return { width: image.width, height: image.height, data: new Uint8Array(data.buffer) };
}
