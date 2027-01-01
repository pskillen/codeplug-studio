/**
 * Step 6: done (#1393). What was written, warnings, whether a check ran. Write another radio
 * returns to step 2 with the same ticks; Close ends the dialog.
 */

import { IconCircleCheck } from '@tabler/icons-react';
import { useState } from 'react';
import { Alert, Stack, Text } from '@mantine/core';
import type { ExportWarning } from '@core/import-export/exportWarning.ts';
import { pushKepsExcludedWarning } from '@core/import-export/exportWarning.ts';
import { asSentence } from '../../../../services/egress/writeErrorOutcome.ts';
import { WarningsList } from '../../../egress/index.ts';
import { Button, Checkbox } from '../../../v2/index.ts';
import classes from '../RadioWriteStepper.module.css';
import type {
  WriteFlowActions,
  WriteFlowView,
  WriteStepperConfig,
  WriteSummary,
} from '../types.ts';
import { contactsWrittenLines } from '../contactsText.ts';

interface StepProps {
  config: WriteStepperConfig;
  view: WriteFlowView;
  actions: WriteFlowActions;
}

function writtenLines(summary: WriteSummary): string[] {
  const lines: string[] = [];
  if (summary.codeplugWritten) {
    lines.push(
      summary.channelCount === 1
        ? 'Codeplug written (1 channel entry).'
        : `Codeplug written (${summary.channelCount} channel entries).`,
    );
  }
  lines.push(
    ...contactsWrittenLines(
      summary.contactsWritten,
      summary.contactsSent ?? null,
      summary.contactList,
    ),
  );
  if (summary.settingsChanged !== null) {
    lines.push(
      summary.settingsChanged === 0
        ? 'Radio settings: this radio already had them.'
        : `Radio settings written (${summary.settingsChanged} ${summary.settingsChanged === 1 ? 'change' : 'changes'}).`,
    );
  } else if (summary.settingsTicked) {
    lines.push('Radio settings: kept as this radio had them.');
  }
  if (summary.kepsResult) {
    const n = summary.kepsResult.written;
    const noun = summary.kepsUnitNoun ?? 'transmitter';
    const unit = n === 1 ? noun : `${noun}s`;
    let kepsLine = `Satellite keps written: ${n} ${unit}.`;
    if (summary.kepsResult.readBack === 'matched') {
      kepsLine += ' The radio read them back and they match.';
    }
    lines.push(kepsLine);
  } else if (summary.kepsTicked && summary.kepsUnconfirmed) {
    lines.push(
      `Satellite keps not confirmed: ${asSentence(summary.kepsError ?? '')} Write them again from Write.`,
    );
  } else if (summary.kepsTicked) {
    lines.push(
      summary.kepsError
        ? `Satellite keps were not written: ${asSentence(summary.kepsError)} Write them again from Write.`
        : 'Satellite keps: not written.',
    );
  }
  return lines;
}

function checkLine(summary: WriteSummary): string {
  switch (summary.checkStatus) {
    case 'passed':
      return 'Check write: passed. Every staged block matches what is on the radio.';
    case 'failed':
      return 'Check write: some staged blocks do not match.';
    case 'skipped':
      return 'Check write: skipped.';
    default:
      return 'Check write was not run.';
  }
}

