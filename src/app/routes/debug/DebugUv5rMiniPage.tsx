import {
  Alert,
  Badge,
  Button,
  Checkbox,
  Code,
  Group,
  NumberInput,
  Progress,
  Select,
  Stack,
  Table,
  Text,
} from '@mantine/core';
import { useEffect, useMemo, useRef, useState } from 'react';

import { Page, PageHeader, PageSection } from '@app/components/ui/index.ts';
import RadioLinkChoice from '@app/components/radio-io/RadioLinkChoice.tsx';
import { useRadioLinkChoice } from '@app/components/radio-io/useRadioLinkChoice.ts';
import { useDeveloperMode } from '@app/hooks/useDeveloperMode.ts';
import {
  grantUv5rMiniDebugLink,
  isUv5rMiniBleGrant,
  probeUv5rMiniBluetoothWrite,
  runUv5rMiniDebugFullRead,
  uv5rMiniDebugCapturedVia,
  type Uv5rMiniBluetoothProbeResult,
} from '@app/services/uv5rMiniDebugRead.ts';
import { downloadZip, isoTimestampForFilename } from '@integrations/download/browserDownload.ts';
import {
  compareUv5rMiniReads,
  diffUv5rMiniChannels,
  formatUv5rMiniChannelChange,
  formatUv5rMiniSpanRange,
  formatUv5rMiniSpecialSlot,
  type Uv5rMiniCompareLine,
  type Uv5rMiniChannelDiff,
} from '@integrations/radio-io/radios/uv5r-mini/debugRead/index.ts';
import { UV5R_MINI_DESCRIPTOR } from '@integrations/radio-io/index.ts';
import type { ProgressUpdate } from '@integrations/radio-io/types.ts';
import { isNativeApp } from '@integrations/platform/isNativeApp.ts';

import Uv5rMiniCalibrationSection from './Uv5rMiniCalibrationSection.tsx';
import Uv5rMiniSettingsSection from './Uv5rMiniSettingsSection.tsx';
import {
  buildUv5rMiniReadsZip,
  uv5rMiniDebugReadStore,
  useUv5rMiniDebugReads,
  type Uv5rMiniDebugRead,
} from './uv5rMiniDebugReads.ts';

const hex = (b: Uint8Array) => Array.from(b, (x) => x.toString(16).padStart(2, '0')).join(' ');
const addr = (n: number) => `0x${n.toString(16).toUpperCase().padStart(4, '0')}`;
const SHOWN_OFFSETS = 32;

function readName(r: Uv5rMiniDebugRead): string {
  return `${r.label} (${r.readAt.toLocaleTimeString()})`;
}

function CompareLineRow({ line }: { line: Uv5rMiniCompareLine }) {
  const n = line.diffOffsets.length;
  let verdict;
  if (line.kind === 'skipped') {
    verdict = (
      <Text size="sm" c="dimmed">
        skipped (the radio owns it)
      </Text>
    );
  } else if (n === 0) {
    verdict = <Badge color="green">identical</Badge>;
  } else {
    const shown = line.diffOffsets.slice(0, SHOWN_OFFSETS).map(addr).join(' ');
    verdict = (
      <Stack gap={4}>
        <Badge color={line.kind === 'frame' ? 'yellow' : 'red'}>
          {n} byte{n === 1 ? '' : 's'} differ
        </Badge>
        <Code style={{ whiteSpace: 'normal', wordBreak: 'break-all' }}>
          {shown}
          {n > SHOWN_OFFSETS ? ` … (+${n - SHOWN_OFFSETS} more)` : ''}
        </Code>
      </Stack>
    );
  }
  const kindLabel = {
    compared: 'compared',
    calibration: 'calibration',
    frame: 'frame, reported only',
    skipped: 'log sector',
  }[line.kind];
  return (
    <Table.Tr>
      <Table.Td>
        <Code>{formatUv5rMiniSpanRange(line.span)}</Code>
      </Table.Td>
      <Table.Td>
        <Text size="sm">{line.span.label}</Text>
        <Text size="xs" c="dimmed">
          {kindLabel}
        </Text>
      </Table.Td>
      <Table.Td>{verdict}</Table.Td>
    </Table.Tr>
  );
}

