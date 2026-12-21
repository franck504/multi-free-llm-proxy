import type { OpenAIChatRequest } from '../types/openai';

export type ProviderResponse = {
  response: Response;
  provider: string;
};

export type ProviderClient = {
  complete(request: OpenAIChatRequest, signal?: AbortSignal): Promise<ProviderResponse>;
};

export class OpenAICompatibleProvider implements ProviderClient {
  readonly name = 'openai-compatible';

  constructor(
    private readonly config: {
      baseUrl: string;
      apiKey: string;
      fetchImpl?: typeof fetch;
    },
  ) {}

  async complete(request: OpenAIChatRequest, signal?: AbortSignal): Promise<ProviderResponse> {
    const baseUrl = this.config.baseUrl.replace(/\/$/, '');
    const response = await (this.config.fetchImpl ?? fetch)(`${baseUrl}/chat/completions`, {
      method: 'POST',
      headers: {
        authorization: `Bearer ${this.config.apiKey}`,
        'content-type': 'application/json',
      },
      body: JSON.stringify(request),
      signal,
    });
    return { response, provider: this.name };
  }
}
