import type { OpenAIChatRequest } from '../types/openai';

export type ModelCapabilities = {
  contextWindow?: number;
  maxOutputTokens?: number;
  vision: boolean;
  tools: boolean;
  structuredJson?: boolean;
  streaming: boolean;
  parallelToolCalls?: boolean;
  unsupportedParameters?: Array<'temperature' | 'top_p' | 'top_k'>;
};

export type ModelKind = 'conversation' | 'audio-transcription' | 'audio-speech' | 'safety';

export type ModelSpec = {
  id: string;
  provider: string;
  enabled: boolean;
  kind: ModelKind;
  capabilities: ModelCapabilities;
};

export type ModelRoute = {
  provider?: string;
  upstreamModel: string;
  capabilities?: ModelCapabilities;
};

const textOnly = {
  vision: false,
  tools: true,
  structuredJson: true,
  streaming: true,
  parallelToolCalls: false,
} satisfies ModelCapabilities;

export const MODEL_REGISTRY: Record<string, ModelSpec> = {
  'gemini-3.8-flash': {
    id: 'gemini-3.8-flash', provider: 'gemini-ai-studio', enabled: true, kind: 'conversation',
    capabilities: { vision: true, tools: true, streaming: true, unsupportedParameters: ['temperature', 'top_p', 'top_k'] },
  },
  'gemini-3.5-flash-lite': {
    id: 'gemini-3.5-flash-lite', provider: 'gemini-ai-studio', enabled: true, kind: 'conversation',
    capabilities: { vision: true, tools: true, streaming: true, unsupportedParameters: ['temperature', 'top_p', 'top_k'] },
  },
  'openai/gpt-oss-20b': {
    id: 'openai/gpt-oss-20b', provider: 'groq', enabled: true, kind: 'conversation',
    capabilities: { contextWindow: 131_072, ...textOnly },
  },
  'openai/gpt-oss-120b': {
    id: 'openai/gpt-oss-120b', provider: 'groq', enabled: true, kind: 'conversation',
    capabilities: { contextWindow: 131_072, ...textOnly },
  },
  'openai/gpt-oss-safeguard-20b': {
    id: 'openai/gpt-oss-safeguard-20b', provider: 'groq', enabled: true, kind: 'safety',
    capabilities: { contextWindow: 131_072, maxOutputTokens: 65_536, ...textOnly },
  },
  'qwen/qwen3.8-27b': {
    id: 'qwen/qwen3.8-27b', provider: 'groq', enabled: true, kind: 'conversation',
    capabilities: { contextWindow: 131_072, ...textOnly, vision: true, parallelToolCalls: true },
  },
  'allam-2-7b': {
    id: 'allam-2-7b', provider: 'groq', enabled: true, kind: 'conversation',
    capabilities: { contextWindow: 4_096, maxOutputTokens: 4_096, vision: false, tools: false, structuredJson: true, streaming: true, parallelToolCalls: false },
  },
  'gemini-3-flash-preview': {
    id: 'gemini-3-flash-preview', provider: 'gemini-ai-studio', enabled: true, kind: 'conversation',
    capabilities: { streaming: true, vision: false, tools: false },
  },
  'prime-intellect/intellect-4:free': {
    id: 'prime-intellect/intellect-4:free', provider: 'openrouter', enabled: true, kind: 'conversation',
    capabilities: { contextWindow: 1_048_576, maxOutputTokens: 131_072, vision: false, tools: true, structuredJson: true, streaming: true, parallelToolCalls: true },
  },
  'openrouter/free': {
    id: 'openrouter/free', provider: 'openrouter', enabled: true, kind: 'conversation',
    capabilities: { vision: true, tools: true, streaming: true },
  },
  'nvidia/nemotron-3-ultra-550b-a55b': {
    id: 'nvidia/nemotron-3-ultra-550b-a55b', provider: 'nvidia-nim', enabled: true, kind: 'conversation',
    capabilities: { contextWindow: 1_000_000, vision: false, tools: true, streaming: true },
  },
  'nvidia/nemotron-3.5-lightning-30b-a3b': {
    id: 'nvidia/nemotron-3.5-lightning-30b-a3b', provider: 'nvidia-nim', enabled: true, kind: 'conversation',
    capabilities: { contextWindow: 1_000_000, vision: false, tools: true, structuredJson: true, streaming: true },
  },
  'whisper-large-v3': {
    id: 'whisper-large-v3', provider: 'groq', enabled: true, kind: 'audio-transcription',
    capabilities: { contextWindow: 448, vision: false, tools: false, streaming: false },
  },
  'whisper-large-v3-turbo': {
    id: 'whisper-large-v3-turbo', provider: 'groq', enabled: true, kind: 'audio-transcription',
    capabilities: { contextWindow: 448, vision: false, tools: false, streaming: false },
  },
  'canopylabs/orpheus-v1-english': {
    id: 'canopylabs/orpheus-v1-english', provider: 'groq', enabled: true, kind: 'audio-speech',
    capabilities: { contextWindow: 4_000, vision: false, tools: false, streaming: false },
  },
  'canopylabs/orpheus-arabic-saudi': {
    id: 'canopylabs/orpheus-arabic-saudi', provider: 'groq', enabled: true, kind: 'audio-speech',
    capabilities: { contextWindow: 4_000, vision: false, tools: false, streaming: false },
  },
  'meta-llama/llama-prompt-guard-2-22m': {
    id: 'meta-llama/llama-prompt-guard-2-22m', provider: 'groq', enabled: true, kind: 'safety',
    capabilities: { contextWindow: 512, maxOutputTokens: 512, vision: false, tools: false, structuredJson: true, streaming: true },
  },
  'meta-llama/llama-prompt-guard-2-86m': {
    id: 'meta-llama/llama-prompt-guard-2-86m', provider: 'groq', enabled: true, kind: 'safety',
    capabilities: { contextWindow: 512, maxOutputTokens: 512, vision: false, tools: false, structuredJson: true, streaming: true },
  },
};

