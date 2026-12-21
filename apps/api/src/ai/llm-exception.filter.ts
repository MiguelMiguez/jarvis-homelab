import { Catch, HttpStatus, type ArgumentsHost, type ExceptionFilter } from '@nestjs/common';
import type { Response } from 'express';
import { LlmError, type LlmErrorCode } from './llm-error.js';

export const LLM_ERROR_STATUS: Record<LlmErrorCode, number> = {
  provider_not_available: HttpStatus.BAD_REQUEST,
  bad_request: HttpStatus.BAD_REQUEST,
  sensitive_data_blocked: HttpStatus.FORBIDDEN,
  model_not_found: HttpStatus.NOT_FOUND,
  rate_limited: HttpStatus.TOO_MANY_REQUESTS,
  budget_exceeded: HttpStatus.TOO_MANY_REQUESTS,
  busy: HttpStatus.SERVICE_UNAVAILABLE,
  unavailable: HttpStatus.SERVICE_UNAVAILABLE,
  timeout: HttpStatus.GATEWAY_TIMEOUT,
  auth: HttpStatus.BAD_GATEWAY,
  provider_error: HttpStatus.BAD_GATEWAY,
  cancelled: 499,
};

/** Maps LlmError to an HTTP response with a stable machine-readable `code`. */
@Catch(LlmError)
export class LlmExceptionFilter implements ExceptionFilter<LlmError> {
  catch(error: LlmError, host: ArgumentsHost): void {
    const res = host.switchToHttp().getResponse<Response>();
    if (res.headersSent) return; // streaming responses report errors in-band (ChatModule)
    const statusCode = LLM_ERROR_STATUS[error.code];
    res.status(statusCode).json({ statusCode, code: error.code, message: error.message, retryable: error.retryable });
  }
}
