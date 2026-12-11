import { beforeAll, describe, expect, it } from 'vitest';
import sharp from 'sharp';
import { addBackground, hexToRgb } from '../../src/image/background.js';
import { decodeBase64Image, toDataUrl } from '../../src/image/base64.js';
import { decodeImage, encodeJpeg, encodePng } from '../../src/image/codec.js';
import { resizeImageToKb } from '../../src/image/kb.js';
import { initOpenCv } from '../../src/image/opencv.js';
import { pilResize } from '../../src/image/pil-resize.js';
import { createRgbaImage, getPixel } from '../../src/image/rgba.js';
import { addWatermark } from '../../src/image/watermark.js';
import { ValidationError } from '../../src/errors.js';

interface PngChunk {
  type: string;
  data: Buffer;
}

function readPngChunks(buffer: Buffer): PngChunk[] {
  const chunks: PngChunk[] = [];
  let offset = 8;
  while (offset + 8 <= buffer.length) {
    const length = buffer.readUInt32BE(offset);
    const type = buffer.toString('ascii', offset + 4, offset + 8);
    chunks.push({ type, data: buffer.subarray(offset + 8, offset + 8 + length) });
    offset += 12 + length;
  }
  return chunks;
}

/** 解析 JPEG 中 EXIF 的分辨率信息（仅支持小端 TIFF） */
function readExifResolution(jpeg: Buffer): { x: number; y: number; unit: number } {
  let offset = 2;
  while (offset + 4 <= jpeg.length) {
    const marker = jpeg.readUInt16BE(offset);
    const length = jpeg.readUInt16BE(offset + 2);
    if (marker === 0xffe1 && jpeg.toString('ascii', offset + 4, offset + 8) === 'Exif') {
      const tiff = offset + 10;
      expect(jpeg.toString('ascii', tiff, tiff + 2)).toBe('II');
      const ifdOffset = tiff + jpeg.readUInt32LE(tiff + 4);
      const entryCount = jpeg.readUInt16LE(ifdOffset);
      const readRational = (valueOffset: number): number => {
        const numerator = jpeg.readUInt32LE(tiff + valueOffset);
        const denominator = jpeg.readUInt32LE(tiff + valueOffset + 4);
        return numerator / denominator;
      };

      let x = 0;
      let y = 0;
      let unit = 0;
      for (let i = 0; i < entryCount; i += 1) {
        const entry = ifdOffset + 2 + i * 12;
        const tag = jpeg.readUInt16LE(entry);
        if (tag === 0x011a) {
          x = readRational(jpeg.readUInt32LE(entry + 8));
        } else if (tag === 0x011b) {
          y = readRational(jpeg.readUInt32LE(entry + 8));
        } else if (tag === 0x0128) {
          unit = jpeg.readUInt16LE(entry + 8);
        }
      }
      return { x, y, unit };
    }
    offset += 2 + length;
  }
  throw new Error('JPEG 中没有 EXIF 段');
}

describe('颜色与背景', () => {
  beforeAll(async () => {
    await initOpenCv();
  });

  it('hexToRgb 应解析 3 位与 6 位十六进制颜色', () => {
    expect(hexToRgb('638cce')).toEqual([0x63, 0x8c, 0xce]);
    expect(hexToRgb('#638CCE')).toEqual([0x63, 0x8c, 0xce]);
    // 3 位颜色与上游一致：每个字符作为一个通道（fff → 15,15,15），不做 CSS 式展开
    expect(hexToRgb('#fff')).toEqual([15, 15, 15]);
  });

  it('hexToRgb 对非法颜色应抛出校验错误', () => {
    expect(() => hexToRgb('12345')).toThrow(ValidationError);
    expect(() => hexToRgb('zzzzzz')).toThrow(ValidationError);
  });

  it('纯色背景应按 alpha 混合前景与背景', () => {
    const image = createRgbaImage(3, 1);
    // 像素 0：全透明；像素 1：半透明；像素 2：不透明
    image.data.set([10, 20, 30, 0, 10, 20, 30, 128, 10, 20, 30, 255]);

    const result = addBackground(image, [100, 150, 200], 'pure_color');
    expect(getPixel(result, 0, 0)).toEqual([100, 150, 200, 255]);
    expect(getPixel(result, 1, 0)).toEqual([
      Math.trunc((10 - 100) * (128 / 255) + 100),
      Math.trunc((20 - 150) * (128 / 255) + 150),
      Math.trunc((30 - 200) * (128 / 255) + 200),
      255,
    ]);
    expect(getPixel(result, 2, 0)).toEqual([10, 20, 30, 255]);
  });

  it('上下渐变应从背景色过渡到白色', () => {
    const image = createRgbaImage(4, 4);
    const result = addBackground(image, [0, 0, 0], 'updown_gradient');
    expect(getPixel(result, 0, 0)).toEqual([0, 0, 0, 255]);
    const bottom = getPixel(result, 0, 3);
    expect(bottom[0]).toBeGreaterThan(150);
    expect(bottom[0]).toBe(bottom[1]);
    expect(bottom[1]).toBe(bottom[2]);
  });

  it('中心渐变的中心接近白色，边缘接近背景色', () => {
    const image = createRgbaImage(40, 40);
    const result = addBackground(image, [0, 0, 0], 'center_gradient');
    // 最内层椭圆半径为 1，颜色为 trunc((end-1)/end * 255)
    expect(getPixel(result, 20, 20)).toEqual([248, 248, 248, 255]);
    // 角落距中心约 28.3（最大半径 40），亮度约为 (40-28.3)/40 ≈ 29%
    const corner = getPixel(result, 0, 0);
    expect(corner[0]).toBeGreaterThan(60);
    expect(corner[0]).toBeLessThan(90);
    // 由外到内逐渐变亮
    const mid = getPixel(result, 20, 30);
    expect(mid[0]).toBeGreaterThan(corner[0]);
    expect(mid[0]).toBeLessThan(248);
  });
});

