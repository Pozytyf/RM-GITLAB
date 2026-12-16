import type { NextFunction, Request, Response } from 'express';
import type { ZodError, ZodTypeAny } from 'zod';

function formatZodIssues(err: ZodError) {
  return err.issues.map((issue) => ({
    path: issue.path.join('.'),
    message: issue.message,
  }));
}

function sendValidationError(res: Response, err: ZodError) {
  const details = formatZodIssues(err);
  const firstMessage = details[0]?.message || 'Données de requête invalides.';
  res.status(400).json({
    error: firstMessage,
    details,
  });
}

export function validateBody<T extends ZodTypeAny>(schema: T) {
  return (req: Request, res: Response, next: NextFunction) => {
    const parsed = schema.safeParse(req.body ?? {});
    if (!parsed.success) {
      sendValidationError(res, parsed.error);
      return;
    }
    req.body = parsed.data;
    next();
  };
}

export function validateQuery<T extends ZodTypeAny>(schema: T) {
  return (req: Request, res: Response, next: NextFunction) => {
    const parsed = schema.safeParse(req.query ?? {});
    if (!parsed.success) {
      sendValidationError(res, parsed.error);
      return;
    }
    res.locals.validatedQuery = parsed.data;
    Object.defineProperty(req, 'query', {
      configurable: true,
      enumerable: true,
      writable: true,
      value: parsed.data,
    });
    next();
  };
}

export function validateParams<T extends ZodTypeAny>(schema: T) {
  return (req: Request, res: Response, next: NextFunction) => {
    const parsed = schema.safeParse(req.params ?? {});
    if (!parsed.success) {
      sendValidationError(res, parsed.error);
      return;
    }
    res.locals.validatedParams = parsed.data;
    Object.defineProperty(req, 'params', {
      configurable: true,
      enumerable: true,
      writable: true,
      value: parsed.data,
    });
    next();
  };
}
