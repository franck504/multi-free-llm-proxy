export type OpenAITextPart = { type: 'text'; text: string };
export type OpenAIImagePart = {
  type: 'image_url';
  image_url: { url: string; detail?: 'auto' | 'low' | 'high' };
};
export type OpenAIMessageContent = string | Array<OpenAITextPart | OpenAIImagePart>;

export type OpenAIToolCall = {
  id: string;
  type: 'function';
  index?: number;
  function: { name: string; arguments: string };
};

export type OpenAIChatMessage = {
  role: 'system' | 'user' | 'assistant' | 'tool';
  content: OpenAIMessageContent | null;
  tool_calls?: OpenAIToolCall[];
  tool_call_id?: string;
};

export type OpenAITool = {
  type: 'function';
  function: { name: string; description?: string; parameters: Record<string, unknown> };
};

export type OpenAIToolChoice =
  | 'none'
  | 'auto'
  | 'required'
  | { type: 'function'; function: { name: string } };

export type OpenAIChatRequest = {
  model: string;
  messages: OpenAIChatMessage[];
  max_tokens?: number;
  temperature?: number;
  top_p?: number;
  top_k?: number;
  stop?: string[];
  tools?: OpenAITool[];
  tool_choice?: OpenAIToolChoice;
  stream?: boolean;
  stream_options?: { include_usage?: boolean };
};

export type OpenAIChatResponse = {
  id: string;
  object: 'chat.completion' | string;
  model: string;
  choices: Array<{
    index: number;
    message: {
      role: 'assistant';
      content: string | null;
      tool_calls?: OpenAIToolCall[];
    };
    finish_reason: string | null;
  }>;
  usage?: {
    prompt_tokens?: number;
    completion_tokens?: number;
    total_tokens?: number;
  };
};

export type OpenAIStreamChunk = {
  id: string;
  object: 'chat.completion.chunk' | string;
  model: string;
  choices: Array<{
    index: number;
    delta: {
      role?: 'assistant';
      content?: string | null;
      tool_calls?: Array<{
        index: number;
        id?: string;
        type?: 'function';
        function?: { name?: string; arguments?: string };
      }>;
    };
    finish_reason: string | null;
  }>;
  usage?: OpenAIChatResponse['usage'];
};
