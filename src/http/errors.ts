import type { AnthropicErrorResponse, AnthropicErrorType } from '../types/anthropic';

export function errorTypeForStatus(status: number): AnthropicErrorType {
  if (status === 401) return 'authentication_error';
  if (status === 403) return 'permission_error';
  if (status === 404) return 'not_found_error';
  if (status === 429) return 'rate_limit_error';
  if (status >= 500) return 'api_error';
  return 'invalid_request_error';
}

export function anthropicError(
  status: number,
  message: string,
  type = errorTypeForStatus(status),
  retryAfterSeconds = 1,
): Response {
  const body: AnthropicErrorResponse = { type: 'error', error: { type, message } };
  const headers = new Headers({ 'content-type': 'application/json' });
  if (status === 429) headers.set('retry-after', String(Math.max(1, retryAfterSeconds)));
  return new Response(JSON.stringify(body), { status, headers });
}

export async function upstreamError(response: Response): Promise<Response> {
  let message = `Upstream provider returned HTTP ${response.status}`;
  try {
    const body = (await response.clone().json()) as { error?: { message?: string } };
    if (body.error?.message) message = body.error.message;
  } catch {
    // Keep the generic message: upstream errors must not leak raw response bodies.
  }
  const retryAfter = response.headers.get('retry-after');
  const seconds = retryAfter && Number.isFinite(Number(retryAfter)) ? Math.max(1, Math.ceil(Number(retryAfter))) : 1;
  return anthropicError(response.status, message, errorTypeForStatus(response.status), seconds);
}
