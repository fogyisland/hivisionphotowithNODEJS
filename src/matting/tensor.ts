/**
 * 模型输入输出的张量转换工具。
 */
import * as ort from 'onnxruntime-node';
import { InferenceError } from '../errors.js';

/** 把 0~255 的像素值映射为模型输入值 */
export type Normalizer = (value: number, channel: number) => number;

/** HWC 布局的 8 位 RGB 数据 → NCHW 布局的 float32 张量数据 */
export function toNchwFloat32(
  rgb: Uint8Array,
  width: number,
  height: number,
  normalize: Normalizer,
): Float32Array {
  const planeSize = width * height;
  if (rgb.length !== planeSize * 3) {
    throw new InferenceError(`RGB 数据长度不匹配：期望 ${planeSize * 3}，实际 ${rgb.length}`);
  }
  const tensor = new Float32Array(planeSize * 3);
  for (let i = 0; i < planeSize; i += 1) {
    tensor[i] = normalize(rgb[i * 3], 0);
    tensor[planeSize + i] = normalize(rgb[i * 3 + 1], 1);
    tensor[planeSize * 2 + i] = normalize(rgb[i * 3 + 2], 2);
  }
  return tensor;
}

/**
 * 将模型输出的 [0, 1] 浮点遮罩转换为 8 位遮罩。
 *
 * 与上游 `(matte * 255).astype("uint8")` 一致：先乘 255 再截断（不四舍五入）。
 */
export function matteToUint8(data: Float32Array): Uint8Array {
  const matte = new Uint8Array(data.length);
  for (let i = 0; i < data.length; i += 1) {
    const value = Math.trunc(Math.fround(data[i] * 255));
    matte[i] = value < 0 ? 0 : value > 255 ? 255 : value;
  }
  return matte;
}

/** 最小-最大归一化到 [0, 1]（对应上游 RMBG 的后处理） */
export function minMaxNormalize(data: Float32Array): Float32Array {
  let min = Number.POSITIVE_INFINITY;
  let max = Number.NEGATIVE_INFINITY;
  for (let i = 0; i < data.length; i += 1) {
    const value = data[i];
    if (value < min) min = value;
    if (value > max) max = value;
  }
  const range = max - min;
  const output = new Float32Array(data.length);
  if (range === 0) {
    return output;
  }
  for (let i = 0; i < data.length; i += 1) {
    output[i] = (data[i] - min) / range;
  }
  return output;
}

export function sigmoid(value: number): number {
  return 1 / (1 + Math.exp(-value));
}

export interface MatteOutput {
  data: Float32Array;
  width: number;
  height: number;
}

/**
 * 执行单输入模型推理，并把输出解释为二维遮罩。
 *
 * @param outputIndex 取第几个输出（按模型输出顺序），BiRefNet 需要取最后一个
 */
export async function runMatteModel(
  session: ort.InferenceSession,
  input: Float32Array,
  dims: readonly number[],
  outputIndex = 0,
): Promise<MatteOutput> {
  const inputName = session.inputNames[0];
  const outputName = session.outputNames[outputIndex];
  if (inputName === undefined || outputName === undefined) {
    throw new InferenceError('模型缺少输入或输出定义');
  }

  let outputs: ort.InferenceSession.ReturnType;
  try {
    outputs = await session.run({ [inputName]: new ort.Tensor('float32', input, [...dims]) });
  } catch (error) {
    throw new InferenceError('模型推理失败', { cause: error });
  }

  const tensor = outputs[outputName];
  if (!(tensor instanceof ort.Tensor)) {
    throw new InferenceError('模型输出不是张量');
  }
  const { data, dims: shape } = tensor;
  if (!(data instanceof Float32Array)) {
    throw new InferenceError(`模型输出类型异常：${tensor.type}，期望 float32`);
  }
  const height = shape[shape.length - 2];
  const width = shape[shape.length - 1];
  if (typeof height !== 'number' || typeof width !== 'number' || data.length !== width * height) {
    throw new InferenceError(`模型输出形状异常：${JSON.stringify(shape)}`);
  }
  return { data, width, height };
}
