import type { Context } from 'hono';

export class HttpError extends Error {
  status: number;
  code?: string;
  body: Record<string, unknown>;

  constructor(status: number, message: string, extra: Record<string, unknown> = {}) {
    super(message);
    this.status = status;
    this.code = typeof extra.code === 'string' ? extra.code : undefined;
    this.body = { message, ...extra };
  }
}

export function jsonError(c: Context, err: unknown) {
  if (err instanceof HttpError) {
    return c.json(err.body, err.status as 400);
  }
  console.error(err);
  return c.json({ message: 'Internal server error' }, 500);
}
