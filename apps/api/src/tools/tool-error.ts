import { Catch, HttpStatus, type ArgumentsHost, type ExceptionFilter } from '@nestjs/common';
import type { Response } from 'express';

export type ToolErrorCode =
  | 'tool_not_found'
  | 'forbidden'
  | 'invalid_arguments'
  | 'rate_limited'
  | 'timeout'
  | 'execution_failed'
  | 'result_too_large';

const STATUS: Record<ToolErrorCode, number> = {
  tool_not_found: HttpStatus.NOT_FOUND,
  forbidden: HttpStatus.FORBIDDEN,
  invalid_arguments: HttpStatus.BAD_REQUEST,
  rate_limited: HttpStatus.TOO_MANY_REQUESTS,
  timeout: HttpStatus.GATEWAY_TIMEOUT,
  execution_failed: HttpStatus.BAD_GATEWAY,
  result_too_large: HttpStatus.BAD_GATEWAY,
};

/** Tool failure with a stable code. `message` and `details` are safe to show (no internals). */
export class ToolError extends Error {
  constructor(
    readonly code: ToolErrorCode,
    message: string,
    readonly details?: string[],
    readonly invocationId?: string,
  ) {
    super(message);
    this.name = 'ToolError';
  }
}

@Catch(ToolError)
export class ToolExceptionFilter implements ExceptionFilter<ToolError> {
  catch(error: ToolError, host: ArgumentsHost): void {
    const statusCode = STATUS[error.code];
    host
      .switchToHttp()
      .getResponse<Response>()
      .status(statusCode)
      .json({
        statusCode,
        code: error.code,
        message: error.message,
        ...(error.details && { details: error.details }),
        ...(error.invocationId && { invocationId: error.invocationId }),
      });
  }
}
