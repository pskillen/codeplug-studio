/**
 * Workflow A (#859): pick a build with a keps-capable Web Serial egress, then open the Write
 * dialog with only Satellite keps ticked.
 */

import { useEffect, useRef, useState } from 'react';
import { Alert, Radio, Stack, Text } from '@mantine/core';
import { ModalShell, Button as V2Button } from '../v2/index.ts';
import { useUnsavedNavigationGuard } from '../../hooks/useUnsavedNavigationGuard.ts';
import {
  getRadioSerialUnsupportedMessage,
  isRadioSerialSupported,
} from '../../services/radioIoSession.ts';
import { loadKepsTargets, type BuildWriteTarget } from './loadKepsTargets.ts';
import { useRadioWriteDialog } from '../builds/RadioWriteDialog/useRadioWriteDialog.tsx';

export interface SatelliteKepsWriteTargetModalProps {
  opened: boolean;
  onClose: () => void;
  projectId: string | null;
}

export default function SatelliteKepsWriteTargetModal({
  opened,
  onClose,
  projectId,
}: SatelliteKepsWriteTargetModalProps) {
  const [launch, setLaunch] = useState<BuildWriteTarget | null>(null);
  if (launch) return <KepsWriteDialogLauncher target={launch} onDismiss={() => setLaunch(null)} />;
  if (!opened) return null;
  return (
    <SatelliteKepsWriteTargetModalInner
      key={projectId}
      onClose={onClose}
      projectId={projectId}
      onLaunch={setLaunch}
    />
  );
}

export function KepsWriteDialogLauncher({
  target,
  onDismiss,
}: {
  target: BuildWriteTarget;
  onDismiss: () => void;
}) {
  const dialog = useRadioWriteDialog(target);
  const requested = useRef(false);
  const wasOpen = useRef(false);
  const { modalOpen, stay } = useUnsavedNavigationGuard(dialog.busy);
  useEffect(() => {
    if (modalOpen) stay();
  }, [modalOpen, stay]);
  useEffect(() => {
    if (!requested.current) {
      requested.current = true;
      dialog.open({ codeplug: false, contacts: false, settings: false, keps: true });
    }
    if (dialog.opened) wasOpen.current = true;
    else if (wasOpen.current && !dialog.busy) onDismiss();
  }, [dialog, onDismiss]);
  return <>{dialog.element}</>;
}

function SatelliteKepsWriteTargetModalInner({
  onClose,
  projectId,
  onLaunch,
}: Omit<SatelliteKepsWriteTargetModalProps, 'opened'> & {
  onLaunch: (target: BuildWriteTarget) => void;
}) {
  const [loading, setLoading] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [targets, setTargets] = useState<BuildWriteTarget[]>([]);
  const [selectedKey, setSelectedKey] = useState<string | null>(null);

  const serialOk = isRadioSerialSupported();

  useEffect(() => {
    if (!projectId) return;
    let cancelled = false;
    void (async () => {
      setLoading(true);
      setLoadError(null);
      try {
        const rows = await loadKepsTargets(projectId);
        if (cancelled) return;
        setTargets(rows);
        setSelectedKey(rows[0]?.key ?? null);
      } catch (err) {
        if (!cancelled) {
          setLoadError(err instanceof Error ? err.message : 'Failed to load builds.');
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [projectId]);

  const selected = targets.find((t) => t.key === selectedKey) ?? null;

  function handleContinue() {
    if (!selected || !serialOk || loading) return;
    onLaunch(selected);
    onClose();
  }

  return (
    <ModalShell
      open
      onClose={onClose}
      title="Select target radio"
      size="md"
      footer={
        <>
          <V2Button variant="secondary" size="sm" onClick={onClose}>
            Cancel
          </V2Button>
          <V2Button size="sm" disabled={!serialOk || !selected || loading} onClick={handleContinue}>
            Continue
          </V2Button>
        </>
      }
    >
      <Stack gap="md">
        <Text size="sm" c="dimmed">
          Opens the Write dialog for the build you choose, with only Satellite keps selected.
        </Text>
        {!serialOk ? <Alert color="yellow">{getRadioSerialUnsupportedMessage()}</Alert> : null}
        {loadError ? <Alert color="red">{loadError}</Alert> : null}
        {loading ? <Text size="sm">Loading builds…</Text> : null}
        {!loading && targets.length === 0 ? (
          <Text size="sm">
            No build can write satellite keps yet. Create a build for a radio that takes satellite
            keps, then write from here or from its Satellite keps tab.
          </Text>
        ) : null}
        <Radio.Group value={selectedKey} onChange={setSelectedKey}>
          <Stack gap="xs">
            {targets.map((target) => (
              <Radio key={target.key} value={target.key} label={target.label} />
            ))}
          </Stack>
        </Radio.Group>
      </Stack>
    </ModalShell>
  );
}
