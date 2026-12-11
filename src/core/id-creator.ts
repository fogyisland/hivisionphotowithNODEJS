/**
 * 证件照创建器：串联抠图 → 美颜 → 人脸检测 → 人脸对齐 → 裁剪排版的完整流程。
 *
 * 对应上游 `hivision/creator/__init__.py` 的 `IDCreator`。
 */
import { beautyFace } from '../beauty/handler.js';
import { approximateThinFacePoints, thinFace } from '../beauty/thin-face.js';
import { DEFAULT_FACE_DETECT_MODEL, detectFace } from '../face/index.js';
import { initOpenCv } from '../image/opencv.js';
import { cloneRgbaImage, type RgbaImage } from '../image/rgba.js';
import { logger } from '../logger.js';
import { DEFAULT_MATTING_MODEL, extractHuman } from '../matting/index.js';
import {
  createEmptyFaceInfo,
  createIdPhotoParams,
  type Context,
  type ContextHandler,
  type IdPhotoParams,
  type IdPhotoResult,
} from '../types.js';
import { resizeImageEsp } from './creator-utils.js';
import { adjustPhoto } from './photo-adjuster.js';
import { rotateBound } from './rotation-adjust.js';

export type MattingHandler = (ctx: Context) => Promise<void>;
export type DetectionHandler = (ctx: Context) => Promise<void>;
export type BeautyHandler = (ctx: Context) => Promise<void>;

/** 输入图像的最大边长（与上游一致） */
const MAX_INPUT_SIDE = 2000;
/** 人脸偏转角超过该值才进行旋转矫正 */
const FACE_ALIGN_THRESHOLD = 2;

function requireImage(image: RgbaImage | null, label: string): RgbaImage {
  if (image === null) {
    throw new Error(`证件照流程缺少${label}`);
  }
  return image;
}

function elapsedMs(startedAt: number): number {
  return Math.round(performance.now() - startedAt);
}

export class IDCreator {
  // ---- 回调时机 ----
  /** 所有处理之前（图像已 resize 到最大边长 2000） */
  beforeAll: ContextHandler | null = null;
  /** 抠图之后（ctx.mattingImage 已赋值） */
  afterMatting: ContextHandler | null = null;
  /** 人脸检测之后（ctx.face 已赋值；仅换底模式不会触发） */
  afterDetect: ContextHandler | null = null;
  /** 所有处理之后（ctx.result 已赋值） */
  afterAll: ContextHandler | null = null;

  // ---- 处理者 ----
  mattingHandler: MattingHandler = (ctx) => extractHuman(ctx, DEFAULT_MATTING_MODEL);
  detectionHandler: DetectionHandler = (ctx) => detectFace(ctx, DEFAULT_FACE_DETECT_MODEL);
  beautyHandler: BeautyHandler = beautyFace;

  /** 最近一次处理的上下文 */
  ctx: Context | null = null;

  /**
   * 执行证件照制作流程。
   *
   * @param image 输入图像（RGBA）
   * @param params 处理参数，缺省项使用默认值
   */
  async create(image: RgbaImage, params: Partial<IdPhotoParams> = {}): Promise<IdPhotoResult> {
    await initOpenCv();
    const totalStartedAt = performance.now();

    const ctx: Context = {
      params: createIdPhotoParams(params),
      originImage: null,
      processingImage: null,
      mattingImage: null,
      face: createEmptyFaceInfo(),
      result: null,
    };
    this.ctx = ctx;

    // 0. 预处理：限制最大边长
    ctx.processingImage = resizeImageEsp(image, MAX_INPUT_SIDE);
    ctx.originImage = cloneRgbaImage(ctx.processingImage);
    await this.beforeAll?.(ctx);

    // 1. 人像抠图（仅裁剪模式跳过）
    if (!ctx.params.cropOnly) {
      const startedAt = performance.now();
      await this.mattingHandler(ctx);
      logger.debug('[1] 人像抠图完成', { costMs: elapsedMs(startedAt) });
      await this.afterMatting?.(ctx);
    } else {
      ctx.mattingImage = ctx.processingImage;
    }

    // 2. 美颜
    const beautyStartedAt = performance.now();
    await this.beautyHandler(ctx);
    logger.debug('[2] 美颜完成', { costMs: elapsedMs(beautyStartedAt) });

    // 仅换底：直接返回抠图结果
    if (ctx.params.changeBgOnly) {
      const matting = requireImage(ctx.mattingImage, '抠图结果');
      ctx.result = {
        standard: matting,
        hd: matting,
        matting,
        clothingParams: null,
        typographyParams: null,
        face: null,
      };
      await this.afterAll?.(ctx);
      logger.info('人像抠图完成', { costMs: elapsedMs(totalStartedAt) });
      return ctx.result;
    }

    // 3. 人脸检测
    const detectStartedAt = performance.now();
    await this.detectionHandler(ctx);
    logger.debug('[3] 人脸检测完成', { costMs: elapsedMs(detectStartedAt) });
    await this.afterDetect?.(ctx);

    // 3.1 人脸旋转对齐：旋转后需要重新检测人脸
    if (ctx.params.faceAlignment && Math.abs(ctx.face.rollAngle ?? 0) > FACE_ALIGN_THRESHOLD) {
      const alignStartedAt = performance.now();
      const rotated = rotateBound(
        requireImage(ctx.mattingImage, '抠图结果'),
        -(ctx.face.rollAngle ?? 0),
      );
      ctx.originImage = rotated;
      ctx.mattingImage = cloneRgbaImage(rotated);
      await this.detectionHandler(ctx);
      await this.afterDetect?.(ctx);
      logger.debug('[3.1] 人脸对齐完成', { costMs: elapsedMs(alignStartedAt) });
    }

    // 3.2 瘦脸：依赖人脸检测得到的关键点，因此位于检测（与对齐）之后
    if (ctx.params.thinFaceStrength > 0) {
      const matting = requireImage(ctx.mattingImage, '抠图结果');
      const { rectangle, landmarks } = ctx.face;
      if (rectangle !== null && landmarks !== null) {
        const thinStartedAt = performance.now();
        ctx.mattingImage = thinFace(
          matting,
          approximateThinFacePoints(rectangle, landmarks),
          ctx.params.thinFaceStrength,
        );
        logger.debug('[3.2] 瘦脸完成', { costMs: elapsedMs(thinStartedAt) });
      } else {
        logger.warn('当前人脸检测模型未提供关键点，已跳过瘦脸', {
          strength: ctx.params.thinFaceStrength,
        });
      }
    }

    // 4. 裁剪与尺寸调整
    const adjustStartedAt = performance.now();
    const adjusted = adjustPhoto(ctx);
    logger.debug('[4] 图像裁剪调整完成', { costMs: elapsedMs(adjustStartedAt) });

    // 5. 返回结果
    ctx.result = {
      standard: adjusted.standard,
      hd: adjusted.hd,
      matting: requireImage(ctx.mattingImage, '抠图结果'),
      clothingParams: adjusted.clothingParams,
      typographyParams: adjusted.typographyParams,
      face: ctx.face,
    };
    await this.afterAll?.(ctx);

    logger.info('证件照制作完成', {
      size: `${adjusted.standard.width}x${adjusted.standard.height}`,
      hdSize: `${adjusted.hd.width}x${adjusted.hd.height}`,
      costMs: elapsedMs(totalStartedAt),
    });
    return ctx.result;
  }
}
