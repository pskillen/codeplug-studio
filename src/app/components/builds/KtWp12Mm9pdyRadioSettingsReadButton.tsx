/** "Read a radio" for the KT-WP12 MM9PDY settings page. */
import { useEffect, useRef, useState } from 'react';
import { Alert } from '@mantine/core';
import type { EgressPath } from '@core/models/egressPath.ts';
import { readKtWp12Mm9pdySettingsFromRadio } from '../../services/radioIoKtWp12Mm9pdySettingsRead.ts';
import {
  getRadioSerialUnsupportedMessage,
  isRadioSerialSupported,
} from '../../services/radioIoSession.ts';
import { setRead } from '../../state/ktWp12Mm9pdyRadioSettingsSession.ts';
import { Button } from '../v2/index.ts';
import classes from './AtD890RadioSettingsEditor.module.css';

export interface KtWp12Mm9pdyRadioSettingsReadButtonProps {
  buildId: string;
  egress: EgressPath;
}

export default function KtWp12Mm9pdyRadioSettingsReadButton({
  buildId,
  egress,
}: KtWp12Mm9pdyRadioSettingsReadButtonProps) {
  const [stage, setStage] = useState<string | null>(null);
  const [choosing, setChoosing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  useEffect(() => () => abortRef.current?.abort(), []);

  const supported = isRadioSerialSupported();
  const busy = stage !== null;

  async function onRead() {
    setError(null);
    setChoosing(true);
    setStage('Choose the radio in the port picker…');
    const abort = new AbortController();
    abortRef.current = abort;
    try {
      const read = await readKtWp12Mm9pdySettingsFromRadio(egress, {
        signal: abort.signal,
        onConnecting: () => {
          setChoosing(false);
          setStage('Connecting to the radio…');
        },
        onProgress: ({ cur, max, msg }) => setStage(`${msg}, ${Math.floor((100 * cur) / max)} %`),
      });
      if (!abort.signal.aborted) setRead(buildId, read);
    } catch (err) {
      if (!abort.signal.aborted) setError(err instanceof Error ? err.message : String(err));
    } finally {
      abortRef.current = null;
      setStage(null);
    }
  }

  return (
    <div className={classes.readArea}>
      <div className={classes.readControls}>
        <Button
          variant="secondary"
          size="sm"
          disabled={!supported || busy}
          loading={busy}
          onClick={() => void onRead()}
        >
          Read a radio
        </Button>
        {busy ? (
          <span className={classes.readStage} role="status">
            {stage}
          </span>
        ) : null}
        {busy && !choosing ? (
          <Button variant="ghost" size="sm" onClick={() => abortRef.current?.abort()}>
            Cancel
          </Button>
        ) : null}
      </div>
      {!supported ? (
        <Alert color="yellow" title="Web Serial is not available">
          {getRadioSerialUnsupportedMessage()}
        </Alert>
      ) : null}
      {error ? (
        <Alert
          color="red"
          title="No settings were read"
          withCloseButton
          onClose={() => setError(null)}
        >
          {error}
        </Alert>
      ) : null}
    </div>
  );
}
