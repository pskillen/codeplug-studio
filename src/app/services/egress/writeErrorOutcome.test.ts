import { describe, expect, it, vi } from 'vitest';
import {
  RadioInterlockError,
  RadioTimeoutError,
  RadioWrongIdentError,
  adviseRadioError,
} from '@integrations/radio-io/kit/errors.ts';
import { RadioClosedError, RadioLinkAuthError } from '@integrations/radio-io/kit/errors.ts';
import { UV5R_MINI_NUS_LINK } from '@integrations/radio-io/radios/uv5r-mini/bleLinks.ts';
import {
  UV5R_MINI_OPEN_LINK_REFUSAL,
  Uv5rMiniLinkMismatchError,
} from '@integrations/radio-io/radios/uv5r-mini/writeInterlock.ts';
import { OpenGd77WriteNackError } from '@integrations/radio-io/radios/opengd77/writeErrors.ts';
import {
  classifyWriteError,
  reportWriteError,
  retryLabelFor,
  sentStateLabel,
  type WriteErrorContext,
} from './writeErrorOutcome.ts';

function ctx(partial: Partial<WriteErrorContext> = {}): WriteErrorContext {
  return {
    phase: 'read',
    transmitStarted: false,
    userCancelled: false,
    radioLabel: 'Test Radio',
    profileId: 'radio-io-test',
    ...partial,
  };
}

