import { beforeAll, describe, expect, it } from 'vitest';
import {
  generateLayoutArray,
  generateLayoutImage,
  judgeLayout,
  LAYOUT_HEIGHT,
  LAYOUT_WIDTH,
} from '../../src/core/layout-calculator.js';
import { initOpenCv } from '../../src/image/opencv.js';
import { createRgbaImage, getPixel } from '../../src/image/rgba.js';

describe('排版计算', () => {
  beforeAll(async () => {
    await initOpenCv();
  });

  it('一寸证件照（413×295）应选择不旋转排列，5 列 2 行', () => {
    const decision = judgeLayout(295, 413, 30, 30, LAYOUT_WIDTH - 140, LAYOUT_HEIGHT - 100);
    expect(decision.mode).toEqual([5, 2, 1]);
    expect(decision.centerBlockWidth).toBe(1595);
    expect(decision.centerBlockHeight).toBe(856);
  });

  it('小尺寸照片应选择旋转排列以放下更多张', () => {
    // 200×150：不旋转可放 3 行 7 列 = 21 张，旋转后 3 行 8 列 = 24 张
    const decision = judgeLayout(200, 150, 30, 30, LAYOUT_WIDTH - 140, LAYOUT_HEIGHT - 100);
    expect(decision.mode).toEqual([8, 3, 2]);
  });

  it('生成的位置数组应与画布尺寸匹配', () => {
    const layout = generateLayoutArray(413, 295);
    expect(layout.rotate).toBe(false);
    expect(layout.arr).toHaveLength(10);
    expect(layout.arr[0]).toEqual([100, 174]);
    expect(layout.arr[layout.arr.length - 1]).toEqual([1400, 617]);

    for (const [x, y] of layout.arr) {
      expect(x).toBeGreaterThanOrEqual(0);
      expect(y).toBeGreaterThanOrEqual(0);
      expect(x + 295).toBeLessThanOrEqual(LAYOUT_WIDTH);
      expect(y + 413).toBeLessThanOrEqual(LAYOUT_HEIGHT);
    }
  });

  it('排版照应为白底，并在计算出的位置贴上照片', () => {
    const photo = createRgbaImage(295, 413, [10, 20, 30, 255]);
    const layout = generateLayoutArray(413, 295);
    const result = generateLayoutImage(photo, layout.arr, layout.rotate, {
      width: 295,
      height: 413,
    });

    expect(result.width).toBe(LAYOUT_WIDTH);
    expect(result.height).toBe(LAYOUT_HEIGHT);
    // 第一张照片左上角
    expect(getPixel(result, 100, 174)).toEqual([10, 20, 30, 255]);
    // 最后一张照片右下角内侧
    expect(getPixel(result, 1400 + 294, 617 + 412)).toEqual([10, 20, 30, 255]);
    // 照片之外保持白色
    expect(getPixel(result, 10, 10)).toEqual([255, 255, 255, 255]);
    expect(getPixel(result, 100 + 295, 174)).toEqual([255, 255, 255, 255]);
  });

  it('旋转排列时应把照片顺时针旋转 90°', () => {
    const photo = createRgbaImage(40, 80, [0, 0, 0, 255]);
    // 左上角标记为红色
    for (let y = 0; y < 10; y += 1) {
      for (let x = 0; x < 10; x += 1) {
        const offset = (y * photo.width + x) * 4;
        photo.data[offset] = 255;
      }
    }

    const result = generateLayoutImage(photo, [[0, 0]], true, { width: 40, height: 80 });
    // 转置 + 垂直翻转等价于逆时针旋转 90°：80×40
    expect(result.width).toBe(LAYOUT_WIDTH);
    // 原左上角应位于左下角
    expect(getPixel(result, 0, 39)).toEqual([255, 0, 0, 255]);
    expect(getPixel(result, 79, 0)).toEqual([0, 0, 0, 255]);
  });

  it('开启裁剪线后应在照片边缘绘制灰色线条', () => {
    const photo = createRgbaImage(295, 413, [10, 20, 30, 255]);
    const result = generateLayoutImage(photo, [[100, 174]], false, {
      width: 295,
      height: 413,
      cropLine: true,
    });
    // 照片左侧裁剪线
    expect(getPixel(result, 100, 600)).toEqual([200, 200, 200, 255]);
    // 照片内部不受影响
    expect(getPixel(result, 150, 400)).toEqual([10, 20, 30, 255]);
  });
});
