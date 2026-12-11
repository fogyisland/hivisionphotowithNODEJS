import { beforeAll, describe, expect, it } from 'vitest';
import {
  approximateThinFacePoints,
  localTranslationWarp,
  thinFace,
} from '../../src/beauty/thin-face.js';
import { ValidationError } from '../../src/errors.js';
import { initOpenCv } from '../../src/image/opencv.js';
import { createRgbaImage, getPixel, type RgbaImage } from '../../src/image/rgba.js';
import type { FaceRectangle } from '../../src/types.js';

const RECT: FaceRectangle = { x: 100, y: 100, width: 200, height: 260 };
/** 双眼水平、鼻尖、两个嘴角 */
const LANDMARKS = [150, 180, 250, 180, 200, 220, 170, 270, 230, 270];

function createGradientImage(width: number, height: number): RgbaImage {
  const image = createRgbaImage(width, height, [0, 0, 0, 255]);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const offset = (y * width + x) * 4;
      image.data[offset] = x % 256;
      image.data[offset + 1] = y % 256;
      image.data[offset + 2] = (x + y) % 256;
    }
  }
  return image;
}

function changedPixels(a: RgbaImage, b: RgbaImage): number {
  let changed = 0;
  for (let offset = 0; offset < a.data.length; offset += 4) {
    if (
      a.data[offset] !== b.data[offset] ||
      a.data[offset + 1] !== b.data[offset + 1] ||
      a.data[offset + 2] !== b.data[offset + 2]
    ) {
      changed += 1;
    }
  }
  return changed;
}

describe('瘦脸关键点近似', () => {
  it('应生成左右对称、位于嘴部两侧的脸颊点', () => {
    const points = approximateThinFacePoints(RECT, LANDMARKS);

    expect(points.mouthCenter).toEqual({ x: 200, y: 270 });
    expect(points.leftCheek.x).toBeLessThan(points.mouthCenter.x);
    expect(points.rightCheek.x).toBeGreaterThan(points.mouthCenter.x);
    // 双眼水平时左右对称
    expect(points.leftCheek.y).toBeCloseTo(points.rightCheek.y, 6);
    expect(points.leftCheek.x + points.rightCheek.x).toBeCloseTo(RECT.x * 2 + RECT.width, 6);
    // 下颌点在脸颊点下方
    expect(points.leftDown.y).toBeGreaterThan(points.leftCheek.y);
    expect(points.rightDown.y).toBeGreaterThan(points.rightCheek.y);
  });

  it('人脸歪斜时关键点应随之旋转', () => {
    const tilted = [150, 190, 250, 170, 200, 220, 170, 275, 230, 265];
    const points = approximateThinFacePoints(RECT, tilted);
    // 右眼更高 → 右脸颊点也应更高
    expect(points.rightCheek.y).toBeLessThan(points.leftCheek.y);
  });

  it('关键点不足应抛出校验错误', () => {
    expect(() => approximateThinFacePoints(RECT, [1, 2, 3])).toThrow(ValidationError);
  });
});

describe('局部平移变形', () => {
  beforeAll(async () => {
    await initOpenCv();
  });

  it('半径或强度为 0 时原样返回', () => {
    const image = createGradientImage(40, 40);
    expect(localTranslationWarp(image, 20, 20, 30, 30, 0, 100)).toBe(image);
    expect(localTranslationWarp(image, 20, 20, 30, 30, 10, 0)).toBe(image);
  });

  it('只改变圆内的像素', () => {
    const image = createGradientImage(80, 80);
    const startX = 30;
    const startY = 40;
    const radius = 12;
    const result = localTranslationWarp(image, startX, startY, 60, 50, radius, 100);

    expect(result.width).toBe(80);
    expect(result.height).toBe(80);

    let inside = 0;
    let outside = 0;
    for (let y = 0; y < 80; y += 1) {
      for (let x = 0; x < 80; x += 1) {
        const distance = Math.hypot(x - startX, y - startY);
        const changed = getPixel(result, x, y).some(
          (value, index) => value !== getPixel(image, x, y)[index],
        );
        if (changed) {
          if (distance <= radius + 1.5) inside += 1;
          else outside += 1;
        }
      }
    }
    expect(inside).toBeGreaterThan(0);
    expect(outside).toBe(0);
  });

  it('结果确定', () => {
    const image = createGradientImage(60, 60);
    const first = localTranslationWarp(image, 20, 30, 40, 35, 10, 80);
    const second = localTranslationWarp(image, 20, 30, 40, 35, 10, 80);
    expect(Array.from(first.data)).toEqual(Array.from(second.data));
  });
});

describe('瘦脸', () => {
  beforeAll(async () => {
    await initOpenCv();
  });

  it('强度 <= 0 时原样返回', () => {
    const image = createGradientImage(40, 40);
    const points = approximateThinFacePoints(RECT, LANDMARKS);
    expect(thinFace(image, points, 0)).toBe(image);
    expect(thinFace(image, points, -2)).toBe(image);
  });

  it('应改变脸颊区域，远处像素保持不变', () => {
    const image = createGradientImage(300, 360);
    const points = approximateThinFacePoints(RECT, LANDMARKS);
    const result = thinFace(image, points, 8);

    expect(result.width).toBe(300);
    expect(result.height).toBe(360);
    expect(changedPixels(image, result)).toBeGreaterThan(0);

    // 远离人脸的角落不受影响
    expect(getPixel(result, 2, 2)).toEqual(getPixel(image, 2, 2));
    expect(getPixel(result, 297, 357)).toEqual(getPixel(image, 297, 357));

    // 脸颊点附近发生变化
    const cheek = getPixel(image, Math.round(points.leftCheek.x), Math.round(points.leftCheek.y));
    const cheekAfter = getPixel(
      result,
      Math.round(points.leftCheek.x),
      Math.round(points.leftCheek.y),
    );
    expect(cheekAfter).not.toEqual(cheek);
  });
});
