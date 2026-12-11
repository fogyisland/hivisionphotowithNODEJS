/**
 * 证件照处理链路中流转的数据结构。
 */
import type { RgbaImage } from './image/rgba.js';

/** 输出尺寸 `[高, 宽]`，与上游 Python 版 `(height, width)` 保持一致 */
export type PhotoSize = readonly [height: number, width: number];

export interface IdPhotoParams {
  /** 标准照尺寸 [高, 宽] */
  size: PhotoSize;
  /** 仅换底（只做抠图，不做裁剪排版） */
  changeBgOnly: boolean;
  /** 仅裁剪（跳过抠图，输入需为已抠图的透明图） */
  cropOnly: boolean;
  /** 人脸面积与照片面积的期望比值 */
  headMeasureRatio: number;
  /** 人脸中心在照片高度上的期望比例 */
  headHeightRatio: number;
  /** 头顶距照片顶部的比例范围 `[最大, 最小]` */
  headTopRange: readonly [max: number, min: number];
  /** 美白强度 0~30 */
  whiteningStrength: number;
  /** 磨皮强度 0~10 */
  grindStrength: number;
  /** 瘦脸强度 0~10 */
  thinFaceStrength: number;
  /** 亮度调整 */
  brightnessStrength: number;
  /** 对比度调整 */
  contrastStrength: number;
  /** 锐化强度 */
  sharpenStrength: number;
  /** 饱和度调整 */
  saturationStrength: number;
  /** 是否进行人脸旋转矫正 */
  faceAlignment: boolean;
  /** 是否水平翻转 */
  horizontalFlip: boolean;
}

export const DEFAULT_ID_PHOTO_PARAMS: IdPhotoParams = Object.freeze({
  size: [413, 295] as const,
  changeBgOnly: false,
  cropOnly: false,
  headMeasureRatio: 0.2,
  headHeightRatio: 0.45,
  headTopRange: [0.12, 0.1] as const,
  whiteningStrength: 0,
  grindStrength: 0,
  thinFaceStrength: 0,
  brightnessStrength: 0,
  contrastStrength: 0,
  sharpenStrength: 0,
  saturationStrength: 0,
  faceAlignment: false,
  horizontalFlip: false,
});

export function createIdPhotoParams(overrides: Partial<IdPhotoParams> = {}): IdPhotoParams {
  return { ...DEFAULT_ID_PHOTO_PARAMS, ...overrides };
}

export interface FaceRectangle {
  /** 左上角横坐标 */
  x: number;
  /** 左上角纵坐标 */
  y: number;
  width: number;
  height: number;
}

export interface FaceInfo {
  /** 人脸矩形框；未检测时为 null */
  rectangle: FaceRectangle | null;
  /** 人脸偏转角（度），以双眼连线为基准；未检测时为 null */
  rollAngle: number | null;
  /**
   * 5 个关键点 `[左眼x, 左眼y, 右眼x, 右眼y, 鼻尖x, 鼻尖y, 左嘴角x, 左嘴角y, 右嘴角x, 右嘴角y]`；
   * 检测模型不提供时为 null
   */
  landmarks: number[] | null;
}

export function createEmptyFaceInfo(): FaceInfo {
  return { rectangle: null, rollAngle: null, landmarks: null };
}

/** 换装参数（为后续「智能换正装」预留） */
export interface ClothingParams {
  relativeX: number;
  relativeY: number;
  w: number;
  h: number;
}

/** 排版照参数 */
export interface TypographyParams {
  /** 每张照片左上角在排版照中的坐标 */
  arr: Array<readonly [x: number, y: number]>;
  /** 是否需要将照片旋转 90° 摆放 */
  rotate: boolean;
}

export interface IdPhotoResult {
  /** 标准照（尺寸等于 params.size） */
  standard: RgbaImage;
  /** 高清照 */
  hd: RgbaImage;
  /** 抠图结果（与输入同尺寸） */
  matting: RgbaImage;
  /** 仅换底时为 null */
  clothingParams: ClothingParams | null;
  /** 仅换底时为 null */
  typographyParams: TypographyParams | null;
  /** 仅换底时为 null */
  face: FaceInfo | null;
}

/** 处理上下文：在各处理阶段之间传递图像与人脸信息 */
export interface Context {
  params: IdPhotoParams;
  /** 原始图像（已 resize 到最大边长 2000） */
  originImage: RgbaImage | null;
  /** 当前正在处理的图像 */
  processingImage: RgbaImage | null;
  /** 人像抠图结果 */
  mattingImage: RgbaImage | null;
  /** 人脸检测结果 */
  face: FaceInfo;
  /** 最终结果 */
  result: IdPhotoResult | null;
}

export type ContextHandler = (ctx: Context) => void | Promise<void>;