describe('classifyWriteError', () => {
  it('picker NotFoundError while connecting is cancelled with the no-port wording', () => {
    const err = new Error('cancelled');
    err.name = 'NotFoundError';
    const outcome = classifyWriteError(err, ctx({ phase: 'connect' }));
    expect(outcome.kind).toBe('cancelled');
    expect(outcome.message).toBe(
      'No port chosen, so nothing happened. Press Read & write to choose again.',
    );
  });

  it('NotFoundError after connect is an error', () => {
    const err = new Error('gone');
    err.name = 'NotFoundError';
    const outcome = classifyWriteError(err, ctx({ phase: 'read' }));
    expect(outcome.kind).toBe('error');
  });

  it('WriteCancelledError on Review is cancelled with the Review wording', () => {
    const err = new Error('n/a');
    err.name = 'WriteCancelledError';
    const outcome = classifyWriteError(err, ctx({ phase: 'review' }));
    expect(outcome.kind).toBe('cancelled');
    expect(outcome.message).toBe('Write cancelled. Nothing was written.');
  });

  it('user abort during the read is cancelled', () => {
    const err = new Error('aborted');
    const outcome = classifyWriteError(err, ctx({ userCancelled: true, phase: 'read' }));
    expect(outcome.kind).toBe('cancelled');
    expect(outcome.message).toBe('Read cancelled. Nothing was written.');
  });

  it('user abort after transmit is an error that may hold part', () => {
    const err = new Error('aborted');
    const outcome = classifyWriteError(
      err,
      ctx({ userCancelled: true, transmitStarted: true, phase: 'write' }),
    );
    expect(outcome.kind).toBe('error');
    expect(outcome.retry).toBe('rewrite');
    expect(outcome.sent).toBe('may-hold-part');
  });

  it('explicit retry and sent win', () => {
    const err = adviseRadioError(new RadioInterlockError('nope'), {
      retry: 'none',
      sent: 'nothing-saved',
    });
    const outcome = classifyWriteError(err, ctx({ transmitStarted: true }));
    expect(outcome.retry).toBe('none');
    expect(outcome.sent).toBe('nothing-saved');
  });

  it('RadioInterlockError without retry is none', () => {
    const err = new RadioInterlockError('blocked');
    const outcome = classifyWriteError(err, ctx({ transmitStarted: true }));
    expect(outcome.retry).toBe('none');
  });

  it('a UV-5R Mini link mismatch before transmit shows its copy verbatim, no retry, nothing sent', () => {
    const err = new Uv5rMiniLinkMismatchError(0x0000, UV5R_MINI_OPEN_LINK_REFUSAL);
    for (const link of ['ble', undefined] as const) {
      const outcome = classifyWriteError(
        err,
        ctx({ phase: 'write', link, transmitStarted: false }),
      );
      expect(outcome.kind).toBe('error');
      expect(outcome.message).toBe(UV5R_MINI_OPEN_LINK_REFUSAL);
      expect(outcome.retry).toBe('none');
      expect(outcome.sent).toBe('nothing-sent');
    }
  });

  it('before transmit defaults to reconnect and nothing sent', () => {
    const err = new Error('timeout');
    const outcome = classifyWriteError(err, ctx({ transmitStarted: false }));
    expect(outcome.retry).toBe('reconnect');
    expect(outcome.sent).toBe('nothing-sent');
  });

  it('after transmit defaults to rewrite and may hold part', () => {
    const err = new Error('closed');
    const outcome = classifyWriteError(err, ctx({ transmitStarted: true }));
    expect(outcome.retry).toBe('rewrite');
    expect(outcome.sent).toBe('may-hold-part');
  });

  it('a Bluetooth ident timeout gets the link copy; serial keeps its message', () => {
    const err = new RadioWrongIdentError('UV-5R Mini ident failed: Timeout', {
      cause: new RadioTimeoutError('Timeout'),
    });
    err.linkHint =
      "Check that Wireless Cps is on in the radio's menu, keep the radio close, and try again.";
    const ble = classifyWriteError(err, ctx({ link: 'ble', phase: 'connect' }));
    expect(ble.message).toBe(
      "The radio didn't answer over Bluetooth. Check that Wireless Cps is on in the radio's menu, keep the radio close, and try again. Nothing was written.",
    );
    expect(classifyWriteError(err, ctx({ phase: 'connect' })).message).toBe(
      'UV-5R Mini ident failed: Timeout',
    );
    const noHint = new RadioWrongIdentError('x', { cause: new RadioTimeoutError('Timeout') });
    expect(classifyWriteError(noHint, ctx({ link: 'ble', phase: 'connect' })).message).toBe(
      "The radio didn't answer over Bluetooth. Check that the radio is on and close, and try again. Nothing was written.",
    );
    const plain = new RadioWrongIdentError('UV-5R Mini ident failed: nope');
    expect(classifyWriteError(plain, ctx({ link: 'ble' })).message).toBe(plain.message);
  });

  it('module debug text is kept', () => {
    const err = new RadioInterlockError('x');
    err.debugText = 'module trace';
    const outcome = classifyWriteError(err, ctx());
    expect(outcome.debugText).toBe('module trace');
  });

  it('OpenGd77WriteNackError debug text is kept', () => {
    const err = new OpenGd77WriteNackError({
      phase: 'codeplug',
      command: 'set-sector',
      sectorAbs: 0,
      offset: 0,
      sectorIndex: 1,
      sectorsTotal: 1,
    });
    err.debugText = 'trace';
    const outcome = classifyWriteError(err, ctx());
    expect(outcome.debugText).toBe('trace');
  });

  it('fallback debug text is never empty and names phase, radio and profile', () => {
    const err = new Error('oops');
    const outcome = classifyWriteError(
      err,
      ctx({ phase: 'write', stage: 'Upload', build: { version: 'v0', env: 'test' } }),
    );
    expect(outcome.debugText.length).toBeGreaterThan(0);
    expect(outcome.debugText).toContain('phase: write');
    expect(outcome.debugText).toContain('radio: Test Radio');
    expect(outcome.debugText).toContain('profile: radio-io-test');
    expect(outcome.debugText).toContain('studio: v0 (test)');
  });
});

