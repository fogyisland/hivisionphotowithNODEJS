/**
 * 美白。
 *
 * 对应上游 `make_whitening`：强度每满 10 就以 100% 强度叠加一次查找表，
 * 余数以「强度 / 10」的比例与原图混合（`cv2.addWeighted`）。
 */
import { copyMatData, withCvScope } from '../image/cv-ops.js';
import { getOpenCv } from '../image/opencv.js';
import { extractAlpha, extractRgb, rgbaFromRgbAlpha, type RgbaImage } from '../image/rgba.js';
import { applyWhiteningTable, getWhiteningTable } from './lut.js';

/** 等价于 `cv2.addWeighted(a, alpha, b, beta, 0)`（饱和 + 四舍五入） */
function blendRgb(
  a: Uint8Array,
  b: Uint8Array,
  width: number,
  height: number,
  alpha: number,
  beta: number,
): Uint8Array {
  return withCvScope((scope) => {
    const cv = getOpenCv();
    const matA = scope.fromRgb(a, width, height);
    const matB = scope.fromRgb(b, width, height);
    const blended = scope.empty();
    cv.addWeighted(matA, alpha, matB, beta, 0, blended);
    return copyMatData(blended);
  });
}

function runWhiter(
  rgb: Uint8Array,
  table: Uint8Array,
  width: number,
  height: number,
  strength: number,
): Uint8Array {
  const ratio = Math.min(1, Math.max(0, strength / 10));
  if (ratio <= 0) {
    return rgb;
  }
  const whitened = applyWhiteningTable(table, rgb);
  return blendRgb(rgb, whitened, width, height, 1 - ratio, ratio);
}

/** 使用已构建的查找表对图像做美白（alpha 通道保持不变） */
export function applyWhitening(image: RgbaImage, table: Uint8Array, strength: number): RgbaImage {
  const iterations = Math.floor(strength / 10);
  const bias = strength % 10;

  let rgb = extractRgb(image);
  for (let i = 0; i < iterations; i += 1) {
    rgb = runWhiter(rgb, table, image.width, image.height, 10);
  }
  rgb = runWhiter(rgb, table, image.width, image.height, bias);

  return rgbaFromRgbAlpha(rgb, extractAlpha(image), image.width, image.height);
}

/** 对图像做美白（强度 0~30） */
export async function makeWhitening(image: RgbaImage, strength: number): Promise<RgbaImage> {
  if (strength <= 0) {
    return image;
  }
  const table = await getWhiteningTable();
  return applyWhitening(image, table, strength);
}
