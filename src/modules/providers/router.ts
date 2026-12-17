import { HttpError } from '../../lib/errors.ts';
import { getPlatformKey } from './keys.ts';
import type { ProviderAdapter, RunArgs, RunResult } from './types.ts';
import { elevenlabsAdapter } from './elevenlabs.ts';
import { openaiAdapter } from './openai.ts';
import { googleAdapter } from './google.ts';
import { falAdapter } from './fal.ts';
import { doubaoAdapter, volcengineAdapter } from './volcengine.ts';
import { sandAdapter } from './sand.ts';
import {
  azureAdapter,
  cartesiaAdapter,
  dashscopeAdapter,
  groqAdapter,
  inworldAdapter,
  mimoAdapter,
  openrouterAdapter,
} from './audio-others.ts';
import { murekaAdapter } from './mureka.ts';
import { minimaxAdapter } from './minimax.ts';
import { tencentAdapter } from './tencent.ts';
import {
  braveAdapter,
  coverrAdapter,
  freesoundAdapter,
  pexelsAdapter,
  pixabayAdapter,
  tavilyAdapter,
  unsplashAdapter,
} from './search.ts';
import { allowStub, stubAudio, textOf } from './common.ts';

const ADAPTERS: ProviderAdapter[] = [
  elevenlabsAdapter,
  openaiAdapter,
  googleAdapter,
  falAdapter,
  volcengineAdapter,
  doubaoAdapter,
  sandAdapter,
  inworldAdapter,
  cartesiaAdapter,
  groqAdapter,
  azureAdapter,
  dashscopeAdapter,
  mimoAdapter,
  openrouterAdapter,
  murekaAdapter,
  minimaxAdapter,
  tencentAdapter,
  pexelsAdapter,
  pixabayAdapter,
  braveAdapter,
  tavilyAdapter,
  unsplashAdapter,
  coverrAdapter,
  freesoundAdapter,
];

const byId = new Map(ADAPTERS.map((a) => [a.id, a]));

export function parseModelKey(model: string | null | undefined): {
  provider: string | null;
  modelId: string | null;
  modelKey: string | null;
} {
  if (!model || !model.includes('/')) return { provider: null, modelId: null, modelKey: null };
  const i = model.indexOf('/');
  const provider = model.slice(0, i);
  const modelId = model.slice(i + 1);
  return { provider, modelId, modelKey: model };
}

export async function runProviderMedia(input: {
  verb: string;
  model?: string | null;
  args?: RunArgs;
  inputs?: unknown[];
  /** Fallback provider when model omits it (platform default). */
  fallbackProvider?: string | null;
  fallbackModelId?: string | null;
}): Promise<RunResult> {
  let { provider, modelId, modelKey } = parseModelKey(input.model);
  if (!provider) provider = input.fallbackProvider || null;
  if (!modelId) modelId = input.fallbackModelId || null;
  if (!provider) {
    throw new HttpError(400, 'model must be provider/modelId (or platform default missing)');
  }
  modelKey = `${provider}/${modelId || 'default'}`;

  const adapter = byId.get(provider);
  if (!adapter) {
    if (allowStub()) {
      return stubAudio(provider, input.verb, textOf(input.args || {}));
    }
    throw new HttpError(501, `No cloud adapter for provider: ${provider}`);
  }
  if (!adapter.verbs.includes(input.verb)) {
    throw new HttpError(400, `Provider ${provider} does not support verb ${input.verb}`);
  }

  const apiKey = await getPlatformKey(provider);
  if (!apiKey) {
    if (allowStub()) {
      return stubAudio(provider, input.verb, textOf(input.args || {}));
    }
    throw new HttpError(503, `Platform key not configured for ${provider}`);
  }

  return adapter.run({
    verb: input.verb,
    provider,
    modelId: modelId || 'default',
    modelKey,
    apiKey,
    args: input.args || {},
    inputs: input.inputs,
  });
}

export function listedAdapters() {
  return ADAPTERS.map((a) => ({ id: a.id, verbs: a.verbs }));
}
