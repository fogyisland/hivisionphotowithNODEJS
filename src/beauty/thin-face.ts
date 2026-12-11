/**
 * 瘦脸（图像局部平移变形）。
 *
 * 对应上游 `hivision/plugin/beauty/thin_face.py` 的 `thinFace` 与
 * `localTranslationWarpFastWithStrength`：以脸颊点为圆心、半径 r 内的像素
 * 按比例向嘴部中心平移，越靠近圆心位移越大，圆外保持不变。
 *
 * 与上游的差异：上游需要 68 点人脸关键点（dlib），而项目里没有该模型；
 * 这里用 RetinaFace 的 5 个关键点（双眼、鼻尖、两个嘴角）加人脸框近似出脸颊点，
 * 见 {@link approximateThinFaceLandmarks}。算法本身与上游一致，替换关键点来源即可升级。
 */
import { ValidationError } from '../errors.js';
import { toRgbaImage, withCvScope } from '../image/cv-ops.js';
import { getOpenCv } from '../image/opencv.js';
import type { RgbaImage } from '../image/rgba.js';
import type { FaceRectangle } from '../types.js';

export interface Point {
  x: number;
  y: number;
}

/** 瘦脸所需的关键点 */
export interface ThinFacePoints {
  /** 左脸颊点（上游 68 点中的第 4 点） */
  leftCheek: Point;
  /** 左下颌点（第 6 点），与左脸颊点的距离作为左脸变形半径 */
  leftDown: Point;
  /** 右脸颊点（第 13 点） */
  rightCheek: Point;
  /** 右下颌点（第 15 点） */
  rightDown: Point;
  /** 嘴部中心（第 58 点），变形的目标点 */
  mouthCenter: Point;
}

/** 与 OpenCV `cvRound` 一致的取整（四舍五入，.5 远离零） */
function cvRound(value: number): number {
  return value >= 0 ? Math.floor(value + 0.5) : -Math.floor(-value + 0.5);
}

function distance(a: Point, b: Point): number {
  return Math.hypot(a.x - b.x, a.y - b.y);
}

/**
 * 由人脸框与 5 个关键点近似瘦脸所需的关键点。
 *
 * 做法：以人脸框的宽高为尺度，按 68 点模型中脸颊 / 下颌点的典型相对位置
 * （左脸颊约 12% 宽、78% 高，左下颌约 26% 宽、92% 高，右侧对称）放置各点；
 * 再按双眼连线的倾斜角旋转，以适配歪头的人脸。嘴部中心取两个嘴角的中点。
 *
 * @param landmarks `[左眼x, 左眼y, 右眼x, 右眼y, 鼻尖x, 鼻尖y, 左嘴角x, 左嘴角y, 右嘴角x, 右嘴角y]`
 */
export function approximateThinFacePoints(
  rect: FaceRectangle,
  landmarks: readonly number[],
): ThinFacePoints {
  if (landmarks.length < 10) {
    throw new ValidationError(`人脸关键点数量不足：需要 10 个值，实际 ${landmarks.length} 个`);
  }

  const firstEye: Point = { x: landmarks[0], y: landmarks[1] };
  const secondEye: Point = { x: landmarks[2], y: landmarks[3] };
  // 保证向量从左指向右，避免倾斜角接近 180°
  const [leftEye, rightEye] =
    firstEye.x <= secondEye.x ? [firstEye, secondEye] : [secondEye, firstEye];
  const roll = Math.atan2(rightEye.y - leftEye.y, rightEye.x - leftEye.x);
  const cos = Math.cos(roll);
  const sin = Math.sin(roll);

  const centerX = rect.x + rect.width / 2;
  const centerY = rect.y + rect.height / 2;
  const place = (widthRatio: number, heightRatio: number): Point => {
    const dx = (widthRatio - 0.5) * rect.width;
    const dy = (heightRatio - 0.5) * rect.height;
    return { x: centerX + dx * cos - dy * sin, y: centerY + dx * sin + dy * cos };
  };

  return {
    leftCheek: place(0.12, 0.78),
    leftDown: place(0.26, 0.92),
    rightCheek: place(0.88, 0.78),
    rightDown: place(0.74, 0.92),
    mouthCenter: {
      x: (landmarks[6] + landmarks[8]) / 2,
      y: (landmarks[7] + landmarks[9]) / 2,
    },
  };
}

