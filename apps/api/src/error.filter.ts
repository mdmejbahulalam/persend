import { type ArgumentsHost, Catch, type ExceptionFilter, HttpException, Logger } from "@nestjs/common";
import type { Request, Response } from "express";

const CODES: Record<number, string> = {
  400: "BAD_REQUEST", 401: "UNAUTHENTICATED", 403: "FORBIDDEN", 404: "NOT_FOUND",
  409: "CONFLICT", 413: "PAYLOAD_TOO_LARGE", 429: "RATE_LIMITED", 503: "UNAVAILABLE",
};

/** One error shape for every failure. Internal details are logged, never returned. */
@Catch()
export class ErrorFilter implements ExceptionFilter {
  private readonly logger = new Logger("Errors");

  catch(exception: unknown, host: ArgumentsHost) {
    const http = host.switchToHttp();
    const req = http.getRequest<Request & { id?: string }>();
    const res = http.getResponse<Response>();
    const status = exception instanceof HttpException ? exception.getStatus() : 500;

    let code = CODES[status] ?? "INTERNAL_ERROR";
    let message = "Something went wrong";
    let details: unknown;

    if (exception instanceof HttpException) {
      const body = exception.getResponse();
      if (typeof body === "string") message = body;
      else {
        const b = body as { code?: string; message?: string; details?: unknown };
        code = b.code ?? code;
        message = b.message ?? exception.message;
        details = b.details;
      }
    } else if ((exception as { code?: string })?.code === "P2002") {
      return void res.status(409).json({ error: { code: "CONFLICT", message: "That already exists", requestId: req.id } });
    } else {
      this.logger.error(`request ${req.id}: ${exception instanceof Error ? exception.stack : String(exception)}`);
    }

    res.status(status).json({ error: { code, message, requestId: req.id, details } });
  }
}
