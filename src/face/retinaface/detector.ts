/**
 * RetinaFace（ResNet50）人脸检测。
 *
 * 对应上游 `hivision/creator/retinaface/inference.py`：
 * 图像按 RGB 读入后减去 Caffe 均值 (104, 117, 123)，不缩放直接送入模型；
 * 输出按先验框解码后，以置信度阈值 0.8 过滤，再做 NMS（阈值 0.2）。
 */
import * as ort from 'onnxruntime-node';
import { InferenceError } from '../../errors.js';
import { extractRgb, type RgbaImage } from '../../image/rgba.js';
import { decodeBoxes, decodeLandmarks, nonMaxSuppression } from './box-utils.js';
import { generatePriors, RETINAFACE_CONFIG } from './prior-box.js';

const CONFIDENCE_THRESHOLD = 0.8;
const TOP_K = 5000;
const NMS_THRESHOLD = 0.2;
const KEEP_TOP_K = 750;

export interface FaceDetection {
  /** `[x1, y1, x2, y2]`，原图像素坐标 */
  box: [number, number, number, number];
  score: number;
  /** 5 个关键点 `[x0, y0, x1, y1, ...]`：左眼、右眼、鼻尖、左嘴角、右嘴角 */
  landmarks: number[];
}

function isTensor(value: unknown): value is ort.Tensor {
  return value instanceof ort.Tensor;
}

/** 按输出张量的最后一维识别 loc(4) / conf(2) / landms(10) */
function pickOutputs(
  outputs: ort.InferenceSession.ReturnType,
  names: readonly string[],
): {
  loc: Float32Array;
  conf: Float32Array;
  landms: Float32Array;
} {
  let loc: Float32Array | null = null;
  let conf: Float32Array | null = null;
  let landms: Float32Array | null = null;

  for (const name of names) {
    const value: unknown = outputs[name];
    if (!isTensor(value)) {
      continue;
    }
    const data = value.data;
    if (!(data instanceof Float32Array)) {
      continue;
    }
    const lastDim = value.dims[value.dims.length - 1];
    if (lastDim === 4) {
      loc = data;
    } else if (lastDim === 2) {
      conf = data;
    } else if (lastDim === 10) {
      landms = data;
    }
  }

  if (loc === null || conf === null || landms === null) {
    throw new InferenceError(
      `RetinaFace 模型输出不符合预期（需要最后一维分别为 4 / 2 / 10 的三个输出），实际输出：${names.join(', ')}`,
    );
  }
  return { loc, conf, landms };
}

export async function detectFaces(
  image: RgbaImage,
  session: ort.InferenceSession,
): Promise<FaceDetection[]> {
  const { width, height } = image;
  const rgb = extractRgb(image);
  const planeSize = width * height;

  // float32，按模型期望的 BGR 顺序排列，并减去 Caffe 均值 (104, 117, 123)
  // 上游先对 RGB 原图做了一次 BGR2RGB 转换（得到 BGR），再减去均值，这里等价实现
  const input = new Float32Array(planeSize * 3);
  for (let i = 0; i < planeSize; i += 1) {
    input[i] = rgb[i * 3 + 2] - 104;
    input[planeSize + i] = rgb[i * 3 + 1] - 117;
    input[planeSize * 2 + i] = rgb[i * 3] - 123;
  }

  const inputName = session.inputNames[0];
  if (inputName === undefined) {
    throw new InferenceError('RetinaFace 模型缺少输入定义');
  }

  let outputs: ort.InferenceSession.ReturnType;
  try {
    outputs = await session.run({
      [inputName]: new ort.Tensor('float32', input, [1, 3, height, width]),
    });
  } catch (error) {
    throw new InferenceError('RetinaFace 推理失败', { cause: error });
  }

  const { loc, conf, landms } = pickOutputs(outputs, session.outputNames);
  const priorCount = loc.length / 4;
  const priors = generatePriors(RETINAFACE_CONFIG, height, width);
  if (
    priors.length / 4 !== priorCount ||
    conf.length / 2 !== priorCount ||
    landms.length / 10 !== priorCount
  ) {
    throw new InferenceError(
      `RetinaFace 输出与先验框数量不匹配：先验框 ${priors.length / 4}，loc ${priorCount}，conf ${conf.length / 2}，landms ${landms.length / 10}`,
    );
  }

  const boxes = decodeBoxes(loc, priors, RETINAFACE_CONFIG.variance);
  const landmarks = decodeLandmarks(landms, priors, RETINAFACE_CONFIG.variance);

  // 归一化坐标 → 原图像素坐标
  for (let i = 0; i < priorCount; i += 1) {
    const p = i * 4;
    boxes[p] *= width;
    boxes[p + 1] *= height;
    boxes[p + 2] *= width;
    boxes[p + 3] *= height;
  }
  for (let i = 0; i < priorCount; i += 1) {
    const q = i * 10;
    for (let k = 0; k < 10; k += 2) {
      landmarks[q + k] *= width;
      landmarks[q + k + 1] *= height;
    }
  }

  const scores = new Float64Array(priorCount);
  for (let i = 0; i < priorCount; i += 1) {
    scores[i] = conf[i * 2 + 1];
  }

  // 过滤低置信度，并按置信度从高到低排序
  const candidates: number[] = [];
  for (let i = 0; i < priorCount; i += 1) {
    if (scores[i] > CONFIDENCE_THRESHOLD) {
      candidates.push(i);
    }
  }
  candidates.sort((a, b) => scores[b] - scores[a] || a - b);
  const topCandidates = candidates.slice(0, TOP_K);

  const candidateBoxes = new Float64Array(topCandidates.length * 4);
  const candidateScores = new Float64Array(topCandidates.length);
  for (let n = 0; n < topCandidates.length; n += 1) {
    const source = topCandidates[n];
    candidateBoxes.set(boxes.subarray(source * 4, source * 4 + 4), n * 4);
    candidateScores[n] = scores[source];
  }

  const keep = nonMaxSuppression(candidateBoxes, candidateScores, NMS_THRESHOLD).slice(
    0,
    KEEP_TOP_K,
  );

  return keep.map((position) => {
    const source = topCandidates[position];
    return {
      box: [
        boxes[source * 4],
        boxes[source * 4 + 1],
        boxes[source * 4 + 2],
        boxes[source * 4 + 3],
      ] as [number, number, number, number],
      score: scores[source],
      landmarks: Array.from(landmarks.subarray(source * 10, source * 10 + 10)),
    };
  });
}
