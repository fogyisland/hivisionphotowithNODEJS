/**
 * 浏览器端的图片合成：纯色底在本地直接合成，切换底色不需要请求服务端。
 */

export function loadImage(src) {
  return new Promise((resolve, reject) => {
    const image = new Image();
    image.onload = () => resolve(image);
    image.onerror = () => reject(new Error('图片加载失败'));
    image.src = src;
  });
}

/** 把透明图绘制到指定底色的画布上 */
export function drawOnColor(canvas, image, hex) {
  canvas.width = image.naturalWidth;
  canvas.height = image.naturalHeight;
  const context = canvas.getContext('2d');
  context.fillStyle = `#${hex.replace(/^#/, '')}`;
  context.fillRect(0, 0, canvas.width, canvas.height);
  context.drawImage(image, 0, 0);
}

export function canvasToDataUrl(canvas) {
  return canvas.toDataURL('image/png');
}
