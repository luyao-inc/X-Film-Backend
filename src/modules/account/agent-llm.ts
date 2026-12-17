import type { Context } from 'hono';
import { config } from '../../config.ts';
import { query } from '../../db/pool.ts';
import { getPlatformKey } from '../providers/keys.ts';

export type AgentCatalogEntry = {
  id: string;
  name: string;
  context_length?: number;
};

export type AgentModelCatalog = {
  default: string | null;
  data: AgentCatalogEntry[];
};

export function agentLlmConfigured() {
  return Boolean(config.agentLlm.baseUrl && config.agentLlm.apiKey);
}

/** OpenAI-compatible chat base URL for a catalog provider (no trailing slash). */
export function agentChatBaseUrl(provider: string): string | null {
  const envName = `AGENT_LLM_${provider.toUpperCase().replace(/[^A-Z0-9]/g, '_')}_BASE_URL`;
  const fromEnv = (process.env[envName] || '').replace(/\/$/, '');
  if (fromEnv) return fromEnv;

  switch (provider) {
    case 'openai':
      return 'https://api.openai.com/v1';
    case 'deepseek':
      return 'https://api.deepseek.com/v1';
    case 'google':
      return 'https://generativelanguage.googleapis.com/v1beta/openai';
    case 'openrouter':
      return 'https://openrouter.ai/api/v1';
    case 'dashscope':
      return (process.env.DASHSCOPE_COMPAT_BASE_URL || 'https://dashscope.aliyuncs.com/compatible-mode/v1').replace(
        /\/$/,
        '',
      );
    case 'groq':
      return 'https://api.groq.com/openai/v1';
    case 'mimo':
      return (process.env.MIMO_BASE_URL || 'https://api.xiaomimimo.com/v1').replace(/\/$/, '');
    case 'volcengine':
      return (
        process.env.VOLCENGINE_ARK_BASE_URL || 'https://ark.cn-beijing.volces.com/api/v3'
      ).replace(/\/$/, '');
    case 'azure': {
      const endpoint = (process.env.AZURE_OPENAI_ENDPOINT || '').replace(/\/$/, '');
      return endpoint || null;
    }
    default:
      return null;
  }
}

/** `provider/model` — model may itself contain slashes (OpenRouter). */
export function splitAgentModelId(id: string): { provider: string; modelId: string } | null {
  const i = id.indexOf('/');
  if (i <= 0 || i >= id.length - 1) return null;
  return { provider: id.slice(0, i), modelId: id.slice(i + 1) };
}

function envFallbackOffer(): AgentCatalogEntry | null {
  if (!agentLlmConfigured()) return null;
  return {
    id: config.agentLlm.offerId,
    name: config.agentLlm.offerName,
    context_length: config.agentLlm.contextLength,
  };
}

/**
 * Catalog entry desktop `openfilm-agent` turns into Pi openai-completions models.
 * Prefer Admin `model_catalog` LLM rows the platform can actually call (platform key + known chat base).
 * Optional `AGENT_LLM_*` remains a single env-backed fallback offer.
 */
export async function agentModelCatalog(): Promise<AgentModelCatalog> {
  const data: AgentCatalogEntry[] = [];
  const seen = new Set<string>();

  const fallback = envFallbackOffer();
  if (fallback) {
    data.push(fallback);
    seen.add(fallback.id);
  }

  const [modelsRes, defaultsRes] = await Promise.all([
    query<{ provider: string; model_id: string; name: string }>(
      `SELECT provider, model_id, name FROM model_catalog
       WHERE enabled = TRUE AND verb = 'llm'
       ORDER BY sort_order, name`,
    ),
    query<{ provider: string; model_id: string }>(
      `SELECT provider, model_id FROM platform_defaults WHERE verb = 'llm'`,
    ),
  ]);

  const providers = [...new Set(modelsRes.rows.map((r) => r.provider))];
  const runnable = new Set<string>();
  await Promise.all(
    providers.map(async (provider) => {
      if (!agentChatBaseUrl(provider)) return;
      const key = await getPlatformKey(provider);
      if (key) runnable.add(provider);
    }),
  );

  for (const row of modelsRes.rows) {
    if (!runnable.has(row.provider)) continue;
    const id = `${row.provider}/${row.model_id}`;
    if (seen.has(id)) continue;
    seen.add(id);
    data.push({ id, name: row.name, context_length: 128_000 });
  }

  const preferredDefault = defaultsRes.rows[0]
    ? `${defaultsRes.rows[0].provider}/${defaultsRes.rows[0].model_id}`
    : null;
  const defaultId =
    (preferredDefault && seen.has(preferredDefault) ? preferredDefault : null) ??
    fallback?.id ??
    data[0]?.id ??
    null;

  return { default: defaultId, data };
}

