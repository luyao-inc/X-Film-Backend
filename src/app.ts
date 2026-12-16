import { Hono } from 'hono';
import { cors } from 'hono/cors';
import { config } from './config.ts';
import { putLocalObject, readLocalObject } from './lib/s3.ts';
import { HttpError, jsonError } from './lib/errors.ts';
import { authRoutes } from './modules/auth/routes.ts';
import { accountRoutes } from './modules/account/routes.ts';
import { mediaRoutes } from './modules/media/routes.ts';
import { communityRoutes } from './modules/community/routes.ts';
import { libraryRoutes } from './modules/community/library-routes.ts';
import { adminRoutes } from './modules/admin/routes.ts';

export function createApp() {
  const app = new Hono();

  app.use(
    '*',
    cors({
      origin: (origin) => origin || config.frontUrl,
      credentials: true,
      allowHeaders: ['Content-Type', 'Authorization', 'Idempotency-Key', 'Prefer', 'x-openfilm-client'],
      allowMethods: ['GET', 'POST', 'PUT', 'DELETE', 'OPTIONS'],
    }),
  );

  app.onError((err, c) => jsonError(c, err));

  app.get('/', (c) => c.json({ ok: true, service: 'xfilm-backend', health: '/health' }));
  app.get('/health', (c) => c.json({ ok: true, service: 'xfilm-backend' }));

  // Desktop opens {OPENFILM_API_URL}/account/connect — send browsers to xfilm-Front.
  app.get('/account', (c) => c.redirect(`${config.frontUrl}/account`, 302));
  app.get('/account/*', (c) => {
    const path = c.req.path; // /account/connect
    const url = new URL(path, config.frontUrl);
    url.search = new URL(c.req.url).search;
    return c.redirect(url.toString(), 302);
  });

  app.route('/', authRoutes);
  app.route('/', accountRoutes);
  app.route('/', mediaRoutes);
  app.route('/', communityRoutes);
  app.route('/', libraryRoutes);
  app.route('/', adminRoutes);

  app.put('/local-upload/:key', async (c) => {
    const objectKey = decodeURIComponent(c.req.param('key'));
    const buf = Buffer.from(await c.req.arrayBuffer());
    await putLocalObject(objectKey, buf, c.req.header('content-type') || undefined);
    return c.body(null, 200);
  });

  app.get('/local-files/:key', async (c) => {
    try {
      const objectKey = decodeURIComponent(c.req.param('key'));
      const buf = await readLocalObject(objectKey);
      return c.body(buf, 200, { 'content-type': 'application/octet-stream' });
    } catch {
      throw new HttpError(404, 'File not found');
    }
  });

  return app;
}
