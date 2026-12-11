/**
 * 排版照计算。
 *
 * 对应上游 `hivision/creator/layout_calculator.py`：
 * 在六寸相纸（1795×1205）上比较「不旋转」与「旋转 90°」两种排列方式，
 * 取能放下更多照片的一种，并让照片区块居中。
 */
import { AppError } from '../errors.js';
import { resizeRgba, toRgbaImage, withCvScope } from '../image/cv-ops.js';
import { getOpenCv } from '../image/opencv.js';
import { createRgbaImage, type RgbaImage } from '../image/rgba.js';
import type { TypographyParams } from '../types.js';

export const LAYOUT_WIDTH = 1795;
export const LAYOUT_HEIGHT = 1205;

const PHOTO_INTERVAL_H = 30;
const PHOTO_INTERVAL_W = 30;
const SIDES_INTERVAL_H = 50;
const SIDES_INTERVAL_W = 70;

/** `[列数, 行数, 1=不旋转 | 2=旋转]` */
export type LayoutMode = readonly [cols: number, rows: number, transpose: 1 | 2];

export interface LayoutDecision {
  mode: LayoutMode;
  centerBlockWidth: number;
  centerBlockHeight: number;
}

export function judgeLayout(
  inputWidth: number,
  inputHeight: number,
  photoIntervalW: number,
  photoIntervalH: number,
  limitBlockW: number,
  limitBlockH: number,
): LayoutDecision {
  // 1. 不转置排列
  let centerBlockHeight1 = inputHeight;
  let centerBlockWidth1 = inputWidth;
  let layoutRowNoTranspose = 0;
  let layoutColNoTranspose = 0;
  for (let i = 1; i < 4; i += 1) {
    const temp = inputHeight * i + photoIntervalH * (i - 1);
    if (temp < limitBlockH) {
      centerBlockHeight1 = temp;
      layoutRowNoTranspose = i;
    } else {
      break;
    }
  }
  for (let j = 1; j < 9; j += 1) {
    const temp = inputWidth * j + photoIntervalW * (j - 1);
    if (temp < limitBlockW) {
      centerBlockWidth1 = temp;
      layoutColNoTranspose = j;
    } else {
      break;
    }
  }
  const layoutNumberNoTranspose = layoutRowNoTranspose * layoutColNoTranspose;

  // 2. 转置排列（照片旋转 90°）
  let centerBlockHeight2 = inputWidth;
  let centerBlockWidth2 = inputHeight;
  let layoutRowTranspose = 0;
  let layoutColTranspose = 0;
  for (let i = 1; i < 4; i += 1) {
    const temp = inputWidth * i + photoIntervalH * (i - 1);
    if (temp < limitBlockH) {
      centerBlockHeight2 = temp;
      layoutRowTranspose = i;
    } else {
      break;
    }
  }
  for (let j = 1; j < 9; j += 1) {
    const temp = inputHeight * j + photoIntervalW * (j - 1);
    if (temp < limitBlockW) {
      centerBlockWidth2 = temp;
      layoutColTranspose = j;
    } else {
      break;
    }
  }
  const layoutNumberTranspose = layoutRowTranspose * layoutColTranspose;

  if (layoutNumberTranspose > layoutNumberNoTranspose) {
    return {
      mode: [layoutColTranspose, layoutRowTranspose, 2],
      centerBlockWidth: centerBlockWidth2,
      centerBlockHeight: centerBlockHeight2,
    };
  }
  return {
    mode: [layoutColNoTranspose, layoutRowNoTranspose, 1],
    centerBlockWidth: centerBlockWidth1,
    centerBlockHeight: centerBlockHeight1,
  };
}

/** 计算每张照片在排版照中的位置 */
export function generateLayoutArray(
  inputHeight: number,
  inputWidth: number,
  layoutWidth = LAYOUT_WIDTH,
  layoutHeight = LAYOUT_HEIGHT,
): TypographyParams {
  const limitBlockW = layoutWidth - 2 * SIDES_INTERVAL_W;
  const limitBlockH = layoutHeight - 2 * SIDES_INTERVAL_H;

  const { mode, centerBlockWidth, centerBlockHeight } = judgeLayout(
    inputWidth,
    inputHeight,
    PHOTO_INTERVAL_W,
    PHOTO_INTERVAL_H,
    limitBlockW,
    limitBlockH,
  );

  const x11 = Math.floor((layoutWidth - centerBlockWidth) / 2);
  const y11 = Math.floor((layoutHeight - centerBlockHeight) / 2);

  let height = inputHeight;
  let width = inputWidth;
  let rotate = false;
  if (mode[2] === 2) {
    height = inputWidth;
    width = inputHeight;
    rotate = true;
  }

  const arr: Array<readonly [number, number]> = [];
  for (let j = 0; j < mode[1]; j += 1) {
    for (let i = 0; i < mode[0]; i += 1) {
      arr.push([x11 + i * width + i * PHOTO_INTERVAL_W, y11 + j * height + j * PHOTO_INTERVAL_H]);
    }
  }

  return { arr, rotate };
}

