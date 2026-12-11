/**
 * 证件照流程中的通用图像工具。
 *
 * 对应上游 `hivision/creator/utils.py`。
 */
import { AppError } from '../errors.js';
import { resizeRgba, withCvScope } from '../image/cv-ops.js';
import { getOpenCv } from '../image/opencv.js';
import { extractAlpha, type RgbaImage } from '../image/rgba.js';

/**
 * 将图像等比缩放到最大边长不超过 esp。
 *
 * 对应上游 `resize_image_esp`：最大边长为 esp，另一边按比例缩放并截断为整数。
 */
export function resizeImageEsp(image: RgbaImage, esp = 2000): RgbaImage {
  let height = image.height;
  let width = image.width;
  const maxNum = Math.max(height, width);
  if (maxNum <= esp) {
    return image;
  }
  if (height === maxNum) {
    width = Math.trunc((esp / height) * width);
    height = esp;
  } else {
    height = Math.trunc((esp / width) * height);
    width = esp;
  }
  return resizeRgba(image, width, height, 'area');
}

/** 不透明区域外接矩形四边到图像四边的距离 */
export interface BoxDistances {
  /** 上边到图像顶部的距离 */
  yTop: number;
  /** 下边到图像底部的距离 */
  yBottom: number;
  /** 左边到图像左侧的距离 */
  xLeft: number;
  /** 右边到图像右侧的距离 */
  xRight: number;
}

/**
 * 计算图像中最大连通不透明区域的外接矩形，以及它到图像四边的距离。
 *
 * 对应上游 `get_box(..., model=2)`：alpha 通道二值化后取面积最大的轮廓。
 */
export function getBoxDistances(image: RgbaImage, thresh = 127): BoxDistances {
  const cv = getOpenCv();
  const { width, height } = image;

  return withCvScope((scope) => {
    const alpha = scope.fromAlpha(extractAlpha(image), width, height);
    const binary = scope.empty();
    cv.threshold(alpha, binary, thresh, 255, cv.THRESH_BINARY);

    const contours = scope.track(new cv.MatVector());
    const hierarchy = scope.empty();
    cv.findContours(binary, contours, hierarchy, cv.RETR_TREE, cv.CHAIN_APPROX_SIMPLE);
    if (contours.size() === 0) {
      throw new AppError('INFERENCE_FAILED', '图像中没有不透明区域（人像），无法确定裁剪位置', {
        statusCode: 422,
      });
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

    const rect = cv.boundingRect(contours.get(largestIndex));
    const yDown = rect.y + rect.height < height ? rect.y + rect.height : height - 1;
    const xRight = rect.x + rect.width < width ? rect.x + rect.width : width - 1;

    return {
      yTop: rect.y,
      yBottom: height - yDown,
      xLeft: rect.x,
      xRight: width - xRight,
    };
  });
}

export interface DistanceStatus {
  /**
   * 0：距离合适，不移动
   * 1：头顶距顶部过远，人像应向上移动（裁剪框下移）
   * -1：头顶距顶部过近，人像应向下移动（裁剪框上移）
   */
  status: -1 | 0 | 1;
  /** 需要移动的像素数 */
  moveValue: number;
}

/**
 * 判断头顶与照片顶部的距离是否在合理范围内。
 *
 * 对应上游 `detect_distance`。
 */
export function detectDistance(
  value: number,
  cropHeight: number,
  max: number,
  min: number,
): DistanceStatus {
  const ratio = value / cropHeight;
  if (ratio >= min && ratio <= max) {
    return { status: 0, moveValue: 0 };
  }
  if (ratio > max) {
    return { status: 1, moveValue: Math.trunc((ratio - max) * cropHeight) };
  }
  return { status: -1, moveValue: Math.trunc((min - ratio) * cropHeight) };
}

/** 与 Python `round()` 一致的「四舍六入五取偶」 */
export function roundHalfToEven(value: number): number {
  const floor = Math.floor(value);
  const fraction = value - floor;
  if (fraction > 0.5) {
    return floor + 1;
  }
  if (fraction < 0.5) {
    return floor;
  }
  return floor % 2 === 0 ? floor : floor + 1;
}
