/**
 * 统一的图像表示。
 *
 * 整个处理链路内部只使用这一种图像结构：8 位 RGBA、逐行连续存储。
 * 好处是值语义清晰（不做原地修改）、可随时交给 sharp 编码，也避免 OpenCV WASM 堆内存泄漏。
 */
import { AppError, ValidationError } from '../errors.js';

export interface RgbaImage {
  readonly width: number;
  readonly height: number;
  /** RGBA 像素数据，长度恒等于 width * height * 4 */
  readonly data: Uint8Array;
}

function assertPositiveSize(width: number, height: number): void {
  if (!Number.isInteger(width) || !Number.isInteger(height) || width <= 0 || height <= 0) {
    throw new ValidationError(`图像尺寸非法：${width}x${height}`);
  }
}

function assertBufferLength(buffer: Uint8Array, expected: number, label: string): void {
  if (buffer.length !== expected) {
    throw new AppError(
      'INTERNAL_ERROR',
      `${label} 数据长度不匹配：期望 ${expected}，实际 ${buffer.length}`,
    );
  }
}

/** 创建纯色图像，默认全透明 */
export function createRgbaImage(
  width: number,
  height: number,
  fill: readonly [number, number, number, number] = [0, 0, 0, 0],
): RgbaImage {
  assertPositiveSize(width, height);
  const data = new Uint8Array(width * height * 4);
  if (fill[0] !== 0 || fill[1] !== 0 || fill[2] !== 0 || fill[3] !== 0) {
    for (let offset = 0; offset < data.length; offset += 4) {
      data[offset] = fill[0];
      data[offset + 1] = fill[1];
      data[offset + 2] = fill[2];
      data[offset + 3] = fill[3];
    }
  }
  return { width, height, data };
}

export function cloneRgbaImage(image: RgbaImage): RgbaImage {
  return { width: image.width, height: image.height, data: new Uint8Array(image.data) };
}

export function isRgbaImage(value: unknown): value is RgbaImage {
  if (typeof value !== 'object' || value === null) {
    return false;
  }
  const candidate = value as Partial<RgbaImage>;
  return (
    typeof candidate.width === 'number' &&
    typeof candidate.height === 'number' &&
    candidate.data instanceof Uint8Array &&
    candidate.data.length === candidate.width * candidate.height * 4
  );
}

/** 取出 RGB 三通道（长度 width * height * 3） */
export function extractRgb(image: RgbaImage): Uint8Array {
  const pixelCount = image.width * image.height;
  const rgb = new Uint8Array(pixelCount * 3);
  const source = image.data;
  for (let i = 0, src = 0, dst = 0; i < pixelCount; i += 1, src += 4, dst += 3) {
    rgb[dst] = source[src];
    rgb[dst + 1] = source[src + 1];
    rgb[dst + 2] = source[src + 2];
  }
  return rgb;
}

/** 取出 alpha 通道（长度 width * height） */
export function extractAlpha(image: RgbaImage): Uint8Array {
  const pixelCount = image.width * image.height;
  const alpha = new Uint8Array(pixelCount);
  const source = image.data;
  for (let i = 0, src = 3; i < pixelCount; i += 1, src += 4) {
    alpha[i] = source[src];
  }
  return alpha;
}

/** 由 RGB 数据补上不透明 alpha 通道 */
export function rgbaFromRgb(rgb: Uint8Array, width: number, height: number): RgbaImage {
  assertPositiveSize(width, height);
  assertBufferLength(rgb, width * height * 3, 'RGB');
  const pixelCount = width * height;
  const data = new Uint8Array(pixelCount * 4);
  for (let i = 0, src = 0, dst = 0; i < pixelCount; i += 1, src += 3, dst += 4) {
    data[dst] = rgb[src];
    data[dst + 1] = rgb[src + 1];
    data[dst + 2] = rgb[src + 2];
    data[dst + 3] = 255;
  }
  return { width, height, data };
}

/** 由 RGB 数据与 alpha 通道合成 RGBA 图像 */
export function rgbaFromRgbAlpha(
  rgb: Uint8Array,
  alpha: Uint8Array,
  width: number,
  height: number,
): RgbaImage {
  assertPositiveSize(width, height);
  assertBufferLength(rgb, width * height * 3, 'RGB');
  assertBufferLength(alpha, width * height, 'Alpha');
  const pixelCount = width * height;
  const data = new Uint8Array(pixelCount * 4);
  for (let i = 0, src = 0, dst = 0; i < pixelCount; i += 1, src += 3, dst += 4) {
    data[dst] = rgb[src];
    data[dst + 1] = rgb[src + 1];
    data[dst + 2] = rgb[src + 2];
    data[dst + 3] = alpha[i];
  }
  return { width, height, data };
}

/** 读取指定像素的 RGBA 值 */
export function getPixel(image: RgbaImage, x: number, y: number): [number, number, number, number] {
  const offset = (y * image.width + x) * 4;
  return [
    image.data[offset],
    image.data[offset + 1],
    image.data[offset + 2],
    image.data[offset + 3],
  ];
}
