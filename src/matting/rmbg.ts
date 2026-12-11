/**
 * RMBG-1.4 抠图。
 *
 * 对应上游 `get_rmbg_matting`：PIL BILINEAR 缩放到 1024×1024 → 归一化到 [-1, 1]
 * → 推理 → 最小-最大归一化 → 乘 255 截断为 8 位 → PIL BILINEAR 缩放回原图尺寸
 * → 作为 alpha 通道与原图 RGB 合并。
 */
import type * as ort from 'onnxruntime-node';
import { pilResize } from '../image/pil-resize.js';
import { extractRgb, rgbaFromRgbAlpha, type RgbaImage } from '../image/rgba.js';
import { matteToUint8, minMaxNormalize, runMatteModel, toNchwFloat32 } from './tensor.js';

const RMBG_REF_SIZE = 1024;

function normalizeRmbg(value: number): number {
  return Math.fround((value / 255 - 0.5) / 0.5);
}

export async function runRmbgMatting(
  image: RgbaImage,
  session: ort.InferenceSession,
): Promise<RgbaImage> {
  const rgb = extractRgb(image);
  const resized = pilResize(
    rgb,
    image.width,
    image.height,
    3,
    RMBG_REF_SIZE,
    RMBG_REF_SIZE,
    'bilinear',
  );
  const input = toNchwFloat32(resized, RMBG_REF_SIZE, RMBG_REF_SIZE, normalizeRmbg);
  const output = await runMatteModel(session, input, [1, 3, RMBG_REF_SIZE, RMBG_REF_SIZE]);

  const matte = matteToUint8(minMaxNormalize(output.data));
  const mask = pilResize(
    matte,
    output.width,
    output.height,
    1,
    image.width,
    image.height,
    'bilinear',
  );
  return rgbaFromRgbAlpha(rgb, mask, image.width, image.height);
}
