import type { ProviderAdapter, RunContext, RunResult } from './types.ts';
import { fetchOk, textOf } from './common.ts';

export const pexelsAdapter: ProviderAdapter = {
  id: 'pexels',
  verbs: ['image-search', 'video-search'],
  async run(ctx) {
    const q = encodeURIComponent(textOf(ctx.args));
    if (ctx.verb === 'image-search') {
      const res = await fetchOk(
        `https://api.pexels.com/v1/search?query=${q}&per_page=12`,
        { headers: { Authorization: ctx.apiKey } },
        'Pexels images',
      );
      const json = (await res.json()) as { photos?: unknown[] };
      return {
        hits: json.photos || [],
        receipt: { provider: 'pexels', mode: 'live', verb: ctx.verb, model: ctx.modelId },
      };
    }
    const res = await fetchOk(
      `https://api.pexels.com/videos/search?query=${q}&per_page=12`,
      { headers: { Authorization: ctx.apiKey } },
      'Pexels videos',
    );
    const json = (await res.json()) as { videos?: unknown[] };
    return {
      hits: json.videos || [],
      receipt: { provider: 'pexels', mode: 'live', verb: ctx.verb, model: ctx.modelId },
    };
  },
};

export const pixabayAdapter: ProviderAdapter = {
  id: 'pixabay',
  verbs: ['image-search', 'video-search'],
  async run(ctx) {
    const q = encodeURIComponent(textOf(ctx.args));
    if (ctx.verb === 'video-search') {
      const res = await fetchOk(
        `https://pixabay.com/api/videos/?key=${encodeURIComponent(ctx.apiKey)}&q=${q}&per_page=12`,
        {},
        'Pixabay videos',
      );
      const json = (await res.json()) as { hits?: unknown[] };
      return {
        hits: json.hits || [],
        receipt: { provider: 'pixabay', mode: 'live', verb: ctx.verb, model: ctx.modelId },
      };
    }
    const res = await fetchOk(
      `https://pixabay.com/api/?key=${encodeURIComponent(ctx.apiKey)}&q=${q}&per_page=12`,
      {},
      'Pixabay images',
    );
    const json = (await res.json()) as { hits?: unknown[] };
    return {
      hits: json.hits || [],
      receipt: { provider: 'pixabay', mode: 'live', verb: ctx.verb, model: ctx.modelId },
    };
  },
};

export const braveAdapter: ProviderAdapter = {
  id: 'brave',
  verbs: ['web-search', 'web-fetch'],
  async run(ctx) {
    if (ctx.verb === 'web-fetch') {
      const url = String(ctx.args.url || textOf(ctx.args));
      const res = await fetchOk(url, { method: 'GET' }, 'Brave fetch');
      const text = await res.text();
      return {
        text: text.slice(0, 50_000),
        receipt: { provider: 'brave', mode: 'live', verb: 'web-fetch' },
      };
    }
    const q = encodeURIComponent(textOf(ctx.args));
    const res = await fetchOk(
      `https://api.search.brave.com/res/v1/web/search?q=${q}`,
      { headers: { 'X-Subscription-Token': ctx.apiKey, Accept: 'application/json' } },
      'Brave search',
    );
    const json = (await res.json()) as { web?: { results?: unknown[] } };
    return {
      hits: json.web?.results || [],
      receipt: { provider: 'brave', mode: 'live', verb: 'web-search', model: ctx.modelId },
    };
  },
};

export const tavilyAdapter: ProviderAdapter = {
  id: 'tavily',
  verbs: ['web-search', 'web-fetch'],
  async run(ctx) {
    if (ctx.verb === 'web-fetch') {
      const url = String(ctx.args.url || textOf(ctx.args));
      const res = await fetchOk(
        'https://api.tavily.com/extract',
        {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ api_key: ctx.apiKey, urls: [url] }),
        },
        'Tavily extract',
      );
      const json = (await res.json()) as { results?: Array<{ raw_content?: string }> };
      return {
        text: json.results?.[0]?.raw_content || '',
        receipt: { provider: 'tavily', mode: 'live', verb: 'web-fetch' },
      };
    }
    const res = await fetchOk(
      'https://api.tavily.com/search',
      {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          api_key: ctx.apiKey,
          query: textOf(ctx.args),
          search_depth: ctx.modelId === 'advanced' ? 'advanced' : 'basic',
        }),
      },
      'Tavily search',
    );
    const json = (await res.json()) as { results?: unknown[] };
    return {
      hits: json.results || [],
      receipt: { provider: 'tavily', mode: 'live', verb: 'web-search', model: ctx.modelId },
    };
  },
};
