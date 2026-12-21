import type { AnthropicContentBlock, AnthropicResponse } from '../types/anthropic';
import type { OpenAIChatResponse } from '../types/openai';

function stopReason(reason: string | null | undefined): AnthropicResponse['stop_reason'] {
  if (reason === 'length') return 'max_tokens';
  if (reason === 'tool_calls') return 'tool_use';
  if (reason === 'stop') return 'end_turn';
  if (reason === 'stop_sequence') return 'stop_sequence';
  return null;
}

export function translateOpenAIToAnthropic(
  response: OpenAIChatResponse,
  requestedModel: string,
): AnthropicResponse {
  const choice = response.choices[0];
  const content: AnthropicContentBlock[] = [];
  if (choice?.message.content) content.push({ type: 'text', text: choice.message.content });
  for (const call of choice?.message.tool_calls ?? []) {
    let input: Record<string, unknown> = {};
    try {
      const parsed = JSON.parse(call.function.arguments || '{}');
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) input = parsed as Record<string, unknown>;
    } catch {
      input = {};
    }
    content.push({ type: 'tool_use', id: call.id, name: call.function.name, input });
  }

  return {
    id: `msg_${response.id}`,
    type: 'message',
    role: 'assistant',
    model: requestedModel,
    content,
    stop_reason: stopReason(choice?.finish_reason),
    stop_sequence: null,
    usage: {
      input_tokens: response.usage?.prompt_tokens ?? 0,
      output_tokens: response.usage?.completion_tokens ?? 0,
    },
  };
}
