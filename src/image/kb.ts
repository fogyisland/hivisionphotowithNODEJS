/**
 * 输出照片的 KB 值控制。
 *
 * 对应上游的 `resize_image_to_kb`：从 JPEG 质量 95 开始，每次递减 5，
 * 直到文件大小不超过目标值（或质量降到 1）；若仍小于目标值，
 * 则在文件末尾补 0 字节，使文件大小精确等于目标 KB。
 */
import { ValidationError } from '../errors.js';
import { toDataUrl } from './base64.js';
import { encodeJpeg } from './codec.js';
import type { RgbaImage } from './rgba.js';

/**
 * - `exact`：文件大小精确等于目标值（不足时补 0）
 * - `max`：文件大小不超过目标值即可（Face++ 上传使用）
 */
export type KbMode = 'exact' | 'max';

export async function resizeImageToKb(
  image: RgbaImage,
  targetKb: number,
  dpi: number,
  mode: KbMode = 'exact',
): Promise<Buffer> {
  if (!Number.isFinite(targetKb) || targetKb <= 0) {
    throw new ValidationError(`目标 KB 值非法：${targetKb}`);
  }

  const targetBytes = Math.floor(targetKb * 1024);
  let quality = 95;

  for (;;) {
    const buffer = await encodeJpeg(image, dpi, quality);
    const sizeKb = buffer.byteLength / 1024;
    if (sizeKb <= targetKb || quality <= 1) {
      if (mode === 'exact' && buffer.byteLength < targetBytes) {
        return Buffer.concat([buffer, Buffer.alloc(targetBytes - buffer.byteLength)]);
      }
      return buffer;
    }
    quality = Math.max(1, quality - 5);
  }
}

/** 将图像压缩到不超过 maxKb，并返回 data URL（Face++ 接口要求） */
export async function resizeImageToKbDataUrl(image: RgbaImage, maxKb: number): Promise<string> {
  const buffer = await resizeImageToKb(image, maxKb, 72, 'max');
  return toDataUrl(buffer, 'image/jpeg');
}
