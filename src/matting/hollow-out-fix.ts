/**
 * 抠图结果修补（对应上游 `hollow_out_fix`）。
 *
 * 作为抠图模型精度不足时的补充：找到 alpha 通道中最大的连通轮廓，
 * 把该轮廓内部（原本被误判为透明的孔洞）填充为不透明。
 *
 * 步骤与上游完全一致：四周各补 10 像素 → 二值化 → 5×5 腐蚀 3 次 → 取最大外轮廓
 * → 以 2 像素线宽描边 → 从左上角做漫水填充标记「外部区域」→ alpha 加上「非外部区域」。
 */
import { copyMatData, withCvScope } from '../image/cv-ops.js';
import { getOpenCv } from '../image/opencv.js';
import {
  cloneRgbaImage,
  extractAlpha,
  extractRgb,
  rgbaFromRgbAlpha,
  type RgbaImage,
} from '../image/rgba.js';
import { logger } from '../logger.js';

const PADDING = 10;
const THRESHOLD = 127;

export function hollowOutFix(image: RgbaImage): RgbaImage {
  const cv = getOpenCv();
  const { width, height } = image;
  const paddedWidth = width + PADDING * 2;
  const paddedHeight = height + PADDING * 2;

  const alpha = extractAlpha(image);
  const paddedAlpha = new Uint8Array(paddedWidth * paddedHeight);
  for (let y = 0; y < height; y += 1) {
    const sourceStart = y * width;
    paddedAlpha.set(
      alpha.subarray(sourceStart, sourceStart + width),
      (y + PADDING) * paddedWidth + PADDING,
    );
  }

  const fixedAlpha = withCvScope((scope) => {
    const alphaMat = scope.fromAlpha(paddedAlpha, paddedWidth, paddedHeight);

    const binary = scope.empty();
    cv.threshold(alphaMat, binary, THRESHOLD, 255, cv.THRESH_BINARY);

    const kernel = scope.track(cv.getStructuringElement(cv.MORPH_RECT, new cv.Size(5, 5)));
    const eroded = scope.empty();
    cv.erode(binary, eroded, kernel, new cv.Point(-1, -1), 3);

    const contours = scope.track(new cv.MatVector());
    const hierarchy = scope.empty();
    cv.findContours(eroded, contours, hierarchy, cv.RETR_EXTERNAL, cv.CHAIN_APPROX_NONE);
    if (contours.size() === 0) {
      logger.warn('抠图修补：未找到任何轮廓，跳过修补');
      return null;
    }

    let largestIndex = 0;
    let largestArea = -1;
    for (let i = 0; i < contours.size(); i += 1) {
      const area = cv.contourArea(contours.get(i));
      if (area > largestArea) {
        largestArea = area;
        largestIndex = i;
      }
    }

    const contourCanvas = scope.zeros(paddedHeight, paddedWidth, 1);
    cv.drawContours(contourCanvas, contours, largestIndex, new cv.Scalar(255, 0, 0, 0), 2);

    // 从左上角填充「外部区域」，轮廓内部保持 0
    const floodMask = scope.zeros(paddedHeight + 2, paddedWidth + 2, 1);
    cv.floodFill(
      contourCanvas,
      floodMask,
      new cv.Point(0, 0),
      new cv.Scalar(255, 0, 0, 0),
      new cv.Rect(),
      new cv.Scalar(0, 0, 0, 0),
      new cv.Scalar(0, 0, 0, 0),
      4,
    );

    // 255 - contourCanvas：外部为 0，轮廓内部为 255；与 alpha 相加（饱和）
    const innerArea = scope.empty();
    cv.bitwise_not(contourCanvas, innerArea);
    const filled = scope.empty();
    cv.add(alphaMat, innerArea, filled);

    return copyMatData(filled);
  });

  if (fixedAlpha === null) {
    return cloneRgbaImage(image);
  }

  const croppedAlpha = new Uint8Array(width * height);
  for (let y = 0; y < height; y += 1) {
    const sourceStart = (y + PADDING) * paddedWidth + PADDING;
    croppedAlpha.set(fixedAlpha.subarray(sourceStart, sourceStart + width), y * width);
  }

  return rgbaFromRgbAlpha(extractRgb(image), croppedAlpha, width, height);
}
