/**
 * HivisionIDPhotos（Node.js / TypeScript 版）公共入口。
 *
 * 原项目：https://github.com/Zeyi-Lin/HivisionIDPhotos （Apache-2.0）
 */
export { IDCreator } from './core/id-creator.js';
export type { BeautyHandler, DetectionHandler, MattingHandler } from './core/id-creator.js';
export { chooseHandler, resolveMattingModel } from './core/choose-handler.js';
export {
  generateLayoutArray,
  generateLayoutImage,
  judgeLayout,
  LAYOUT_HEIGHT,
  LAYOUT_WIDTH,
} from './core/layout-calculator.js';
export type { LayoutDecision, LayoutImageOptions, LayoutMode } from './core/layout-calculator.js';
export {
  adjustPhoto,
  idphotosCut,
  moveToBottom,
  resizeImageByMin,
  standardPhotoResize,
} from './core/photo-adjuster.js';
export { rotateBound } from './core/rotation-adjust.js';
export {
  detectDistance,
  getBoxDistances,
  resizeImageEsp,
  roundHalfToEven,
} from './core/creator-utils.js';
export type { BoxDistances, DistanceStatus } from './core/creator-utils.js';

export { createIdPhoto, cropIdPhoto, humanMatting } from './services/idphoto.js';
export type { HumanMattingOptions, IdPhotoOptions } from './services/idphoto.js';
export {
  composeBackground,
  composeLayout,
  composeSetKb,
  composeWatermark,
} from './services/image-ops.js';
export type {
  BackgroundOptions,
  EncodedImage,
  LayoutOptions,
  SetKbOptions,
  WatermarkOptions,
} from './services/image-ops.js';

export { addBackground, BACKGROUND_MODES, hexToRgb } from './image/background.js';
export type { BackgroundMode, RgbColor } from './image/background.js';
export { decodeBase64Image, toDataUrl } from './image/base64.js';
export { decodeImage, encodeJpeg, encodePng } from './image/codec.js';
export type { AlphaMode } from './image/codec.js';
export { resizeImageToKb, resizeImageToKbDataUrl } from './image/kb.js';
export type { KbMode } from './image/kb.js';
export { initOpenCv, isOpenCvReady } from './image/opencv.js';
export { pilResize } from './image/pil-resize.js';
export type { PilResample } from './image/pil-resize.js';
export {
  cloneRgbaImage,
  createRgbaImage,
  extractAlpha,
  extractRgb,
  isRgbaImage,
  rgbaFromRgb,
  rgbaFromRgbAlpha,
} from './image/rgba.js';
export type { RgbaImage } from './image/rgba.js';
export { addWatermark } from './image/watermark.js';

export { grindSkin } from './beauty/grind-skin.js';
export type { GrindSkinOptions } from './beauty/grind-skin.js';
export { approximateThinFacePoints, localTranslationWarp, thinFace } from './beauty/thin-face.js';
export type { Point, ThinFacePoints } from './beauty/thin-face.js';

export {
  DEFAULT_FACE_DETECT_MODEL,
  FACE_DETECT_MODEL_ALIASES,
  FACE_DETECT_MODEL_INPUTS,
  FACE_DETECT_MODELS,
  detectFace,
  resolveFaceDetectModel,
} from './face/index.js';
export type { FaceDetectModel } from './face/index.js';
export {
  DEFAULT_MATTING_MODEL,
  MATTING_MODELS,
  UNSUPPORTED_MATTING_MODELS,
  extractHuman,
  isMattingModel,
} from './matting/index.js';
export type { MattingModel } from './matting/index.js';
export { modelRegistry, OnnxModelRegistry } from './matting/session.js';

export {
  AppError,
  ExternalApiError,
  FaceError,
  ImageDecodeError,
  ImageEncodeError,
  InferenceError,
  ModelLoadError,
  ModelNotFoundError,
  NotInitializedError,
  UnsupportedModelError,
  ValidationError,
  isAppError,
} from './errors.js';
export type { AppErrorOptions, ErrorCode } from './errors.js';
export {
  ConfigError,
  getConfig,
  getServerConfig,
  loadConfig,
  loadServerConfig,
  resetConfigCache,
  resolveModelPath,
  ROOT_DIR,
} from './config.js';
export type { AppConfig, DecodeIccMode, RunMode, ServerConfig } from './config.js';
export { getLogLevel, logger, setLogLevel } from './logger.js';
export type { LogLevel } from './logger.js';
export { DEFAULT_ID_PHOTO_PARAMS, createEmptyFaceInfo, createIdPhotoParams } from './types.js';
export type {
  ClothingParams,
  Context,
  ContextHandler,
  FaceInfo,
  FaceRectangle,
  IdPhotoParams,
  IdPhotoResult,
  PhotoSize,
  TypographyParams,
} from './types.js';

export { buildApp } from './server/app.js';
export type { BuildAppOptions } from './server/app.js';
