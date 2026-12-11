import sharp from 'sharp';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { resetConfigCache } from '../../src/config.js';
import { decodeImage, encodePng } from '../../src/image/codec.js';
import { createRgbaImage, getPixel } from '../../src/image/rgba.js';

const ORIGINAL_ICC = process.env.DECODE_ICC;
const SOURCE_COLOR = [200, 100, 50, 255] as const;

function setIccMode(mode: 'ignore' | 'convert'): void {
  process.env.DECODE_ICC = mode;
  resetConfigCache();
}

/** 生成一张内嵌 Display P3 色彩配置的 PNG（像素值会被转换到 P3 色彩空间） */
async function createP3Png(): Promise<Buffer> {
  const image = createRgbaImage(8, 8, SOURCE_COLOR);
  return sharp(image.data, { raw: { width: 8, height: 8, channels: 4 } })
    .withIccProfile('p3')
    .png()
    .toBuffer();
}

/** 去掉 PNG 中的 iCCP 块，得到「文件中存储的原始像素值」 */
function stripIccpChunk(png: Buffer): Buffer {
  const chunks: Buffer[] = [png.subarray(0, 8)];
  let offset = 8;
  while (offset + 8 <= png.length) {
    const length = png.readUInt32BE(offset);
    const type = png.toString('ascii', offset + 4, offset + 8);
    const total = 12 + length;
    if (type !== 'iCCP') {
      chunks.push(png.subarray(offset, offset + total));
    }
    offset += total;
  }
  return Buffer.concat(chunks);
}

describe('ICC 色彩配置处理', () => {
  beforeEach(() => {
    resetConfigCache();
  });

  afterEach(() => {
    if (ORIGINAL_ICC === undefined) {
      delete process.env.DECODE_ICC;
    } else {
      process.env.DECODE_ICC = ORIGINAL_ICC;
    }
    resetConfigCache();
  });

  it('默认（ignore）应直接使用文件中的像素值，不做色彩转换', async () => {
    setIccMode('ignore');
    const png = await createP3Png();

    const metadata = await sharp(png).metadata();
    expect(metadata.icc).toBeDefined();

    const stored = await decodeImage(stripIccpChunk(png), 'drop');
    const decoded = await decodeImage(png, 'drop');

    expect(getPixel(decoded, 0, 0)).toEqual(getPixel(stored, 0, 0));
    // 文件中存储的是 P3 编码的值，与原始 sRGB 值不同
    expect(getPixel(decoded, 0, 0)).not.toEqual([...SOURCE_COLOR]);
  });

  it('convert 模式应按内嵌配置转换回 sRGB', async () => {
    setIccMode('convert');
    const png = await createP3Png();

    const decoded = getPixel(await decodeImage(png, 'drop'), 0, 0);
    for (let channel = 0; channel < 3; channel += 1) {
      expect(Math.abs(decoded[channel] - SOURCE_COLOR[channel])).toBeLessThanOrEqual(3);
    }
  });

  it('没有内嵌配置的图像在两种模式下结果一致', async () => {
    const image = createRgbaImage(8, 8, SOURCE_COLOR);
    const png = await encodePng(image, 72, { keepAlpha: false });

    setIccMode('ignore');
    const ignored = await decodeImage(png, 'drop');
    setIccMode('convert');
    const converted = await decodeImage(png, 'drop');

    expect(Array.from(ignored.data)).toEqual(Array.from(converted.data));
    expect(getPixel(ignored, 0, 0)).toEqual([...SOURCE_COLOR]);
  });
});
