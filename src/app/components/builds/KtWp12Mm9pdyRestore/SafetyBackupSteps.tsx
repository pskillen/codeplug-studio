/** Save what a KT-WP12 MM9PDY holds and, where that is asked, say that it is saved and may be replaced. */
import { useSyncExternalStore } from 'react';
import { Checkbox, Text } from '@mantine/core';
import { Button } from '../../v2/index.ts';
import type { KtWp12Mm9pdyBackupGate } from './ktWp12Mm9pdyBackupGate.ts';

export interface SafetyBackupStepsProps {
  gate: KtWp12Mm9pdyBackupGate;
  /** Nothing is sent without the file and both answers. Otherwise saving is an offer. */
  required: boolean;
  /** The second answer: what the user agrees to have replaced. */
  replaceLabel: string;
}

export default function SafetyBackupSteps({
  gate,
  required,
  replaceLabel,
}: SafetyBackupStepsProps) {
  const state = useSyncExternalStore(gate.subscribe, gate.getState, gate.getState);
  return (
    <>
      <div>
        <Button size="sm" variant="secondary" onClick={() => void gate.saveBackup()}>
          {state.fileName ? 'Save file again' : 'Save backup now'}
        </Button>
      </div>
      {state.saving ? (
        <Text size="sm" role="status">
          Saving the backup. It doesn’t count until that is done.
        </Text>
      ) : null}
      {state.saveError ? (
        <Text size="sm" c="red" role="alert">
          Studio couldn’t save the backup: {state.saveError}
        </Text>
      ) : null}
      {!required ? (
        <Text size="xs" c="dimmed">
          {state.fileName
            ? `Saved as ${state.fileName}.`
            : 'Optional. All 16 KB, as read from this radio just now.'}
        </Text>
      ) : (
        <>
          <Checkbox
            label={
              state.fileName
                ? `I’ve saved ${state.fileName}`
                : 'I’ve saved the backup (save it first)'
            }
            disabled={!state.fileName}
            checked={state.saved}
            onChange={(e) => gate.setSaved(e.currentTarget.checked)}
          />
          <Checkbox
            label={replaceLabel}
            checked={state.replace}
            onChange={(e) => gate.setReplace(e.currentTarget.checked)}
          />
        </>
      )}
    </>
  );
}
