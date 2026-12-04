import { useEffect, useState } from 'react';

import { FirmwareError } from '@core/firmware/errors.ts';
import { loadedLayouts } from '@core/firmware/releases/layouts.ts';
import {
  publishedReleaseSummary,
  releasesForBase,
} from '@core/firmware/releases/publishedSource.ts';
import {
  loadedFirmwarePatchTitle,
  releaseSupportsLine,
  stockFirmwareTitle,
} from '@core/firmware/releases/projects.ts';
import type {
  FirmwareReleaseSummary,
  LoadedFirmwarePatch,
  PublishedFirmwareRelease,
} from '@core/firmware/releases/types.ts';
import { stockVariants, toStockVariantFor } from '@core/firmware/stockVariants.ts';

import {
  Button,
  FileDropzone,
  Panel,
  Pill,
  StatusBanner,
  ToggleSwitch,
} from '../../../components/v2/index.ts';
import {
  filesToNamedBytes,
  listPublishedReleases,
  listPublishedToStock,
  loadPublishedToStock,
  loadChosenPatch,
} from '../../../services/firmwareFlash.ts';
import classes from '../FirmwareFlasherPage.module.css';
import { FirmwareUserGuideLink } from '../FirmwareGuideLinks.tsx';
import { radioCheckAnswer } from '../radioCheck.ts';
import ReleaseNotesDisclosure from '../ReleaseNotesDisclosure.tsx';
import { NO_RELEASE_FOR_RADIO_FIRMWARE, VARIANT_BEHIND } from '../variantCopy.ts';
import DeveloperOnly from './DeveloperOnly.tsx';
import LabeledCheck from './LabeledCheck.tsx';
import { shortHash, type WizardStepProps } from './stepTypes.ts';

const UNREVIEWED_PATCH_RISK_STATEMENT = (
  <>
    This patch is not one of the firmware project&apos;s published releases. Studio checks that it
    matches your stock firmware and that the result matches the hash inside the patch, but it{' '}
    <strong>cannot tell whether the firmware it produces is safe</strong>. A bad patch can leave
    your radio unable to boot. Only use patch files you built yourself or got from the firmware
    project&apos;s own release page.
  </>
);

function messageOf(err: unknown, fallback: string): string {
  return err instanceof FirmwareError ? err.message : fallback;
}

function summaryForLoaded(loaded: LoadedFirmwarePatch): FirmwareReleaseSummary | null {
  return loaded.release ? publishedReleaseSummary(loaded.release) : null;
}

