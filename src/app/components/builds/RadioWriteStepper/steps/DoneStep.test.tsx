import { fireEvent, render, screen } from '@testing-library/react';
import { MantineProvider } from '@mantine/core';
import { describe, expect, it, vi } from 'vitest';
import type { WriteSummary } from '../types.ts';
import { demoFlowView, demoStepperConfig, noopActions } from '../stepperDemo.ts';
import { DoneBody } from './DoneStep.tsx';
import { RestartCheckBody } from './RestartCheckStep.tsx';

function makeSummary(overrides: Partial<WriteSummary> = {}): WriteSummary {
  return {
    codeplugWritten: false,
    contactsWritten: false,
    settingsChanged: null,
    settingsTicked: false,
    channelCount: 0,
    kepsResult: null,
    kepsUnitNoun: null,
    kepsTicked: true,
    kepsError: null,
    warnings: [],
    checkStatus: 'none',
    checkResult: null,
    identity: null,
    writeTimings: null,
    ...overrides,
  };
}

function renderDone(summary: WriteSummary) {
  return render(
    <MantineProvider>
      <DoneBody
        config={demoStepperConfig({ radioLabel: 'Test radio' })}
        view={demoFlowView({ summary })}
        actions={noopActions(() => () => {})}
      />
    </MantineProvider>,
  );
}

describe('DoneBody keps summary', () => {
  it('says satellites and read-back for a RadioFoundry write', () => {
    renderDone(
      makeSummary({
        kepsUnitNoun: 'satellite',
        kepsResult: {
          written: 2,
          readBack: 'matched',
          skipped: [],
          skippedTransmitters: [],
        },
      }),
    );
    expect(
      screen.getByText(
        'Satellite keps written: 2 satellites. The radio read them back and they match.',
      ),
    ).toBeTruthy();
  });

  it('shows keps debug details collapsed on Done', () => {
    renderDone(
      makeSummary({
        kepsResult: {
          written: 2,
          debugText: 'frames: 0 INFO',
          skipped: [],
          skippedTransmitters: [],
        },
      }),
    );
    expect(screen.queryByText('frames: 0 INFO')).toBeNull();
    fireEvent.click(screen.getByText('Debug details'));
    expect(screen.getByText('frames: 0 INFO')).toBeTruthy();
  });

  it('copies keps debug text', async () => {
    const writeText = vi.fn(async () => {});
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
    renderDone(
      makeSummary({
        kepsResult: {
          written: 2,
          debugText: 'frames: 0 INFO',
          skipped: [],
          skippedTransmitters: [],
        },
      }),
    );
    fireEvent.click(screen.getByText('Debug details'));
    fireEvent.click(screen.getByText('Copy debug text'));
    expect(writeText).toHaveBeenCalledWith('frames: 0 INFO');
    expect(await screen.findByText('Copied')).toBeTruthy();
  });

  it('keeps "transmitter" for a radio without readBack', () => {
    renderDone(
      makeSummary({
        kepsUnitNoun: 'transmitter',
        kepsResult: {
          written: 3,
          skipped: [],
          skippedTransmitters: [],
        },
      }),
    );
    expect(screen.getByText('Satellite keps written: 3 transmitters.')).toBeTruthy();
    expect(screen.queryByText(/read them back/)).toBeNull();
  });

  it('names skipped rows by satellite and transmitter', () => {
    renderDone(
      makeSummary({
        kepsResult: {
          written: 1,
          skipped: [
            {
              satelliteId: 'sat-b',
              reason: 'out of band',
              label: 'AO-27',
            },
          ],
          skippedTransmitters: [
            {
              satelliteId: 'sat-a',
              transmitterId: 'tx-extra',
              reason: 'not chosen',
              label: 'SO-50 / SSTV',
            },
          ],
        },
      }),
    );
    expect(screen.getByText('Satellite data left out · 2')).toBeTruthy();
    fireEvent.click(screen.getByText('Satellite data left out · 2'));
    expect(screen.getByText('AO-27')).toBeTruthy();
    expect(screen.getByText('out of band')).toBeTruthy();
    expect(screen.getByText('SO-50 / SSTV')).toBeTruthy();
    expect(screen.getByText('not chosen')).toBeTruthy();
  });

  it('falls back to ids when a row has no label', () => {
    renderDone(
      makeSummary({
        kepsResult: {
          written: 0,
          skipped: [{ satelliteId: 'sat-x', reason: 'no FM pair' }],
          skippedTransmitters: [
            {
              satelliteId: 'sat-y',
              transmitterId: 'tx-z',
              reason: 'unsupported mode',
            },
          ],
        },
      }),
    );
    expect(screen.getByText('Satellite data left out · 2')).toBeTruthy();
    fireEvent.click(screen.getByText('Satellite data left out · 2'));
    expect(screen.getByText('sat-x')).toBeTruthy();
    expect(screen.getByText('no FM pair')).toBeTruthy();
    expect(screen.getByText('sat-y / tx-z')).toBeTruthy();
    expect(screen.getByText('unsupported mode')).toBeTruthy();
  });
});

describe('DoneBody radio note', () => {
  it('shows what the radio’s Review gate says after the write, and nothing without it', () => {
    const { unmount } = renderDone(makeSummary({ radioNote: 'The check is good.' }));
    expect(screen.getByTestId('write-stepper-radio-note')).toHaveTextContent('The check is good.');
    unmount();
    renderDone(makeSummary());
    expect(screen.queryByTestId('write-stepper-radio-note')).toBeNull();
  });
});

describe('DoneBody keps that stopped', () => {
  it('never says not written when the radio may hold the new set', () => {
    renderDone(
      makeSummary({
        codeplugWritten: true,
        kepsError: 'No answer. The radio may hold the new satellites or the ones it had.',
        kepsUnconfirmed: true,
      }),
    );
    expect(document.body.textContent).toContain('written, satellite keps not confirmed');
    expect(document.body.textContent).toContain(
      'Satellite keps not confirmed: No answer. The radio may hold the new satellites or the ones it had. Write them again from Write.',
    );
    expect(document.body.textContent).not.toContain('keps not written');
    expect(document.body.textContent).not.toContain('keps were not written');
  });

  it('says not written when the radio keeps its old set', () => {
    renderDone(makeSummary({ codeplugWritten: true, kepsError: 'cancelled' }));
    expect(document.body.textContent).toContain('Satellite keps were not written: cancelled.');
  });

  it.each(['The radio refused.', 'The radio refused'])('ends the reason "%s" once', (kepsError) => {
    for (const kepsUnconfirmed of [false, true]) {
      const { unmount } = renderDone(
        makeSummary({ codeplugWritten: true, kepsError, kepsUnconfirmed }),
      );
      expect(document.body.textContent).toContain(
        ': The radio refused. Write them again from Write.',
      );
      unmount();
    }
  });

  it('the restart step ends the reason once too', () => {
    render(
      <MantineProvider>
        <RestartCheckBody
          config={demoStepperConfig({ radioLabel: 'Test radio' })}
          view={demoFlowView({ kepsFailure: 'The radio refused.' })}
          actions={noopActions(() => () => {})}
        />
      </MantineProvider>,
    );
    expect(screen.getByTestId('write-stepper-keps-failure').textContent).toBe(
      'The codeplug is on the radio. The satellite keps were not written: The radio refused.',
    );
  });
});