describe('base64 工具', () => {
  it('应支持带前缀与不带前缀的 base64', () => {
    const payload = Buffer.from([1, 2, 3, 4]);
    const dataUrl = toDataUrl(payload, 'image/png');
    expect(dataUrl.startsWith('data:image/png;base64,')).toBe(true);
    expect(decodeBase64Image(dataUrl)).toEqual(payload);
    expect(decodeBase64Image(payload.toString('base64'))).toEqual(payload);
  });

  it('对非法 base64 应抛出校验错误', () => {
    expect(() => decodeBase64Image('')).toThrow(ValidationError);
    expect(() => decodeBase64Image('data:image/png;base64')).toThrow(ValidationError);
    expect(() => decodeBase64Image('not-base64!!')).toThrow(ValidationError);
    expect(() => decodeBase64Image('data:text/plain;base64,AAAA')).toThrow(ValidationError);
  });
});

describe('编解码', () => {
  it('PNG 应写入 DPI（pHYs 块）', async () => {
    const image = createRgbaImage(8, 8, [10, 20, 30, 128]);
    const buffer = await encodePng(image, 300);
    const chunks = readPngChunks(buffer);
    const phys = chunks.find((chunk) => chunk.type === 'pHYs');

    expect(phys).toBeDefined();
    const pixelsPerMeter = Math.round(300 / 0.0254);
    expect(phys?.data.readUInt32BE(0)).toBeGreaterThanOrEqual(pixelsPerMeter - 2);
    expect(phys?.data.readUInt32BE(0)).toBeLessThanOrEqual(pixelsPerMeter + 2);
    expect(phys?.data.readUInt32BE(4)).toBe(phys?.data.readUInt32BE(0));
    expect(phys?.data.readUInt8(8)).toBe(1);
  });

  it('JPEG 应写入 DPI（EXIF XResolution / YResolution）', async () => {
    const image = createRgbaImage(16, 16, [10, 20, 30, 255]);
    const buffer = await encodeJpeg(image, 300, 90);

    expect(buffer.readUInt16BE(0)).toBe(0xffd8);
    const resolution = readExifResolution(buffer);
    // 单位：2 = 英寸
    expect(resolution.unit).toBe(2);
    expect(resolution.x).toBeCloseTo(300, 6);
    expect(resolution.y).toBeCloseTo(300, 6);

    const metadata = await sharp(buffer).metadata();
    expect(metadata.density).toBe(300);
  });

  it('解码时应按模式处理透明通道', async () => {
    const transparent = createRgbaImage(4, 4, [10, 20, 30, 0]);
    const png = await encodePng(transparent, 300);

    const dropped = await decodeImage(png, 'drop');
    expect(getPixel(dropped, 0, 0)).toEqual([10, 20, 30, 255]);

    const kept = await decodeImage(png, 'keep');
    expect(getPixel(kept, 0, 0)).toEqual([10, 20, 30, 0]);

    const required = await decodeImage(png, 'require');
    expect(getPixel(required, 0, 0)[3]).toBe(0);
  });

  it('对没有透明通道的图像使用 require 模式应报错', async () => {
    const opaque = createRgbaImage(4, 4, [10, 20, 30, 255]);
    const jpeg = await encodeJpeg(opaque, 300, 90);
    await expect(decodeImage(jpeg, 'require')).rejects.toThrowError(/透明通道/);
  });

  it('对损坏的数据应抛出解码错误', async () => {
    await expect(decodeImage(Buffer.from('not an image at all'), 'drop')).rejects.toThrowError(
      /无法解析输入图像/,
    );
    await expect(decodeImage(Buffer.alloc(0), 'drop')).rejects.toThrowError(/输入图像为空/);
  });
});