/**
 * 以 (startX, startY) 为圆心，把半径 radius 内的像素向 (endX, endY) 平移。
 *
 * 对应上游 `localTranslationWarpFastWithStrength`。圆外像素保持原位。
 *
 * @param strength 变形强度（上游内部把 0 ~ 10 的强度乘以 10 后传入），越大位移越小
 */
export function localTranslationWarp(
  image: RgbaImage,
  startX: number,
  startY: number,
  endX: number,
  endY: number,
  radius: number,
  strength: number,
): RgbaImage {
  if (!(radius > 0) || !(strength > 0)) {
    return image;
  }

  const cv = getOpenCv();
  const { width, height } = image;
  const pixelCount = width * height;

  // 1. 圆形遮罩（与上游一致：圆心取整，半径向上取整）
  const mask = withCvScope((scope) => {
    const maskMat = scope.zeros(height, width, 1);
    cv.circle(
      maskMat,
      new cv.Point(cvRound(startX), cvRound(startY)),
      Math.ceil(radius),
      new cv.Scalar(255, 0, 0, 0),
      -1,
    );
    return new Uint8Array(maskMat.data);
  });

  // 2. 映射图：圆外为恒等映射，圆内按公式计算
  const mapX = new Float32Array(pixelCount);
  const mapY = new Float32Array(pixelCount);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const index = y * width + x;
      mapX[index] = x;
      mapY[index] = y;
    }
  }

  const radiusSquared = radius * radius;
  const k0 = 100 / strength;
  const ddmcX = (endX - startX) * (endX - startX);
  const ddmcY = (endY - startY) * (endY - startY);
  const shiftX = endX - startX;
  const shiftY = endY - startY;

  const minX = Math.max(0, Math.floor(startX - radius - 1));
  const maxX = Math.min(width - 1, Math.ceil(startX + radius + 1));
  const minY = Math.max(0, Math.floor(startY - radius - 1));
  const maxY = Math.min(height - 1, Math.ceil(startY + radius + 1));

  for (let y = minY; y <= maxY; y += 1) {
    for (let x = minX; x <= maxX; x += 1) {
      const index = y * width + x;
      if (mask[index] === 0) {
        continue;
      }
      const dx = x - startX;
      const dy = y - startY;
      const distanceX = dx * dx;
      const distanceY = dy * dy;
      const k1 = Math.sqrt(distanceX + distanceY);

      const denominatorX = radiusSquared - distanceX + k0 * ddmcX;
      const denominatorY = radiusSquared - distanceY + k0 * ddmcY;
      let ratioX = denominatorX === 0 ? 0 : (radiusSquared - distanceX) / denominatorX;
      let ratioY = denominatorY === 0 ? 0 : (radiusSquared - distanceY) / denominatorY;
      ratioX *= ratioX;
      ratioY *= ratioY;

      mapX[index] = x - ratioX * shiftX * (1 - k1 / radius);
      mapY[index] = y - ratioY * shiftY * (1 - k1 / radius);
    }
  }

  // 3. 按映射图重采样
  return withCvScope((scope) => {
    const src = scope.fromRgba(image);
    const mapXMat = scope.fromFloat32(mapX, height, width);
    const mapYMat = scope.fromFloat32(mapY, height, width);
    const dst = scope.empty();
    cv.remap(src, dst, mapXMat, mapYMat, cv.INTER_LINEAR);
    return toRgbaImage(dst);
  });
}

/**
 * 瘦脸：先处理左脸，再处理右脸。
 *
 * @param strength 瘦脸强度 0 ~ 10，<= 0 时原样返回
 */
export function thinFace(image: RgbaImage, points: ThinFacePoints, strength: number): RgbaImage {
  const scaled = Math.min(100, strength * 10);
  if (scaled <= 0) {
    return image;
  }

  const leftRadius = distance(points.leftCheek, points.leftDown);
  const rightRadius = distance(points.rightCheek, points.rightDown);
  const { mouthCenter } = points;

  const afterLeft = localTranslationWarp(
    image,
    points.leftCheek.x,
    points.leftCheek.y,
    mouthCenter.x,
    mouthCenter.y,
    leftRadius,
    scaled,
  );

  return localTranslationWarp(
    afterLeft,
    points.rightCheek.x,
    points.rightCheek.y,
    mouthCenter.x,
    mouthCenter.y,
    rightRadius,
    scaled,
  );
}
