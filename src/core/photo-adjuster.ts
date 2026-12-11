/**
 * 证件照裁剪与尺寸调整。
 *
 * 对应上游 `hivision/creator/photo_adjuster.py`，计算步骤与取整方式完全一致：
 * 根据人脸框推算裁剪框 → 两轮裁剪把头顶调整到合适位置 → 底部对齐 → 输出标准照与高清照。
 */
import { AppError } from '../errors.js';
import { resizeRgba, toRgbaImage, withCvScope } from '../image/cv-ops.js';
import { getOpenCv } from '../image/opencv.js';
import { createRgbaImage, type RgbaImage } from '../image/rgba.js';
import type { ClothingParams, Context, PhotoSize, TypographyParams } from '../types.js';
import { detectDistance, getBoxDistances, roundHalfToEven } from './creator-utils.js';
import { generateLayoutArray } from './layout-calculator.js';

export interface AdjustPhotoResult {
  hd: RgbaImage;
  standard: RgbaImage;
  clothingParams: ClothingParams;
  typographyParams: TypographyParams;
}

/**
 * 在图像上裁剪出指定矩形；裁剪框超出图像的部分用「白色 + 全透明」补齐。
 *
 * 对应上游 `IDphotos_cut`。
 */
export function idphotosCut(
  x1: number,
  y1: number,
  x2: number,
  y2: number,
  image: RgbaImage,
): RgbaImage {
  const left = Math.trunc(x1);
  const top = Math.trunc(y1);
  const cropWidth = Math.trunc(x2) - left;
  const cropHeight = Math.trunc(y2) - top;
  if (cropWidth <= 0 || cropHeight <= 0) {
    throw new AppError('INTERNAL_ERROR', `裁剪框尺寸非法：${cropWidth}x${cropHeight}`);
  }

  const result = createRgbaImage(cropWidth, cropHeight, [255, 255, 255, 0]);

  const sourceX1 = Math.max(0, left);
  const sourceY1 = Math.max(0, top);
  const sourceX2 = Math.min(image.width, left + cropWidth);
  const sourceY2 = Math.min(image.height, top + cropHeight);
  if (sourceX2 <= sourceX1 || sourceY2 <= sourceY1) {
    return result;
  }

  const targetX1 = sourceX1 - left;
  const targetY1 = sourceY1 - top;
  const span = (sourceX2 - sourceX1) * 4;
  for (let row = 0; row < sourceY2 - sourceY1; row += 1) {
    const sourceOffset = ((sourceY1 + row) * image.width + sourceX1) * 4;
    const targetOffset = ((targetY1 + row) * cropWidth + targetX1) * 4;
    result.data.set(image.data.subarray(sourceOffset, sourceOffset + span), targetOffset);
  }
  return result;
}

/**
 * 当照片底部存在透明空隙时，把人像下拉到贴住底边。
 *
 * 对应上游 `move`：返回调整后的图像与下移的像素数。
 */
export function moveToBottom(image: RgbaImage): { image: RgbaImage; yHigh: number } {
  const { yBottom } = getBoxDistances(image);
  if (yBottom <= 0) {
    return { image, yHigh: 0 };
  }
  const yHigh = Math.min(yBottom, image.height);
  const result = createRgbaImage(image.width, image.height);
  const keptRows = image.height - yHigh;
  result.data.set(image.data.subarray(0, keptRows * image.width * 4), yHigh * image.width * 4);
  return { image: result, yHigh };
}

/**
 * 由高清照缩放得到标准照。
 *
 * 对应上游 `standard_photo_resize`：当缩放倍率 >= 2 时逐级减半，避免一次性大幅缩小造成失真。
 */
export function standardPhotoResize(image: RgbaImage, size: PhotoSize): RgbaImage {
  const [targetHeight, targetWidth] = size;
  const resizeRatio = image.height / targetHeight;
  const resizeItem = roundHalfToEven(image.height / targetHeight);

  if (resizeRatio >= 2) {
    let result = image;
    for (let i = 0; i < resizeItem - 1; i += 1) {
      const factor = resizeItem - i - 1;
      result = resizeRgba(result, targetWidth * factor, targetHeight * factor, 'area');
    }
    return result;
  }
  return resizeRgba(image, targetWidth, targetHeight, 'area');
}

/**
 * 将图像缩放到最短边至少为 esp。
 *
 * 对应上游 `resize_image_by_min`，返回缩放后的图像与缩放倍率。
 */
export function resizeImageByMin(image: RgbaImage, esp = 600): { image: RgbaImage; ratio: number } {
  const { width, height } = image;
  const minBorder = Math.min(height, width);
  if (minBorder >= esp) {
    return { image, ratio: 1 };
  }

  let newWidth: number;
  let newHeight: number;
  if (height >= width) {
    newWidth = esp;
    newHeight = Math.floor((height * esp) / width);
  } else {
    newHeight = esp;
    newWidth = Math.floor((width * esp) / height);
  }

  return {
    image: resizeRgba(image, newWidth, newHeight, 'area'),
    ratio: newHeight / height,
  };
}