describe('KB 控制', () => {
  it('exact 模式应把文件补齐到目标 KB', async () => {
    const image = createRgbaImage(200, 200, [120, 130, 140, 255]);
    const buffer = await resizeImageToKb(image, 50, 300);
    expect(buffer.byteLength).toBe(50 * 1024);
    // JPEG 头仍然合法
    expect(buffer.readUInt16BE(0)).toBe(0xffd8);
  });

  it('max 模式应保证文件不超过目标 KB', async () => {
    const image = createRgbaImage(400, 400, [120, 130, 140, 255]);
    const buffer = await resizeImageToKb(image, 20, 300, 'max');
    expect(buffer.byteLength).toBeLessThanOrEqual(20 * 1024);
    expect(buffer.byteLength).toBeGreaterThan(0);
  });

  it('目标 KB 非法时应报错', async () => {
    const image = createRgbaImage(10, 10);
    await expect(resizeImageToKb(image, 0, 300)).rejects.toThrow(ValidationError);
  });
});

describe('PIL 兼容重采样', () => {
  it('尺寸不变时应返回数据副本', () => {
    const source = new Uint8Array([1, 2, 3, 4, 5, 6]);
    const result = pilResize(source, 2, 1, 3, 2, 1, 'bilinear');
    expect(Array.from(result)).toEqual([1, 2, 3, 4, 5, 6]);
    expect(result).not.toBe(source);
  });

  it('双线性放大应保持端点值并插值中间值', () => {
    // 2×1 灰度：[0, 255] 放大到 4×1
    const result = pilResize(new Uint8Array([0, 255]), 2, 1, 1, 4, 1, 'bilinear');
    expect(result[0]).toBe(0);
    expect(result[3]).toBe(255);
    expect(result[1]).toBeGreaterThan(0);
    expect(result[1]).toBeLessThan(result[2]);
    expect(result[2]).toBeLessThan(255);
  });

  it('缩小应做抗锯齿平均', () => {
    // 2×2 灰度缩小到 1×1：四个像素的加权平均
    const result = pilResize(new Uint8Array([0, 255, 255, 255]), 2, 2, 1, 1, 1, 'bilinear');
    expect(result[0]).toBeGreaterThan(150);
    expect(result[0]).toBeLessThan(255);
  });

  it('对非法参数应抛出错误', () => {
    expect(() => pilResize(new Uint8Array(3), 2, 1, 3, 2, 1, 'bicubic')).toThrowError(/长度不匹配/);
    expect(() => pilResize(new Uint8Array(6), 2, 1, 3, 0, 1, 'bicubic')).toThrowError(/尺寸非法/);
  });
});

describe('水印', () => {
  it('应在保持尺寸不变的前提下叠加水印', () => {
    const image = createRgbaImage(200, 150, [255, 255, 255, 255]);
    const result = addWatermark(image, {
      text: 'Hello',
      size: 20,
      opacity: 0.8,
      angle: 30,
      color: '#000000',
      space: 25,
    });

    expect(result.width).toBe(200);
    expect(result.height).toBe(150);

    let changed = 0;
    for (let i = 0; i < result.data.length; i += 4) {
      if (result.data[i] !== 255 || result.data[i + 1] !== 255 || result.data[i + 2] !== 255) {
        changed += 1;
      }
      expect(result.data[i + 3]).toBe(255);
    }
    expect(changed).toBeGreaterThan(0);
  });

  it('水印不透明度为 0 时应与原图一致', () => {
    const image = createRgbaImage(80, 60, [200, 100, 50, 255]);
    const result = addWatermark(image, { text: 'Hi', opacity: 0 });
    expect(Array.from(result.data)).toEqual(Array.from(image.data));
  });

  it('对非法参数应抛出校验错误', () => {
    const image = createRgbaImage(40, 40, [255, 255, 255, 255]);
    expect(() => addWatermark(image, { text: '' })).toThrow(ValidationError);
    expect(() => addWatermark(image, { text: 'Hi', opacity: 2 })).toThrow(ValidationError);
    expect(() => addWatermark(image, { text: 'Hi', color: 'red' })).toThrow(ValidationError);
  });
});