/** What to flash: a published release, stock (always: also the recovery path), or a patch file under Advanced. */
export default function FirmwareStep({ state, dispatch, updater }: WizardStepProps) {
  const radioId = updater.radioId;
  const listKey = `${radioId}:${state.includeRc}`;
  const [releases, setReleases] = useState<{
    key: string;
    list: readonly FirmwareReleaseSummary[];
    error?: string;
    toStock: readonly PublishedFirmwareRelease[];
  } | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [userFile, setUserFile] = useState<{
    name: string;
    loaded: LoadedFirmwarePatch | null;
    error: string | null;
  } | null>(null);
  const [stockReturnFile, setStockReturnFile] = useState<{
    name: string;
    loaded: LoadedFirmwarePatch | null;
    error: string | null;
  } | null>(null);

  useEffect(() => {
    let cancelled = false;
    Promise.all([listPublishedReleases(radioId, state.includeRc), listPublishedToStock(radioId)])
      .then(([list, toStock]) => {
        if (!cancelled) setReleases({ key: listKey, list, toStock });
      })
      .catch((err: unknown) => {
        if (!cancelled) {
          setReleases({
            key: listKey,
            list: [],
            toStock: [],
            error: messageOf(err, 'The firmware release list could not be downloaded.'),
          });
        }
      });
    return () => {
      cancelled = true;
    };
  }, [radioId, state.includeRc, listKey, attempt]);

  const current = releases?.key === listKey ? releases : null;
  // A radio with a check was identified on "Your radio": only the releases built on its own stock base are offered,
  // by base and version, never the same version on another base (D133).
  const radioAnswer = radioCheckAnswer(state, state.radioCheck);
  const radioBase = radioAnswer.radioCodeBase;
  const forRadio = current ? releasesForBase(current.list, radioBase) : null;
  const list = forRadio ? forRadio.forBase : null;
  const radioStock =
    radioBase === undefined
      ? undefined
      : stockVariants(updater.stock).find((v) => v.baseName === radioBase)?.version;
  const toStockRows = (current?.toStock ?? []).filter(
    (row) => radioBase === undefined || row.base === radioBase,
  );
  const { choice } = state;

  async function chooseRelease(summary: FirmwareReleaseSummary) {
    setBusyKey(summary.key);
    setError(null);
    try {
      const loaded = await loadChosenPatch(radioId, {
        kind: 'release',
        source: 'published',
        summary,
      });
      dispatch({
        type: 'chooseFirmware',
        choice: { kind: 'release', source: 'published', summary },
        loadedPatch: loaded,
      });
    } catch (err) {
      setError(messageOf(err, 'This release could not be loaded.'));
    } finally {
      setBusyKey(null);
    }
  }

  async function onPatchFile(files: File[]) {
    if (files.length === 0) return;
    const name = files.map((f) => f.name).join(', ');
    setUserFile({ name, loaded: null, error: null });
    try {
      const [named, ...otherFiles] = await filesToNamedBytes(files);
      const picked = {
        kind: 'user-patch' as const,
        file: named!,
        ...(otherFiles.length ? { otherFiles } : {}),
      };
      const loaded = await loadChosenPatch(radioId, picked);
      setUserFile({ name, loaded, error: null });
      const published = summaryForLoaded(loaded);
      if (published) {
        dispatch({
          type: 'chooseFirmware',
          choice: { kind: 'release', source: 'published', summary: published },
          loadedPatch: loaded,
        });
      } else {
        dispatch({ type: 'chooseFirmware', choice: picked, loadedPatch: loaded });
      }
    } catch (err) {
      setUserFile({
        name,
        loaded: null,
        error: messageOf(err, 'This file is not a readable firmware patch.'),
      });
      if (choice?.kind === 'user-patch')
        dispatch({
          type: 'chooseFirmware',
          choice: updater.stock.stockFlashOffered === false ? null : { kind: 'stock' },
        });
    }
  }

  async function chooseToStock(row: PublishedFirmwareRelease) {
    setBusyKey(`stock:${row.base}`);
    setError(null);
    try {
      const { choice: picked, loaded } = await loadPublishedToStock(radioId, row);
      setStockReturnFile(null);
      dispatch({ type: 'chooseFirmware', choice: picked, loadedPatch: loaded });
    } catch (err) {
      setError(messageOf(err, 'This to-stock patch could not be loaded.'));
    } finally {
      setBusyKey(null);
    }
  }

  async function onToStockFile(files: File[]) {
    const file = files[0];
    if (!file) return;
    setStockReturnFile({ name: file.name, loaded: null, error: null });
    try {
      const [named] = await filesToNamedBytes([file]);
      const loaded = await loadChosenPatch(radioId, { kind: 'back-to-stock', file: named! });
      setStockReturnFile({ name: file.name, loaded, error: null });
      dispatch({
        type: 'chooseFirmware',
        choice: { kind: 'back-to-stock', file: named! },
        loadedPatch: loaded,
      });
    } catch (err) {
      setStockReturnFile({
        name: file.name,
        loaded: null,
        error: messageOf(err, 'This file is not a readable firmware patch.'),
      });
      if (choice?.kind === 'back-to-stock') dispatch({ type: 'chooseFirmware', choice: null });
    }
  }

  const stockReturn = updater.stock.stockReturn;
  const releaseLayouts = updater.stock.releaseLayouts;
  const toStockVersion = stockReturnFile?.loaded
    ? toStockVariantFor(updater.stock, stockReturnFile.loaded.parsed.description)?.version
    : undefined;

  const unreviewed =
    choice?.kind === 'user-patch' && state.loadedPatch?.provenance === 'unreviewed'
      ? state.loadedPatch
      : null;

  return (
    <div className={classes.stack}>
      <Panel title="Firmware" sub="Choose what to put on the radio.">
        <div className={classes.stack}>
          <FirmwareUserGuideLink radioId={radioId} />
          {radioAnswer.unavailable ? (
            <StatusBanner tone="warning">
              {radioAnswer.unavailable} Nothing was prepared or sent to the radio.
            </StatusBanner>
          ) : null}
          <ToggleSwitch
            label="Show release candidates"
            checked={state.includeRc}
            onChange={(value) => dispatch({ type: 'setIncludeRc', value })}
          />
          <div className={classes.stack} role="radiogroup" aria-label="Firmware">
            {list === null ? <p className={classes.muted}>Loading releases…</p> : null}
            {current?.error ? (
              <>
                <StatusBanner tone="warning">
                  {current.error}{' '}
                  {updater.stock.stockFlashOffered === false
                    ? 'A patch file from disk still works.'
                    : 'Stock firmware and a patch file from disk still work.'}
                </StatusBanner>
                <div>
                  <Button variant="secondary" size="sm" onClick={() => setAttempt((n) => n + 1)}>
                    Try again
                  </Button>
                </div>
              </>
            ) : null}
            {list && list.length === 0 && !current?.error ? (
              <p className={classes.muted}>
                {radioStock
                  ? NO_RELEASE_FOR_RADIO_FIRMWARE(updater.label, radioStock)
                  : `No firmware release is published for the ${updater.label} yet.`}{' '}
                {updater.stock.stockFlashOffered === false
                  ? 'Use a patch file from disk, under Advanced below.'
                  : 'You can flash stock firmware, or use a patch file from disk under Advanced below.'}
              </p>
            ) : null}
            {list?.map((summary) => {
              const release = summary.release!;
              const selected = choice?.kind === 'release' && choice.summary.key === summary.key;
              const supportsLine = releaseSupportsLine(updater.stock.label, summary.supports);
              return (
                <div
                  key={summary.key}
                  className={`${classes.card} ${selected ? classes.cardSelected : ''}`}
                >
                  <label className={classes.cardTitle}>
                    <input
                      type="radio"
                      name="firmware-choice"
                      checked={selected}
                      disabled={busyKey !== null}
                      onChange={() => void chooseRelease(summary)}
                    />
                    {summary.title}
                    {summary.channel === 'rc' ? <Pill tone="warning">Pre-release</Pill> : null}
                  </label>
                  {supportsLine ? <span className={classes.cardMeta}>{supportsLine}</span> : null}
                  <span className={classes.cardMeta}>Published {release.publishedOn}</span>
                  <span className={classes.copy}>{release.summary}</span>
                  <ReleaseNotesDisclosure summary={summary} />
                </div>
              );
            })}
            {forRadio?.newerElsewhere && radioStock ? (
              <p className={classes.muted}>
                {VARIANT_BEHIND(
                  forRadio.newerElsewhere.title,
                  forRadio.newerElsewhere.supports,
                  radioStock,
                )}
              </p>
            ) : null}
            {updater.stock.stockFlashOffered !== false && (
              <div
                className={`${classes.card} ${choice?.kind === 'stock' ? classes.cardSelected : ''}`}
              >
                <label className={classes.cardTitle}>
                  <input
                    type="radio"
                    name="firmware-choice"
                    checked={choice?.kind === 'stock'}
                    onChange={() => dispatch({ type: 'chooseFirmware', choice: { kind: 'stock' } })}
                  />
                  Stock firmware ({updater.stock.version})
                </label>
                <span className={classes.cardMeta}>
                  The vendor&apos;s own firmware. Also the way back if a flash goes wrong.
                </span>
              </div>
            )}
            {stockReturn ? (
              <div
                className={`${classes.card} ${choice?.kind === 'back-to-stock' ? classes.cardSelected : ''}`}
              >
                <span className={classes.cardTitle}>Back to stock</span>
                <span className={classes.cardMeta}>{stockReturn.help}</span>
                {toStockRows.map((row) => {
                  const variant = stockVariants(updater.stock).find((v) => v.baseName === row.base);
                  if (!variant) return null;
                  const selected =
                    choice?.kind === 'back-to-stock' &&
                    state.loadedPatch?.provenance === 'published' &&
                    toStockVariantFor(updater.stock, state.loadedPatch.parsed.description)
                      ?.baseName === row.base;
                  return (
                    <label key={row.base} className={classes.cardTitle}>
                      <input
                        type="radio"
                        name="firmware-choice"
                        checked={selected}
                        disabled={busyKey !== null}
                        onChange={() => void chooseToStock(row)}
                      />
                      Puts back {stockFirmwareTitle(variant.version)}
                    </label>
                  );
                })}
                <FileDropzone
                  label="Or pick a to-stock patch from disk (.patch.json)"
                  accept=".json"
                  fileName={stockReturnFile?.name}
                  onFilesSelected={(files) => void onToStockFile(files)}
                  onClear={() => {
                    setStockReturnFile(null);
                    if (choice?.kind === 'back-to-stock' && stockReturnFile?.loaded) {
                      dispatch({ type: 'chooseFirmware', choice: null });
                    }
                  }}
                />
                {stockReturnFile?.error ? (
                  <StatusBanner tone="warning">{stockReturnFile.error}</StatusBanner>
                ) : null}
                {toStockVersion && choice?.kind === 'back-to-stock' ? (
                  <StatusBanner tone="success">
                    This file puts back the {stockFirmwareTitle(toStockVersion)}.
                  </StatusBanner>
                ) : null}
              </div>
            ) : null}
          </div>
          {error ? <StatusBanner tone="warning">{error}</StatusBanner> : null}
        </div>
      </Panel>

      <details className={classes.disclosure} open={choice?.kind === 'user-patch' || undefined}>
        <summary>Advanced: use a patch file from disk</summary>
        <Panel title="Patch file">
          <div className={classes.stack}>
            <FileDropzone
              label={
                releaseLayouts
                  ? 'Firmware patch files (.patch.json)'
                  : 'Firmware patch (.patch.json)'
              }
              hint={
                releaseLayouts
                  ? "Pick the file for your radio's firmware. Each radio firmware has its own release file; an older release's files for both may be picked together, and Studio uses the one for your radio."
                  : undefined
              }
              multiple={releaseLayouts ? true : undefined}
              accept=".json"
              fileName={userFile?.name}
              onFilesSelected={(files) => void onPatchFile(files)}
              onClear={() => {
                setUserFile(null);
                if (choice?.kind === 'user-patch') {
                  dispatch({
                    type: 'chooseFirmware',
                    choice: updater.stock.stockFlashOffered === false ? null : { kind: 'stock' },
                  });
                }
              }}
            />
            {userFile?.error ? <StatusBanner tone="warning">{userFile.error}</StatusBanner> : null}
            {userFile?.loaded?.release ? (
              <StatusBanner tone="success">
                This is the {loadedFirmwarePatchTitle(userFile.loaded)} (published).
              </StatusBanner>
            ) : null}
            {userFile?.loaded && loadedLayouts(userFile.loaded).length ? (
              <DeveloperOnly>
                <p className={classes.muted}>
                  Flash layouts: {loadedLayouts(userFile.loaded).join(', ')}.
                </p>
              </DeveloperOnly>
            ) : null}
            {unreviewed ? (
              <>
                <p className={classes.copy}>
                  Patch <strong>{loadedFirmwarePatchTitle(unreviewed)}</strong>, sha256{' '}
                  <span className={classes.mono}>{shortHash(unreviewed.sha256)}</span>
                </p>
                <StatusBanner tone="warning">{UNREVIEWED_PATCH_RISK_STATEMENT}</StatusBanner>
                <LabeledCheck
                  label="I understand"
                  checked={state.riskAccepted}
                  onChange={(value) => dispatch({ type: 'setRiskAccepted', value })}
                />
              </>
            ) : null}
          </div>
        </Panel>
      </details>
    </div>
  );
}
