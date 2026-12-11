/**
 * 全局错误处理。
 *
 * 响应结构统一为 `{ status: false, error: { code, message, details? } }`。
 * 与上游一致：人脸数量不等于 1 时返回 HTTP 200 + `status: false`，
 * 由调用方根据 `status` 判断，而不是当作协议错误。
 */
import type { FastifyError, FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { FaceError, isAppError } from '../errors.js';
import { logger } from '../logger.js';

type HandledError = (Error & Partial<FastifyError>) | FastifyError;

function sendError(
  reply: FastifyReply,
  statusCode: number,
  code: string,
  message: string,
  details?: Record<string, unknown>,
): FastifyReply {
  return reply.status(statusCode).send({
    status: false,
    error: details === undefined ? { code, message } : { code, message, details },
  });
}

export function registerErrorHandler(app: FastifyInstance): void {
  app.setErrorHandler((error: HandledError, request: FastifyRequest, reply: FastifyReply) => {
    if (error instanceof FaceError) {
      logger.warn('人脸检测失败', {
        url: request.url,
        faceNum: error.faceNum,
        message: error.message,
      });
      return sendError(reply, 200, error.code, error.message, error.details);
    }

    if (isAppError(error)) {
      const meta = {
        url: request.url,
        code: error.code,
        message: error.message,
        details: error.details,
        cause: error.cause,
      };
      if (error.statusCode >= 500) {
        logger.error('请求处理失败', meta);
      } else {
        logger.warn('请求处理失败', meta);
      }
      return sendError(reply, error.statusCode, error.code, error.message, error.details);
    }

    // Fastify 内置错误：请求体过大、multipart 超限、JSON 解析失败等
    const statusCode = typeof error.statusCode === 'number' ? error.statusCode : 500;
    const code = typeof error.code === 'string' ? error.code : 'INTERNAL_ERROR';
    if (statusCode < 500) {
      logger.warn('请求无效', { url: request.url, statusCode, code, message: error.message });
      return sendError(reply, statusCode, code, error.message);
    }

    logger.error('未预期的服务器错误', { url: request.url, error });
    return sendError(reply, 500, 'INTERNAL_ERROR', '服务器内部错误');
  });

  app.setNotFoundHandler((request: FastifyRequest, reply: FastifyReply) => {
    return sendError(reply, 404, 'NOT_FOUND', `接口不存在：${request.method} ${request.url}`);
  });
}
