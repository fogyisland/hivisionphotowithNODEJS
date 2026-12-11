import { existsSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { getConfig, resolveModelPath } from '../../src/config.js';
import { toDataUrl } from '../../src/image/base64.js';
import { decodeImage, encodeJpeg, encodePng } from '../../src/image/codec.js';
import { createRgbaImage } from '../../src/image/rgba.js';
import { buildApp } from '../../src/server/app.js';

const FIXTURE = path.join(getConfig().rootDir, 'tests', 'fixtures', 'test0.jpg');

const hasModels =
  existsSync(resolveModelPath('matting', 'modnet_photographic_portrait_matting')) &&
  existsSync(resolveModelPath('face', 'retinaface-resnet50'));

interface MultipartFile {
  fieldname: string;
  filename: string;
  contentType: string;
  content: Buffer;
}

function buildMultipart(
  fields: Record<string, string>,
  file?: MultipartFile,
): { body: Buffer; contentType: string } {
  const boundary = `----HivisionTest${Math.random().toString(16).slice(2)}`;
  const chunks: Buffer[] = [];
  for (const [name, value] of Object.entries(fields)) {
    chunks.push(
      Buffer.from(
        `--${boundary}\r\nContent-Disposition: form-data; name="${name}"\r\n\r\n${value}\r\n`,
        'utf8',
      ),
    );
  }
  if (file !== undefined) {
    chunks.push(
      Buffer.from(
        `--${boundary}\r\nContent-Disposition: form-data; name="${file.fieldname}"; filename="${file.filename}"\r\nContent-Type: ${file.contentType}\r\n\r\n`,
        'utf8',
      ),
    );
    chunks.push(file.content);
    chunks.push(Buffer.from('\r\n', 'utf8'));
  }
  chunks.push(Buffer.from(`--${boundary}--\r\n`, 'utf8'));

  return {
    body: Buffer.concat(chunks),
    contentType: `multipart/form-data; boundary=${boundary}`,
  };
}

interface ApiResponse {
  status: boolean;
  image_base64?: string;
  image_base64_standard?: string;
  image_base64_hd?: string;
  error?: { code: string; message: string; details?: unknown };
  [key: string]: unknown;
}

function dataUrlToBuffer(dataUrl: string): Buffer {
  const base64 = dataUrl.slice(dataUrl.indexOf(',') + 1);
  return Buffer.from(base64, 'base64');
}

describe('HTTP 接口', () => {
  let app: FastifyInstance;
  let fixture: Buffer;
  let transparentPng: Buffer;

  beforeAll(async () => {
    app = await buildApp({ accessLog: false });
    await app.ready();
    fixture = await readFile(FIXTURE);

    const image = createRgbaImage(60, 80);
    for (let y = 20; y < 80; y += 1) {
      for (let x = 10; x < 50; x += 1) {
        const offset = (y * image.width + x) * 4;
        image.data[offset] = 30;
        image.data[offset + 1] = 160;
        image.data[offset + 2] = 90;
        image.data[offset + 3] = 255;
      }
    }
    transparentPng = await encodePng(image, 300);
  });

  afterAll(async () => {
    await app.close();
  });

  async function post(
    url: string,
    fields: Record<string, string>,
    file?: MultipartFile,
  ): Promise<{ statusCode: number; body: ApiResponse }> {
    const { body, contentType } = buildMultipart(fields, file);
    const response = await app.inject({
      method: 'POST',
      url,
      headers: { 'content-type': contentType },
      payload: body,
    });
    return { statusCode: response.statusCode, body: response.json<ApiResponse>() };
  }

  it('GET /health 应返回服务状态', async () => {
    const response = await app.inject({ method: 'GET', url: '/health' });
    expect(response.statusCode).toBe(200);
    const body = response.json<Record<string, unknown>>();
    expect(body.status).toBe('ok');
    expect(body.models).toBeDefined();
  });

  it('不存在的接口应返回 404', async () => {
    const response = await app.inject({ method: 'GET', url: '/not-exists' });
    expect(response.statusCode).toBe(404);
    expect(response.json<ApiResponse>().error?.code).toBe('NOT_FOUND');
  });

  it('GET / 应返回 Web 界面首页', async () => {
    const response = await app.inject({ method: 'GET', url: '/' });
    expect(response.statusCode).toBe(200);
    expect(response.headers['content-type']).toContain('text/html');
    expect(response.body).toContain('Hivision');
    expect(response.body).toContain('/js/main.js');
    // 帮助与关于页面
    expect(response.body).toContain('data-tab="help"');
    expect(response.body).toContain('data-tab="about"');
    expect(response.body).toContain('10853913@qq.com');
  });

  it('GET /health 应包含版本号', async () => {
    const response = await app.inject({ method: 'GET', url: '/health' });
    const body = response.json<{ version?: unknown }>();
    expect(typeof body.version).toBe('string');
    expect(body.version).toMatch(/^\d+\.\d+\.\d+/);
  });

  it('前端静态资源应可访问且 MIME 类型正确', async () => {
    const assets: Array<[string, string]> = [
      ['/styles.css', 'text/css'],
      ['/js/main.js', 'javascript'],
      ['/js/api.js', 'javascript'],
      ['/js/presets.js', 'javascript'],
      ['/js/canvas.js', 'javascript'],
    ];
    for (const [url, contentType] of assets) {
      const response = await app.inject({ method: 'GET', url });
      expect(response.statusCode, url).toBe(200);
      expect(response.headers['content-type'], url).toContain(contentType);
    }
  });

  it('不存在的静态文件应返回 JSON 404，且不暴露点文件', async () => {
    for (const url of ['/js/not-exists.js', '/.env', '/.gitignore']) {
      const response = await app.inject({ method: 'GET', url });
      expect(response.statusCode, url).toBe(404);
      expect(response.json<ApiResponse>().error?.code).toBe('NOT_FOUND');
    }
  });

  it('API 路径不应被静态资源拦截', async () => {
    // POST 请求不会被静态资源插件处理，应落到业务路由或 404
    const response = await app.inject({
      method: 'POST',
      url: '/health',
      headers: { 'content-type': 'application/json' },
      payload: {},
    });
    expect(response.statusCode).toBe(404);
  });

  it('非 multipart 请求应返回 400', async () => {
    const response = await app.inject({
      method: 'POST',
      url: '/set_kb',
      headers: { 'content-type': 'application/json' },
      payload: { kb: 50 },
    });
    expect(response.statusCode).toBe(400);
    expect(response.json<ApiResponse>().error?.code).toBe('VALIDATION_ERROR');
  });

  it('POST /add_background 应为透明图合成背景色', async () => {
    const { statusCode, body } = await post('/add_background', {
      input_image_base64: toDataUrl(transparentPng, 'image/png'),
      color: '638cce',
      render: '0',
    });
    expect(statusCode).toBe(200);
    expect(body.status).toBe(true);
    expect(body.image_base64?.startsWith('data:image/png;base64,')).toBe(true);

    const decoded = await decodeImage(dataUrlToBuffer(body.image_base64 ?? ''), 'drop');
    expect(decoded.width).toBe(60);
    expect(decoded.height).toBe(80);
    // 透明区域被填充为背景色
    expect(Array.from(decoded.data.subarray(0, 3))).toEqual([0x63, 0x8c, 0xce]);
    // 不透明区域保持原色
    const offset = (40 * decoded.width + 30) * 4;
    expect(Array.from(decoded.data.subarray(offset, offset + 3))).toEqual([30, 160, 90]);
  });

  it('POST /add_background 支持输出指定 KB 的 JPEG', async () => {
    const { statusCode, body } = await post('/add_background', {
      input_image_base64: toDataUrl(transparentPng, 'image/png'),
      color: 'ffffff',
      kb: '20',
    });
    expect(statusCode).toBe(200);
    expect(body.image_base64?.startsWith('data:image/jpeg;base64,')).toBe(true);
    expect(dataUrlToBuffer(body.image_base64 ?? '').byteLength).toBe(20 * 1024);
  });

  it('POST /add_background 对没有透明通道的图像应返回 400', async () => {
    const jpeg = await encodeJpeg(createRgbaImage(40, 40, [1, 2, 3, 255]), 300, 90);
    const { statusCode, body } = await post('/add_background', {
      input_image_base64: toDataUrl(jpeg, 'image/jpeg'),
    });
    expect(statusCode).toBe(400);
    expect(body.error?.code).toBe('VALIDATION_ERROR');
  });

  it('POST /generate_layout_photos 应生成六寸排版照', async () => {
    const { statusCode, body } = await post(
      '/generate_layout_photos',
      { height: '413', width: '295' },
      {
        fieldname: 'input_image',
        filename: 'test0.jpg',
        contentType: 'image/jpeg',
        content: fixture,
      },
    );
    expect(statusCode).toBe(200);
    const decoded = await decodeImage(dataUrlToBuffer(body.image_base64 ?? ''), 'drop');
    expect(decoded.width).toBe(1795);
    expect(decoded.height).toBe(1205);
  });

  it('POST /watermark 应添加水印（参数可来自查询串）', async () => {
    const { body, contentType } = buildMultipart({
      input_image_base64: toDataUrl(transparentPng, 'image/png'),
      text: 'Hello',
    });
    const response = await app.inject({
      method: 'POST',
      url: '/watermark?size=20&opacity=0.5&angle=30&color=%23000000&space=25',
      headers: { 'content-type': contentType },
      payload: body,
    });
    expect(response.statusCode).toBe(200);
    const payload = response.json<ApiResponse>();
    expect(payload.status).toBe(true);

    const decoded = await decodeImage(dataUrlToBuffer(payload.image_base64 ?? ''), 'drop');
    expect(decoded.width).toBe(60);
    expect(decoded.height).toBe(80);
  });

  it('POST /set_kb 应输出指定大小的 JPEG', async () => {
    const { statusCode, body } = await post(
      '/set_kb',
      { kb: '50', dpi: '300' },
      {
        fieldname: 'input_image',
        filename: 'test0.jpg',
        contentType: 'image/jpeg',
        content: fixture,
      },
    );
    expect(statusCode).toBe(200);
    const buffer = dataUrlToBuffer(body.image_base64 ?? '');
    expect(buffer.byteLength).toBe(50 * 1024);
    expect(buffer.readUInt16BE(0)).toBe(0xffd8);
  });

  it('缺少输入图像时应返回 400', async () => {
    const { statusCode, body } = await post('/set_kb', { kb: '50' });
    expect(statusCode).toBe(400);
    expect(body.error?.code).toBe('VALIDATION_ERROR');
    expect(body.error?.message).toContain('缺少输入图像');
  });

  it('参数越界时应返回 400 并给出字段明细', async () => {
    const { statusCode, body } = await post('/set_kb', {
      input_image_base64: toDataUrl(transparentPng, 'image/png'),
      kb: '0',
    });
    expect(statusCode).toBe(400);
    expect(body.error?.code).toBe('VALIDATION_ERROR');
    expect(JSON.stringify(body.error?.details)).toContain('kb');
  });

  it('base64 非法时应返回 400', async () => {
    const { statusCode, body } = await post('/set_kb', { input_image_base64: '@@@not-base64@@@' });
    expect(statusCode).toBe(400);
    expect(body.error?.code).toBe('VALIDATION_ERROR');
  });

  it.runIf(hasModels)('POST /idphoto 应返回标准照与高清照', async () => {
    const { statusCode, body } = await post(
      '/idphoto',
      { height: '413', width: '295', hd: 'true', dpi: '300' },
      {
        fieldname: 'input_image',
        filename: 'test0.jpg',
        contentType: 'image/jpeg',
        content: fixture,
      },
    );
    expect(statusCode).toBe(200);
    expect(body.status).toBe(true);
    expect(body.image_base64_standard?.startsWith('data:image/png;base64,')).toBe(true);
    expect(body.image_base64_hd?.startsWith('data:image/png;base64,')).toBe(true);

    const standard = await decodeImage(dataUrlToBuffer(body.image_base64_standard ?? ''), 'keep');
    expect(standard.width).toBe(295);
    expect(standard.height).toBe(413);

    const hd = await decodeImage(dataUrlToBuffer(body.image_base64_hd ?? ''), 'keep');
    expect(Math.min(hd.width, hd.height)).toBeGreaterThanOrEqual(600);
  });

  it.runIf(hasModels)('POST /idphoto 在 hd=false 时不返回高清照', async () => {
    const { statusCode, body } = await post(
      '/idphoto',
      { hd: 'false' },
      {
        fieldname: 'input_image',
        filename: 'test0.jpg',
        contentType: 'image/jpeg',
        content: fixture,
      },
    );
    expect(statusCode).toBe(200);
    expect(body.image_base64_standard).toBeDefined();
    expect(body.image_base64_hd).toBeUndefined();
  });

  it.runIf(hasModels)('POST /idphoto 兼容 mtcnn 参数（自动回退到 RetinaFace）', async () => {
    const { statusCode, body } = await post(
      '/idphoto',
      { face_detect_model: 'mtcnn' },
      {
        fieldname: 'input_image',
        filename: 'test0.jpg',
        contentType: 'image/jpeg',
        content: fixture,
      },
    );
    expect(statusCode).toBe(200);
    expect(body.status).toBe(true);
  });

  it.runIf(hasModels)('POST /idphoto 支持磨皮与瘦脸，结果与默认不同', async () => {
    const file = {
      fieldname: 'input_image',
      filename: 'test0.jpg',
      contentType: 'image/jpeg',
      content: fixture,
    };
    const base = await post('/idphoto', { hd: 'false' }, file);
    const beauty = await post(
      '/idphoto',
      { hd: 'false', grind_strength: '5', thin_strength: '5' },
      file,
    );

    expect(base.statusCode).toBe(200);
    expect(beauty.statusCode).toBe(200);
    expect(beauty.body.status).toBe(true);
    expect(beauty.body.image_base64_standard).toBeDefined();
    expect(beauty.body.image_base64_standard).not.toBe(base.body.image_base64_standard);
  });

  it('磨皮与瘦脸参数越界应返回 400', async () => {
    const { statusCode, body } = await post(
      '/idphoto',
      { grind_strength: '11', thin_strength: '-1' },
      {
        fieldname: 'input_image',
        filename: 'test0.jpg',
        contentType: 'image/jpeg',
        content: fixture,
      },
    );
    expect(statusCode).toBe(400);
    expect(body.error?.code).toBe('VALIDATION_ERROR');
    expect(JSON.stringify(body.error?.details)).toContain('grind_strength');
    expect(JSON.stringify(body.error?.details)).toContain('thin_strength');
  });

  it.runIf(hasModels)('POST /idphoto 遇到不支持的抠图模型应返回 400', async () => {
    const { statusCode, body } = await post(
      '/idphoto',
      { human_matting_model: 'mnn_hivision_modnet' },
      {
        fieldname: 'input_image',
        filename: 'test0.jpg',
        contentType: 'image/jpeg',
        content: fixture,
      },
    );
    expect(statusCode).toBe(400);
    expect(body.error?.code).toBe('VALIDATION_ERROR');
  });

  it.runIf(hasModels)('POST /human_matting 应返回透明底抠图', async () => {
    const { statusCode, body } = await post(
      '/human_matting',
      {},
      {
        fieldname: 'input_image',
        filename: 'test0.jpg',
        contentType: 'image/jpeg',
        content: fixture,
      },
    );
    expect(statusCode).toBe(200);
    const decoded = await decodeImage(dataUrlToBuffer(body.image_base64 ?? ''), 'keep');
    expect(decoded.width).toBeGreaterThan(0);
    // 角落为透明背景（抠图模型的软边可能留下极小的 alpha）
    expect(decoded.data[3]).toBeLessThan(16);
  });
});
