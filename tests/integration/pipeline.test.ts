import { existsSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { beforeAll, describe, expect, it } from 'vitest';
import { getConfig, resolveModelPath } from '../../src/config.js';
import { FaceError } from '../../src/errors.js';
import { decodeImage, encodePng } from '../../src/image/codec.js';
import { createRgbaImage, extractAlpha, type RgbaImage } from '../../src/image/rgba.js';
import { createIdPhoto, cropIdPhoto, humanMatting } from '../../src/services/idphoto.js';
import { composeBackground } from '../../src/services/image-ops.js';

const FIXTURE = path.join(getConfig().rootDir, 'tests', 'fixtures', 'test0.jpg');

const hasModels =
  existsSync(resolveModelPath('matting', 'modnet_photographic_portrait_matting')) &&
  existsSync(resolveModelPath('matting', 'hivision_modnet')) &&
  existsSync(resolveModelPath('face', 'retinaface-resnet50'));

// 没有下载模型权重时跳过整组用例
const describeWithModels = hasModels ? describe : describe.skip;

function countAlpha(image: RgbaImage): { transparent: number; opaque: number } {
  const alpha = extractAlpha(image);
  let transparent = 0;
  let opaque = 0;
  for (let i = 0; i < alpha.length; i += 1) {
    if (alpha[i] === 0) {
      transparent += 1;
    } else if (alpha[i] === 255) {
      opaque += 1;
    }
  }
  return { transparent, opaque };
}

/** 生成一张没有任何人脸的渐变图 */
function createNoFaceImage(): RgbaImage {
  const image = createRgbaImage(400, 400);
  for (let y = 0; y < image.height; y += 1) {
    for (let x = 0; x < image.width; x += 1) {
      const offset = (y * image.width + x) * 4;
      image.data[offset] = Math.round((x / image.width) * 255);
      image.data[offset + 1] = Math.round((y / image.height) * 255);
      image.data[offset + 2] = 128;
      image.data[offset + 3] = 255;
    }
  }
  return image;
}

describeWithModels('证件照完整流程（需要模型权重）', () => {
  let source: RgbaImage;

  beforeAll(async () => {
    source = await decodeImage(await readFile(FIXTURE), 'drop');
  });

  it('应生成透明底的标准照与高清照', async () => {
    const result = await createIdPhoto(source, { size: [413, 295] });

    expect(result.standard.width).toBe(295);
    expect(result.standard.height).toBe(413);
    expect(Math.min(result.hd.width, result.hd.height)).toBeGreaterThanOrEqual(600);
    // 标准照与高清照保持相同的宽高比
    expect(result.standard.width / result.standard.height).toBeCloseTo(
      result.hd.width / result.hd.height,
      2,
    );

    // 透明底：既有完全透明的背景，也有人像主体
    const standardAlpha = countAlpha(result.standard);
    expect(standardAlpha.transparent).toBeGreaterThan(0);
    expect(standardAlpha.opaque).toBeGreaterThan(0);

    // 四个角应为透明背景
    const corner = 0;
    expect(result.standard.data[corner + 3]).toBe(0);

    // 人脸信息与排版参数
    expect(result.face).not.toBeNull();
    expect(result.face?.rectangle?.width).toBeGreaterThan(0);
    expect(result.face?.rollAngle).not.toBeNull();
    expect(result.clothingParams).not.toBeNull();
    expect(result.typographyParams?.arr.length).toBeGreaterThan(0);
  });

  it('人像抠图应返回与输入同尺寸的透明图', async () => {
    const matting = await humanMatting(source);
    expect(matting.width).toBe(source.width);
    expect(matting.height).toBe(source.height);

    const alpha = countAlpha(matting);
    expect(alpha.transparent).toBeGreaterThan(0);
    expect(alpha.opaque).toBeGreaterThan(0);
  });

  it('对抠图结果做证件照裁剪', async () => {
    const matting = await humanMatting(source);
    const result = await cropIdPhoto(matting, { size: [413, 295] });
    expect(result.standard.width).toBe(295);
    expect(result.standard.height).toBe(413);
  });

  it('开启人脸对齐与美颜参数后仍能正常生成', async () => {
    const result = await createIdPhoto(source, {
      size: [413, 295],
      faceAlignment: true,
      whiteningStrength: 10,
      brightnessStrength: 5,
      contrastStrength: 5,
      sharpenStrength: 1,
      saturationStrength: 5,
    });
    expect(result.standard.width).toBe(295);
    expect(result.standard.height).toBe(413);
  });

  it('自定义尺寸应生效', async () => {
    const result = await createIdPhoto(source, { size: [600, 400] });
    expect(result.standard.width).toBe(400);
    expect(result.standard.height).toBe(600);
  });

  it('没有人脸时应抛出 FaceError', async () => {
    const noFace = createNoFaceImage();
    await expect(createIdPhoto(noFace)).rejects.toThrow(FaceError);
    await expect(createIdPhoto(noFace)).rejects.toMatchObject({ code: 'FACE_ERROR', faceNum: 0 });
  });

  it('生成的标准照可以正常换底并编码', async () => {
    const result = await createIdPhoto(source, { size: [413, 295] });
    const encoded = await composeBackground(result.standard, { color: '638cce', render: 0 });
    expect(encoded.mimeType).toBe('image/png');

    const decoded = await decodeImage(encoded.buffer, 'drop');
    expect(decoded.width).toBe(295);
    expect(decoded.height).toBe(413);
    // 背景像素应接近指定颜色
    expect(decoded.data[0]).toBe(0x63);
    expect(decoded.data[1]).toBe(0x8c);
    expect(decoded.data[2]).toBe(0xce);

    // PNG 可再次无损编码
    const again = await encodePng(decoded, 300, { keepAlpha: false });
    expect(again.byteLength).toBeGreaterThan(0);
  });
});
