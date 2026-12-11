import { beforeAll, describe, expect, it } from 'vitest';
import { grindSkin } from '../../src/beauty/grind-skin.js';
import { ValidationError } from '../../src/errors.js';
import { initOpenCv } from '../../src/image/opencv.js';
import { createRgbaImage, getPixel, type RgbaImage } from '../../src/image/rgba.js';

/** 生成一张带高频噪点的肤色图，用来观察磨皮前后的粗糙度 */
function createNoisyImage(width: number, height: number): RgbaImage {
  const image = createRgbaImage(width, height, [200, 170, 150, 128]);
  // 固定种子的伪随机噪点，保证测试可重复
  let seed = 12345;
  const next = (): number => {
    seed = (seed * 1103515245 + 12345) % 2147483648;
    return seed / 2147483648;
  };
  for (let offset = 0; offset < image.data.length; offset += 4) {
    const noise = Math.round((next() - 0.5) * 40);
    image.data[offset] = Math.min(255, Math.max(0, image.data[offset] + noise));
    image.data[offset + 1] = Math.min(255, Math.max(0, image.data[offset + 1] + noise));
    image.data[offset + 2] = Math.min(255, Math.max(0, image.data[offset + 2] + noise));
  }
  return image;
}

/** 相邻像素平均绝对差，越大表示纹理越粗糙 */
function roughness(image: RgbaImage): number {
  let sum = 0;
  let count = 0;
  for (let y = 0; y < image.height; y += 1) {
    for (let x = 1; x < image.width; x += 1) {
      const offset = (y * image.width + x) * 4;
      sum += Math.abs(image.data[offset] - image.data[offset - 4]);
      count += 1;
    }
  }
  return sum / count;
}

describe('磨皮', () => {
  beforeAll(async () => {
    await initOpenCv();
  });

  it('强度 <= 0 时原样返回', () => {
    const image = createNoisyImage(32, 32);
    expect(grindSkin(image, 0)).toBe(image);
    expect(grindSkin(image, -3)).toBe(image);
  });

  it('应降低纹理粗糙度，并保持尺寸与 alpha 通道', () => {
    const image = createNoisyImage(64, 64);
    const result = grindSkin(image, 9);

    expect(result.width).toBe(64);
    expect(result.height).toBe(64);
    expect(roughness(result)).toBeLessThan(roughness(image) * 0.6);

    for (let i = 3; i < image.data.length; i += 4) {
      expect(result.data[i]).toBe(image.data[i]);
    }
  });

  it('强度越大，磨皮效果越明显', () => {
    const image = createNoisyImage(64, 64);
    const light = grindSkin(image, 3);
    const strong = grindSkin(image, 10);
    expect(roughness(strong)).toBeLessThanOrEqual(roughness(light));
  });

  it('结果确定，重复调用得到相同的像素', () => {
    const image = createNoisyImage(48, 48);
    const first = grindSkin(image, 6);
    const second = grindSkin(image, 6);
    expect(Array.from(first.data)).toEqual(Array.from(second.data));
  });

  it('纯色图像磨皮后不变', () => {
    const image = createRgbaImage(40, 40, [10, 120, 200, 255]);
    const result = grindSkin(image, 10);
    expect(getPixel(result, 20, 20)).toEqual([10, 120, 200, 255]);
  });

  it('非法参数应抛出校验错误', () => {
    const image = createNoisyImage(16, 16);
    expect(() => grindSkin(image, 5, { grindDegree: 0 })).toThrow(ValidationError);
    expect(() => grindSkin(image, 5, { detailDegree: 0 })).toThrow(ValidationError);
  });
});
