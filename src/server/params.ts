/**
 * 请求参数校验。
 *
 * 表单与查询参数都是字符串，这里用 zod 做类型转换与边界校验：
 * - 空字符串视为「未传」，使用默认值；
 * - 数值非法、越界、布尔值无法识别时，返回结构化的 400 错误。
 */
import { z } from 'zod';
import { FACE_DETECT_MODEL_INPUTS, DEFAULT_FACE_DETECT_MODEL } from '../face/index.js';
import { MATTING_MODELS } from '../matting/index.js';
import { ValidationError } from '../errors.js';

const TRUE_VALUES = new Set(['true', '1', 'yes', 'on', 't', 'y']);
const FALSE_VALUES = new Set(['false', '0', 'no', 'off', 'f', 'n']);

function isEmpty(value: unknown): boolean {
  return (
    value === undefined || value === null || (typeof value === 'string' && value.trim() === '')
  );
}

/** 数值字段：字符串转数字，空值转为 undefined */
function numberFromForm(schema: z.ZodNumber) {
  return z.preprocess((value: unknown) => {
    if (isEmpty(value)) {
      return undefined;
    }
    if (typeof value === 'string') {
      return Number(value.trim());
    }
    return value;
  }, schema);
}

/** 布尔字段：兼容 true/false、1/0、yes/no、on/off */
const boolFromForm = z.preprocess(
  (value: unknown) => {
    if (isEmpty(value)) {
      return undefined;
    }
    if (typeof value === 'string') {
      const lowered = value.trim().toLowerCase();
      if (TRUE_VALUES.has(lowered)) {
        return true;
      }
      if (FALSE_VALUES.has(lowered)) {
        return false;
      }
    }
    return value;
  },
  z.boolean({ error: '必须是布尔值（true/false、1/0、yes/no、on/off）' }),
);

function intField(label: string, min: number, max: number) {
  return numberFromForm(
    z
      .number({ error: `${label} 必须是数字` })
      .int(`${label} 必须是整数`)
      .min(min, `${label} 不能小于 ${min}`)
      .max(max, `${label} 不能大于 ${max}`),
  );
}

function floatField(label: string, min: number, max: number) {
  return numberFromForm(
    z
      .number({ error: `${label} 必须是数字` })
      .min(min, `${label} 不能小于 ${min}`)
      .max(max, `${label} 不能大于 ${max}`),
  );
}

const mattingModelField = z.enum(MATTING_MODELS, {
  error: `抠图模型必须是 ${MATTING_MODELS.join(' / ')} 之一`,
});

const faceDetectModelField = z.enum(FACE_DETECT_MODEL_INPUTS as [string, ...string[]], {
  error: `人脸检测模型必须是 ${FACE_DETECT_MODEL_INPUTS.join(' / ')} 之一`,
});

const dpiField = intField('dpi', 1, 2400).default(300);

const layoutRatioFields = {
  head_measure_ratio: floatField('head_measure_ratio', 0.01, 1).default(0.2),
  head_height_ratio: floatField('head_height_ratio', 0.01, 1).default(0.45),
  top_distance_max: floatField('top_distance_max', 0, 1).default(0.12),
  top_distance_min: floatField('top_distance_min', 0, 1).default(0.1),
};

const sizeFields = {
  height: intField('height', 1, 10000).default(413),
  width: intField('width', 1, 10000).default(295),
};

export const idphotoSchema = z.object({
  ...sizeFields,
  ...layoutRatioFields,
  human_matting_model: mattingModelField.default('modnet_photographic_portrait_matting'),
  face_detect_model: faceDetectModelField.default(DEFAULT_FACE_DETECT_MODEL),
  hd: boolFromForm.default(true),
  dpi: dpiField,
  face_alignment: boolFromForm.default(false),
  whitening_strength: intField('whitening_strength', 0, 30).default(0),
  grind_strength: intField('grind_strength', 0, 10).default(0),
  thin_strength: intField('thin_strength', 0, 10).default(0),
  brightness_strength: floatField('brightness_strength', -100, 100).default(0),
  contrast_strength: floatField('contrast_strength', -100, 100).default(0),
  sharpen_strength: floatField('sharpen_strength', 0, 10).default(0),
  saturation_strength: floatField('saturation_strength', -100, 100).default(0),
});

export const idphotoCropSchema = z.object({
  ...sizeFields,
  ...layoutRatioFields,
  face_detect_model: faceDetectModelField.default(DEFAULT_FACE_DETECT_MODEL),
  hd: boolFromForm.default(true),
  dpi: dpiField,
});

export const humanMattingSchema = z.object({
  human_matting_model: mattingModelField.default('hivision_modnet'),
  dpi: dpiField,
});

export const addBackgroundSchema = z.object({
  color: z
    .string()
    .regex(/^#?([0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/, 'color 必须是 3 位或 6 位十六进制颜色，如 638cce')
    .default('000000'),
  render: intField('render', 0, 2).default(0),
  kb: intField('kb', 1, 102400).optional(),
  dpi: dpiField,
});

export const layoutSchema = z.object({
  ...sizeFields,
  kb: intField('kb', 1, 102400).optional(),
  dpi: dpiField,
});

export const watermarkSchema = z.object({
  text: z.string().min(1, 'text 不能为空').max(200, 'text 长度不能超过 200').default('Hello'),
  size: intField('size', 1, 2000).default(20),
  opacity: floatField('opacity', 0, 1).default(0.5),
  angle: floatField('angle', -360, 360).default(30),
  color: z
    .string()
    .regex(
      /^#?([0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/,
      'color 必须是 3 位或 6 位十六进制颜色，如 #000000',
    )
    .default('#000000'),
  space: intField('space', 0, 5000).default(25),
  kb: intField('kb', 1, 102400).optional(),
  dpi: dpiField,
});

export const setKbSchema = z.object({
  kb: intField('kb', 1, 102400).default(50),
  dpi: dpiField,
});

export type IdPhotoParamsInput = z.infer<typeof idphotoSchema>;
export type IdPhotoCropParamsInput = z.infer<typeof idphotoCropSchema>;
export type HumanMattingParamsInput = z.infer<typeof humanMattingSchema>;
export type AddBackgroundParamsInput = z.infer<typeof addBackgroundSchema>;
export type LayoutParamsInput = z.infer<typeof layoutSchema>;
export type WatermarkParamsInput = z.infer<typeof watermarkSchema>;
export type SetKbParamsInput = z.infer<typeof setKbSchema>;

/** 校验参数，失败时抛出带明细的 400 错误 */
export function parseParams<T>(schema: z.ZodType<T>, raw: Record<string, unknown>): T {
  const result = schema.safeParse(raw);
  if (!result.success) {
    throw new ValidationError('请求参数校验失败', {
      issues: result.error.issues.map((issue) => ({
        field: issue.path.join('.'),
        message: issue.message,
        code: issue.code,
      })),
    });
  }
  return result.data;
}
