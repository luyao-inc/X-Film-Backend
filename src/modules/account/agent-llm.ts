import type { Context } from 'hono';
import { config } from '../../config.ts';

export function agentLlmConfigured() {
  return Boolean(config.agentLlm.baseUrl && config.agentLlm.apiKey);
}

/** Catalog entry desktop `openfilm-agent` turns into Pi openai-completions models. */
export function agentModelCatalog() {
  if (!agentLlmConfigured()) return { default: null as string | null, data: [] as Array<Record<string, unknown>> };
  const id = config.agentLlm.offerId;
  return {
    default: id,
    data: [
      {
        id,
        name: config.agentLlm.offerName,
        context_length: config.agentLlm.contextLength,
      },
    ],
  };
}

function mapUpstreamModel(requested: unknown): string {
  const fallback = config.agentLlm.model || config.agentLlm.offerId;
  if (typeof requested !== 'string' || !requested.trim()) return fallback;
  // Desktop catalog ids (xfilm/default) are remapped to the real upstream model.
  if (requested === config.agentLlm.offerId || requested.startsWith('xfilm/')) {
    return config.agentLlm.model || requested;
  }
  return config.agentLlm.model || requested;
}

/**
 * Proxy OpenAI-compatible chat completions for the desktop cloud agent.
 * Streams SSE when `stream: true` (Pi / quickAsk).
 */
export async function proxyAgentChatCompletions(c: Context) {
  if (!agentLlmConfigured()) {
    return c.json(
      {
        error: {
          message:
            'Cloud agent chat is not configured on this server. Set AGENT_LLM_BASE_URL and AGENT_LLM_API_KEY, or pick a local / own-key model in the chat.',
          type: 'not_configured',
          code: 'agent_llm_unconfigured',
        },
      },
      503,
    );
  }

  let body: Record<string, unknown>;
  try {
    body = (await c.req.json()) as Record<string, unknown>;
  } catch {
    return c.json({ error: { message: 'Request body must be JSON.', type: 'invalid_request_error' } }, 400);
  }

  const stream = body.stream === true;
  const payload = {
    ...body,
    model: mapUpstreamModel(body.model),
  };

  const url = `${config.agentLlm.baseUrl}/chat/completions`;
  let upstream: Response;
  try {
    upstream = await fetch(url, {
      method: 'POST',
      headers: {
        authorization: `Bearer ${config.agentLlm.apiKey}`,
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
