/**
 * Admin-only catalog overlays (LLM + selected media models from the platform接入表).
 * Merged into the desktop-synced provider catalog for Backend Admin / model_catalog.
 * Does not ship as desktop plugins — desktop Settings stays on plugin sync only.
 *
 * Types mirror catalog.ts (kept local to avoid circular import with applyLlmCatalog).
 */

type CatalogModel = {
  id: string;
  name: string;
  spec?: unknown;
  dialogue?: boolean;
  clones?: 'also' | 'only' | string;
};

type ProviderCatalogEntry = {
  id: string;
  name: string;
  site: string | null;
  description: string | null;
  verbs: string[];
  models: Record<string, CatalogModel[]>;
  keyEnv: string | null;
  keyHosts: string[];
  keyless: boolean;
  group: string | null;
  comesWith: boolean;
  desktopOnly: boolean;
};

export type AdminOverlay = {
  /** Optional Chinese blurb appended when description does not already mention it. */
  blurb?: string;
  /** Models to merge by verb (append / replace same id). */
  models: Record<string, CatalogModel[]>;
};

/** Admin overlays for providers that already exist in the desktop plugin sync. */
export const ADMIN_PROVIDER_OVERLAYS: Readonly<Record<string, AdminOverlay>> = {
  openai: {
    blurb: '也提供 GPT 文本对话与推理（LLM）。',
    models: {
      llm: [
        { id: 'gpt-4o', name: 'GPT-4o' },
        { id: 'gpt-4.1', name: 'GPT-4.1' },
        { id: 'gpt-4.1-mini', name: 'GPT-4.1 Mini' },
        { id: 'o3-mini', name: 'o3-mini' },
      ],
    },
  },
  google: {
    blurb: 'Gemini 也可用于文本生成与多轮对话（LLM）。',
    models: {
      llm: [
        { id: 'gemini-2.5-flash', name: 'Gemini 2.5 Flash' },
        { id: 'gemini-2.5-pro', name: 'Gemini 2.5 Pro' },
        { id: 'gemini-2.0-flash', name: 'Gemini 2.0 Flash' },
      ],
    },
  },
  openrouter: {
    blurb: '一个 key 聚合多家 LLM（OpenAI、Google、DeepSeek、Anthropic 等）。',
    models: {
      llm: [
        { id: 'openai/gpt-4o', name: 'OpenAI GPT-4o' },
        { id: 'google/gemini-2.5-flash', name: 'Google Gemini 2.5 Flash' },
        { id: 'deepseek/deepseek-chat', name: 'DeepSeek Chat' },
        { id: 'anthropic/claude-sonnet-4', name: 'Claude Sonnet 4' },
      ],
    },
  },
  dashscope: {
    blurb:
      '百炼另提供千问 LLM、CosyVoice 配音、Qwen Image 文生图与 HappyWan 文生视频（管理后台接入表）。',
    models: {
      llm: [
        { id: 'qwen3.8-flash', name: 'Qwen3.8 Flash' },
        { id: 'qwen-plus', name: 'Qwen Plus' },
        { id: 'qwen-max', name: 'Qwen Max' },
        { id: 'qwen-turbo', name: 'Qwen Turbo' },
        { id: 'qwen-long', name: 'Qwen Long' },
        { id: 'deepseek-v4.1-flash', name: 'DeepSeek V4.1 Flash' },
      ],
      tts: [{ id: 'cosyvoice-v3.5-plus', name: 'CosyVoice v3.5 Plus', clones: 'also' }],
      image: [{ id: 'qwen-image-3.0', name: 'Qwen Image 3.0' }],
      video: [
        { id: 'happywan', name: 'HappyWan' },
        { id: 'happywan-prime', name: 'HappyWan Prime' },
      ],
    },
  },
  doubao: {
    blurb: '豆包语音另提供 Seed-ICL 2.0 声音复刻配音（管理后台接入表）。',
    models: {
      tts: [{ id: 'seed-icl-2.0', name: 'Seed-ICL 2.0', clones: 'also' }],
    },
  },
  groq: {
    blurb: '低延迟开源 LLM 推理（Llama 等）。',
    models: {
      llm: [
        { id: 'llama-3.3-70b-versatile', name: 'Llama 3.3 70B' },
        { id: 'llama-3.1-8b-instant', name: 'Llama 3.1 8B Instant' },
        { id: 'openai/gpt-oss-120b', name: 'GPT-OSS 120B' },
      ],
    },
  },
  mimo: {
    blurb: '小米 MiMo 文本对话模型（LLM）。',
    models: {
      llm: [
        { id: 'mimo-v2-flash', name: 'MiMo V2 Flash' },
        { id: 'mimo-v2', name: 'MiMo V2' },
      ],
    },
  },
  volcengine: {
    blurb:
      '火山方舟另提供 Doubao 文本大模型、Seed Audio 1.5 与 GenSongV4 音乐生成（管理后台接入表）。',
    models: {
      llm: [
        { id: 'doubao-1.5-pro-32k', name: 'Doubao 1.5 Pro 32K' },
        { id: 'doubao-1.5-lite-32k', name: 'Doubao 1.5 Lite 32K' },
        { id: 'doubao-seed-1.6', name: 'Doubao Seed 1.6' },
      ],
      // Seed Audio 1.5 is Ark Content Generation (ARK_API_KEY), not Doubao Speech.
      music: [
        { id: 'doubao-seed-audio-1-5-261128', name: 'Seed Audio 1.5' },
        { id: 'GenSongV4', name: 'GenSongV4' },
      ],
      sfx: [{ id: 'doubao-seed-audio-1-5-261128', name: 'Seed Audio 1.5' }],
    },
  },
  azure: {
    blurb: 'Azure OpenAI 也可用于文本对话（LLM）。',
    models: {
      llm: [
        { id: 'gpt-4o', name: 'GPT-4o' },
        { id: 'gpt-4.1', name: 'GPT-4.1' },
        { id: 'o3-mini', name: 'o3-mini' },
      ],
    },
  },
};