describe('reportWriteError', () => {
  it('reportWriteError logs every error', () => {
    const spy = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const outcome = classifyWriteError(new Error('fail'), ctx());
    reportWriteError(outcome);
    expect(spy).toHaveBeenCalledWith('[radio-write]', outcome.message, outcome.debugText);
    spy.mockRestore();
  });

  it('reportWriteError is silent for cancelled', () => {
    const spy = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const err = new Error('n/a');
    err.name = 'WriteCancelledError';
    reportWriteError(classifyWriteError(err, ctx({ phase: 'review' })));
    expect(spy).not.toHaveBeenCalled();
    spy.mockRestore();
  });
});

describe('retryLabelFor', () => {
  it('retry labels', () => {
    const base = classifyWriteError(new Error('x'), ctx());
    expect(retryLabelFor({ ...base, retry: 'none' }, 'write')).toBeNull();
    expect(retryLabelFor({ ...base, retry: 'reconnect' }, 'write')).toBe('Reconnect and try again');
    expect(retryLabelFor({ ...base, retry: 'rewrite' }, 'write')).toBe('Write again');
    expect(retryLabelFor({ ...base, retry: 'rewrite' }, 'check')).toBe('Check again');
    expect(retryLabelFor({ ...base, retry: 'rewrite' }, 'keps')).toBe('Write keps again');
    const ident = classifyWriteError(new RadioWrongIdentError(), ctx());
    expect(retryLabelFor(ident, 'connect')).toBe('Connect again');
  });
});

describe('sentStateLabel', () => {
  it('sent state labels', () => {
    expect(sentStateLabel('nothing-sent')).toBe('Nothing sent');
    expect(sentStateLabel('nothing-saved')).toBe('Nothing saved');
    expect(sentStateLabel('may-hold-part')).toBe('May hold part of the write');
  });
});

describe('classifyWriteError over Bluetooth', () => {
  it('a chooser cancel is cancelled with the no-radio wording, even in a read phase', () => {
    const err = new Error('cancelled');
    err.name = 'NotFoundError';
    const outcome = classifyWriteError(err, ctx({ phase: 'read', link: 'ble' }));
    expect(outcome.kind).toBe('cancelled');
    expect(outcome.message).toBe('No radio chosen, so nothing happened.');
    const serial = classifyWriteError(err, ctx({ phase: 'read' }));
    expect(serial.kind).toBe('error');
  });

  it('a link drop before transmit explains what to do', () => {
    const outcome = classifyWriteError(new RadioClosedError(), ctx({ link: 'ble' }));
    expect(outcome.kind).toBe('error');
    expect(outcome.message).toBe(
      'The Bluetooth link dropped. Nothing was written. Move closer to the radio, keep this screen on, and try again.',
    );
    const serial = classifyWriteError(new RadioClosedError(), ctx());
    expect(serial.message).toBe('Serial pipe closed unexpectedly.');
  });

  it('a pairing refusal shows the radio own pairing copy', () => {
    const msg = `The radio wants pairing first. ${UV5R_MINI_NUS_LINK.pairingHint}`;
    const outcome = classifyWriteError(new RadioLinkAuthError(msg), ctx({ link: 'ble' }));
    expect(outcome).toMatchObject({ kind: 'error', retry: 'reconnect', sent: 'nothing-sent' });
    expect(outcome.message).toBe(msg);
  });

  it('a pairing refusal says the radio wants pairing first', () => {
    const outcome = classifyWriteError(new RadioLinkAuthError(), ctx({ link: 'ble' }));
    expect(outcome.message).toBe('The radio wants pairing first.');
    expect(outcome.code).toBe('linkAuth');
  });
});

