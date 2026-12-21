import type { OpenAIChatResponse, OpenAIStreamChunk } from '../../src/types/openai';

export const standardResponse: OpenAIChatResponse = {
  id: 'chatcmpl_fixture',
  object: 'chat.completion',
  model: 'provider-model',
  choices: [
    {
      index: 0,
      message: { role: 'assistant', content: 'Bonjour depuis le fournisseur.' },
      finish_reason: 'stop',
    },
  ],
  usage: { prompt_tokens: 12, completion_tokens: 6, total_tokens: 18 },
};

export const toolResponse: OpenAIChatResponse = {
  id: 'chatcmpl_tool_fixture',
  object: 'chat.completion',
  model: 'provider-model',
  choices: [
    {
      index: 0,
      message: {
        role: 'assistant',
        content: null,
        tool_calls: [
          { id: 'call_fixture', type: 'function', function: { name: 'get_weather', arguments: '{"city":"Paris"}' } },
        ],
      },
      finish_reason: 'tool_calls',
    },
  ],
  usage: { prompt_tokens: 20, completion_tokens: 8, total_tokens: 28 },
};

export const streamChunks: OpenAIStreamChunk[] = [
  {
    id: 'chatcmpl_stream_fixture',
    object: 'chat.completion.chunk',
    model: 'provider-model',
    choices: [{ index: 0, delta: { role: 'assistant', content: 'Bonjour' }, finish_reason: null }],
  },
  {
    id: 'chatcmpl_stream_fixture',
    object: 'chat.completion.chunk',
    model: 'provider-model',
    choices: [{ index: 0, delta: { content: ' en streaming.' }, finish_reason: null }],
  },
  {
    id: 'chatcmpl_stream_fixture',
    object: 'chat.completion.chunk',
    model: 'provider-model',
    choices: [{ index: 0, delta: {}, finish_reason: 'stop' }],
    usage: { prompt_tokens: 10, completion_tokens: 4, total_tokens: 14 },
  },
];
