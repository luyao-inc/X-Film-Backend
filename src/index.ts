import { serve } from '@hono/node-server';
import { config } from './config.ts';
import { migrate } from './db/migrate.ts';
import { fillCommunityMedia } from './db/seed-community.ts';
import { createApp } from './app.ts';

async function main() {
  await migrate();
  const app = createApp();
  console.log(`xfilm Backend listening on ${config.publicUrl} (port ${config.port})`);
  console.log(`Front URL expected at ${config.frontUrl}`);
  serve({ fetch: app.fetch, port: config.port, hostname: '0.0.0.0' });
  void fillCommunityMedia().catch((e) => {
    console.warn(`[community] media fill skipped: ${(e as Error).message}`);
  });
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
