/**
 * 与后端 API 的通信封装。
 */

export class ApiError extends Error {
  constructor(message, { code, status, details } = {}) {
    super(message);
    this.name = 'ApiError';
    this.code = code;
    this.status = status;
    this.details = details;
  }
}

/**
 * 调用一个 POST 接口（multipart/form-data）。
 *
 * @param endpoint 接口路径，如 `/idphoto`
 * @param options.file 上传的图片文件
 * @param options.fields 表单字段；空字符串、null、undefined 会被忽略
 */
export async function callApi(endpoint, { file, fields = {} } = {}) {
  const form = new FormData();
  for (const [key, value] of Object.entries(fields)) {
    if (value === undefined || value === null || value === '') {
      continue;
    }
    form.append(key, String(value));
  }
  if (file) {
    form.append('input_image', file, file.name || 'upload.png');
  }

  let response;
  try {
    response = await fetch(endpoint, { method: 'POST', body: form });
  } catch {
    throw new ApiError('无法连接服务，请确认服务正在运行。', { code: 'NETWORK_ERROR' });
  }

  let data = null;
  try {
    data = await response.json();
  } catch {
    // 响应体不是 JSON：data 保持为 null，由下面的统一错误处理兜底
  }

  if (!response.ok || data === null) {
    const info = data?.error;
    throw new ApiError(info?.message ?? `请求失败（HTTP ${response.status}）`, {
      code: info?.code,
      status: response.status,
      details: info?.details,
    });
  }

  // 人脸数量不等于 1 等业务失败：HTTP 200 + status: false
  if (data.status === false) {
    throw new ApiError(data.error?.message ?? '处理失败', {
      code: data.error?.code,
      status: response.status,
      details: data.error?.details,
    });
  }

  return data;
}

/** 触发浏览器下载 data URL */
export function downloadDataUrl(dataUrl, filename) {
  const link = document.createElement('a');
  link.href = dataUrl;
  link.download = filename;
  document.body.append(link);
  link.click();
  link.remove();
}

/** 根据 data URL 的 MIME 类型返回文件扩展名 */
export function extensionOf(dataUrl) {
  return dataUrl.startsWith('data:image/jpeg') ? 'jpg' : 'png';
}
