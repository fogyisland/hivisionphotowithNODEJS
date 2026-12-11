/**
 * 图像编解码（基于 sharp / libvips）。
 *
 * OpenCV.js 的构建不包含 imgcodecs，因此解码与编码统一交给 sharp：
 * - 解码：任何受支持的格式 → 8 位 sRGB + alpha 的原始像素；
 * - 编码：PNG / JPEG，并写入 DPI 元数据（PNG 的 pHYs、JPEG 的 JFIF density），
 *   对应上游的 `save_image_dpi_to_bytes`。
 */
import sharp, { type Metadata, type OutputInfo } from 'sharp';
import { getConfig } from '../config.js';
import { ImageDecodeError, ImageEncodeError, ValidationError } from '../errors.js';
import { extractRgb, rgbaFromRgb, type RgbaImage } from './rgba.js';

/**
 * 解码时对透明通道的处理方式：
 * - `drop`：丢弃透明通道（对应上游 `cv2.imread(..., IMREAD_COLOR)`）
 * - `require`：要求输入必须带透明通道，否则报错
 * - `keep`：保留透明通道，没有则补不透明 alpha（对应 `IMREAD_UNCHANGED`）
 */
export type AlphaMode = 'drop' | 'require' | 'keep';

function assertDpi(dpi: number): void {
  if (!Number.isFinite(dpi) || dpi <= 0 || dpi > 100000) {
    throw new ValidationError(`DPI 值非法：${dpi}`);
  }
}

function assertImage(image: RgbaImage): void {
  if (image.data.length !== image.width * image.height * 4) {
    throw new ImageEncodeError('图像数据长度与尺寸不匹配');
  }
}

/** 将图像字节解码为 RGBA 图像 */
export async function decodeImage(
  input: Buffer | Uint8Array,
  mode: AlphaMode = 'drop',
): Promise<RgbaImage> {
  if (input.byteLength === 0) {
    throw new ImageDecodeError('输入图像为空');
  }

  let metadata: Metadata;
  try {
    metadata = await sharp(input, { failOn: 'error' }).metadata();
  } catch (error) {
    throw new ImageDecodeError('无法解析输入图像，请确认文件为受支持的图片格式', { cause: error });
  }

  if (mode === 'require' && !metadata.hasAlpha) {
    throw new ValidationError('该接口需要带透明通道的图像（RGBA），当前图像没有透明通道');
  }

  let decoded: { data: Buffer; info: OutputInfo };
  try {
    let pipeline = sharp(input, { failOn: 'error' });
    if (getConfig().decodeIcc === 'ignore') {
      // 与上游 OpenCV 保持一致：不应用内嵌的 ICC 色彩配置，直接使用像素值。
      // 仅当输入不是 sRGB（灰度图、CMYK 等）时才转换到 sRGB，保证输出恒为 3/4 通道。
      pipeline = pipeline.keepIccProfile();
      if (metadata.space !== 'srgb' && metadata.space !== 'rgb') {
        pipeline = pipeline.toColourspace('srgb');
      }
    } else {
      pipeline = pipeline.toColourspace('srgb');
    }
    // drop 模式先去掉透明通道（不做背景合成），其余模式保留或补上透明通道
    pipeline = mode === 'drop' ? pipeline.removeAlpha() : pipeline.ensureAlpha();
    decoded = await pipeline.raw({ depth: 'uchar' }).toBuffer({ resolveWithObject: true });
  } catch (error) {
    throw new ImageDecodeError('解码输入图像失败', { cause: error });
  }

  if (mode === 'drop') {
    if (decoded.info.channels !== 3) {
      throw new ImageDecodeError(`解码结果通道数异常：${decoded.info.channels}`);
    }
    return rgbaFromRgb(new Uint8Array(decoded.data), decoded.info.width, decoded.info.height);
  }

  if (decoded.info.channels !== 4) {
    throw new ImageDecodeError(`解码结果通道数异常：${decoded.info.channels}`);
  }

  return {
    width: decoded.info.width,
    height: decoded.info.height,
    data: new Uint8Array(decoded.data),
  };
}

/** 编码为 PNG，并写入 DPI */
export async function encodePng(
  image: RgbaImage,
  dpi: number,
  options: { keepAlpha?: boolean } = {},
): Promise<Buffer> {
  assertImage(image);
  assertDpi(dpi);
  const keepAlpha = options.keepAlpha ?? true;
  const raw = keepAlpha ? image.data : extractRgb(image);
  const channels = keepAlpha ? 4 : 3;
  try {
    return await sharp(raw, { raw: { width: image.width, height: image.height, channels } })
      .withMetadata({ density: dpi })
      .png({ compressionLevel: 6 })
      .toBuffer();
  } catch (error) {
    throw new ImageEncodeError('PNG 编码失败', { cause: error });
  }
}

/** 编码为 JPEG（自动丢弃透明通道），并写入 DPI */
export async function encodeJpeg(image: RgbaImage, dpi: number, quality: number): Promise<Buffer> {
  assertImage(image);
  assertDpi(dpi);
  const clampedQuality = Math.min(100, Math.max(1, Math.round(quality)));
  try {
    return await sharp(extractRgb(image), {
      raw: { width: image.width, height: image.height, channels: 3 },
    })
      .withMetadata({ density: dpi })
      .jpeg({ quality: clampedQuality, chromaSubsampling: '4:2:0' })
      .toBuffer();
  } catch (error) {
    throw new ImageEncodeError('JPEG 编码失败', { cause: error });
  }
}
