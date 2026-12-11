/**
 * 统一错误体系。
 *
 * 所有业务异常都继承自 {@link AppError}，携带稳定的 `code` 与建议的 HTTP 状态码，
 * 便于 API 层与 CLI 层做一致的结构化处理，避免出现静默失败或裸 500。
 */

export type ErrorCode =
  | 'VALIDATION_ERROR'
  | 'FACE_ERROR'
  | 'UNSUPPORTED_MODEL'
  | 'MODEL_NOT_FOUND'
  | 'MODEL_LOAD_FAILED'
  | 'INFERENCE_FAILED'
  | 'IMAGE_DECODE_ERROR'
  | 'IMAGE_ENCODE_ERROR'
  | 'EXTERNAL_API_ERROR'
  | 'NOT_INITIALIZED'
  | 'INTERNAL_ERROR';

export interface AppErrorOptions {
  /** 建议的 HTTP 状态码，默认 500 */
  statusCode?: number;
  /** 附加的结构化上下文，会随错误响应返回 */
  details?: Record<string, unknown>;
  /** 原始异常 */
  cause?: unknown;
}

export class AppError extends Error {
  readonly code: ErrorCode;
  readonly statusCode: number;
  readonly details: Record<string, unknown> | undefined;

  constructor(code: ErrorCode, message: string, options: AppErrorOptions = {}) {
    super(message, options.cause === undefined ? undefined : { cause: options.cause });
    this.name = new.target.name;
    this.code = code;
    this.statusCode = options.statusCode ?? 500;
    this.details = options.details;
  }
}

/** 请求参数非法（HTTP 400） */
export class ValidationError extends AppError {
  constructor(message: string, details?: Record<string, unknown>) {
    super('VALIDATION_ERROR', message, { statusCode: 400, details });
  }
}

/**
 * 人脸数量不等于 1。
 *
 * 与上游 Python 版保持一致：API 层会返回 HTTP 200 + `{ status: false }`，
 * 由调用方根据 `status` 判断，而不是当作协议错误。
 */
export class FaceError extends AppError {
  readonly faceNum: number;

  constructor(message: string, faceNum: number) {
    super('FACE_ERROR', message, { statusCode: 422, details: { faceNum } });
    this.faceNum = faceNum;
  }
}

/** 指定了当前实现不支持的模型（HTTP 400） */
export class UnsupportedModelError extends AppError {
  constructor(message: string, details?: Record<string, unknown>) {
    super('UNSUPPORTED_MODEL', message, { statusCode: 400, details });
  }
}

/** 模型权重文件不存在（HTTP 500，属于部署配置问题） */
export class ModelNotFoundError extends AppError {
  constructor(message: string, details?: Record<string, unknown>) {
    super('MODEL_NOT_FOUND', message, { statusCode: 500, details });
  }
}

/** 模型加载失败（HTTP 500） */
export class ModelLoadError extends AppError {
  constructor(message: string, options: AppErrorOptions = {}) {
    super('MODEL_LOAD_FAILED', message, { ...options, statusCode: 500 });
  }
}

/** 推理过程失败（HTTP 500） */
export class InferenceError extends AppError {
  constructor(message: string, options: AppErrorOptions = {}) {
    super('INFERENCE_FAILED', message, { ...options, statusCode: 500 });
  }
}

/** 输入图像无法解码（HTTP 400） */
export class ImageDecodeError extends AppError {
  constructor(message: string, options: AppErrorOptions = {}) {
    super('IMAGE_DECODE_ERROR', message, { ...options, statusCode: 400 });
  }
}

/** 输出图像编码失败（HTTP 500） */
export class ImageEncodeError extends AppError {
  constructor(message: string, options: AppErrorOptions = {}) {
    super('IMAGE_ENCODE_ERROR', message, { ...options, statusCode: 500 });
  }
}

/** 调用外部服务（Face++）失败（HTTP 502） */
export class ExternalApiError extends AppError {
  readonly upstreamStatus: number | undefined;

  constructor(message: string, upstreamStatus?: number, options: AppErrorOptions = {}) {
    super('EXTERNAL_API_ERROR', message, { ...options, statusCode: 502 });
    this.upstreamStatus = upstreamStatus;
  }
}

/** 依赖（如 OpenCV.js）尚未初始化 */
export class NotInitializedError extends AppError {
  constructor(message: string) {
    super('NOT_INITIALIZED', message, { statusCode: 500 });
  }
}

export function isAppError(value: unknown): value is AppError {
  return value instanceof AppError;
}
