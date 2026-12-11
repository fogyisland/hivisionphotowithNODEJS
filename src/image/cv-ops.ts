/**
 * OpenCV 算子的薄封装。
 *
 * 约定：
 * - 所有算子都是同步的，输入输出均为普通类型数组，不向外暴露 `cv.Mat`；
 * - 每个算子内部创建的 `cv.Mat` 由 {@link CvScope} 统一释放，避免 WASM 堆内存泄漏；
 * - 插值方式用字符串枚举表示，避免把 OpenCV 常量泄漏到业务代码里。
 */
import type { Mat } from '@techstark/opencv-js';
import { AppError, ValidationError } from '../errors.js';
import { logger } from '../logger.js';
import { getOpenCv } from './opencv.js';
import { extractRgb, type RgbaImage } from './rgba.js';

export interface CvDisposable {
  delete(): void;
}

/**
 * OpenCV 对象作用域：跟踪本次操作创建的所有 `cv.Mat` / `cv.MatVector`，
 * 在 `dispose()` 时逆序释放。
 */
export class CvScope {
  private readonly items: CvDisposable[] = [];

  track<T extends CvDisposable>(item: T): T {
    this.items.push(item);
    return item;
  }

  /** 由 RGBA 图像创建 CV_8UC4 Mat */
  fromRgba(image: RgbaImage): Mat {
    const cv = getOpenCv();
    return this.track(cv.matFromArray(image.height, image.width, cv.CV_8UC4, image.data));
  }

  /** 由 RGB 数据创建 CV_8UC3 Mat */
  fromRgb(rgb: Uint8Array, width: number, height: number): Mat {
    const cv = getOpenCv();
    return this.track(cv.matFromArray(height, width, cv.CV_8UC3, rgb));
  }

  /** 由单通道数据创建 CV_8UC1 Mat */
  fromAlpha(alpha: Uint8Array, width: number, height: number): Mat {
    const cv = getOpenCv();
    return this.track(cv.matFromArray(height, width, cv.CV_8UC1, alpha));
  }

  /** 由 float32 数据创建 CV_32FC1 Mat */
  fromFloat32(data: Float32Array, rows: number, cols: number): Mat {
    const cv = getOpenCv();
    return this.track(cv.matFromArray(rows, cols, cv.CV_32FC1, data));
  }

  empty(): Mat {
    const cv = getOpenCv();
    return this.track(new cv.Mat());
  }

  zeros(rows: number, cols: number, channels: 1 | 3 | 4 = 1): Mat {
    const cv = getOpenCv();
    const type = channels === 1 ? cv.CV_8UC1 : channels === 3 ? cv.CV_8UC3 : cv.CV_8UC4;
    return this.track(cv.Mat.zeros(rows, cols, type));
  }

  dispose(): void {
    for (let i = this.items.length - 1; i >= 0; i -= 1) {
      try {
        this.items[i].delete();
      } catch (error) {
        logger.debug('释放 OpenCV 对象失败', { error });
      }
    }
    this.items.length = 0;
  }
}

/** 在自动释放的作用域内执行 OpenCV 操作 */
export function withCvScope<T>(fn: (scope: CvScope) => T): T {
  const scope = new CvScope();
  try {
    return fn(scope);
  } finally {
    scope.dispose();
  }
}

/** 拷贝 Mat 的原始数据（仅支持连续存储的 8 位 Mat） */
export function copyMatData(mat: Mat): Uint8Array {
  if (!mat.isContinuous()) {
    throw new AppError('INTERNAL_ERROR', '仅支持连续存储的 Mat');
  }
  return new Uint8Array(mat.data);
}

/** 将 CV_8UC4 Mat 拷贝为 RGBA 图像 */
export function toRgbaImage(mat: Mat): RgbaImage {
  if (mat.channels() !== 4) {
    throw new AppError('INTERNAL_ERROR', `期望 4 通道 Mat，实际为 ${mat.channels()} 通道`);
  }
  return { width: mat.cols, height: mat.rows, data: copyMatData(mat) };
}