type Upstream = { baseUrl: string; apiKey: string; model: string };

async function resolveUpstream(requested: unknown): Promise<Upstream | { error: string; code: string; status: number }> {
  const asked = typeof requested === 'string' ? requested.trim() : '';

  if (
    agentLlmConfigured() &&
    (!asked || asked === config.agentLlm.offerId || asked.startsWith('xfilm/'))
  ) {
    return {
      baseUrl: config.agentLlm.baseUrl,
      apiKey: config.agentLlm.apiKey,
      model: config.agentLlm.model || asked || config.agentLlm.offerId,
    };
  }

  if (!asked) {
    return {
      error: 'model is required',
      code: 'invalid_request_error',
      status: 400,
    };
  }

  if (agentLlmConfigured() && asked === config.agentLlm.offerId) {
    return {
      baseUrl: config.agentLlm.baseUrl,
      apiKey: config.agentLlm.apiKey,
      model: config.agentLlm.model || asked,
    };
  }

  const parts = splitAgentModelId(asked);
  if (!parts) {
    return {
      error: `Unknown agent model "${asked}".`,
      code: 'model_not_found',
      status: 404,
    };
  }

  const enabled = await query<{ name: string }>(
    `SELECT name FROM model_catalog
     WHERE enabled = TRUE AND verb = 'llm' AND provider = $1 AND model_id = $2
     LIMIT 1`,
    [parts.provider, parts.modelId],
  );
  if (!enabled.rowCount) {
    return {
      error: `Model "${asked}" is not enabled for the cloud agent.`,
      code: 'model_not_found',
      status: 404,
    };
  }

  const baseUrl = agentChatBaseUrl(parts.provider);
  if (!baseUrl) {
    return {
      error: `Provider "${parts.provider}" has no OpenAI-compatible chat endpoint configured.`,
      code: 'provider_unsupported',
      status: 503,
    };
  }

  const apiKey = await getPlatformKey(parts.provider);
  if (!apiKey) {
    return {
      error: `No platform key for provider "${parts.provider}". Add it in Admin → Keys.`,
      code: 'provider_unconfigured',
      status: 503,
    };
  }

  return { baseUrl, apiKey, model: parts.modelId };
}

/**
 * Proxy OpenAI-compatible chat completions for the desktop cloud agent.
 * Streams SSE when `stream: true` (Pi / quickAsk).
 */
export async function proxyAgentChatCompletions(c: Context) {
  let body: Record<string, unknown>;
  try {
    body = (await c.req.json()) as Record<string, unknown>;
  } catch {
    return c.json({ error: { message: 'Request body must be JSON.', type: 'invalid_request_error' } }, 400);
  }

  const upstreamTarget = await resolveUpstream(body.model);
  if ('error' in upstreamTarget) {
    return c.json(
      {
        error: {
          message: upstreamTarget.error,
          type: upstreamTarget.code,
          code: upstreamTarget.code,
        },
      },
      upstreamTarget.status as 400 | 404 | 503,
    );
  }

  const stream = body.stream === true;
  const payload = {
    ...body,
    model: upstreamTarget.model,
  };

  const url = `${upstreamTarget.baseUrl}/chat/completions`;
  let upstream: Response;
  try {
    upstream = await fetch(url, {
      method: 'POST',
      headers: {
        authorization: `Bearer ${upstreamTarget.apiKey}`,
        'content-type': 'application/json',
        accept: stream ? 'text/event-stream' : 'application/json',
      },
      body: JSON.stringify(payload),
      signal: c.req.raw.signal,
    });
  } catch (e) {
    const reason = e instanceof Error ? e.message : String(e);
    return c.json(
      {
        error: {
          message: `Cloud agent upstream could not be reached: ${reason}`,
          type: 'upstream_unreachable',
        },
      },
      502,
    );
  }

  if (stream) {
    if (!upstream.body) {
      const text = await upstream.text().catch(() => '');
      return c.json(
        {
          error: {
            message: text.slice(0, 400) || `Upstream returned ${upstream.status} with no body.`,
            type: 'upstream_error',
          },
        },
        upstream.status >= 400 ? (upstream.status as 400) : 502,
      );
    }
    return new Response(upstream.body, {
      status: upstream.status,
      headers: {
        'content-type': upstream.headers.get('content-type') || 'text/event-stream; charset=utf-8',
        'cache-control': 'no-store',
      },
    });
  }

  const buf = await upstream.arrayBuffer();
  return new Response(buf, {
    status: upstream.status,
    headers: {
      'content-type': upstream.headers.get('content-type') || 'application/json; charset=utf-8',
      'cache-control': 'no-store',
    },
  });
}
