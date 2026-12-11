/**
 * 图像后处理相关的业务编排：换底、排版、水印、KB 控制。
 *
 * 统一返回编码后的字节与 MIME 类型，API 层与 CLI 层据此输出。
 */
import { generateLayoutArray, generateLayoutImage } from '../core/layout-calculator.js';
import {
  addBackground,
  BACKGROUND_MODES,
  hexToRgb,
  type BackgroundMode,
} from '../image/background.js';
import { encodePng } from '../image/codec.js';
import { resizeImageToKb } from '../image/kb.js';
import { initOpenCv } from '../image/opencv.js';
import type { RgbaImage } from '../image/rgba.js';
import { addWatermark } from '../image/watermark.js';
import { ValidationError } from '../errors.js';

export interface EncodedImage {
  buffer: Buffer;
  mimeType: 'image/png' | 'image/jpeg';
}

const DEFAULT_DPI = 300;

async function encodeOutput(
  image: RgbaImage,
  kb: number | undefined,
  dpi: number,
  keepAlpha: boolean,
): Promise<EncodedImage> {
  if (kb !== undefined) {
    return { buffer: await resizeImageToKb(image, kb, dpi), mimeType: 'image/jpeg' };
  }
  return { buffer: await encodePng(image, dpi, { keepAlpha }), mimeType: 'image/png' };
}

export interface BackgroundOptions {
  /** 背景色（十六进制），默认 `000000` */
  color?: string;
  /** 渲染模式：0 纯色、1 上下渐变、2 中心渐变 */
  render?: number;
  /** 输出照片的 KB 值；不传则输出 PNG */
  kb?: number;
  dpi?: number;
}

/** 为透明图像添加背景色 */
export async function composeBackground(
  image: RgbaImage,
  options: BackgroundOptions = {},
): Promise<EncodedImage> {
  await initOpenCv();
  const render = options.render ?? 0;
  const mode: BackgroundMode | undefined = BACKGROUND_MODES[render];
  if (mode === undefined) {
    throw new ValidationError(
      `渲染模式非法：${render}，可选值为 0（纯色）、1（上下渐变）、2（中心渐变）`,
    );
  }
  const color = hexToRgb(options.color ?? '000000');
  const result = addBackground(image, color, mode);
  return encodeOutput(result, options.kb, options.dpi ?? DEFAULT_DPI, false);
}

export interface LayoutOptions {
  /** 单张照片高度，默认 413 */
  height?: number;
  /** 单张照片宽度，默认 295 */
  width?: number;
  /** 是否绘制裁剪线 */
  cropLine?: boolean;
  kb?: number;
  dpi?: number;
}

/** 生成六寸排版照 */
export async function composeLayout(
  image: RgbaImage,
  options: LayoutOptions = {},
): Promise<EncodedImage> {
  await initOpenCv();
  const height = options.height ?? 413;
  const width = options.width ?? 295;
  const layout = generateLayoutArray(height, width);
  const result = generateLayoutImage(image, layout.arr, layout.rotate, {
    width,
    height,
    cropLine: options.cropLine ?? false,
  });
  return encodeOutput(result, options.kb, options.dpi ?? DEFAULT_DPI, false);
}

export interface WatermarkOptions {
  text: string;
  size?: number;
  opacity?: number;
  angle?: number;
  color?: string;
  space?: number;
  kb?: number;
  dpi?: number;
}

/** 为图像添加斜向重复水印 */
export async function composeWatermark(
  image: RgbaImage,
  options: WatermarkOptions,
): Promise<EncodedImage> {
  const result = addWatermark(image, {
    text: options.text,
    size: options.size,
    opacity: options.opacity,
    angle: options.angle,
    color: options.color,
    space: options.space,
  });
  return encodeOutput(result, options.kb, options.dpi ?? DEFAULT_DPI, false);
}

export interface SetKbOptions {
  kb: number;
  dpi?: number;
}

/** 把图像压缩/补齐到指定 KB 值（输出 JPEG） */
export async function composeSetKb(image: RgbaImage, options: SetKbOptions): Promise<EncodedImage> {
  return {
    buffer: await resizeImageToKb(image, options.kb, options.dpi ?? DEFAULT_DPI),
    mimeType: 'image/jpeg',
  };
}
