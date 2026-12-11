import { beforeAll, describe, expect, it } from 'vitest';
import {
  detectDistance,
  getBoxDistances,
  resizeImageEsp,
  roundHalfToEven,
} from '../../src/core/creator-utils.js';
import {
  idphotosCut,
  moveToBottom,
  resizeImageByMin,
  standardPhotoResize,
} from '../../src/core/photo-adjuster.js';
import { initOpenCv } from '../../src/image/opencv.js';
import { createRgbaImage, getPixel, type RgbaImage } from '../../src/image/rgba.js';

/** 创建一张只有中间矩形不透明的图像 */
function createImageWithOpaqueRect(
  width: number,
  height: number,
  rect: { x: number; y: number; width: number; height: number },
): RgbaImage {
  const image = createRgbaImage(width, height);
  for (let y = rect.y; y < rect.y + rect.height; y += 1) {
    for (let x = rect.x; x < rect.x + rect.width; x += 1) {
      const offset = (y * width + x) * 4;
      image.data[offset] = 200;
      image.data[offset + 1] = 100;
      image.data[offset + 2] = 50;
      image.data[offset + 3] = 255;
    }
  }
  return image;
}

describe('通用图像工具', () => {
  beforeAll(async () => {
    await initOpenCv();
  });

  it('resizeImageEsp 应按最大边长等比缩放', () => {
    const large = createRgbaImage(3000, 2000);
    const resized = resizeImageEsp(large, 2000);
    expect(resized.width).toBe(2000);
    expect(resized.height).toBe(1333);

    const tall = createRgbaImage(1500, 4000);
    const resizedTall = resizeImageEsp(tall, 2000);
    expect(resizedTall.height).toBe(2000);
    expect(resizedTall.width).toBe(750);
  });

  it('resizeImageEsp 对不超过限制的图像应原样返回', () => {
    const small = createRgbaImage(800, 600);
    expect(resizeImageEsp(small, 2000)).toBe(small);
  });

  it('getBoxDistances 应返回不透明区域到四边的距离', () => {
    const image = createImageWithOpaqueRect(100, 120, { x: 20, y: 30, width: 40, height: 50 });
    expect(getBoxDistances(image)).toEqual({ yTop: 30, yBottom: 40, xLeft: 20, xRight: 40 });
  });

  it('getBoxDistances 对全透明图像应抛出明确错误', () => {
    const image = createRgbaImage(50, 50);
    expect(() => getBoxDistances(image)).toThrowError(/没有不透明区域/);
  });

  it('detectDistance 应按比例判断头顶距离', () => {
    expect(detectDistance(10, 100, 0.12, 0.1)).toEqual({ status: 0, moveValue: 0 });
    // 距离过大：人像需上移
    expect(detectDistance(20, 100, 0.12, 0.1)).toEqual({ status: 1, moveValue: 8 });
    // 距离过小：人像需下移
    expect(detectDistance(5, 100, 0.12, 0.1)).toEqual({ status: -1, moveValue: 5 });
  });

  it('roundHalfToEven 应与 Python round() 一致', () => {
    expect(roundHalfToEven(2.5)).toBe(2);
    expect(roundHalfToEven(3.5)).toBe(4);
    expect(roundHalfToEven(2.4)).toBe(2);
    expect(roundHalfToEven(2.6)).toBe(3);
  });
});

describe('裁剪与尺寸调整', () => {
  beforeAll(async () => {
    await initOpenCv();
  });

  it('idphotosCut 超出图像的部分应补「白色 + 透明」', () => {
    const image = createRgbaImage(10, 10, [1, 2, 3, 255]);
    const cut = idphotosCut(-2, -3, 8, 7, image);

    expect(cut.width).toBe(10);
    expect(cut.height).toBe(10);
    // 左上角补齐区域：白色透明
    expect(getPixel(cut, 0, 0)).toEqual([255, 255, 255, 0]);
    // 来自原图的区域
    expect(getPixel(cut, 2, 3)).toEqual([1, 2, 3, 255]);
    expect(getPixel(cut, 9, 9)).toEqual([1, 2, 3, 255]);
  });

  it('idphotosCut 完全超出图像时应返回全透明画布', () => {
    const image = createRgbaImage(10, 10, [1, 2, 3, 255]);
    const cut = idphotosCut(20, 20, 30, 30, image);
    expect(getPixel(cut, 0, 0)).toEqual([255, 255, 255, 0]);
    expect(getPixel(cut, 9, 9)).toEqual([255, 255, 255, 0]);
  });

  it('moveToBottom 应把人像下拉到底部', () => {
    // 人像位于 y: 10~19，底部空隙 10 像素
    const image = createImageWithOpaqueRect(20, 30, { x: 0, y: 10, width: 20, height: 10 });
    const moved = moveToBottom(image);

    expect(moved.yHigh).toBe(10);
    expect(moved.image.height).toBe(30);
    // 顶部 10 行变为透明
    expect(getPixel(moved.image, 5, 5)[3]).toBe(0);
    // 人像下移到 y: 20~29
    expect(getPixel(moved.image, 5, 20)[3]).toBe(255);
    expect(getPixel(moved.image, 5, 29)[3]).toBe(255);
  });

  it('standardPhotoResize 应缩放到标准尺寸', () => {
    const image = createRgbaImage(590, 826, [9, 9, 9, 255]);
    const standard = standardPhotoResize(image, [413, 295]);
    expect(standard.width).toBe(295);
    expect(standard.height).toBe(413);
  });

  it('resizeImageByMin 应把最短边放大到至少 esp', () => {
    const image = createRgbaImage(295, 413);
    const { image: resized, ratio } = resizeImageByMin(image, 600);
    expect(resized.width).toBe(600);
    expect(resized.height).toBe(Math.floor((413 * 600) / 295));
    expect(ratio).toBeCloseTo(resized.height / 413, 10);

    const large = createRgbaImage(800, 1000);
    const untouched = resizeImageByMin(large, 600);
    expect(untouched.image).toBe(large);
    expect(untouched.ratio).toBe(1);
  });
});
