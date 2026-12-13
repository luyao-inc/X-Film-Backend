import Redis from 'ioredis';
import { config } from '../config.ts';

const memory = new Map<string, { value: string; expiresAt?: number }>();

function memoryGet(key: string) {
  const row = memory.get(key);
  if (!row) return null;
  if (row.expiresAt && Date.now() > row.expiresAt) {
    memory.delete(key);
    return null;
  }
  return row.value;
}

function memorySet(key: string, value: string, ttlSeconds?: number) {
  memory.set(key, {
    value,
    expiresAt: ttlSeconds ? Date.now() + ttlSeconds * 1000 : undefined,
  });
}

let redis: Redis | null = null;
if (config.redisUrl) {
  redis = new Redis(config.redisUrl, { maxRetriesPerRequest: 1, lazyConnect: true });
  redis.connect().catch(() => {
    console.warn('[redis] unavailable, using in-memory cache');
    redis = null;
  });
}

export const cache = {
  async get(key: string) {
    if (redis) {
      try {
        return await redis.get(key);
      } catch {
        return memoryGet(key);
      }
    }
    return memoryGet(key);
  },
  async set(key: string, value: string, ttlSeconds?: number) {
    if (redis) {
      try {
        if (ttlSeconds) await redis.set(key, value, 'EX', ttlSeconds);
        else await redis.set(key, value);
        return;
      } catch {
        /* fall through */
      }
    }
    memorySet(key, value, ttlSeconds);
  },
  async del(key: string) {
    memory.delete(key);
    if (redis) {
      try {
        await redis.del(key);
      } catch {
        /* ignore */
      }
    }
  },
};
