#!/usr/bin/env node
/**
 * 命令行推理程序。
 *
 * 对应上游 `inference.py`，参数名保持一致：
 * -t 推理类型、-i 输入图像、-o 输出图像、--height/--width 尺寸、-c 背景色、
 * -k 输出 KB、-r 底色渲染模式、--dpi、--face_align、--matting_model、--face_detect_model。
 */
import { readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { Command, InvalidArgumentError } from 'commander';
import { getConfig, ROOT_DIR } from '../config.js';
import { AppError, FaceError, isAppError, ValidationError } from '../errors.js';
import { DEFAULT_FACE_DETECT_MODEL, FACE_DETECT_MODEL_INPUTS } from '../face/index.js';
import { decodeImage, encodePng } from '../image/codec.js';
import { initOpenCv } from '../image/opencv.js';
import { logger, setLogLevel } from '../logger.js';
import { DEFAULT_MATTING_MODEL, MATTING_MODELS } from '../matting/index.js';
import { createIdPhoto, cropIdPhoto, humanMatting } from '../services/idphoto.js';
import { composeBackground, composeLayout } from '../services/image-ops.js';

const INFERENCE_TYPES = [
  'idphoto',
  'human_matting',
  'add_background',
  'generate_layout_photos',
  'idphoto_crop',
] as const;

type InferenceType = (typeof INFERENCE_TYPES)[number];

interface CliOptions {
  type: string;
  input_image_dir: string;
  output_image_dir: string;
  height: number;
  width: number;
  color: string;
  hd: boolean;
  kb?: number;
  render: number;
  dpi: number;
  face_align: boolean;
  grind_strength: number;
  thin_strength: number;
  matting_model: string;
  face_detect_model: string;
}

function parseInteger(value: string): number {
  const parsed = Number(value);
  if (!Number.isInteger(parsed)) {
    throw new InvalidArgumentError(`不是合法的整数：${value}`);
  }
  return parsed;
}

async function readVersion(): Promise<string> {
  try {
    const raw = await readFile(path.join(ROOT_DIR, 'package.json'), 'utf8');
    const parsed: unknown = JSON.parse(raw);
    if (typeof parsed === 'object' && parsed !== null && 'version' in parsed) {
      const version = (parsed as { version?: unknown }).version;
      if (typeof version === 'string') {
        return version;
      }
    }
  } catch (error) {
    logger.debug('读取 package.json 失败', { error });
  }
  return '0.0.0';
}

function withHdSuffix(outputPath: string): string {
  const parsed = path.parse(outputPath);
  return path.join(parsed.dir, `${parsed.name}_hd${parsed.ext}`);
}

async function readInputFile(inputPath: string): Promise<Buffer> {
  try {
    return await readFile(inputPath);
  } catch (error) {
    throw new AppError('VALIDATION_ERROR', `无法读取输入图像：${inputPath}`, {
      statusCode: 400,
      cause: error,
    });
  }
}

async function run(options: CliOptions): Promise<void> {
  if (!(INFERENCE_TYPES as readonly string[]).includes(options.type)) {
    throw new ValidationError(
      `不支持的推理类型：${options.type}，可选值为 ${INFERENCE_TYPES.join(' | ')}`,
    );
  }
  const type = options.type as InferenceType;

  const inputBuffer = await readInputFile(options.input_image_dir);
  logger.info('开始推理', { type, input: options.input_image_dir });

  switch (type) {
    case 'idphoto': {
      const image = await decodeImage(inputBuffer, 'drop');
      const result = await createIdPhoto(image, {
        size: [options.height, options.width],
        mattingModel: options.matting_model,
        faceDetectModel: options.face_detect_model,
        faceAlignment: options.face_align,
        grindStrength: options.grind_strength,
        thinFaceStrength: options.thin_strength,
      });
      await writeFile(options.output_image_dir, await encodePng(result.standard, options.dpi));
      if (options.hd) {
        await writeFile(
          withHdSuffix(options.output_image_dir),
          await encodePng(result.hd, options.dpi),
        );
      }
      break;
    }

    case 'idphoto_crop': {
      const image = await decodeImage(inputBuffer, 'keep');
      const result = await cropIdPhoto(image, {
        size: [options.height, options.width],
        faceDetectModel: options.face_detect_model,
      });
      await writeFile(options.output_image_dir, await encodePng(result.standard, options.dpi));
      if (options.hd) {
        await writeFile(
          withHdSuffix(options.output_image_dir),
          await encodePng(result.hd, options.dpi),
        );
      }
      break;
    }

    case 'human_matting': {
      const image = await decodeImage(inputBuffer, 'drop');
      const matting = await humanMatting(image, { mattingModel: options.matting_model });
      await writeFile(options.output_image_dir, await encodePng(matting, options.dpi));
      break;
    }

    case 'add_background': {
      const image = await decodeImage(inputBuffer, 'require');
      const encoded = await composeBackground(image, {
        color: options.color,
        render: options.render,
        kb: options.kb,
        dpi: options.dpi,
      });
      await writeFile(options.output_image_dir, encoded.buffer);
      break;
    }

    case 'generate_layout_photos': {
      const image = await decodeImage(inputBuffer, 'drop');
      const encoded = await composeLayout(image, {
        height: options.height,
        width: options.width,
        kb: options.kb,
        dpi: options.dpi,
      });
      await writeFile(options.output_image_dir, encoded.buffer);
      break;
    }

    default:
      throw new ValidationError(`不支持的推理类型：${type}`);
  }

  logger.info('推理完成', { output: options.output_image_dir });
}

async function main(): Promise<void> {
  const config = getConfig();
  setLogLevel(config.logLevel);

  const program = new Command();
  program
    .name('hivision-idphoto')
    .description('HivisionIDPhotos 命令行推理程序（Node.js 版）')
    .version(await readVersion())
    .option('-t, --type <type>', `推理类型：${INFERENCE_TYPES.join(' | ')}`, 'idphoto')
    .requiredOption('-i, --input_image_dir <path>', '输入图像路径')
    .requiredOption('-o, --output_image_dir <path>', '保存图像路径')
    .option('--height <number>', '证件照尺寸-高', parseInteger, 413)
    .option('--width <number>', '证件照尺寸-宽', parseInteger, 295)
    .option('-c, --color <hex>', '证件照背景色', '638cce')
    .option('--hd', '输出高清照（默认开启）', true)
    .option('--no-hd', '不输出高清照')
    .option('-k, --kb <number>', '输出照片的 KB 值，仅对换底和制作排版照生效', parseInteger)
    .option(
      '-r, --render <number>',
      '底色合成的模式：0 纯色、1 上下渐变、2 中心渐变',
      parseInteger,
      0,
    )
    .option('--dpi <number>', '输出照片的 DPI 值', parseInteger, 300)
    .option('--face_align', '进行人脸旋转矫正', false)
    .option('--grind_strength <number>', '磨皮强度（0 ~ 10）', parseInteger, 0)
    .option('--thin_strength <number>', '瘦脸强度（0 ~ 10）', parseInteger, 0)
    .option(
      '--matting_model <name>',
      `抠图模型：${MATTING_MODELS.join(' | ')}`,
      DEFAULT_MATTING_MODEL,
    )
    .option(
      '--face_detect_model <name>',
      `人脸检测模型：${FACE_DETECT_MODEL_INPUTS.join(' | ')}`,
      DEFAULT_FACE_DETECT_MODEL,
    );

  program.parse(process.argv);
  const options = program.opts<CliOptions>();

  await initOpenCv();
  await run(options);
}

main().catch((error: unknown) => {
  if (error instanceof FaceError) {
    logger.error('人脸数量不等于 1，请上传单张人脸的图像。', { faceNum: error.faceNum });
  } else if (isAppError(error)) {
    logger.error(error.message, { code: error.code, details: error.details, cause: error.cause });
  } else {
    logger.error('推理失败', { error });
  }
  process.exitCode = 1;
});
