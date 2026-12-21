import { describe, expect, it } from 'vitest';
import { translateAnthropicToOpenAI } from '../src/translator/anthropic-to-openai';
import { translateOpenAIToAnthropic } from '../src/translator/openai-to-anthropic';
import { translateOpenAIStreamToAnthropic } from '../src/streaming/openai-to-anthropic';
import { standardResponse, streamChunks, toolResponse } from './fixtures/openai-responses';

describe('Anthropic to OpenAI translation', () => {
  it('requests usage in streaming mode', () => {
    const result = translateAnthropicToOpenAI({
      model: 'haiku',
      max_tokens: 50,
      stream: true,
      messages: [{ role: 'user', content: 'Bonjour' }],
    });

    expect(result.stream_options).toEqual({ include_usage: true });
  });

  it('translates system, images, tools and tool results', () => {
    const result = translateAnthropicToOpenAI({
      model: 'sonnet',
      max_tokens: 300,
      system: [{ type: 'text', text: 'Tu es utile.' }],
      tools: [{ name: 'get_weather', description: 'Météo', input_schema: { type: 'object' } }],
      messages: [
        {
          role: 'user',
          content: [
            { type: 'text', text: 'Regarde cette image.' },
            { type: 'image', source: { type: 'base64', media_type: 'image/png', data: 'abc' } },
          ],
        },
        {
          role: 'assistant',
          content: [{ type: 'tool_use', id: 'call_1', name: 'get_weather', input: { city: 'Paris' } }],
        },
        {
          role: 'user',
          content: [{ type: 'tool_result', tool_use_id: 'call_1', content: '20°C' }],
        },
      ],
    });

    expect(result.messages[0]).toEqual({ role: 'system', content: 'Tu es utile.' });
    expect(result.messages[1].content).toEqual([
      { type: 'text', text: 'Regarde cette image.' },
      { type: 'image_url', image_url: { url: 'data:image/png;base64,abc' } },
    ]);
    expect(result.messages[2].tool_calls?.[0].function.name).toBe('get_weather');
    expect(result.messages[3]).toEqual({ role: 'tool', tool_call_id: 'call_1', content: '20°C' });
    expect(result.tools?.[0].function.parameters).toEqual({ type: 'object' });
  });

  it('preserves multiple assistant tool calls for parallel-capable models', () => {
    const result = translateAnthropicToOpenAI({
      model: 'sonnet',
      max_tokens: 100,
      messages: [{
        role: 'assistant',
        content: [
          { type: 'tool_use', id: 'call_1', name: 'weather', input: { city: 'Paris' } },
          { type: 'tool_use', id: 'call_2', name: 'calendar', input: { day: 'Monday' } },
        ],
      }],
    });

    expect(result.messages[0].tool_calls).toHaveLength(2);
    expect(result.messages[0].tool_calls?.map((call) => call.id)).toEqual(['call_1', 'call_2']);
  });
});

describe('OpenAI to Anthropic translation', () => {
  it('translates a standard response and preserves the requested model', () => {
    const result = translateOpenAIToAnthropic(standardResponse, 'sonnet');
    expect(result.id).toBe('msg_chatcmpl_fixture');
    expect(result.model).toBe('sonnet');
    expect(result.content).toEqual([{ type: 'text', text: 'Bonjour depuis le fournisseur.' }]);
    expect(result.stop_reason).toBe('end_turn');
    expect(result.usage).toEqual({ input_tokens: 12, output_tokens: 6 });
  });

  it('translates tool calls into tool_use blocks', () => {
    const result = translateOpenAIToAnthropic(toolResponse, 'opus');
    expect(result.stop_reason).toBe('tool_use');
    expect(result.content).toEqual([
      { type: 'tool_use', id: 'call_fixture', name: 'get_weather', input: { city: 'Paris' } },
    ]);
  });
});

describe('OpenAI streaming translation', () => {
  it('emits Anthropic message and content events', async () => {
    const payload = `${streamChunks.map((chunk) => `data: ${JSON.stringify(chunk)}\n\n`).join('')}data: [DONE]\n\n`;
    const response = new Response(payload, { headers: { 'content-type': 'text/event-stream' } });
    const events = [];
    for await (const event of translateOpenAIStreamToAnthropic(response, 'haiku')) events.push(event);

    expect(events.map((event) => event.event)).toEqual([
      'message_start',
      'content_block_start',
      'content_block_delta',
      'content_block_delta',
      'content_block_stop',
      'message_delta',
      'message_stop',
    ]);
    expect(events[1].data.content_block).toEqual({ type: 'text', text: '' });
    expect(events[5].data.delta).toEqual({ stop_reason: 'end_turn', stop_sequence: null });
  });
});
