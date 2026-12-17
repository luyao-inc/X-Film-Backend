export type MediaVerb =
  | 'tts'
  | 'sts'
  | 'music'
  | 'sfx'
  | 'asr'
  | 'image'
  | 'video'
  | 'image-search'
  | 'video-search'
  | 'web-search'
  | 'web-fetch'
  | 'translate'
  | string;

export type RunArgs = {
  text?: string;
  prompt?: string;
  voiceId?: string;
  language?: string;
  duration?: number;
  seconds?: number;
  query?: string;
  url?: string;
  [key: string]: unknown;
};

export type RunContext = {
  verb: MediaVerb;
  provider: string;
  modelId: string;
  /** Full `provider/modelId` when known. */
  modelKey: string;
  apiKey: string;
  args: RunArgs;
  inputs?: unknown[];
};

export type RunFile = {
  path: string;
  url: string;
  contentType?: string;
};

export type RunResult = {
  files?: RunFile[];
  index?: unknown[];
  text?: string;
  hits?: unknown[];
  receipt?: Record<string, unknown>;
  [key: string]: unknown;
};

export type ProviderAdapter = {
  id: string;
  verbs: string[];
  run(ctx: RunContext): Promise<RunResult>;
};
