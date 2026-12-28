import type { BuildSettingsCheck } from '../../hooks/useBuildDefaultNotes.ts';
import { Alert, Button, Stack, Text } from '@mantine/core';
import type { BuildDefaultField } from '@core/import-export/exportWarning.ts';
import type { BuildExportSettings } from '@core/models/formatBuild.ts';
import type {
  AnalogSquelchMode,
  EffectiveForbidTransmit,
  SendTalkerAliasMode,
  TxPermitMode,
} from '@core/models/channelBehaviourDefaults.ts';
import { settingsSummary, quantity } from './buildDefaultCopy.ts';
import BuildDefaultNote, { ChannelBreakdown } from './BuildDefaultNote.tsx';
import { OverrideField } from '../v2/index.ts';
import ForbidTransmitSegment from '../channels/ForbidTransmitSegment.tsx';
import TxPermitSegment from '../channels/TxPermitSegment.tsx';
import SendTalkerAliasSegment from '../channels/SendTalkerAliasSegment.tsx';
import AnalogSquelchModeSegment from '../channels/AnalogSquelchModeSegment.tsx';

export interface ChannelBehaviourExportOverridesProps {
  exportSettings: BuildExportSettings | undefined;
  disabled?: boolean;
  /** What each default changes in this build, shown under its field. */
  notes?: BuildSettingsCheck;
  onPatch: (patch: Partial<BuildExportSettings>) => void;
}

export default function ChannelBehaviourExportOverrides({
  exportSettings,
  disabled = false,
  notes,
  onPatch,
}: ChannelBehaviourExportOverridesProps) {
  const report = notes?.report;
  const defaults = report?.library;
  const loading = !!notes && !report;
  const forbidEnabled = exportSettings?.defaultForbidTransmit !== undefined;
  const txPermitEnabled = exportSettings?.defaultTxPermit !== undefined;
  const talkerAliasEnabled = exportSettings?.defaultSendTalkerAlias !== undefined;
  const squelchEnabled = exportSettings?.defaultAnalogSquelchMode !== undefined;

  const forbidValue: EffectiveForbidTransmit =
    exportSettings?.defaultForbidTransmit ?? (defaults?.forbidTransmit ? 'forbid' : 'allow');
  const txPermitValue: TxPermitMode =
    exportSettings?.defaultTxPermit ?? defaults?.txPermit ?? 'permitAlways';
  const talkerAliasValue: SendTalkerAliasMode =
    exportSettings?.defaultSendTalkerAlias ?? defaults?.sendTalkerAlias ?? 'on';
  const squelchValue: AnalogSquelchMode =
    exportSettings?.defaultAnalogSquelchMode ?? defaults?.analogSquelchMode ?? 'carrier';

  const effect = (field: BuildDefaultField, enabled: boolean) => {
    const state = report?.fields[field];
    if (!state) return null;
    const { agreed, libraryValue, note } = state;
    if (!state.written)
      return (
        <Text size="sm" c="dimmed">
          {enabled ? 'Saved for this build. ' : ''}This output doesn’t carry this setting.
        </Text>
      );
    return (
      <Stack gap={4} mt="xs">
        {note && (
          <Alert color={note.severity === 'problem' ? 'yellow' : 'blue'} role="group">
            <BuildDefaultNote warning={note} links />
          </Alert>
        )}
        {enabled && (
          <Text size="sm">
            Library default · {libraryValue}
            {state.sameAsLibrary ? ' · Same as build' : ''}
          </Text>
        )}
        {!state.applicable && report.summary.channelCount > 0 && (
          <Text size="sm">No matching channels in this build.</Text>
        )}
        <ChannelBreakdown
          rows={agreed}
          links
          description={
            quantity(agreed.length, 'channel') +
            ' with the same setting as the ' +
            (enabled ? 'build' : 'library') +
            ' default'
          }
        />
      </Stack>
    );
  };

  return (
    <Stack gap="md">
      {notes && (
        <div role="status">
          {report ? (
            <Text size="sm" fw={600}>
              {settingsSummary(report.summary)}
            </Text>
          ) : notes.failed ? (
            <Alert color="yellow">
              Couldn’t check channel settings.{' '}
              <Button variant="subtle" onClick={notes.retry}>
                Retry
              </Button>
            </Alert>
          ) : (
            <Text size="sm">Checking channel settings…</Text>
          )}
        </div>
      )}
      <OverrideField
        label="Transmit permission"
        description="For channels whose own transmit setting is Default."
        libraryHint={report?.fields.transmit.libraryValue}
        overridden={forbidEnabled}
        onOverride={loading ? undefined : () => onPatch({ defaultForbidTransmit: forbidValue })}
        onReset={() => onPatch({ defaultForbidTransmit: undefined })}
      >
        {(!loading || forbidEnabled) && (
          <ForbidTransmitSegment
            value={forbidValue}
            includeDefault={false}
            disabled={disabled || !forbidEnabled}
            onChange={(value) =>
              onPatch({ defaultForbidTransmit: value === 'default' ? 'allow' : value })
            }
          />
        )}
        {effect('transmit', forbidEnabled)}
      </OverrideField>

      <OverrideField
        label="TX permit"
        libraryHint={report?.fields.txPermit.libraryValue}
        overridden={txPermitEnabled}
        onOverride={loading ? undefined : () => onPatch({ defaultTxPermit: txPermitValue })}
        onReset={() => onPatch({ defaultTxPermit: undefined })}
      >
        {(!loading || txPermitEnabled) && (
          <TxPermitSegment
            value={txPermitValue}
            includeDefault={false}
            disabled={disabled || !txPermitEnabled}
            onChange={(value) =>
              onPatch({ defaultTxPermit: value === 'default' ? 'permitAlways' : value })
            }
          />
        )}
        {effect('txPermit', txPermitEnabled)}
      </OverrideField>

      <OverrideField
        label="Send talker alias"
        libraryHint={report?.fields.talkerAlias.libraryValue}
        overridden={talkerAliasEnabled}
        onOverride={
          loading ? undefined : () => onPatch({ defaultSendTalkerAlias: talkerAliasValue })
        }
        onReset={() => onPatch({ defaultSendTalkerAlias: undefined })}
      >
        {(!loading || talkerAliasEnabled) && (
          <SendTalkerAliasSegment
            value={talkerAliasValue}
            includeDefault={false}
            disabled={disabled || !talkerAliasEnabled}
            onChange={(value) =>
              onPatch({ defaultSendTalkerAlias: value === 'default' ? 'on' : value })
            }
          />
        )}
        {effect('talkerAlias', talkerAliasEnabled)}
      </OverrideField>

      <OverrideField
        label="Analog squelch mode"
        libraryHint={report?.fields.analogSquelch.libraryValue}
        overridden={squelchEnabled}
        onOverride={loading ? undefined : () => onPatch({ defaultAnalogSquelchMode: squelchValue })}
        onReset={() => onPatch({ defaultAnalogSquelchMode: undefined })}
      >
        {(!loading || squelchEnabled) && (
          <AnalogSquelchModeSegment
            value={squelchValue}
            includeDefault={false}
            disabled={disabled || !squelchEnabled}
            onChange={(value) =>
              onPatch({ defaultAnalogSquelchMode: value === 'default' ? 'carrier' : value })
            }
          />
        )}
        {effect('analogSquelch', squelchEnabled)}
      </OverrideField>
    </Stack>
  );
}
