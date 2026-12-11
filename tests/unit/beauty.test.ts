import { beforeAll, describe, expect, it } from 'vitest';
import { adjustBrightnessContrastSharpenSaturation } from '../../src/beauty/base-adjust.js';
import { beautyFace } from '../../src/beauty/handler.js';
import { applyWhiteningTable, getWhiteningTable } from '../../src/beauty/lut.js';
import { applyWhitening, makeWhitening } from '../../src/beauty/whitening.js';
import { hollowOutFix } from '../../src/matting/hollow-out-fix.js';
import { initOpenCv } from '../../src/image/opencv.js';
import { createRgbaImage, getPixel } from '../../src/image/rgba.js';
import { createEmptyFaceInfo, createIdPhotoParams, type Context } from '../../src/types.js';

function createTestContext(
  origin: ReturnType<typeof createRgbaImage>,
  matting: ReturnType<typeof createRgbaImage>,
): Context {
  return {
    params: createIdPhotoParams(),
    originImage: origin,
    processingImage: origin,
    mattingImage: matting,
    face: createEmptyFaceInfo(),
    result: null,
  };
}

describe('美白', () => {
  beforeAll(async () => {
    await initOpenCv();
  });

  it('查找表尺寸应与上游一致（64 个立方体 × 256 × 256 × 3）', async () => {
    const table = await getWhiteningTable();
    expect(table.length).toBe(64 * 256 * 256 * 3);
  });

  it('查找表应把 RGB 映射为确定的结果', async () => {
    const table = await getWhiteningTable();
    const rgb = new Uint8Array([10, 20, 30, 200, 210, 220]);
    const first = applyWhiteningTable(table, rgb);
    const second = applyWhiteningTable(table, rgb);
    expect(Array.from(first)).toEqual(Array.from(second));
    expect(first.length).toBe(rgb.length);
  });

  it('强度为 0 时不改变图像', async () => {
    const image = createRgbaImage(8, 8, [30, 60, 90, 255]);
    const result = await makeWhitening(image, 0);
    expect(result).toBe(image);
  });

  it('强度大于 0 时应改变像素并保留 alpha', async () => {
    const table = await getWhiteningTable();
    const image = createRgbaImage(8, 8, [120, 100, 80, 128]);
    const result = applyWhitening(image, table, 10);

    expect(result.width).toBe(8);
    expect(result.height).toBe(8);
    expect(getPixel(result, 0, 0)[3]).toBe(128);

    let changed = 0;
    for (let i = 0; i < image.data.length; i += 4) {
      if (result.data[i] !== image.data[i]) {
        changed += 1;
      }
    }
    expect(changed).toBeGreaterThan(0);
  });
});

describe('亮度 / 对比度 / 锐化 / 饱和度', () => {
  beforeAll(async () => {
    await initOpenCv();
  });

  it('全部为 0 时应返回等值的副本', () => {
    const image = createRgbaImage(4, 4, [10, 20, 30, 255]);
    const result = adjustBrightnessContrastSharpenSaturation(image, 0, 0, 0, 0);
    expect(result).not.toBe(image);
    expect(Array.from(result.data)).toEqual(Array.from(image.data));
  });

  it('提高亮度应让像素变亮', () => {
    const image = createRgbaImage(4, 4, [100, 100, 100, 255]);
    const result = adjustBrightnessContrastSharpenSaturation(image, 30, 0, 0, 0);
    expect(getPixel(result, 0, 0)).toEqual([130, 130, 130, 255]);
  });

  it('提高饱和度应拉开通道差异', () => {
    const image = createRgbaImage(4, 4, [200, 120, 120, 255]);
    const result = adjustBrightnessContrastSharpenSaturation(image, 0, 0, 0, 50);
    const [r, g, b] = getPixel(result, 0, 0);
    expect(r).toBeGreaterThanOrEqual(200);
    expect(r - g).toBeGreaterThan(200 - 120);
    expect(g).toBe(b);
  });

  it('锐化应保持尺寸与 alpha', () => {
    const image = createRgbaImage(16, 16, [100, 110, 120, 200]);
    const result = adjustBrightnessContrastSharpenSaturation(image, 0, 0, 2, 0);
    expect(result.width).toBe(16);
    expect(result.height).toBe(16);
    expect(getPixel(result, 8, 8)[3]).toBe(200);
  });
});

describe('美颜入口', () => {
  beforeAll(async () => {
    await initOpenCv();
  });

  it('没有美颜参数时不应修改上下文', async () => {
    const origin = createRgbaImage(8, 8, [10, 20, 30, 255]);
    const matting = createRgbaImage(8, 8, [10, 20, 30, 0]);
    const ctx = createTestContext(origin, matting);

    await beautyFace(ctx);
    expect(ctx.mattingImage).toBe(matting);
  });

  it('美颜后应使用原图 RGB 与抠图 alpha', async () => {
    const origin = createRgbaImage(8, 8, [100, 100, 100, 255]);
    const matting = createRgbaImage(8, 8, [1, 2, 3, 64]);
    const ctx = createTestContext(origin, matting);
    ctx.params = createIdPhotoParams({ brightnessStrength: 20 });

    await beautyFace(ctx);
    expect(ctx.mattingImage).not.toBe(matting);
    expect(getPixel(ctx.mattingImage!, 0, 0)).toEqual([120, 120, 120, 64]);
  });
});

describe('抠图孔洞修补', () => {
  beforeAll(async () => {
    await initOpenCv();
  });

  it('应把最大轮廓内部的透明孔洞填充为不透明', () => {
    const image = createRgbaImage(60, 60);
    for (let y = 10; y < 50; y += 1) {
      for (let x = 10; x < 50; x += 1) {
        const offset = (y * image.width + x) * 4;
        image.data[offset] = 200;
        image.data[offset + 1] = 100;
        image.data[offset + 2] = 50;
        // 中间挖一个 10×10 的透明孔洞
        const isHole = x >= 25 && x < 35 && y >= 25 && y < 35;
        image.data[offset + 3] = isHole ? 0 : 255;
      }
    }
    // 另有一个与主体不相连的小块
    for (let y = 2; y < 6; y += 1) {
      for (let x = 2; x < 6; x += 1) {
        image.data[(y * image.width + x) * 4 + 3] = 255;
      }
    }

    const fixed = hollowOutFix(image);

    // 孔洞被填充
    expect(getPixel(fixed, 30, 30)).toEqual([200, 100, 50, 255]);
    // 主体边缘保持不透明
    expect(getPixel(fixed, 12, 12)[3]).toBe(255);
    // 外部透明区域保持透明
    expect(getPixel(fixed, 55, 55)[3]).toBe(0);
    expect(getPixel(fixed, 0, 0)[3]).toBe(0);
  });

  it('全透明图像应原样返回', () => {
    const image = createRgbaImage(30, 30);
    const fixed = hollowOutFix(image);
    expect(Array.from(fixed.data)).toEqual(Array.from(image.data));
  });
});
