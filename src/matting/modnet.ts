/**
 * MODNet 系列抠图（hivision_modnet / modnet_photographic_portrait_matting）。
 *
 * 对应上游 `get_modnet_matting` 与 `get_modnet_matting_photographic_portrait_matting`：
 * 缩放到 512×512（INTER_AREA）→ 归一化到 [-1, 1] → 推理 → 遮罩乘 255 截断为 8 位
 * → 缩放回原图尺寸（INTER_AREA）→ 作为 alpha 通道与原图 RGB 合并。
 */
import type * as ort from 'onnxruntime-node';
import { resizeAlpha, resizeRgb } from '../image/cv-ops.js';
import { extractRgb, rgbaFromRgbAlpha, type RgbaImage } from '../image/rgba.js';
import { matteToUint8, runMatteModel, toNchwFloat32 } from './tensor.js';

const MODNET_REF_SIZE = 512;

/** (v / 255 - 0.5) / 0.5 → [-1, 1] */
function normalizeModnet(value: number): number {
  return Math.fround((value / 255 - 0.5) / 0.5);
}

export async function runModnetMatting(
  image: RgbaImage,
  session: ort.InferenceSession,
): Promise<RgbaImage> {
  const rgb = extractRgb(image);
  const resized = resizeRgb(
    rgb,
    image.width,
    image.height,
    MODNET_REF_SIZE,
    MODNET_REF_SIZE,
    'area',
  );
  const input = toNchwFloat32(resized, MODNET_REF_SIZE, MODNET_REF_SIZE, normalizeModnet);
  const output = await runMatteModel(session, input, [1, 3, MODNET_REF_SIZE, MODNET_REF_SIZE]);

  const matte = matteToUint8(output.data);
  const mask = resizeAlpha(matte, output.width, output.height, image.width, image.height, 'area');
  return rgbaFromRgbAlpha(rgb, mask, image.width, image.height);
}