function flipHorizontal(image: RgbaImage): RgbaImage {
  return withCvScope((scope) => {
    const cv = getOpenCv();
    const source = scope.fromRgba(image);
    const flipped = scope.empty();
    cv.flip(source, flipped, 1);
    return toRgbaImage(flipped);
  });
}

/**
 * 根据人脸检测结果裁剪并调整证件照。
 *
 * 需要 `ctx.face.rectangle` 与 `ctx.mattingImage` 已就绪。
 */
export function adjustPhoto(ctx: Context): AdjustPhotoResult {
  const faceRect = ctx.face.rectangle;
  const matting = ctx.mattingImage;
  if (faceRect === null || matting === null) {
    throw new AppError('INTERNAL_ERROR', '裁剪前缺少人脸框或抠图结果');
  }

  const { params } = ctx;
  const [standardHeight, standardWidth] = params.size;
  const widthHeightRatio = standardHeight / standardWidth;

  // Step1. 计算裁剪框
  const faceCenterX = faceRect.x + faceRect.width / 2;
  const faceCenterY = faceRect.y + faceRect.height / 2;
  const faceMeasure = faceRect.width * faceRect.height;
  const cropMeasure = faceMeasure / params.headMeasureRatio;
  const resizeRatio = cropMeasure / (standardHeight * standardWidth);
  const resizeRatioSingle = Math.sqrt(resizeRatio);
  const cropHeight = Math.trunc(standardHeight * resizeRatioSingle);
  const cropWidth = Math.trunc(standardWidth * resizeRatioSingle);
  if (cropHeight <= 0 || cropWidth <= 0) {
    throw new AppError('INTERNAL_ERROR', `裁剪框尺寸非法：${cropWidth}x${cropHeight}`);
  }

  const x1 = Math.trunc(faceCenterX - cropWidth / 2);
  const y1 = Math.trunc(faceCenterY - cropHeight * params.headHeightRatio);
  const x2 = x1 + cropWidth;
  const y2 = y1 + cropHeight;

  // Step2. 第一轮裁剪，并检查人像在裁剪框中的位置
  let cutImage = idphotosCut(x1, y1, x2, y2, matting);
  cutImage = resizeRgba(cutImage, cropWidth, cropHeight, 'linear');
  const box = getBoxDistances(cutImage);

  // 人像与裁剪框左右是否留有空隙；若有，上下也要相应收窄以保持比例
  let statusLeftRight = 0;
  let cutValueTop = 0;
  if (box.xLeft > 0 || box.xRight > 0) {
    statusLeftRight = 1;
    cutValueTop = Math.trunc(((box.xLeft + box.xRight) * widthHeightRatio) / 2);
  }

  // 头顶与照片顶部的距离是否在合理范围内
  const { status: statusTop, moveValue } = detectDistance(
    box.yTop - cutValueTop,
    cropHeight,
    params.headTopRange[0],
    params.headTopRange[1],
  );

  // Step3. 第二轮裁剪（仅在位置不合理时执行）
  let resultImage: RgbaImage;
  if (statusLeftRight === 0 && statusTop === 0) {
    resultImage = cutImage;
  } else {
    resultImage = idphotosCut(
      x1 + box.xLeft,
      y1 + cutValueTop + statusTop * moveValue,
      x2 - box.xRight,
      y2 - cutValueTop + statusTop * moveValue,
      matting,
    );
  }

  // 换装参数（以裁剪后的坐标为基准）
  const relativeX = faceRect.x - (x1 + box.xLeft);
  let relativeY = faceRect.y - (y1 + cutValueTop + statusTop * moveValue);

  // Step4. 底部对齐
  const moved = moveToBottom(resultImage);
  resultImage = moved.image;
  relativeY += moved.yHigh;

  if (params.horizontalFlip) {
    resultImage = flipHorizontal(resultImage);
  }

  // Step5. 标准照与高清照
  const standard = standardPhotoResize(resultImage, params.size);
  const hdResult = resizeImageByMin(resultImage, Math.max(600, standardWidth));

  const clothingParams: ClothingParams = {
    relativeX: relativeX * hdResult.ratio,
    relativeY: relativeY * hdResult.ratio,
    w: faceRect.width * hdResult.ratio,
    h: faceRect.height * hdResult.ratio,
  };

  const typographyParams = generateLayoutArray(standardHeight, standardWidth);

  return {
    hd: hdResult.image,
    standard,
    clothingParams,
    typographyParams,
  };
}