describe('classifyWriteError, Bluetooth Write', () => {
  it('a chooser cancel while connecting says to press Read & write again', () => {
    const err = new Error('cancelled');
    err.name = 'NotFoundError';
    const outcome = classifyWriteError(err, ctx({ phase: 'connect', link: 'ble' }));
    expect(outcome.kind).toBe('cancelled');
    expect(outcome.message).toBe(
      'No radio chosen, so nothing happened. Press Read & write to choose again.',
    );
  });

  it('a drop after transmit may hold part of the write and advises Write again', () => {
    const outcome = classifyWriteError(
      new RadioClosedError(),
      ctx({ phase: 'write', link: 'ble', transmitStarted: true }),
    );
    expect(outcome.kind).toBe('error');
    expect(outcome.retry).toBe('rewrite');
    expect(outcome.sent).toBe('may-hold-part');
    expect(outcome.message).toContain('The Bluetooth link dropped during the write');
    const serial = classifyWriteError(
      new RadioClosedError(),
      ctx({ phase: 'write', transmitStarted: true }),
    );
    expect(serial.message).toBe('Serial pipe closed unexpectedly.');
  });
});

describe('classifyWriteError, after the upload finished', () => {
  const finished = (partial: Partial<WriteErrorContext> = {}) =>
    ctx({ phase: 'check', link: 'ble', transmitStarted: true, uploadFinished: true, ...partial });

  it('a Check write drop says the write finished, with the reason, not a partial codeplug', () => {
    const outcome = classifyWriteError(new RadioClosedError('Link closed.'), finished());
    expect(outcome.kind).toBe('error');
    expect(outcome.sent).toBe('write-complete');
    expect(outcome.message).toBe(
      "The write finished. Studio couldn't reconnect to check it: Link closed. Press Check write to try again, or read the radio to check it.",
    );
    expect(outcome.message).not.toMatch(/part of|Write again/);
    expect(sentStateLabel(outcome.sent)).toBe('Write finished');
  });

  it('serial uses the same rule, and a reloaded check (no transmit flag) too', () => {
    const outcome = classifyWriteError(
      new RadioTimeoutError('No answer'),
      ctx({ phase: 'check', transmitStarted: false, uploadFinished: true }),
    );
    expect(outcome.sent).toBe('write-complete');
    expect(outcome.message).toContain("couldn't reconnect to check it: No answer.");
  });

  it('Cancel during the restart wait says the write had finished', () => {
    const outcome = classifyWriteError(
      new Error('aborted'),
      finished({ userCancelled: true, stage: undefined }),
    );
    expect(outcome.message).toBe('Check write cancelled. The write had finished.');
    expect(outcome.sent).toBe('write-complete');
  });

  it('Cancel after the first W but before the upload finished keeps the partial copy', () => {
    const outcome = classifyWriteError(
      new Error('aborted'),
      ctx({ phase: 'write', link: 'ble', transmitStarted: true, userCancelled: true }),
    );
    expect(outcome.message).toBe(
      'Write stopped by Cancel after data was sent. The radio may hold part of the write.',
    );
  });

  it('Cancel before the first W says nothing was written', () => {
    const write = classifyWriteError(
      new Error('aborted'),
      ctx({ phase: 'write', link: 'ble', userCancelled: true }),
    );
    expect(write.kind).toBe('cancelled');
    expect(write.message).toBe('Write cancelled. Nothing was written.');
    const restore = classifyWriteError(
      new Error('aborted'),
      ctx({ phase: 'restore', link: 'ble', userCancelled: true }),
    );
    expect(restore.message).toBe('Restore cancelled. Nothing was written.');
  });

  it('a drop before the first W keeps the nothing-written copy', () => {
    const outcome = classifyWriteError(
      new RadioClosedError(),
      ctx({ phase: 'write', link: 'ble', transmitStarted: false }),
    );
    expect(outcome.message).toContain('Nothing was written');
    expect(outcome.sent).toBe('nothing-sent');
  });

  it('Restore partial copy says Restore again, and the retry label follows', () => {
    const outcome = classifyWriteError(
      new RadioClosedError(),
      ctx({ phase: 'restore', link: 'ble', transmitStarted: true }),
    );
    expect(outcome.message).toContain('press Restore again: a new Restore rewrites every block');
    expect(outcome.message).not.toContain('Write again');
    expect(retryLabelFor(outcome, 'restore')).toBe('Restore again');
  });
});
