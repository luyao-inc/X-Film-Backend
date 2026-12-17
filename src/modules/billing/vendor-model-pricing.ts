/** Curated vendor API list prices for xfilm cloud models. Not platform credits. */

export type VendorPricingSeed = {
  vendor: string;
  unit: string;
  priceOfficial: string;
  cnyApprox: string;
  scenario: string;
  source: string;
  note?: string;
  fxUsdCny?: number | null;
};

export const VENDOR_PRICING_SEED_TAG = 'seed:2026-03-17-接入表-tts-music';
export const VENDOR_PRICING_FX_USD_CNY = 7.2;

/** Keys are `provider/modelId` (preferred) or bare modelId. */
export const VENDOR_MODEL_PRICING: Readonly<Record<string, VendorPricingSeed>> = {
  'elevenlabs/eleven_v4': {
    vendor: 'ElevenLabs',
    unit: '美元 / 千字符',
    priceOfficial: '~$0.08 / 1k chars',
    cnyApprox: '¥0.576/千字符',
    scenario: '1k chars ≈ ¥0.576',
    source: 'ElevenLabs API Pricing',
    fxUsdCny: 7.2,
  },
  'elevenlabs/eleven_v4_turbo': {
    vendor: 'ElevenLabs',
    unit: '美元 / 千字符',
    priceOfficial: '~$0.04 / 1k chars',
    cnyApprox: '¥0.288/千字符',
    scenario: '1k chars ≈ ¥0.288',
    source: 'ElevenLabs API Pricing',
    fxUsdCny: 7.2,
  },
  'elevenlabs/eleven_multilingual_sts_v2': {
    vendor: 'ElevenLabs',
    unit: '美元 / 分钟',
    priceOfficial: '~$0.12 / 分钟',
    cnyApprox: '¥0.864/分钟',
    scenario: '≈ ¥0.0144/秒',
    source: 'ElevenLabs API Pricing',
    fxUsdCny: 7.2,
  },
  'elevenlabs/eleven_english_sts_v2': {
    vendor: 'ElevenLabs',
    unit: '美元 / 分钟',
    priceOfficial: '~$0.12 / 分钟',
    cnyApprox: '¥0.864/分钟',
    scenario: '≈ ¥0.0144/秒',
    source: 'ElevenLabs API Pricing',
    fxUsdCny: 7.2,
  },
  'elevenlabs/eleven_text_to_sound_v3': {
    vendor: 'ElevenLabs',
    unit: '美元 / 分钟',
    priceOfficial: '~$0.12 / 分钟',
    cnyApprox: '¥0.864/分钟',
    scenario: '5 秒 ≈ ¥0.072',
    source: 'ElevenLabs API Pricing',
    fxUsdCny: 7.2,
  },
  'elevenlabs/music_v2_5': {
    vendor: 'ElevenLabs',
    unit: '按次',
    priceOfficial: '按生成时长计',
    cnyApprox: '¥1.50/次',
    scenario: '单次约 ¥1.50',
    source: 'ElevenLabs Music',
    fxUsdCny: 7.2,
  },
  'elevenlabs/music_v2': {
    vendor: 'ElevenLabs',
    unit: '按次',
    priceOfficial: '按生成时长计',
    cnyApprox: '¥1.20/次',
    scenario: '单次约 ¥1.20',
    source: 'ElevenLabs Music',
    fxUsdCny: 7.2,
  },
  'elevenlabs/scribe_v3': {
    vendor: 'ElevenLabs',
    unit: '美元 / 小时',
    priceOfficial: '~$0.20+/小时',
    cnyApprox: '¥1.44/小时',
    scenario: '1 分钟 ≈ ¥0.024',
    source: 'ElevenLabs ASR',
    fxUsdCny: 7.2,
  },
  'elevenlabs/scribe_v2': {
    vendor: 'ElevenLabs',
    unit: '美元 / 小时',
    priceOfficial: '~$0.20+/小时',
    cnyApprox: '¥1.44/小时',
    scenario: '1 分钟 ≈ ¥0.024',
    source: 'ElevenLabs ASR',
    fxUsdCny: 7.2,
  },
  'openai/gpt-image-2.5-flare': {
    vendor: 'OpenAI',
    unit: '美元 / 张',
    priceOfficial: '~$0.04–0.08 / 张',
    cnyApprox: '¥0.40/张',
    scenario: '单张 ≈ ¥0.40',
    source: 'OpenAI Image',
    fxUsdCny: 7.2,
  },
  'openai/gpt-image-2.5-sunburst': {
    vendor: 'OpenAI',
    unit: '美元 / 张',
    priceOfficial: '~$0.04–0.08 / 张',
    cnyApprox: '¥0.40/张',
    scenario: '单张 ≈ ¥0.40',
    source: 'OpenAI Image',
    fxUsdCny: 7.2,
  },
  'openai/gpt-image-2.6-flare': {
    vendor: 'OpenAI',
    unit: '美元 / 张',
    priceOfficial: '~$0.05–0.10 / 张',
    cnyApprox: '¥0.50/张',
    scenario: '单张 ≈ ¥0.50',
    source: 'OpenAI Image',
    fxUsdCny: 7.2,
  },
  'openai/gpt-image-2.6-sunburst': {
    vendor: 'OpenAI',
    unit: '美元 / 张',
    priceOfficial: '~$0.05–0.10 / 张',
    cnyApprox: '¥0.50/张',
    scenario: '单张 ≈ ¥0.50',
    source: 'OpenAI Image',
    fxUsdCny: 7.2,
  },
  'openai/whisper-1': {
    vendor: 'OpenAI',
    unit: '美元 / 分钟',
    priceOfficial: '$0.006 / 分钟',
    cnyApprox: '¥0.0432/分钟',
    scenario: '1 分钟 ≈ ¥0.0432',
    source: 'OpenAI Whisper',
    fxUsdCny: 7.2,
  },
  'google/gemini-3.1-flash-image': {
    vendor: 'Google',
    unit: '按图',
    priceOfficial: '约 $0.04 / 张',
    cnyApprox: '¥0.29/张',
    scenario: '单张 ≈ ¥0.29',
    source: 'Google AI',
    fxUsdCny: 7.2,
  },
  'google/gemini-3-pro-image': {
    vendor: 'Google',
    unit: '按图',
    priceOfficial: '约 $0.08 / 张',
    cnyApprox: '¥0.58/张',
    scenario: '单张 ≈ ¥0.58',
    source: 'Google AI',
    fxUsdCny: 7.2,
  },
  'volcengine/doubao-seedance-2-0-260128': {
    vendor: '火山引擎',
    unit: '元 / 条',
    priceOfficial: '按分辨率与时长',
    cnyApprox: '¥2.00/次',
    scenario: '短片约 ¥2.00',
    source: '火山控制台',
  },
  'volcengine/doubao-seedance-2-0-fast-260128': {
    vendor: '火山引擎',
    unit: '元 / 条',
    priceOfficial: '按分辨率与时长',
    cnyApprox: '¥1.35/次',
    scenario: '短片约 ¥1.35',
    source: '火山控制台',
  },
  'volcengine/doubao-seedream-5-5-261028': {
    vendor: '火山引擎',
    unit: '元 / 张',
    priceOfficial: '按分辨率',
    cnyApprox: '¥0.25/张',
    scenario: '单张 ≈ ¥0.25',
    source: '火山控制台',
  },
  'sand/magi-2': {
    vendor: 'Sand AI',
    unit: '元 / 秒',
    priceOfficial: '标准 API 1080p ¥0.5/秒 · Batch ¥0.3/秒',
    cnyApprox: '¥0.5/秒（在线）',
    scenario: '5s 1080p ≈ ¥2.5（在线）· Batch ≈ ¥1.5',
    source: 'https://platform.sandai.cn/docs/model-pricing/',
    note: 'Agent 走在线 POST /v2/generations；Batch 离线未接入',
  },
  'inworld/inworld-tts-2': {
    vendor: 'Inworld',
    unit: '美元 / 千字符',
    priceOfficial: '按官网',
    cnyApprox: '¥0.30/千字符',
    scenario: '1k chars ≈ ¥0.30',
    source: 'Inworld Pricing',
    fxUsdCny: 7.2,
  },
  'fal/fal-ai/flux-2-pro': {
    vendor: 'fal.ai',
    unit: '美元 / 张',
    priceOfficial: '~$0.05 / 张',
    cnyApprox: '¥0.36/张',
    scenario: '单张 ≈ ¥0.36',
    source: 'fal.ai',
    fxUsdCny: 7.2,
  },
  'cartesia/sonic-3.6': {
    vendor: 'Cartesia',
    unit: '美元 / 字符',
    priceOfficial: '按官网',
    cnyApprox: '¥0.20/千字符',
    scenario: '1k chars ≈ ¥0.20',
    source: 'Cartesia',
    fxUsdCny: 7.2,
  },
  'groq/whisper-large-v3-turbo': {
    vendor: 'Groq',
    unit: '美元 / 小时',
    priceOfficial: '按官网',
    cnyApprox: '¥0.30/小时',
    scenario: '1 分钟 ≈ ¥0.005',
    source: 'Groq',
    fxUsdCny: 7.2,
  },
  // —— Admin LLM (text) ——
  'deepseek/deepseek-flash': {
    vendor: 'DeepSeek',
    unit: '元 / 百万 tokens',
    priceOfficial: '输入≤32K ¥1/百万 · 输出 ¥3/百万（闲时/高峰另计）',
    cnyApprox: '入¥1/百万 · 出¥3/百万',
    scenario: '1k in + 1k out ≈ ¥0.004',
    source: 'zeflow 接入表 / DeepSeek V4.1 Flash',
  },
  'deepseek/deepseek-chat': {
    vendor: 'DeepSeek',
    unit: '美元 / 百万 tokens',
    priceOfficial: 'input ~$0.28 / 1M · output ~$0.42 / 1M',
    cnyApprox: '入¥2.02/百万 · 出¥3.02/百万',
    scenario: '1k in + 1k out ≈ ¥0.005',
    source: 'DeepSeek API Pricing',
    fxUsdCny: 7.2,
  },
  'deepseek/deepseek-reasoner': {
    vendor: 'DeepSeek',
    unit: '美元 / 百万 tokens',
    priceOfficial: 'input ~$0.55 / 1M · output ~$2.19 / 1M',
    cnyApprox: '入¥3.96/百万 · 出¥15.77/百万',
    scenario: '1k in + 1k out ≈ ¥0.020',
    source: 'DeepSeek API Pricing',
    fxUsdCny: 7.2,
  },
  'dashscope/deepseek-v4.1-flash': {
    vendor: 'Alibaba / DeepSeek',
    unit: '元 / 百万 tokens',
    priceOfficial: '输入≤32K ¥1/百万 · 输出 ¥3/百万（闲时/高峰另计）',
    cnyApprox: '入¥1/百万 · 出¥3/百万',
    scenario: '1k in + 1k out ≈ ¥0.004',
    source: 'zeflow 接入表（百炼路由）',
  },
  'dashscope/qwen3.8-flash': {
    vendor: 'Alibaba',
    unit: '元 / 百万 tokens',
    priceOfficial: '按百炼 Qwen3.8-Flash 官网',
    cnyApprox: '按官网',
    scenario: '按用量计费',
    source: '阿里云百炼',
  },
  'dashscope/qwen-image-3.0': {
    vendor: 'Alibaba',
    unit: '元 / 张',
    priceOfficial: '¥0.2 / 张',
    cnyApprox: '¥0.2/张',
    scenario: '单张 ≈ ¥0.2',
    source: 'zeflow 接入表',
  },
  'dashscope/happywan': {
    vendor: 'Alibaba',
    unit: '元 / 秒',
    priceOfficial: '按百炼 HappyWan 分辨率档位',
    cnyApprox: '按官网',
    scenario: '按秒与分辨率计费',
    source: '阿里云百炼 HappyWan',
  },
  'dashscope/happywan-prime': {
    vendor: 'Alibaba',
    unit: '元 / 秒',
    priceOfficial: '按百炼 HappyWan Prime 分辨率档位',
    cnyApprox: '按官网',
    scenario: '按秒与分辨率计费',
    source: '阿里云百炼 HappyWan',
  },
  'volcengine/doubao-seed-audio-1-5-261128': {
    vendor: 'Volcengine',
    unit: '元 / 次',
    priceOfficial: '已接入（方舟 Content Generation）',
    cnyApprox: '按官网',
    scenario: '按生成时长计费',
    source: 'zeflow 接入表 / 火山方舟 Seed Audio 1.5',
  },
  'volcengine/GenSongV4': {
    vendor: 'Volcengine',
    unit: '元 / 首',
    priceOfficial: '预付费资源包 / 后付费按次（无公开统一标价）',
    cnyApprox: '按控制台',
    scenario: '按成功生成曲目计费',
    source: 'zeflow 接入表 / 火山 GenSongV4',
  },
  'doubao/seed-icl-2.0': {
    vendor: 'Volcengine',
    unit: '元 / 万字符',
    priceOfficial: '合成 ¥5/万字符 · 声音复刻 ¥8/万字符',
    cnyApprox: '¥5/万字符（合成）',
    scenario: '1k chars ≈ ¥0.5',
    source: 'zeflow 接入表 / Seed-ICL 2.0',
  },
  'dashscope/cosyvoice-v3.5-plus': {
    vendor: 'Alibaba',
    unit: '元 / 万字符',
    priceOfficial: '¥1.5 / 万字符',
    cnyApprox: '¥1.5/万字符',
    scenario: '1k chars ≈ ¥0.15',
    source: 'zeflow 接入表 / CosyVoice v3.5 Plus',
  },
  'minimax/speech-2.8-hd': {
    vendor: 'MiniMax',
    unit: '元 / 万字符',
    priceOfficial: '¥0.7 / 万字符',
    cnyApprox: '¥0.7/万字符',
    scenario: '1k chars ≈ ¥0.07',
    source: 'zeflow 接入表',
  },
  'tencent/tencent-tts': {
    vendor: 'Tencent',
    unit: '元 / 万字符',
    priceOfficial: '¥0.3 / 万字符',
    cnyApprox: '¥0.3/万字符',
    scenario: '1k chars ≈ ¥0.03',
    source: 'zeflow 接入表',
  },
  'mureka/mureka-9.5': {
    vendor: 'Mureka',
    unit: '元 / 首',
    priceOfficial: '已接入（按生成曲目）',
    cnyApprox: '按官网',
    scenario: '按成功生成曲目计费',
    source: 'zeflow 接入表 / 昆仑万维 Mureka',
  },
  'mureka/auto': {
    vendor: 'Mureka',
    unit: '元 / 首',
    priceOfficial: '已接入（auto 选最新常规模型）',
    cnyApprox: '按官网',
    scenario: '按成功生成曲目计费',
    source: 'zeflow 接入表 / 昆仑万维 Mureka',
  },
  'unsplash/photos': {
    vendor: 'Unsplash',
    unit: '次 / 小时',
    priceOfficial: '免费 50/小时（可申请提升至 5000/小时）',
    cnyApprox: '免费',
    scenario: '搜索不计费',
    source: 'zeflow 接入表',
  },
  'coverr/videos': {
    vendor: 'Coverr',
    unit: '次 / 小时',
    priceOfficial: '免费 50/小时（订阅可至 2000/小时）',
    cnyApprox: '免费',
    scenario: '搜索不计费',
    source: 'zeflow 接入表',
  },
  'freesound/sounds': {
    vendor: 'FreeSound',
    unit: '次',
    priceOfficial: '免费（域名与频率限制：30/分、500/日）',
    cnyApprox: '免费',
    scenario: '搜索不计费',
    source: 'zeflow 接入表',
  },
  'openai/gpt-4o': {
    vendor: 'OpenAI',
    unit: '美元 / 百万 tokens',
    priceOfficial: 'input ~$2.50 / 1M · output ~$10 / 1M',
    cnyApprox: '入¥18/百万 · 出¥72/百万',
    scenario: '1k in + 1k out ≈ ¥0.09',
    source: 'OpenAI API Pricing',
    fxUsdCny: 7.2,
  },
  'openai/gpt-4.1': {
    vendor: 'OpenAI',
    unit: '美元 / 百万 tokens',
    priceOfficial: 'input ~$2.00 / 1M · output ~$8 / 1M',
    cnyApprox: '入¥14.4/百万 · 出¥57.6/百万',
    scenario: '1k in + 1k out ≈ ¥0.072',
    source: 'OpenAI API Pricing',
    fxUsdCny: 7.2,
  },
  'openai/gpt-4.1-mini': {
    vendor: 'OpenAI',
    unit: '美元 / 百万 tokens',
    priceOfficial: 'input ~$0.40 / 1M · output ~$1.60 / 1M',
    cnyApprox: '入¥2.88/百万 · 出¥11.52/百万',
    scenario: '1k in + 1k out ≈ ¥0.014',
    source: 'OpenAI API Pricing',
    fxUsdCny: 7.2,
  },
  'openai/o3-mini': {
    vendor: 'OpenAI',
    unit: '美元 / 百万 tokens',
    priceOfficial: 'input ~$1.10 / 1M · output ~$4.40 / 1M',
    cnyApprox: '入¥7.92/百万 · 出¥31.68/百万',
    scenario: '1k in + 1k out ≈ ¥0.04',
    source: 'OpenAI API Pricing',
    fxUsdCny: 7.2,
  },
  'google/gemini-2.5-flash': {
    vendor: 'Google',
    unit: '美元 / 百万 tokens',
    priceOfficial: '按 Google AI Studio',
    cnyApprox: '入¥1.1/百万 · 出¥4.3/百万',
    scenario: '1k in + 1k out ≈ ¥0.005',
    source: 'Google AI Studio',
    fxUsdCny: 7.2,
  },
  'google/gemini-2.5-pro': {
    vendor: 'Google',
    unit: '美元 / 百万 tokens',
    priceOfficial: '按 Google AI Studio',
    cnyApprox: '入¥9/百万 · 出¥36/百万',
    scenario: '1k in + 1k out ≈ ¥0.045',
    source: 'Google AI Studio',
    fxUsdCny: 7.2,
  },
  'google/gemini-2.0-flash': {
    vendor: 'Google',
    unit: '美元 / 百万 tokens',
    priceOfficial: '按 Google AI Studio',
    cnyApprox: '入¥0.7/百万 · 出¥2.9/百万',
    scenario: '1k in + 1k out ≈ ¥0.004',
    source: 'Google AI Studio',
    fxUsdCny: 7.2,
  },
  'dashscope/qwen-plus': {
    vendor: 'Alibaba',
    unit: '人民币 / 千 tokens',
    priceOfficial: '按百炼官网',
    cnyApprox: '入¥0.0008/千 · 出¥0.002/千',
    scenario: '1k in + 1k out ≈ ¥0.0028',
    source: '阿里云百炼',
  },
  'dashscope/qwen-max': {
    vendor: 'Alibaba',
    unit: '人民币 / 千 tokens',
    priceOfficial: '按百炼官网',
    cnyApprox: '入¥0.0024/千 · 出¥0.0096/千',
    scenario: '1k in + 1k out ≈ ¥0.012',
    source: '阿里云百炼',
  },
  'dashscope/qwen-turbo': {
    vendor: 'Alibaba',
    unit: '人民币 / 千 tokens',
    priceOfficial: '按百炼官网',
    cnyApprox: '入¥0.0003/千 · 出¥0.0006/千',
    scenario: '1k in + 1k out ≈ ¥0.0009',
    source: '阿里云百炼',
  },
  'dashscope/qwen-long': {
    vendor: 'Alibaba',
    unit: '人民币 / 千 tokens',
    priceOfficial: '按百炼官网',
    cnyApprox: '入¥0.0005/千 · 出¥0.002/千',
    scenario: '1k in + 1k out ≈ ¥0.0025',
    source: '阿里云百炼',
  },
  'groq/llama-3.3-70b-versatile': {
    vendor: 'Groq',
    unit: '美元 / 百万 tokens',
    priceOfficial: '按 Groq 官网',
    cnyApprox: '入¥0.59/百万 · 出¥0.79/百万',
    scenario: '1k in + 1k out ≈ ¥0.001',
    source: 'Groq',
    fxUsdCny: 7.2,
  },
  'groq/llama-3.1-8b-instant': {
    vendor: 'Groq',
    unit: '美元 / 百万 tokens',
    priceOfficial: '按 Groq 官网',
    cnyApprox: '入¥0.05/百万 · 出¥0.08/百万',
    scenario: '1k in + 1k out ≈ ¥0.0001',
    source: 'Groq',
    fxUsdCny: 7.2,
  },
  'openrouter/openai/gpt-4o': {
    vendor: 'OpenRouter',
    unit: '美元 / 百万 tokens',
    priceOfficial: '按 OpenRouter 路由价',
    cnyApprox: '入¥18/百万 · 出¥72/百万',
    scenario: '1k in + 1k out ≈ ¥0.09',
    source: 'OpenRouter',
    fxUsdCny: 7.2,
  },
  'openrouter/deepseek/deepseek-chat': {
    vendor: 'OpenRouter',
    unit: '美元 / 百万 tokens',
    priceOfficial: '按 OpenRouter 路由价',
    cnyApprox: '入¥2/百万 · 出¥3/百万',
    scenario: '1k in + 1k out ≈ ¥0.005',
    source: 'OpenRouter',
    fxUsdCny: 7.2,
  },
  'volcengine/doubao-1.5-pro-32k': {
    vendor: 'Volcengine',
    unit: '人民币 / 千 tokens',
    priceOfficial: '按火山方舟',
    cnyApprox: '入¥0.0008/千 · 出¥0.002/千',
    scenario: '1k in + 1k out ≈ ¥0.0028',
    source: '火山方舟',
  },
  'volcengine/doubao-1.5-lite-32k': {
    vendor: 'Volcengine',
    unit: '人民币 / 千 tokens',
    priceOfficial: '按火山方舟',
    cnyApprox: '入¥0.0003/千 · 出¥0.0006/千',
    scenario: '1k in + 1k out ≈ ¥0.0009',
    source: '火山方舟',
  },
  'mimo/mimo-v2-flash': {
    vendor: 'Xiaomi MiMo',
    unit: '人民币 / 千 tokens',
    priceOfficial: '按小米 MiMo 平台',
    cnyApprox: '按官网',
    scenario: '按用量计费',
    source: 'Xiaomi MiMo',
  },
  'azure/gpt-4o': {
    vendor: 'Microsoft Azure',
    unit: '美元 / 百万 tokens',
    priceOfficial: '按 Azure OpenAI',
    cnyApprox: '入¥18/百万 · 出¥72/百万',
    scenario: '1k in + 1k out ≈ ¥0.09',
    source: 'Azure OpenAI',
    fxUsdCny: 7.2,
  },
};