const SHOWN_CHANNELS = 200;

function ChannelDiffView({ diff }: { diff: Uv5rMiniChannelDiff }) {
  const n = diff.changes.length;
  return (
    <Stack gap="xs" data-testid="uv5r-mini-channel-diff">
      <Text fw={600}>Channels</Text>
      <Text size="sm" c="dimmed">
        {n === 0 ? 'No channel slot changed. ' : ''}
        {diff.unchangedCount} slot{diff.unchangedCount === 1 ? '' : 's'} unchanged; slots 248 and
        249 are listed on their own (CHIRP's firmware-version offset 0x1EF0 falls in slot 248,
        though it is channel data).
      </Text>
      {n > 0 ? (
        <Stack gap={2}>
          {diff.changes.slice(0, SHOWN_CHANNELS).map((c) => (
            <Code key={c.slot} style={{ whiteSpace: 'normal' }}>
              {formatUv5rMiniChannelChange(c)}
            </Code>
          ))}
          {n > SHOWN_CHANNELS ? (
            <Text size="sm" c="dimmed">
              … (+{n - SHOWN_CHANNELS} more)
            </Text>
          ) : null}
        </Stack>
      ) : null}
      <Stack gap={2}>
        {diff.special.map((s) => (
          <Code key={s.slot} style={{ whiteSpace: 'normal' }}>
            {formatUv5rMiniSpecialSlot(s)}
          </Code>
        ))}
      </Stack>
    </Stack>
  );
}

function ReadCard({ read }: { read: Uv5rMiniDebugRead }) {
  return (
    <Stack gap="xs">
      <Group gap="xs">
        <Badge size="lg">{read.label}</Badge>
        <Text size="sm">{read.readAt.toLocaleString()}</Text>
      </Group>
      <Text size="sm">
        <strong>F</strong> <Code>{hex(read.ident.f)}</Code>
      </Text>
      <Text size="sm">
        <strong>M</strong> <Code>{hex(read.ident.m)}</Code>
      </Text>
      <Table.ScrollContainer minWidth={480}>
        <Table striped>
          <Table.Thead>
            <Table.Tr>
              <Table.Th>Span</Table.Th>
              <Table.Th>Name</Table.Th>
              <Table.Th>SHA-256 (decoded)</Table.Th>
            </Table.Tr>
          </Table.Thead>
          <Table.Tbody>
            {read.spans.map((s) => (
              <Table.Tr key={s.span.id}>
                <Table.Td>
                  <Code>{formatUv5rMiniSpanRange(s.span)}</Code>
                </Table.Td>
                <Table.Td>{s.span.label}</Table.Td>
                <Table.Td>
                  <Code style={{ wordBreak: 'break-all' }}>{s.sha256}</Code>
                </Table.Td>
              </Table.Tr>
            ))}
          </Table.Tbody>
        </Table>
      </Table.ScrollContainer>
    </Stack>
  );
}

/**
 * Developer mode, Bluetooth chosen: the one-frame write probe. Reads 128 bytes at 0x0080, writes the same bytes back in
 * one Bluetooth frame through the probe's own allow-list, and reads them again.
 */