/** @deprecated Use ADMIN_PROVIDER_OVERLAYS — kept for import clarity. */
export const LLM_PROVIDER_OVERLAYS = ADMIN_PROVIDER_OVERLAYS;

/** Providers that only appear for Admin (not from desktop plugins). */
export const LLM_STANDALONE_PROVIDERS: readonly ProviderCatalogEntry[] = [
  {
    id: 'deepseek',
    name: 'DeepSeek',
    site: 'platform.deepseek.com',
    description:
      '深度求索 DeepSeek：高性价比多模态文本与推理模型，兼容 OpenAI Chat Completions API。官方调用名 deepseek-flash 对应 DeepSeek V4.1 Flash。',
    verbs: ['llm'],
    models: {
      llm: [
        { id: 'deepseek-flash', name: 'DeepSeek V4.1 Flash' },
        { id: 'deepseek-chat', name: 'DeepSeek Chat' },
        { id: 'deepseek-reasoner', name: 'DeepSeek Reasoner' },
      ],
    },
    keyEnv: 'DEEPSEEK_API_KEY',
    keyHosts: ['api.deepseek.com'],
    keyless: false,
    group: null,
    comesWith: false,
    desktopOnly: false,
  },
  {
    id: 'minimax',
    name: 'MiniMax',
    site: 'platform.minimaxi.com',
    description: 'MiniMax 海螺语音：speech-2.8-hd 等文生音频 / 配音模型。',
    verbs: ['tts'],
    models: {
      tts: [{ id: 'speech-2.8-hd', name: 'speech-2.8-hd' }],
    },
    keyEnv: 'MINIMAX_API_KEY',
    keyHosts: ['api.minimaxi.com', 'api.minimax.chat'],
    keyless: false,
    group: null,
    comesWith: false,
    desktopOnly: false,
  },
  {
    id: 'tencent',
    name: 'Tencent',
    site: 'cloud.tencent.com',
    description: '腾讯云语音合成（TTS）。平台密钥建议存为 SecretId:SecretKey。',
    verbs: ['tts'],
    models: {
      tts: [{ id: 'tencent-tts', name: '语音合成' }],
    },
    keyEnv: 'TENCENT_TTS_SECRET',
    keyHosts: ['tts.tencentcloudapi.com'],
    keyless: false,
    group: null,
    comesWith: false,
    desktopOnly: false,
  },
  {
    id: 'mureka',
    name: 'Mureka',
    site: 'platform.mureka.cn',
    description: '昆仑万维 Mureka：歌词 / 提示词生成歌曲与纯音乐。',
    verbs: ['music'],
    models: {
      music: [
        { id: 'mureka-9.5', name: 'Mureka 9.5' },
        { id: 'auto', name: 'Mureka Auto' },
      ],
    },
    keyEnv: 'MUREKA_API_KEY',
    keyHosts: ['api.mureka.ai', 'api.mureka.cn'],
    keyless: false,
    group: null,
    comesWith: false,
    desktopOnly: false,
  },
  {
    id: 'unsplash',
    name: 'Unsplash',
    site: 'unsplash.com',
    description: '免费高质量图库照片，可用于影片素材搜索。',
    verbs: ['image-search'],
    models: {
      'image-search': [{ id: 'photos', name: 'Photos' }],
    },
    keyEnv: 'UNSPLASH_ACCESS_KEY',
    keyHosts: ['api.unsplash.com'],
    keyless: false,
    group: null,
    comesWith: false,
    desktopOnly: false,
  },
  {
    id: 'coverr',
    name: 'Coverr',
    site: 'coverr.co',
    description: '免费库存视频与背景音乐素材库。',
    verbs: ['video-search'],
    models: {
      'video-search': [{ id: 'videos', name: 'Videos' }],
    },
    keyEnv: 'COVERR_API_KEY',
    keyHosts: ['api.coverr.co'],
    keyless: false,
    group: null,
    comesWith: false,
    desktopOnly: false,
  },
  {
    id: 'freesound',
    name: 'FreeSound',
    site: 'freesound.org',
    description: '开源社区音效库，适合搜索 SFX 素材。',
    verbs: ['sfx'],
    models: {
      sfx: [{ id: 'sounds', name: 'Sounds' }],
    },
    keyEnv: 'FREESOUND_API_KEY',
    keyHosts: ['freesound.org'],
    keyless: false,
    group: null,
    comesWith: false,
    desktopOnly: false,
  },
];

