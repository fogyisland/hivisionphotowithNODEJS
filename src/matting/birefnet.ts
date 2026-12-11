/**
 * BiRefNet-v1-lite 抠图。
 *
 * 对应上游 `get_birefnet_portrait_matting`：PIL 默认的 BICUBIC 缩放到 1024×1024
 * → ImageNet 均值/标准差归一化 → 推理（取最后一个输出）→ sigmoid → 乘 255 截断为 8 位
 * → PIL BILINEAR 缩放回原图尺寸 → 作为 alpha 通道与原图 RGB 合并。
 */
import type * as ort from 'onnxruntime-node';
import { pilResize } from '../image/pil-resize.js';
import { extractRgb, rgbaFromRgbAlpha, type RgbaImage } from '../image/rgba.js';
import { matteToUint8, runMatteModel, sigmoid, toNchwFloat32 } from './tensor.js';

const BIREFNET_REF_SIZE = 1024;
const MEAN: readonly number[] = [0.485, 0.456, 0.406];
const STD: readonly number[] = [0.229, 0.224, 0.225];

function normalizeBirefnet(value: number, channel: number): number {
  return Math.fround((value / 255 - MEAN[channel]) / STD[channel]);
}

export async function runBirefnetMatting(
  image: RgbaImage,
  session: ort.InferenceSession,
): Promise<RgbaImage> {
  const rgb = extractRgb(image);
  const resized = pilResize(
    rgb,
    image.width,
    image.height,
    3,
    BIREFNET_REF_SIZE,
    BIREFNET_REF_SIZE,
    'bicubic',
  );
  const input = toNchwFloat32(resized, BIREFNET_REF_SIZE, BIREFNET_REF_SIZE, normalizeBirefnet);

  const lastOutputIndex = session.outputNames.length - 1;
  const output = await runMatteModel(
    session,
    input,
    [1, 3, BIREFNET_REF_SIZE, BIREFNET_REF_SIZE],
    lastOutputIndex,
  );

  const probabilities = new Float32Array(output.data.length);
  for (let i = 0; i < probabilities.length; i += 1) {
    probabilities[i] = sigmoid(output.data[i]);
  }

  const matte = matteToUint8(probabilities);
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
