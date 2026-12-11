import { describe, expect, it } from 'vitest';
import {
  decodeBoxes,
  decodeLandmarks,
  nonMaxSuppression,
} from '../../src/face/retinaface/box-utils.js';
import { generatePriors, RETINAFACE_CONFIG } from '../../src/face/retinaface/prior-box.js';

describe('RetinaFace 先验框', () => {
  it('64×64 图像应生成 168 个先验框，且首个先验框符合公式', () => {
    const priors = generatePriors(RETINAFACE_CONFIG, 64, 64);
    // 特征图 8×8、4×4、2×2，每点 2 个先验框
    expect(priors.length / 4).toBe(8 * 8 * 2 + 4 * 4 * 2 + 2 * 2 * 2);

    expect(priors[0]).toBeCloseTo(0.0625, 12);
    expect(priors[1]).toBeCloseTo(0.0625, 12);
    expect(priors[2]).toBeCloseTo(0.25, 12);
    expect(priors[3]).toBeCloseTo(0.25, 12);
    // 第二个先验框（min_size = 32）
    expect(priors[4]).toBeCloseTo(0.0625, 12);
    expect(priors[6]).toBeCloseTo(0.5, 12);
  });

  it('先验框数量应与特征图尺寸一致（非整除时向上取整）', () => {
    const height = 1146;
    const width = 764;
    const priors = generatePriors(RETINAFACE_CONFIG, height, width);
    const expected =
      Math.ceil(height / 8) * Math.ceil(width / 8) * 2 +
      Math.ceil(height / 16) * Math.ceil(width / 16) * 2 +
      Math.ceil(height / 32) * Math.ceil(width / 32) * 2;
    expect(priors.length / 4).toBe(expected);
  });
});

describe('RetinaFace 解码', () => {
  const priors = new Float64Array([
    0.5,
    0.5,
    0.2,
    0.4, // 先验框 0
    0.25,
    0.75,
    0.1,
    0.1, // 先验框 1
  ]);
  const variance: readonly [number, number] = [0.1, 0.2];

  it('回归值为 0 时边界框应等于先验框', () => {
    const boxes = decodeBoxes(new Float32Array(8), priors, variance);
    expect(boxes[0]).toBeCloseTo(0.4, 12);
    expect(boxes[1]).toBeCloseTo(0.3, 12);
    expect(boxes[2]).toBeCloseTo(0.6, 12);
    expect(boxes[3]).toBeCloseTo(0.7, 12);
    expect(boxes[4]).toBeCloseTo(0.2, 12);
    expect(boxes[5]).toBeCloseTo(0.7, 12);
  });

  it('应按方差解码中心点偏移与尺寸缩放', () => {
    const loc = new Float32Array([
      1,
      2,
      0,
      0, // 先验框 0：中心偏移 (1*0.1*0.2, 2*0.1*0.4)
      0,
      0,
      Math.log(2) / 0.2,
      Math.log(3) / 0.2, // 先验框 1：尺寸 ×2、×3
    ]);
    const boxes = decodeBoxes(loc, priors, variance);
    const centerX = 0.5 + 1 * 0.1 * 0.2;
    const centerY = 0.5 + 2 * 0.1 * 0.4;
    expect(boxes[0]).toBeCloseTo(centerX - 0.1, 6);
    expect(boxes[1]).toBeCloseTo(centerY - 0.2, 6);
    expect(boxes[2]).toBeCloseTo(centerX + 0.1, 6);
    expect(boxes[3]).toBeCloseTo(centerY + 0.2, 6);

    expect(boxes[4]).toBeCloseTo(0.25 - 0.1, 6);
    expect(boxes[5]).toBeCloseTo(0.75 - 0.15, 6);
    expect(boxes[6]).toBeCloseTo(0.25 + 0.1, 6);
    expect(boxes[7]).toBeCloseTo(0.75 + 0.15, 6);
  });

  it('回归值为 0 时关键点应全部落在先验框中心', () => {
    const landmarks = decodeLandmarks(new Float32Array(20), priors, variance);
    expect(Array.from(landmarks.subarray(0, 10))).toEqual(new Array(10).fill(0.5));
    expect(Array.from(landmarks.subarray(10, 20))).toEqual(
      new Array(10).fill(0.5).map((_value, i) => (i % 2 === 0 ? 0.25 : 0.75)),
    );
  });
});

describe('非极大值抑制', () => {
  it('重叠的候选框只保留置信度最高的', () => {
    const boxes = new Float64Array([
      0,
      0,
      100,
      100, // A
      10,
      10,
      110,
      110, // B，与 A 高度重叠
      500,
      500,
      600,
      600, // C，远离其他框
    ]);
    const scores = new Float64Array([0.9, 0.95, 0.8]);
    expect(nonMaxSuppression(boxes, scores, 0.2)).toEqual([1, 2]);
  });

  it('不重叠的候选框应全部保留，并按置信度降序', () => {
    const boxes = new Float64Array([0, 0, 10, 10, 100, 100, 110, 110, 200, 200, 210, 210]);
    const scores = new Float64Array([0.5, 0.9, 0.7]);
    expect(nonMaxSuppression(boxes, scores, 0.2)).toEqual([1, 2, 0]);
  });

  it('没有候选框时返回空数组', () => {
    expect(nonMaxSuppression(new Float64Array(0), new Float64Array(0), 0.2)).toEqual([]);
  });
});
