import {
  corsHeadersForOrigin,
  preflightHeaders,
  rejectResponse,
  resolveAllowedRequestOrigin,
} from '../../lib/codeplugOrigin.ts';

/**
 * RepeaterBook suspended Studio's access on 20 December 2026: its approval did not cover relaying
 * users' tokens through a hosted service. This route never contacts RepeaterBook and never reads
 * the token header. It stays only to give older open tabs and installed Android apps a clear
 * answer. See docs/reference/remote-directories/repeaterbook/README.md.
 *
 * Shown to users word for word by those older versions.
 */
export const REPEATERBOOK_PAUSED_MESSAGE =
  "RepeaterBook search is paused in Codeplug Studio, and a new token won't help. Channels you've already added are safe. Reload or update Studio to read more.";

export async function onRequestOptions(context: { request: Request }): Promise<Response> {
  const origin = resolveAllowedRequestOrigin(context.request);
  if (!origin) {
    return rejectResponse(403, 'Request not allowed from this origin.');
  }

  // Older versions send this header; without it here the browser hides our message from them.
  return new Response(null, {
    status: 204,
    headers: preflightHeaders(origin, 'X-RB-App-Token'),
  });
}

export async function onRequestGet(context: { request: Request }): Promise<Response> {
  const origin = resolveAllowedRequestOrigin(context.request);
  if (!origin) {
    return rejectResponse(403, 'Request not allowed from this origin.');
  }

  // Not 403 or 429: older versions replace the message for the first and wait to retry the second.
  return new Response(
    JSON.stringify({
      status: 'error',
      code: 'integration_suspended',
      message: REPEATERBOOK_PAUSED_MESSAGE,
    }),
    {
      status: 410,
      headers: {
        'Content-Type': 'application/json',
        'Cache-Control': 'no-store',
        ...corsHeadersForOrigin(origin),
      },
    },
  );
}