export function lookupVendorPricing(modelId: string): VendorPricingSeed | null {
  const id = modelId.trim();
  if (!id) return null;
  if (VENDOR_MODEL_PRICING[id]) return VENDOR_MODEL_PRICING[id];
  const slash = id.lastIndexOf('/');
  if (slash > 0) {
    const bare = id.slice(slash + 1);
    if (VENDOR_MODEL_PRICING[bare]) return VENDOR_MODEL_PRICING[bare];
  }
  return null;
}

export function vendorPricingFingerprint(
  seed: Pick<
    VendorPricingSeed,
    'vendor' | 'unit' | 'priceOfficial' | 'cnyApprox' | 'scenario' | 'source'
  >,
): string {
  return [
    seed.vendor,
    seed.unit,
    seed.priceOfficial,
    seed.cnyApprox,
    seed.scenario,
    seed.source,
  ].join('\u0001');
}

function parseYuanAmounts(text: string): number[] {
  const out: number[] = [];
  const re = /¥\s*([\d.]+)/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(text)) != null) {
    const n = Number(m[1]);
    if (Number.isFinite(n) && n >= 0) out.push(n);
  }
  return out;
}

export type VendorCostUsage = {
  billing?: string;
  inputTokens?: number;
  outputTokens?: number;
  seconds?: number;
  chars?: number;
};

