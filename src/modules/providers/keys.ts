import { query } from '../../db/pool.ts';
import { config } from '../../config.ts';

function envFor(provider: string): string {
  switch (provider) {
    case 'elevenlabs':
      return config.elevenLabsKey;
    case 'openai':
      return process.env.OPENAI_API_KEY || '';
    case 'google':
      return process.env.GOOGLE_API_KEY || process.env.GEMINI_API_KEY || '';
    case 'volcengine':
      return process.env.VOLCENGINE_API_KEY || '';
    case 'doubao':
      return process.env.DOUBAO_API_KEY || process.env.VOLCENGINE_API_KEY || '';
    case 'fal':
      return process.env.FAL_KEY || process.env.FAL_API_KEY || '';
    case 'sand':
      return process.env.SAND_API_KEY || process.env.SANDAI_API_KEY || '';
    case 'openrouter':
      return process.env.OPENROUTER_API_KEY || '';
    case 'inworld':
      return process.env.INWORLD_API_KEY || '';
    case 'cartesia':
      return process.env.CARTESIA_API_KEY || '';
    case 'groq':
      return process.env.GROQ_API_KEY || '';
    case 'azure':
      return process.env.AZURE_SPEECH_KEY || '';
    case 'dashscope':
      return process.env.DASHSCOPE_API_KEY || '';
    case 'mimo':
      return process.env.MIMO_API_KEY || '';
    case 'pexels':
      return process.env.PEXELS_API_KEY || '';
    case 'pixabay':
      return process.env.PIXABAY_API_KEY || '';
    case 'brave':
      return process.env.BRAVE_API_KEY || '';
    case 'tavily':
      return process.env.TAVILY_API_KEY || '';
    default: {
      const envName = `${provider.toUpperCase().replace(/[^A-Z0-9]/g, '_')}_API_KEY`;
      return process.env[envName] || '';
    }
  }
}

export async function getPlatformKey(provider: string): Promise<string> {
  const res = await query<{ api_key: string }>(
    `SELECT api_key FROM platform_keys WHERE provider = $1`,
    [provider],
  );
  if (res.rows[0]?.api_key) return res.rows[0].api_key;
  // Volcengine Ark (volcengine) and Doubao Speech (doubao) use separate keys — no cross-fallback.
  return envFor(provider);
}

export async function listConfiguredProviders(): Promise<
  Array<{ provider: string; hint: string; updatedAt: number }>
> {
  const res = await query<{ provider: string; hint: string; updatedAt: number }>(
    `SELECT provider, left(api_key, 6) || '…' AS hint, updated_at AS "updatedAt"
     FROM platform_keys ORDER BY provider`,
  );
  return res.rows;
}
