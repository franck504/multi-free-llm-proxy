import type {
  AnthropicContentBlock,
  AnthropicMessage,
  AnthropicMessagesRequest,
  AnthropicSystem,
} from '../types/anthropic';
import type {
  OpenAIChatMessage,
  OpenAIChatRequest,
  OpenAIImagePart,
  OpenAIMessageContent,
  OpenAITool,
} from '../types/openai';

function textFromBlocks(blocks: AnthropicContentBlock[]): string {
  return blocks
    .filter((block): block is Extract<AnthropicContentBlock, { type: 'text' }> => block.type === 'text')
    .map((block) => block.text)
    .join('');
}

function imagePart(block: { source: { type: 'url'; url: string } | { type: 'base64'; media_type: string; data: string } }): OpenAIImagePart {
  const source = block.source;
  return {
    type: 'image_url',
    image_url: {
      url: source.type === 'url' ? source.url : `data:${source.media_type};base64,${source.data}`,
    },
  };
}

function toOpenAIContent(content: string | AnthropicContentBlock[]): OpenAIMessageContent | null {
  if (typeof content === 'string') return content;

  const parts: Array<{ type: 'text'; text: string } | OpenAIImagePart> = [];
  for (const block of content) {
    if (block.type === 'text' && typeof (block as { text?: unknown }).text === 'string') {
      parts.push({ type: 'text', text: (block as { text: string }).text });
    }
    if (block.type === 'image' && 'source' in block) {
      parts.push(imagePart(block as { source: { type: 'url'; url: string } | { type: 'base64'; media_type: string; data: string } }));
    }
  }
  return parts.length === 0 ? null : parts.length === 1 && parts[0].type === 'text' ? parts[0].text : parts;
}

function assistantToolCalls(blocks: AnthropicContentBlock[]) {
  return blocks
    .filter((block): block is Extract<AnthropicContentBlock, { type: 'tool_use' }> => block.type === 'tool_use')
    .map((block) => ({
      id: block.id,
      type: 'function' as const,
      function: { name: block.name, arguments: JSON.stringify(block.input ?? {}) },
    }));
}

function messageToOpenAI(message: AnthropicMessage): OpenAIChatMessage[] {
  const blocks = typeof message.content === 'string' ? undefined : message.content;
  if (message.role === 'assistant' && blocks?.some((block) => block.type === 'tool_use')) {
    return [
      {
        role: 'assistant',
        content: toOpenAIContent(message.content),
        tool_calls: assistantToolCalls(blocks),
      },
    ];
  }

  if (message.role === 'user' && blocks?.some((block) => block.type === 'tool_result')) {
    const results = blocks.filter(
      (block): block is Extract<AnthropicContentBlock, { type: 'tool_result' }> => block.type === 'tool_result',
    );
    const otherContent = blocks.filter((block) => block.type !== 'tool_result');
    const messages: OpenAIChatMessage[] = results.map((result) => ({
      role: 'tool',
      tool_call_id: result.tool_use_id,
      content:
        typeof result.content === 'string'
          ? result.content
          : result.content
            ? textFromBlocks(result.content)
            : '',
    }));
    if (otherContent.length > 0) {
      messages.unshift({ role: 'user', content: toOpenAIContent(otherContent) });
    }
    return messages;
  }

  return [{ role: message.role, content: toOpenAIContent(message.content) }];
}

function systemToOpenAI(system: AnthropicSystem | undefined): OpenAIChatMessage | undefined {
  if (!system) return undefined;
  return { role: 'system', content: typeof system === 'string' ? system : textFromBlocks(system) };
}

function toolsToOpenAI(tools: AnthropicMessagesRequest['tools']): OpenAITool[] | undefined {
  if (!tools?.length) return undefined;
  return tools.map((tool) => ({
    type: 'function',
    function: {
      name: tool.name,
      ...(tool.description ? { description: tool.description } : {}),
      parameters: tool.input_schema,
    },
  }));
}

export function translateAnthropicToOpenAI(request: AnthropicMessagesRequest): OpenAIChatRequest {
  const messages = request.messages.flatMap(messageToOpenAI);
  const system = systemToOpenAI(request.system);
  if (system) messages.unshift(system);
  const requestedStreamOptions = request.stream_options as { include_usage?: unknown } | undefined;

  const translated: OpenAIChatRequest = {
    model: request.model,
    messages,
    max_tokens: request.max_tokens,
    temperature: request.temperature,
    top_p: request.top_p,
    top_k: request.top_k,
    stop: request.stop_sequences,
    tools: toolsToOpenAI(request.tools),
    stream: request.stream === true,
    stream_options:
      request.stream === true
        ? { include_usage: requestedStreamOptions?.include_usage !== false }
        : undefined,
  };

  if (request.tool_choice?.type === 'auto') translated.tool_choice = 'auto';
  if (request.tool_choice?.type === 'any') translated.tool_choice = 'required';
  if (request.tool_choice?.type === 'tool') {
    translated.tool_choice = { type: 'function', function: { name: request.tool_choice.name } };
  }

  return Object.fromEntries(Object.entries(translated).filter(([, value]) => value !== undefined)) as OpenAIChatRequest;
}
