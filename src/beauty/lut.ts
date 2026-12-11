/**
 * 美白 LUT。
 *
 * 对应上游 `hivision/plugin/beauty/whitening.py` 的 `LutWhite`：
 * `lut_origin.png` 是一张 512×512 的图集，按 8×8 排列了 64 个 64×64 的颜色立方体；
 * 上游把它放大到 256×256 后写入一个 256×256×256×3 的查找表，并用 `[B, G, R]` 索引。
 *
 * 注意：上游在赋值时利用了 numpy 广播（`(4,256,256,3) ← (256,256,3)`），
 * 因此查找表实际上只依赖 `B >> 2`（选择立方体）以及 `G`、`R`（立方体内的行列），
 * 这里按完全相同的方式构建紧凑查找表：64 个立方体 × 256 × 256 × 3。
 */
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { getConfig } from '../config.js';
import { AppError } from '../errors.js';
import { copyMatData, withCvScope } from '../image/cv-ops.js';
import { decodeImage } from '../image/codec.js';
import { getOpenCv } from '../image/opencv.js';
import { extractRgb } from '../image/rgba.js';

const CUBE_ROWS = 8;
const CUBE_COUNT = CUBE_ROWS * CUBE_ROWS;
const CUBE_SIZE = 64;
const EXPANDED_SIZE = 256;
const TABLE_STRIDE = EXPANDED_SIZE * EXPANDED_SIZE * 3;

let tablePromise: Promise<Uint8Array> | null = null;

async function buildTable(): Promise<Uint8Array> {
  const lutPath = path.join(getConfig().assetsDir, 'beauty', 'lut_origin.png');
  let lut;
  try {
    lut = await decodeImage(await readFile(lutPath), 'drop');
  } catch (error) {
    throw new AppError('INTERNAL_ERROR', `美白 LUT 加载失败：${lutPath}`, { cause: error });
  }
  const expectedSize = CUBE_ROWS * CUBE_SIZE;
  if (lut.width !== expectedSize || lut.height !== expectedSize) {
    throw new AppError('INTERNAL_ERROR', `美白 LUT 尺寸异常：${lut.width}x${lut.height}`);
  }

  const cv = getOpenCv();
  const rgb = extractRgb(lut);
  const table = new Uint8Array(CUBE_COUNT * TABLE_STRIDE);

  withCvScope((scope) => {
    const source = scope.fromRgb(rgb, lut.width, lut.height);
    for (let cube = 0; cube < CUBE_COUNT; cube += 1) {
      const cx = (cube % CUBE_ROWS) * CUBE_SIZE;
      const cy = Math.floor(cube / CUBE_ROWS) * CUBE_SIZE;
      const roi = scope.track(source.roi(new cv.Rect(cx, cy, CUBE_SIZE, CUBE_SIZE)));
      const expanded = scope.empty();
      cv.resize(roi, expanded, new cv.Size(EXPANDED_SIZE, EXPANDED_SIZE), 0, 0, cv.INTER_LINEAR);
      table.set(copyMatData(expanded), cube * TABLE_STRIDE);
    }
  });

  return table;
}

/** 获取美白查找表（首次调用时构建并缓存） */
export function getWhiteningTable(): Promise<Uint8Array> {
  if (tablePromise === null) {
    tablePromise = buildTable().catch((error: unknown) => {
      tablePromise = null;
      throw error;
    });
  }
  return tablePromise;
}

/** 对 RGB 数据应用美白查找表，返回新的 RGB 数据 */
export function applyWhiteningTable(table: Uint8Array, rgb: Uint8Array): Uint8Array {
  const output = new Uint8Array(rgb.length);
  for (let p = 0; p < rgb.length; p += 3) {
    const red = rgb[p];
    const green = rgb[p + 1];
    const blue = rgb[p + 2];
    const offset = ((blue >> 2) * EXPANDED_SIZE + green) * EXPANDED_SIZE * 3 + red * 3;
    output[p] = table[offset];
    output[p + 1] = table[offset + 1];
    output[p + 2] = table[offset + 2];
  }
  return output;
}