export type ResizeMode = 'area' | 'linear' | 'cubic' | 'nearest';

function interpolationOf(mode: ResizeMode): number {
  const cv = getOpenCv();
  switch (mode) {
    case 'area':
      return cv.INTER_AREA;
    case 'linear':
      return cv.INTER_LINEAR;
    case 'cubic':
      return cv.INTER_CUBIC;
    case 'nearest':
      return cv.INTER_NEAREST;
    default:
      throw new AppError('INTERNAL_ERROR', `未知的插值方式：${String(mode)}`);
  }
}

function assertResizeTarget(width: number, height: number): void {
  if (!Number.isInteger(width) || !Number.isInteger(height) || width <= 0 || height <= 0) {
    throw new ValidationError(`缩放目标尺寸非法：${width}x${height}`);
  }
}

function resizeMat(scope: CvScope, src: Mat, width: number, height: number, mode: ResizeMode): Mat {
  const cv = getOpenCv();
  const dst = scope.empty();
  cv.resize(src, dst, new cv.Size(width, height), 0, 0, interpolationOf(mode));
  return dst;
}

/** 缩放 RGBA 图像（默认 INTER_AREA，对应上游 `cv2.resize(..., interpolation=cv2.INTER_AREA)`） */
export function resizeRgba(
  image: RgbaImage,
  width: number,
  height: number,
  mode: ResizeMode = 'area',
): RgbaImage {
  assertResizeTarget(width, height);
  return withCvScope((scope) =>
    toRgbaImage(resizeMat(scope, scope.fromRgba(image), width, height, mode)),
  );
}

/** 缩放 RGB 数据 */
export function resizeRgb(
  rgb: Uint8Array,
  sourceWidth: number,
  sourceHeight: number,
  width: number,
  height: number,
  mode: ResizeMode = 'area',
): Uint8Array {
  assertResizeTarget(width, height);
  return withCvScope((scope) =>
    copyMatData(
      resizeMat(scope, scope.fromRgb(rgb, sourceWidth, sourceHeight), width, height, mode),
    ),
  );
}

/** 缩放单通道（alpha / mask）数据 */
export function resizeAlpha(
  alpha: Uint8Array,
  sourceWidth: number,
  sourceHeight: number,
  width: number,
  height: number,
  mode: ResizeMode = 'area',
): Uint8Array {
  assertResizeTarget(width, height);
  return withCvScope((scope) =>
    copyMatData(
      resizeMat(scope, scope.fromAlpha(alpha, sourceWidth, sourceHeight), width, height, mode),
    ),
  );
}

/**
 * 在 RGB 三通道上执行 OpenCV 变换，alpha 通道原样保留。
 *
 * @param fn 接收 CV_8UC3 源 Mat，返回变换后的 CV_8UC3 Mat（由调用方负责释放）
 */
export function transformRgb(image: RgbaImage, fn: (src: Mat, scope: CvScope) => Mat): RgbaImage {
  return withCvScope((scope) => {
    const src = scope.fromRgb(extractRgb(image), image.width, image.height);
    const dst = scope.track(fn(src, scope));
    if (dst.channels() !== 3 || dst.cols !== image.width || dst.rows !== image.height) {
      throw new AppError(
        'INTERNAL_ERROR',
        `RGB 变换结果尺寸不一致：${dst.cols}x${dst.rows}x${dst.channels()}`,
      );
    }
    const rgb = copyMatData(dst);
    const data = new Uint8Array(image.data.length);
    const pixelCount = image.width * image.height;
    for (let i = 0, s = 0, d = 0; i < pixelCount; i += 1, s += 3, d += 4) {
      data[d] = rgb[s];
      data[d + 1] = rgb[s + 1];
      data[d + 2] = rgb[s + 2];
      data[d + 3] = image.data[d + 3];
    }
    return { width: image.width, height: image.height, data };
  });
}
