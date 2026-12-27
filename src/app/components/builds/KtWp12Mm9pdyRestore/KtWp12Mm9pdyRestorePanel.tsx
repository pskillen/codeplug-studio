/** Restore, and Allow transmitting, on the Backup / Restore page of a KT-WP12 MM9PDY build. */
import { useRef, useState } from 'react';
import { Alert, FileButton, Group, Stack, Text } from '@mantine/core';
import { SavedBackup } from '@integrations/radio-io/radios/kt-wp12-mm9pdy/savedBackup.ts';
import { FormSection } from '../../ui/index.ts';
import { Button } from '../../v2/index.ts';
import type { BackupJob } from './useKtWp12Mm9pdyRestore.ts';

export interface KtWp12Mm9pdyRestorePanelProps {
  busy: boolean;
  serialOk: boolean;
  onStart: (job: BackupJob, file: SavedBackup) => void;
}

export default function KtWp12Mm9pdyRestorePanel({
  busy,
  serialOk,
  onStart,
}: KtWp12Mm9pdyRestorePanelProps) {
  const resetRef = useRef<() => void>(null);
  const [file, setFile] = useState<SavedBackup | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function choose(chosen: File | null): Promise<void> {
    if (!chosen) return;
    setFile(null);
    setError(null);
    try {
      setFile(new SavedBackup(chosen.name, new Uint8Array(await chosen.arrayBuffer())));
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      resetRef.current?.();
    }
  }

  const start = (job: BackupJob) => file && onStart(job, file);
  const disabled = busy || !serialOk || !file;
  return (
    <FormSection title="Use a saved backup">
      <Stack gap="sm">
        <Alert color="orange" title="Untried on a real radio">
          Nobody has done either of these on a real radio yet. Studio has only done them with a
          simulated one.
        </Alert>
        <Text size="sm">
          Both need a backup of this very radio, with its whole memory in it. Studio compares it
          with the connected radio first and refuses the backup of another one. A backup made with
          the stock KT-WP12 type counts too.
        </Text>
        <Group gap="sm">
          <FileButton
            resetRef={resetRef}
            onChange={(chosen) => void choose(chosen)}
            accept=".zip"
            inputProps={{ 'aria-label': 'Backup file of this radio' }}
          >
            {(props) => (
              <Button size="sm" variant="secondary" disabled={busy} {...props}>
                Choose the backup
              </Button>
            )}
          </FileButton>
          {file ? (
            <Text size="sm">
              {file.fileName}, made {new Date(file.capturedAt).toLocaleString()}
            </Text>
          ) : null}
        </Group>
        {error ? (
          <Text size="sm" c="red" role="alert">
            {error}
          </Text>
        ) : null}
        <Text size="sm">
          <strong>Allow transmitting</strong> has the radio check its calibration against the
          backup. The radio must hold a complete MM9PDY codeplug, so write one first. It asks its
          user, and changes nothing else.
        </Text>
        <div>
          <Button size="sm" disabled={disabled} onClick={() => start('allow')}>
            Allow transmitting
          </Button>
        </div>
        <Text size="sm">
          <strong>Restore</strong> puts the backup back in place of everything the radio holds,
          apart from the calibration and the radio’s identity, which Studio never writes.
        </Text>
        <div>
          <Button
            size="sm"
            variant="destructive"
            disabled={disabled}
            onClick={() => start('restore')}
          >
            Restore this backup
          </Button>
        </div>
      </Stack>
    </FormSection>
  );
}