export const MODEL_ALIASES: Record<string, string[]> = {
  opus: ['gemini-3.8-flash', 'openai/gpt-oss-120b', 'nvidia/nemotron-3-ultra-550b-a55b', 'prime-intellect/intellect-4:free'],
  sonnet: ['qwen/qwen3.8-27b', 'gemini-3.5-flash-lite', 'openai/gpt-oss-20b', 'nvidia/nemotron-3.5-lightning-30b-a3b'],
  haiku: ['openai/gpt-oss-20b', 'gemini-3.5-flash-lite', 'nvidia/nemotron-3.5-lightning-30b-a3b', 'openrouter/free'],
};

const PROVIDER_PREFIXES = ['gemini-ai-studio', 'groq', 'openrouter', 'nvidia-nim'];

function hasVision(request: OpenAIChatRequest) {
  return request.messages.some((message) => Array.isArray(message.content) && message.content.some((part) => part.type === 'image_url'));
}

function hasTools(request: OpenAIChatRequest) {
  return Boolean(request.tools?.length);
}

function estimatedContext(request: OpenAIChatRequest) {
  return Math.ceil(JSON.stringify(request).length / 4) + (request.max_tokens ?? 0);
}

function parseExplicitModel(model: string): { provider?: string; upstreamModel: string } {
  const prefix = PROVIDER_PREFIXES.find((candidate) => model.startsWith(`${candidate}/`));
  return prefix ? { provider: prefix, upstreamModel: model.slice(prefix.length + 1) } : { upstreamModel: model };
}

function supports(spec: ModelSpec, request: OpenAIChatRequest) {
  const capabilities = spec.capabilities;
  return (!hasVision(request) || capabilities.vision) &&
    (!hasTools(request) || capabilities.tools) &&
    (!capabilities.contextWindow || estimatedContext(request) <= capabilities.contextWindow);
}

export function resolveModelRoutes(model: string, request: OpenAIChatRequest): ModelRoute[] {
  const alias = MODEL_ALIASES[model.toLowerCase()];
  if (alias) {
    return alias
      .map((id) => MODEL_REGISTRY[id])
      .filter((spec): spec is ModelSpec => Boolean(spec?.enabled) && spec.kind === 'conversation' && supports(spec, request))
      .map((spec) => ({ provider: spec.provider, upstreamModel: spec.id, capabilities: spec.capabilities }));
  }

  const explicit = parseExplicitModel(model);
  const spec = MODEL_REGISTRY[explicit.upstreamModel];
  if (spec && spec.kind !== 'conversation') return [];
  if (spec && spec.enabled && spec.kind === 'conversation' && (!explicit.provider || explicit.provider === spec.provider) && supports(spec, request)) {
    return [{ provider: spec.provider, upstreamModel: spec.id, capabilities: spec.capabilities }];
  }
  if (spec && !supports(spec, request)) return [];
  return [{ ...explicit }];
}

export function capMaxTokens(request: OpenAIChatRequest, capabilities?: ModelCapabilities): OpenAIChatRequest {
  if (!capabilities?.maxOutputTokens || request.max_tokens === undefined || request.max_tokens <= capabilities.maxOutputTokens) return request;
  return { ...request, max_tokens: capabilities.maxOutputTokens };
}

export function sanitizeProviderParameters(request: OpenAIChatRequest, capabilities?: ModelCapabilities): OpenAIChatRequest {
  if (!capabilities?.unsupportedParameters?.length) return request;
  const sanitized = { ...request };
  for (const parameter of capabilities.unsupportedParameters) delete sanitized[parameter];
  return sanitized;
}

export function modelRegistry(): ModelSpec[] {
  return Object.values(MODEL_REGISTRY).filter((spec) => spec.enabled);
}
