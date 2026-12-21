import type { AnthropicContentBlock, AnthropicUsage } from '../types/anthropic';
import type { OpenAIStreamChunk } from '../types/openai';

type StreamEvent = { event: string; data: Record<string, unknown> };

function parseSseData(data: string): OpenAIStreamChunk | null {
  if (data === '[DONE]') return null;
  try {
    return JSON.parse(data) as OpenAIStreamChunk;
  } catch {
    return null;
  }
}

function stopReason(reason: string | null | undefined) {
  if (reason === 'length') return 'max_tokens';
  if (reason === 'tool_calls') return 'tool_use';
  if (reason === 'stop') return 'end_turn';
  if (reason === 'stop_sequence') return 'stop_sequence';
  return null;
}

async function* readSse(response: Response): AsyncGenerator<OpenAIStreamChunk | null> {
  if (!response.body) return;
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  try {
    while (true) {
      const { done, value } = await reader.read();
      buffer += decoder.decode(value, { stream: !done });
      const frames = buffer.split(/\r?\n\r?\n/);
      buffer = frames.pop() ?? '';
      for (const frame of frames) {
        const data = frame
          .split(/\r?\n/)
          .filter((line) => line.startsWith('data:'))
          .map((line) => line.slice(5).trim())
          .join('');
        if (data) yield parseSseData(data);
      }
      if (done) break;
    }
    if (buffer.trim()) {
      const data = buffer
        .split(/\r?\n/)
        .filter((line) => line.startsWith('data:'))
        .map((line) => line.slice(5).trim())
        .join('');
      if (data) yield parseSseData(data);
    }
  } finally {
    reader.releaseLock();
  }
}

export async function* translateOpenAIStreamToAnthropic(
  response: Response,
  requestedModel: string,
): AsyncGenerator<StreamEvent> {
  let started = false;
  let messageId = `msg_${crypto.randomUUID()}`;
  let activeTextIndex: number | undefined;
  const toolBlocks = new Map<number, { index: number; id: string; name: string }>();
  let usage: AnthropicUsage = { input_tokens: 0, output_tokens: 0 };
  let finalReason: string | null = null;

  const ensureStarted = (chunk: OpenAIStreamChunk) => {
    if (started) return [];
    started = true;
    messageId = chunk.id ? `msg_${chunk.id}` : messageId;
    return [
      {
        event: 'message_start',
        data: {
          type: 'message_start',
          message: {
            id: messageId,
            type: 'message',
            role: 'assistant',
            model: requestedModel,
            content: [],
            stop_reason: null,
            stop_sequence: null,
            usage,
          },
        },
      },
    ] satisfies StreamEvent[];
  };

  for await (const chunk of readSse(response)) {
    if (!chunk) continue;
    for (const event of ensureStarted(chunk)) yield event;
    if (chunk.usage) {
      usage = {
        input_tokens: chunk.usage.prompt_tokens ?? usage.input_tokens,
        output_tokens: chunk.usage.completion_tokens ?? usage.output_tokens,
      };
    }
    for (const choice of chunk.choices) {
      finalReason = choice.finish_reason ?? finalReason;
      const delta = choice.delta;
      if (delta.content) {
        if (activeTextIndex === undefined) {
          activeTextIndex = toolBlocks.size;
          yield {
            event: 'content_block_start',
            data: { type: 'content_block_start', index: activeTextIndex, content_block: { type: 'text', text: '' } },
          };
        }
        yield {
          event: 'content_block_delta',
          data: { type: 'content_block_delta', index: activeTextIndex, delta: { type: 'text_delta', text: delta.content } },
        };
      }
      for (const call of delta.tool_calls ?? []) {
        let block = toolBlocks.get(call.index);
        if (!block) {
          block = {
            index: toolBlocks.size + (activeTextIndex === undefined ? 0 : 1),
            id: call.id ?? `tool_${call.index}`,
            name: call.function?.name ?? 'unknown_tool',
          };
          toolBlocks.set(call.index, block);
          yield {
            event: 'content_block_start',
            data: {
              type: 'content_block_start',
              index: block.index,
              content_block: { type: 'tool_use', id: block.id, name: block.name, input: {} },
            },
          };
        }
        if (call.function?.arguments) {
          yield {
            event: 'content_block_delta',
            data: { type: 'content_block_delta', index: block.index, delta: { type: 'input_json_delta', partial_json: call.function.arguments } },
          };
        }
      }
    }
  }

  const blockCount = (activeTextIndex === undefined ? 0 : 1) + toolBlocks.size;
  if (activeTextIndex !== undefined) yield { event: 'content_block_stop', data: { type: 'content_block_stop', index: activeTextIndex } };
  for (const block of toolBlocks.values()) yield { event: 'content_block_stop', data: { type: 'content_block_stop', index: block.index } };
  yield {
    event: 'message_delta',
    data: { type: 'message_delta', delta: { stop_reason: stopReason(finalReason), stop_sequence: null }, usage },
  };
  yield { event: 'message_stop', data: { type: 'message_stop', block_count: blockCount } };
}

export type { StreamEvent };
