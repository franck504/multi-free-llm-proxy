import type { OpenAIChatRequest } from '../types/openai';

export type AccountStatus = 'active' | 'disabled' | 'invalid';

export type AccountLimits = {
  rpm?: number;
  rpd?: number;
  tpm?: number;
};

export type GlobalQuotaLimits = Pick<AccountLimits, 'rpm' | 'rpd'>;

export type ProviderAccount = {
  id: string;
  provider: string;
  email?: string;
  baseUrl: string;
  apiKey: string;
  status?: AccountStatus;
  limits?: AccountLimits;
};

export type QuotaAccount = Pick<ProviderAccount, 'id' | 'status' | 'limits'>;

export type QuotaReservation = {
  accountId: string;
  model: string;
  reservedTokens: number;
  reservedAt: number;
};

export type QuotaHints = {
  remainingRequests?: number;
  remainingTokens?: number;
  resetRequestsSeconds?: number;
  resetTokensSeconds?: number;
};

export type QuotaStatus = {
  accountId: string;
  model: string;
  rpmUsed: number;
  rpdUsed: number;
  tpmUsed: number;
  cooldownUntil: number | null;
  circuit: 'closed' | 'open';
  invalid: boolean;
};

export type RoutedResponse = {
  response: Response;
  provider: string;
  accountId: string;
  modelId?: string;
  attempts: number;
};

export type PoolEnvironment = {
  ACCOUNT_POOL_JSON?: string;
  ACCOUNT_POOL?: ProviderAccount[];
  OPENAI_API_KEY?: string;
  OPENAI_BASE_URL?: string;
  DEFAULT_MODEL?: string;
  MAX_ATTEMPTS?: string;
  TTFT_TIMEOUT_MS?: string;
  QUOTA?: DurableObjectNamespace;
  DB?: D1Database;
  MASTER_KEY?: string;
  ADMIN_PASSWORD_HASH?: string;
  SESSION_SECRET?: string;
  ADMIN_SESSION_TTL_SECONDS?: string;
  GLOBAL_RPM_LIMIT?: string;
  GLOBAL_RPD_LIMIT?: string;
  ASSETS?: Fetcher;
};

export type CompletionRequest = OpenAIChatRequest;
