import type { NextFunction, Request, Response } from 'express';
import { MulterError } from 'multer';
import { ZodError } from 'zod';
import { AuthError } from '../services/authService';
import { BadRequestError, NotFoundError } from '../services/documentService';
import { AiServiceUnavailableError } from '../services/geminiService';

export function errorHandler(err: unknown, _req: Request, res: Response, _next: NextFunction): void {
  if (err instanceof ZodError) {
    res.status(400).json({
      error: err.errors[0]?.message || 'Validation failed.',
      details: err.errors,
    });
    return;
  }

  if (err instanceof MulterError) {
    const msg =
      err.code === 'LIMIT_FILE_SIZE'
        ? 'File exceeds maximum upload size (50 MB).'
        : `Upload error: ${err.message}`;
    res.status(400).json({ error: msg });
    return;
  }

  if (
    err instanceof AuthError ||
    err instanceof NotFoundError ||
    err instanceof BadRequestError ||
    err instanceof AiServiceUnavailableError
  ) {
    res.status(err.statusCode).json({ error: err.message });
    return;
  }

  if (err instanceof Error) {
    const status = err.message.startsWith('Unsupported file type') ? 400 : 500;
    if (status === 500) {
      console.error('[API Error]', err);
    }
    res.status(status).json({ error: err.message });
    return;
  }

  console.error('[API Unknown Error]', err);
  res.status(500).json({ error: 'Internal server error.' });
}
