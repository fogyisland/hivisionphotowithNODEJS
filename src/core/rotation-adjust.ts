/**
 * 人脸旋转矫正。
 *
 * 对应上游 `hivision/creator/rotation_adjust.py` 的 `rotate_bound` / `rotate_bound_4channels`：
 * 以图像中心为轴旋转，并自动扩大画布以免裁掉内容。
 */
import { toRgbaImage, withCvScope } from '../image/cv-ops.js';
import { getOpenCv } from '../image/opencv.js';
import type { RgbaImage } from '../image/rgba.js';

/**
 * 旋转图像而不丢失边缘内容。
 *
 * @param angle 旋转角度（度），正值表示逆时针
 */
export function rotateBound(image: RgbaImage, angle: number): RgbaImage {
  const cv = getOpenCv();
  const { width, height } = image;
  const centerX = width / 2;
  const centerY = height / 2;

  return withCvScope((scope) => {
    const matrix = scope.track(cv.getRotationMatrix2D(new cv.Point(centerX, centerY), -angle, 1));
    const cos = Math.abs(matrix.doubleAt(0, 0));
    const sin = Math.abs(matrix.doubleAt(0, 1));

    const newWidth = Math.trunc(height * sin + width * cos);
    const newHeight = Math.trunc(height * cos + width * sin);

    // 平移，使旋转后的图像中心落在新画布中心
    matrix.doublePtr(0, 2)[0] += newWidth / 2 - centerX;
    matrix.doublePtr(1, 2)[0] += newHeight / 2 - centerY;

    const source = scope.fromRgba(image);
    const rotated = scope.empty();
    cv.warpAffine(source, rotated, matrix, new cv.Size(newWidth, newHeight));
    return toRgbaImage(rotated);
  });
}