function appendBlurb(description: string | null, blurb?: string): string | null {
  if (!blurb) return description;
  const base = (description || '').trim();
  if (!base) return blurb;
  if (
    /LLM|大模型|文本对话|Chat Completions|HappyWan|Seed Audio|Qwen Image|CosyVoice|Seed-ICL|GenSong|Mureka/i.test(
      base,
    )
  ) {
    return base;
  }
  return `${base}${/[。.!？?]$/.test(base) ? '' : '。'}${blurb}`;
}

function mergeModelList(existing: CatalogModel[] | undefined, added: CatalogModel[]): CatalogModel[] {
  const byId = new Map<string, CatalogModel>();
  for (const m of existing || []) byId.set(m.id, m);
  for (const m of added) byId.set(m.id, { ...m });
  return [...byId.values()];
}

/** Merge Admin overlays into the desktop-synced catalog. */
export function applyLlmCatalog(providers: ProviderCatalogEntry[]): ProviderCatalogEntry[] {
  const byId = new Map<string, ProviderCatalogEntry>();
  for (const p of providers) {
    byId.set(p.id, {
      ...p,
      verbs: [...p.verbs],
      models: { ...p.models },
    });
  }

  for (const [id, overlay] of Object.entries(ADMIN_PROVIDER_OVERLAYS)) {
    const p = byId.get(id);
    if (!p) continue;
    for (const [verb, list] of Object.entries(overlay.models)) {
      if (!p.verbs.includes(verb)) p.verbs.push(verb);
      p.models = {
        ...p.models,
        [verb]: mergeModelList(p.models[verb], list),
      };
    }
    p.description = appendBlurb(p.description, overlay.blurb);
  }

  for (const p of LLM_STANDALONE_PROVIDERS) {
    byId.set(p.id, {
      ...p,
      verbs: [...p.verbs],
      models: Object.fromEntries(
        Object.entries(p.models).map(([verb, list]) => [verb, list.map((m) => ({ ...m }))]),
      ),
    });
  }

  return [...byId.values()].sort((a, b) => a.id.localeCompare(b.id));
}