export function DoneBody({ config, view, actions }: StepProps) {
  const [timingsCopied, setTimingsCopied] = useState(false);
  const [timingsCopyFailed, setTimingsCopyFailed] = useState(false);
  const [debugOpen, setDebugOpen] = useState(false);
  const [debugCopied, setDebugCopied] = useState(false);
  const summary = view.summary;
  if (!summary) return null;
  const who = summary.identity
    ? `${summary.identity.name ?? summary.identity.model}${
        summary.identity.serial ? ` (${summary.identity.serial})` : ''
      }`
    : config.radioLabel;
  const recapWarnings: ExportWarning[] = [...summary.warnings];
  for (const s of summary.kepsResult?.skipped ?? []) {
    pushKepsExcludedWarning(recapWarnings, {
      satelliteId: s.satelliteId,
      transmitterId: null,
      reason: s.reason,
      label: s.label ?? s.satelliteId,
    });
  }
  for (const s of summary.kepsResult?.skippedTransmitters ?? []) {
    pushKepsExcludedWarning(recapWarnings, {
      satelliteId: s.satelliteId,
      transmitterId: s.transmitterId,
      reason: s.reason,
      label: s.label ?? `${s.satelliteId} / ${s.transmitterId}`,
    });
  }
  const kepsNotWritten = summary.kepsTicked && !summary.kepsResult;
  const kepsState = summary.kepsUnconfirmed
    ? 'satellite keps not confirmed'
    : 'satellite keps not written';
  const wroteSomething =
    summary.codeplugWritten || summary.contactsWritten || summary.settingsChanged !== null;
  return (
    <div className={classes.stack}>
      <Alert
        icon={
          summary.checkStatus !== 'failed' && !kepsNotWritten ? (
            <IconCircleCheck size={20} />
          ) : undefined
        }
        variant={summary.checkStatus === 'failed' || kepsNotWritten ? 'light' : 'transparent'}
        p={summary.checkStatus === 'failed' || kepsNotWritten ? 'sm' : 0}
        color={summary.checkStatus === 'failed' ? 'red' : kepsNotWritten ? 'yellow' : 'green'}
        title={
          kepsNotWritten
            ? wroteSomething
              ? `${who} written, ${kepsState}`
              : `${who}: ${kepsState}`
            : `${who} written`
        }
      >
        <Stack gap={2}>
          {writtenLines(summary).map((l) => (
            <Text key={l} size="sm">
              {l}
            </Text>
          ))}
          <Text size="sm">{checkLine(summary)}</Text>
          {config.linkChoice?.link === 'ble' && config.linkChoice.spec?.doneNote ? (
            <Text size="sm" data-testid="write-stepper-link-done-note">
              {config.linkChoice.spec.doneNote}
            </Text>
          ) : null}
          {summary.radioNote ? (
            <Text size="sm" data-testid="write-stepper-radio-note">
              {summary.radioNote}
            </Text>
          ) : null}
          {config.options.successNote ? (
            <Text size="sm" data-testid="write-stepper-success-note">
              {config.options.successNote}
            </Text>
          ) : null}
        </Stack>
      </Alert>
      {config.radioSettings && summary.settingsTicked ? (
        <label style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
          <Checkbox
            checked={config.radioSettings.applyToEveryRadio}
            onCheckedChange={config.radioSettings.onApplyToEveryRadioChange}
          />
          <Text size="sm">Don&apos;t ask again for other radios until I reload</Text>
        </label>
      ) : null}
      {summary.checkResult ? (
        <div>
          <Button variant="ghost" size="sm" onClick={actions.onViewCheckReport}>
            View check report
          </Button>
        </div>
      ) : null}
      {summary.writeTimings ? (
        <div>
          <Button
            variant="ghost"
            size="sm"
            data-testid="write-stepper-copy-timings"
            onClick={() => {
              const text = summary.writeTimings!;
              void navigator.clipboard
                .writeText(text)
                .then(() => setTimingsCopied(true))
                .catch(() => {
                  console.warn('[d890-write-timing] clipboard write failed');
                  setTimingsCopyFailed(true);
                });
            }}
          >
            {timingsCopied ? 'Copied' : timingsCopyFailed ? 'Copy failed' : 'Copy write timings'}
          </Button>
        </div>
      ) : null}
      {summary.kepsResult?.debugText ? (
        <div>
          <Button
            variant="ghost"
            size="sm"
            data-testid="write-stepper-keps-debug-toggle"
            aria-expanded={debugOpen}
            onClick={() => setDebugOpen((o) => !o)}
          >
            Debug details
          </Button>
          {debugOpen ? (
            <>
              <pre data-testid="write-stepper-keps-debug" className={classes.keepsDebug}>
                {summary.kepsResult.debugText}
              </pre>
              <Button
                variant="ghost"
                size="sm"
                data-testid="write-stepper-keps-debug-copy"
                onClick={() => {
                  void navigator.clipboard
                    .writeText(summary.kepsResult!.debugText!)
                    .then(() => setDebugCopied(true))
                    .catch(() => setDebugCopied(false));
                }}
              >
                {debugCopied ? 'Copied' : 'Copy debug text'}
              </Button>
            </>
          ) : null}
        </div>
      ) : null}
      {recapWarnings.length > 0 || summary.channelSettings ? (
        <WarningsList
          warnings={recapWarnings}
          channelSettings={summary.channelSettings}
          mode="recap"
          operation="write"
          channelLabel={view.channelLabel}
        />
      ) : null}
    </div>
  );
}

export function DoneFooter({ actions }: StepProps) {
  return (
    <>
      <Button variant="secondary" size="sm" onClick={actions.onWriteAnother}>
        Write another radio
      </Button>
      <Button variant="primary" size="sm" onClick={actions.onClose}>
        Close
      </Button>
    </>
  );
}