function BluetoothWriteProbe({
  gapMs,
  disabled,
  onBusy,
}: {
  gapMs: number | undefined;
  disabled: boolean;
  onBusy: (busy: boolean) => void;
}) {
  const [backedUp, setBackedUp] = useState(false);
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<Uv5rMiniBluetoothProbeResult | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function probe() {
    setError(null);
    setResult(null);
    let grant;
    try {
      grant = await grantUv5rMiniDebugLink('ble');
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
      return;
    }
    if (!isUv5rMiniBleGrant(grant)) return;
    setBusy(true);
    onBusy(true);
    try {
      setResult(await probeUv5rMiniBluetoothWrite(grant, { interChunkDelayMs: gapMs }));
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
      onBusy(false);
    }
  }

  return (
    <PageSection
      title="Probe Bluetooth write"
      description="Developer mode. A bench check that this radio takes one 128-byte write frame over Bluetooth."
    >
      <Stack gap="sm" data-testid="uv5r-mini-ble-probe">
        <Text size="sm">
          Reads the 128 bytes at 0x0080, writes exactly those bytes back in one Bluetooth frame,
          then reads them again and compares. It changes nothing on the radio when it works, and it
          never goes through the Write path.
        </Text>
        <Checkbox
          label="I have a cable backup of this radio"
          checked={backedUp}
          onChange={(e) => setBackedUp(e.currentTarget.checked)}
          disabled={busy}
        />
        <Group>
          <Button
            color="orange"
            onClick={() => void probe()}
            loading={busy}
            disabled={!backedUp || busy || disabled}
          >
            Probe Bluetooth write
          </Button>
        </Group>
        {result ? (
          <Stack gap={4} data-testid="uv5r-mini-ble-probe-result">
            <Text size="sm">
              ACK after <strong>{result.ackMs} ms</strong>
            </Text>
            <Text size="sm">
              Read-back matches:{' '}
              <Badge color={result.equal ? 'green' : 'red'}>{result.equal ? 'yes' : 'no'}</Badge>
            </Text>
            {result.equal ? null : (
              <>
                <Text size="xs" c="dimmed">
                  Before
                </Text>
                <Code block style={{ whiteSpace: 'normal', wordBreak: 'break-all' }}>
                  {hex(result.before)}
                </Code>
                <Text size="xs" c="dimmed">
                  After
                </Text>
                <Code block style={{ whiteSpace: 'normal', wordBreak: 'break-all' }}>
                  {hex(result.after)}
                </Code>
              </>
            )}
          </Stack>
        ) : null}
        {error ? (
          <Alert color="red" title="Probe failed">
            {error}
          </Alert>
        ) : null}
      </Stack>
    </PageSection>
  );
}

/**
 * UV-5R Mini debug page: a read-only full clone read with span hashes, the reads of this tab, and a compare of two
 * reads with the runbook windows. It never offers a restore from a read. Its only write is the developer-mode Bluetooth
 * probe, which rewrites 128 bytes with the bytes just read from them.
 */
