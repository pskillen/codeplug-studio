import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ALLOWED_LOCAL_DEV_ORIGIN } from '../../lib/codeplugOrigin.ts';
import { onRequestGet, onRequestOptions, REPEATERBOOK_PAUSED_MESSAGE } from './export.ts';

const URL_NA = 'https://codeplug.mm9pdy.net/api/repeaterbook/export?region=na&callsign=W6TEST';

function request(headers: Record<string, string> = { Origin: ALLOWED_LOCAL_DEV_ORIGIN }): Request {
  return new Request(URL_NA, { headers });
}

const fetchMock = vi.fn();

beforeEach(() => {
  fetchMock.mockReset();
  vi.stubGlobal('fetch', fetchMock);
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('RepeaterBook export route while suspended', () => {
  it('answers with the paused message and never contacts RepeaterBook, even with a token', async () => {
    const response = await onRequestGet({
      request: request({ Origin: ALLOWED_LOCAL_DEV_ORIGIN, 'X-RB-App-Token': 'rbuapp_test' }),
    });

    expect(fetchMock).not.toHaveBeenCalled();
    expect(response.status).toBe(410);
    expect(response.headers.get('Access-Control-Allow-Origin')).toBe(ALLOWED_LOCAL_DEV_ORIGIN);
    expect(response.headers.get('Cache-Control')).toBe('no-store');
    expect(await response.json()).toEqual({
      status: 'error',
      code: 'integration_suspended',
      message: REPEATERBOOK_PAUSED_MESSAGE,
    });
  });

  it('gives the same answer without a token, so nobody is asked for one', async () => {
    const response = await onRequestGet({ request: request() });
    expect(response.status).toBe(410);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('still passes preflight so older versions can read the message', async () => {
    const response = await onRequestOptions({ request: request() });
    expect(response.status).toBe(204);
    expect(response.headers.get('Access-Control-Allow-Headers')).toBe('X-RB-App-Token');
  });

  it('rejects an unrecognised origin', async () => {
    const evil = { request: request({ Origin: 'https://evil.com' }) };
    expect((await onRequestGet(evil)).status).toBe(403);
    expect((await onRequestOptions(evil)).status).toBe(403);
  });
});