/** 转置后垂直翻转，等价于顺时针旋转 90° */
function rotate90Clockwise(image: RgbaImage): RgbaImage {
  return withCvScope((scope) => {
    const cv = getOpenCv();
    const source = scope.fromRgba(image);
    const transposed = scope.empty();
    cv.transpose(source, transposed);
    const flipped = scope.empty();
    cv.flip(transposed, flipped, 0);
    return toRgbaImage(flipped);
  });
}

/** 把照片的 RGB 像素粘贴到画布的指定位置（自动裁剪越界部分） */
function pasteRgb(canvas: RgbaImage, photo: RgbaImage, x: number, y: number): void {
  const startX = Math.max(0, x);
  const startY = Math.max(0, y);
  const endX = Math.min(canvas.width, x + photo.width);
  const endY = Math.min(canvas.height, y + photo.height);
  if (endX <= startX || endY <= startY) {
    return;
  }
  const span = (endX - startX) * 4;
  for (let row = startY; row < endY; row += 1) {
    const sourceOffset = ((row - y) * photo.width + (startX - x)) * 4;
    const targetOffset = (row * canvas.width + startX) * 4;
    canvas.data.set(photo.data.subarray(sourceOffset, sourceOffset + span), targetOffset);
  }
}

function drawCropLines(
  canvas: RgbaImage,
  positions: readonly (readonly [number, number])[],
  width: number,
  height: number,
): void {
  const lineColor = 200;
  const vertical = new Set<number>();
  const horizontal = new Set<number>();
  for (const [x, y] of positions) {
    vertical.add(x);
    vertical.add(x + width);
    horizontal.add(y);
    horizontal.add(y + height);
  }

  for (const x of vertical) {
    if (x < 0 || x >= canvas.width) {
      continue;
    }
    for (let row = 0; row < canvas.height; row += 1) {
      const offset = (row * canvas.width + x) * 4;
      canvas.data[offset] = lineColor;
      canvas.data[offset + 1] = lineColor;
      canvas.data[offset + 2] = lineColor;
    }
  }
  for (const y of horizontal) {
    if (y < 0 || y >= canvas.height) {
      continue;
    }
    for (let col = 0; col < canvas.width; col += 1) {
      const offset = (y * canvas.width + col) * 4;
      canvas.data[offset] = lineColor;
      canvas.data[offset + 1] = lineColor;
      canvas.data[offset + 2] = lineColor;
    }
  }
}

export interface LayoutImageOptions {
  /** 单张照片的宽度 */
  width?: number;
  /** 单张照片的高度 */
  height?: number;
  /** 是否绘制裁剪线 */
  cropLine?: boolean;
  layoutWidth?: number;
  layoutHeight?: number;
}

/** 生成排版照 */
export function generateLayoutImage(
  inputImage: RgbaImage,
  typographyArr: readonly (readonly [number, number])[],
  typographyRotate: boolean,
  options: LayoutImageOptions = {},
): RgbaImage {
  const {
    width = 295,
    height = 413,
    cropLine = false,
    layoutWidth = LAYOUT_WIDTH,
    layoutHeight = LAYOUT_HEIGHT,
  } = options;

  if (!Number.isInteger(width) || !Number.isInteger(height) || width <= 0 || height <= 0) {
    throw new AppError('INTERNAL_ERROR', `排版照的单张尺寸非法：${width}x${height}`);
  }

  const canvas = createRgbaImage(layoutWidth, layoutHeight, [255, 255, 255, 255]);

  let photo = inputImage;
  if (photo.height !== height) {
    photo = resizeRgba(photo, width, height, 'linear');
  }

  let photoWidth = width;
  let photoHeight = height;
  if (typographyRotate) {
    photo = rotate90Clockwise(photo);
    photoWidth = height;
    photoHeight = width;
  }

  for (const [x, y] of typographyArr) {
    pasteRgb(canvas, photo, x, y);
  }

  if (cropLine) {
    drawCropLines(canvas, typographyArr, photoWidth, photoHeight);
  }

  return canvas;
}