function Uv5rMiniFullRead() {
  const native = isNativeApp();
  const { reads, undownloaded } = useUv5rMiniDebugReads();
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState<ProgressUpdate | null>(null);
  const [error, setError] = useState<string | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  const [leftLabel, setLeftLabel] = useState<string | null>(null);
  const [rightLabel, setRightLabel] = useState<string | null>(null);
  const [developerMode] = useDeveloperMode();
  const linkChoice = useRadioLinkChoice(UV5R_MINI_DESCRIPTOR);
  const bluetooth = linkChoice.visible && linkChoice.link === 'ble';
  // Undefined until the developer types a gap: the link that is granted then applies its own.
  const [gapMs, setGapMs] = useState<number | undefined>(undefined);
  const [probing, setProbing] = useState(false);
  // The gap field is developer mode only; otherwise the link's own gap applies.
  const interChunkDelayMs = developerMode ? gapMs : undefined;

  useEffect(() => {
    if (!undownloaded) return;
    const warn = (event: BeforeUnloadEvent) => event.preventDefault();
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [undownloaded]);

  useEffect(() => () => abortRef.current?.abort(), []);

  async function read() {
    setError(null);
    setProgress(null);
    let port;
    try {
      port = await grantUv5rMiniDebugLink(linkChoice.link);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
      return;
    }
    const abort = new AbortController();
    abortRef.current = abort;
    setBusy(true);
    try {
      const result = await runUv5rMiniDebugFullRead({
        port,
        onProgress: setProgress,
        signal: abort.signal,
        interChunkDelayMs,
      });
      uv5rMiniDebugReadStore.add(result, new Date(), uv5rMiniDebugCapturedVia(port));
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      abortRef.current = null;
      setBusy(false);
    }
  }

  async function downloadAll() {
    const ids = uv5rMiniDebugReadStore.downloadIds();
    const result = await downloadZip(
      buildUv5rMiniReadsZip(reads),
      `uv5r-mini-reads-${isoTimestampForFilename()}.zip`,
    );
    if (result.status !== 'failed') uv5rMiniDebugReadStore.markDownloaded(ids);
  }

  // Until the user picks, compare the two newest reads.
  const leftPick = leftLabel ?? reads.at(-2)?.label ?? null;
  const rightPick = rightLabel ?? reads.at(-1)?.label ?? null;
  const left = reads.find((r) => r.label === leftPick);
  const right = reads.find((r) => r.label === rightPick);
  const comparison = useMemo(
    () => (left && right ? compareUv5rMiniReads(left.decoded, right.decoded) : null),
    [left, right],
  );
  const channelDiff = useMemo(
    () => (left && right ? diffUv5rMiniChannels(left.decoded, right.decoded) : null),
    [left, right],
  );
  const options = reads.map((r) => ({ value: r.label, label: readName(r) }));

  return (
    <Page>
      <PageHeader
        title="UV-5R Mini full read"
        description="Read-only clone read of 0x0000–0xFFFF, SHA-256 per span, a compare of two reads and a calibration viewer."
      />
      <Stack gap="md">
        <Alert color="blue" title="Read only">
          This page only reads. Its sender allows the clone handshake, 64-byte reads and the end
          frame, and refuses anything else, so it can't write to the radio. It never restores from a
          read: a read carries the radio&apos;s calibration, which must never be written back.{' '}
          {developerMode && bluetooth
            ? 'The one exception is the developer-mode Bluetooth write probe below, which has its own allow-list. '
            : null}
          {native
            ? 'In the Android app it uses the one attached cable that matches the Mini’s (CH340); plug in only that cable.'
            : 'Web Serial needs desktop Chrome or Edge. Close other tabs that use the cable first.'}
        </Alert>

        <PageSection
          title="Read the radio"
          description={
            bluetooth
              ? 'Radio on in normal mode, Bluetooth on. About 1024 reads of 64 bytes; one attempt, no baud fallback.'
              : 'Radio on in normal mode, programming cable plugged in. About 1024 reads of 64 bytes.'
          }
        >
          <Stack gap="sm">
            <RadioLinkChoice choice={linkChoice} disabled={busy || probing} />
            {developerMode && bluetooth ? (
              <NumberInput
                label="Gap between chunks (ms)"
                description="Developer mode: the wait between Bluetooth writes, for the read and the probe. Empty: the granted link's own."
                min={0}
                max={1000}
                allowDecimal={false}
                value={gapMs ?? ''}
                placeholder={String(linkChoice.specs[0]?.interChunkDelayMs ?? '')}
                onChange={(v) => setGapMs(typeof v === 'number' ? v : undefined)}
                disabled={busy || probing}
                w={240}
              />
            ) : null}
            <Group>
              <Button onClick={() => void read()} loading={busy} disabled={busy || probing}>
                Full read
              </Button>
              {busy ? (
                <Button variant="default" onClick={() => abortRef.current?.abort()}>
                  Cancel
                </Button>
              ) : null}
            </Group>
            {busy && progress ? (
              <Stack gap={4}>
                <Progress value={(progress.cur / Math.max(1, progress.max)) * 100} />
                <Text size="xs" c="dimmed">
                  {progress.msg} ({progress.cur}/{progress.max})
                </Text>
              </Stack>
            ) : null}
            {error ? (
              <Alert color="red" title="Read failed">
                {error}
              </Alert>
            ) : null}
          </Stack>
        </PageSection>

        {developerMode && bluetooth ? (
          <BluetoothWriteProbe gapMs={interChunkDelayMs} disabled={busy} onBusy={setProbing} />
        ) : null}

        <PageSection
          title="Reads in this tab"
          description="Kept only until you close or reload this tab."
        >
          {reads.length === 0 ? (
            <Text size="sm" c="dimmed">
              No reads yet.
            </Text>
          ) : (
            <Stack gap="lg">
              <Stack gap="xs">
                <Group>
                  <Button variant="default" onClick={() => void downloadAll()}>
                    Download all ({reads.length})
                  </Button>
                  {undownloaded > 0 ? (
                    <Text size="sm" c="orange">
                      {undownloaded} read{undownloaded === 1 ? '' : 's'} not downloaded
                    </Text>
                  ) : (
                    <Text size="sm" c="dimmed">
                      All downloaded
                    </Text>
                  )}
                </Group>
                <Text size="xs" c="dimmed">
                  The zip holds each read in full (raw, decoded and a summary), including the
                  radio&apos;s calibration at 0xF000–0xFFFF. It is specific to this radio: keep it
                  with the radio and don&apos;t share it as a codeplug.
                  {native
                    ? ' In the app it is saved to Documents/Codeplug Studio on the phone, and the share sheet opens so you can send it on.'
                    : null}
                </Text>
              </Stack>
              {[...reads].reverse().map((r) => (
                <ReadCard key={r.label} read={r} />
              ))}
            </Stack>
          )}
        </PageSection>

        <PageSection
          title="Compare two reads"
          description="The runbook windows: the four log sectors skipped, the VFO and settings frames reported only, calibration on its own line."
        >
          {reads.length < 2 ? (
            <Text size="sm" c="dimmed">
              Take two reads to compare them.
            </Text>
          ) : (
            <Stack gap="sm">
              <Group grow>
                <Select
                  label="First read"
                  data={options}
                  value={leftPick}
                  onChange={setLeftLabel}
                />
                <Select
                  label="Second read"
                  data={options}
                  value={rightPick}
                  onChange={setRightLabel}
                />
              </Group>
              {comparison ? (
                <>
                  <Alert
                    color={comparison.identical ? 'green' : 'red'}
                    title={
                      comparison.identical
                        ? 'Identical'
                        : 'The reads differ outside the skipped windows'
                    }
                  >
                    {comparison.identical
                      ? 'Every compared span and calibration are identical.'
                      : 'See the spans marked as differing below.'}
                  </Alert>
                  <Table.ScrollContainer minWidth={480}>
                    <Table>
                      <Table.Thead>
                        <Table.Tr>
                          <Table.Th>Span</Table.Th>
                          <Table.Th>Name</Table.Th>
                          <Table.Th>Result</Table.Th>
                        </Table.Tr>
                      </Table.Thead>
                      <Table.Tbody>
                        {comparison.lines.map((line) => (
                          <CompareLineRow key={`${line.kind}-${line.span.id}`} line={line} />
                        ))}
                      </Table.Tbody>
                    </Table>
                  </Table.ScrollContainer>
                  {channelDiff ? <ChannelDiffView diff={channelDiff} /> : null}
                </>
              ) : null}
            </Stack>
          )}
        </PageSection>

        <Uv5rMiniCalibrationSection reads={reads} />

        <Uv5rMiniSettingsSection reads={reads} />
      </Stack>
    </Page>
  );
}

/** Web Serial in a browser, the app's USB serial in the Android app (#1680). */
export default function DebugUv5rMiniPage() {
  return <Uv5rMiniFullRead />;
}