/**
 * Estimate upstream API cost in CNY from curated vendor list price + usage.
 */
export function estimateVendorCostCny(
  modelId: string,
  usage?: VendorCostUsage,
  seedOverride?: VendorPricingSeed | null,
): number | null {
  const seed = seedOverride === undefined ? lookupVendorPricing(modelId) : seedOverride;
  if (!seed) return null;
  const hay = `${seed.unit} ${seed.priceOfficial} ${seed.cnyApprox} ${seed.scenario}`;
  const amounts = parseYuanAmounts(`${seed.cnyApprox} ${seed.priceOfficial} ${seed.scenario}`);
  if (amounts.length === 0) return null;

  const billing = usage?.billing;
  const looksToken =
    billing === 'per_1k_tokens' ||
    /百万\s*token|\/\s*百万|token/i.test(hay) ||
    (/入/.test(seed.cnyApprox) && /出/.test(seed.cnyApprox) && amounts.length >= 2);
  const looksSecond =
    billing === 'per_second' || /\/\s*秒|每秒|元\s*\/\s*秒|\/分钟|\/小时/.test(hay);
  const looksChars = billing === 'per_1k_chars' || /千字符|\/\s*1k\s*chars/i.test(hay);
  const looksCall =
    billing === 'per_call' || /\/\s*张|\/\s*次|\/\s*首|元\s*\/\s*张|元\s*\/\s*次/.test(hay);

  if (looksToken && amounts.length >= 2) {
    const inRate = amounts[0];
    const outRate = amounts[1];
    const inputTokens = Math.max(0, usage?.inputTokens ?? 0);
    const outputTokens = Math.max(0, usage?.outputTokens ?? 0);
    if (inputTokens === 0 && outputTokens === 0) return null;
    const cost = (inputTokens / 1_000_000) * inRate + (outputTokens / 1_000_000) * outRate;
    return roundCny(cost);
  }

  if (looksChars) {
    const rate = amounts[0];
    const chars = Math.max(1, usage?.chars ?? 1000);
    return roundCny((chars / 1000) * rate);
  }

  if (looksSecond) {
    const ratePerUnit = amounts[0];
    if (/\/小时/.test(hay)) {
      const seconds = Math.max(1, usage?.seconds ?? 60);
      return roundCny(ratePerUnit * (seconds / 3600));
    }
    if (/\/分钟/.test(hay)) {
      const seconds = Math.max(1, usage?.seconds ?? 60);
      return roundCny(ratePerUnit * (seconds / 60));
    }
    const seconds = Math.max(1, usage?.seconds ?? 1);
    return roundCny(ratePerUnit * seconds);
  }

  if (looksCall || amounts.length === 1) {
    return roundCny(amounts[0]);
  }

  return roundCny(amounts[0]);
}

function roundCny(n: number): number {
  if (!Number.isFinite(n) || n < 0) return 0;
  return Math.round(n * 10000) / 10000;
}

export type ModelVendorPricing = VendorPricingSeed & {
  updatedAt?: number;
  seedTag?: string;
};
