import { useEffect, useMemo, useState } from 'react';
import { Alert, Select, Stack } from '@mantine/core';
import { useMediaQuery } from '@mantine/hooks';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import type { ChannelAprsBinding } from '@core/models/aprs.ts';
import type {
  ForbidTransmitOverride,
  TxPermitOverride,
} from '@core/models/channelBehaviourDefaults.ts';
import {
  CHANNEL_POWER_ABOVE_HIGH,
  type Channel,
  type ChannelModeProfile,
  type Library,
  type ScanInclusion,
} from '@core/models/library.ts';
import {
  placeQueryFromChannelName,
  reconcileChannelLocation,
} from '@core/domain/channelLocation.ts';
import { normalizeOptionalChannelAprs } from '@core/domain/aprs/index.ts';
import { newChannel } from '@core/domain/factories.ts';
import {
  addChannelMode,
  normalizeModeProfile,
  removeChannelMode,
  setChannelMainMode,
  switchChannelMode,
  validateModeProfiles,
  reconcilePrimaryMode,
  resolveChannelPrimaryMode,
  type ChannelModeEdit,
} from '@core/domain/modeProfiles.ts';
import type { ChannelMode } from '@core/models/libraryTypes.ts';
import { PercentLevelSlider, UnsavedChangesModal } from '../../components/v2/index.ts';
import {
  Button,
  DesignSystemV2Provider,
  EditorHeader,
  FormField,
  Panel,
  SectionNav,
  StickyFooter,
  TextInput,
} from '../../components/v2/index.ts';
import type { ModePreset } from '../../lib/channelModes.ts';
import { channelModeSummaryText, modeProfileSummary } from '../../lib/channelModeSummary.ts';
import ModeSection from '../../components/channels/ModeSection.tsx';
import { modeSectionStartsFolded } from '../../lib/channelModes.ts';
import { MOBILE_MAX_WIDTH_MEDIA_QUERY } from '../../lib/breakpoints.ts';
import { channelEditPath, channelViewPath } from '../../lib/channelPaths.ts';
import ForbidTransmitSegment from '../../components/channels/ForbidTransmitSegment.tsx';
import TxPermitSegment from '../../components/channels/TxPermitSegment.tsx';
import TxOffsetControls from '../../components/channels/TxOffsetControls.tsx';
import ScanInclusionSegment from '../../components/channels/ScanInclusionSegment.tsx';
import ChannelLocationSection, {
  channelLocationValuesFromChannel,
  type ChannelLocationValues,
} from '../../components/channels/ChannelLocationSection.tsx';
import ChannelModePicker, { AddModeMenu } from '../../components/channels/ChannelModePicker.tsx';
import ModePanel from '../../components/channels/modePanels/ModePanel.tsx';
import type { ModePanelContext } from '../../components/channels/modePanels/types.ts';
import ChannelWireNameExamples from '../../components/channels/ChannelWireNameExamples.tsx';
import ChannelDirectoryVerifyActions from '../../components/repeaters/ChannelDirectoryVerifyActions.tsx';
import ChannelZoneMembershipSection from '../../components/library/ChannelZoneMembershipSection.tsx';
import PowerLadderHints from '../../components/library/PowerLadderHints.tsx';
import ScanListSummary from '../../components/library/ScanListSummary.tsx';
import ChannelDeleteButton from '../../components/library/ChannelDeleteButton.tsx';
import ChannelDuplicateButton from '../../components/library/ChannelDuplicateButton.tsx';
import ChannelAprsBindingSection, {
  channelAprsBindingFromChannel,
} from '../../components/library/ChannelAprsBindingSection.tsx';
import { useEntityEditorUnsavedGuard } from '../../hooks/useEntityFormDirty.ts';
import { useSectionScrollSpy } from '../../hooks/useSectionScrollSpy.ts';
import { hzToMhzString, mhzStringToHz } from '../../lib/units.ts';
import { scrollToPageSection } from '../../lib/scrollToPageSection.ts';
import { persistence } from '../../state/persistence.ts';
import { channelEditorPageTitle } from './channelEditorPageTitle.ts';
import { channelEditorSections } from './channelEditorSections.ts';
import { useEntitySave } from './useEntitySave.ts';
import classes from './ChannelEditor.module.css';

const POWER_EXTRA_ENDPOINT = { value: CHANNEL_POWER_ABOVE_HIGH, label: 'Above High' };

function applyModePreset(edit: ChannelModeEdit, preset: ModePreset): ChannelModeEdit {
  let next = edit;
  const [first, ...rest] = preset.modes;
  if (first == null) return next;
  next = switchChannelMode(next, first);
  for (const mode of rest) {
    next = addChannelMode(next, mode);
  }
  return next;
}

function transmitPanelSummary(
  power: number | null,
  forbidTransmit: ForbidTransmitOverride,
): string {
  const powerPart =
    power === POWER_EXTRA_ENDPOINT.value
      ? `Power ${POWER_EXTRA_ENDPOINT.label}`
      : power != null
        ? `Power ${power}%`
        : 'Power default';
  const txPart =
    forbidTransmit === 'forbid'
      ? 'receive only'
      : forbidTransmit === 'allow'
        ? 'transmit allowed'
        : 'transmit default';
  return `${powerPart} · ${txPart}`;
}

export default function ChannelEditor({
  projectId,
  entity,
  library,
  onPageTitle,
  loading: loadingProp = false,
}: {
  projectId: string;
  entity: Channel | null;
  library: Library;
  onPageTitle?: (title: string) => void;
  loading?: boolean;
}) {
  const [base] = useState(() => entity ?? newChannel(projectId, ''));

  const [name, setName] = useState(base.name);
  const [abbreviation, setAbbreviation] = useState(base.abbreviation ?? '');
  const [callsign, setCallsign] = useState(base.callsign);
  const [rx, setRx] = useState(hzToMhzString(base.rxFrequency));
  const [tx, setTx] = useState(hzToMhzString(base.txFrequency));
  const [power, setPower] = useState<number | null>(base.power);
  const [scanInclusion, setScanInclusion] = useState<ScanInclusion>(base.scanInclusion);
  const [scanListId, setScanListId] = useState(base.scanListId ?? '');
  const [forbidTransmit, setForbidTransmit] = useState<ForbidTransmitOverride>(base.forbidTransmit);
  const [txPermit, setTxPermit] = useState<TxPermitOverride>(base.txPermit);
  const [comment, setComment] = useState(base.comment);
  const [modeEdit, setModeEdit] = useState<ChannelModeEdit>(() => ({
    modeProfiles: base.modeProfiles.map(normalizeModeProfile),
    primaryMode: base.primaryMode ?? null,
    parked: [],
  }));
  const [addedModes, setAddedModes] = useState<ReadonlySet<ChannelMode>>(() => new Set());
  const [location, setLocation] = useState<ChannelLocationValues>(() =>
    channelLocationValuesFromChannel(base),
  );
  const [aprsBinding, setAprsBinding] = useState<ChannelAprsBinding>(() =>
    channelAprsBindingFromChannel(base),
  );
  const [validationError, setValidationError] = useState<string | null>(null);
  const isMobile = useMediaQuery(MOBILE_MAX_WIDTH_MEDIA_QUERY, false, {
    getInitialValueInEffect: false,
  });

  const { save, saving, error } = useEntitySave('channels', { navigateOnSave: false });
  const navigate = useNavigate();

  const modeProfiles = modeEdit.modeProfiles;
  const modeCount = modeProfiles.length;
  const selectedModes = modeProfiles.map((p) => p.mode as ChannelMode);
  const resolvedMainMode = resolveChannelPrimaryMode(modeEdit);

  function addModeWithTracking(mode: ChannelMode) {
    setAddedModes((modes) => new Set([...modes, mode]));
    setModeEdit((e) => addChannelMode(e, mode));
  }

  function applyPresetWithTracking(preset: ModePreset) {
    setModeEdit((e) => {
      const beforeModes = new Set(e.modeProfiles.map((p) => p.mode));
      const next = applyModePreset(e, preset);
      const newModes = next.modeProfiles.map((p) => p.mode).filter((m) => !beforeModes.has(m));
      if (newModes.length > 0) {
        setAddedModes((modes) => new Set([...modes, ...newModes]));
      }
      return next;
    });
  }

  function buildRow(): Channel {
    const lat = Number.parseFloat(location.lat);
    const lon = Number.parseFloat(location.lon);
    const hasCoords = Number.isFinite(lat) && Number.isFinite(lon);
    const reconciled = reconcileChannelLocation({
      maidenheadLocator: location.maidenheadLocator || null,
      location: hasCoords ? { lat, lon } : null,
      useLocation: location.useLocation,
      lastEdited: location.lastEdited,
    });

    const trimmedAbbrev = abbreviation.trim();
    const row: Channel = {
      ...base,
      name: name.trim() || 'Untitled channel',
      callsign,
      rxFrequency: mhzStringToHz(rx),
      txFrequency: mhzStringToHz(tx),
      power,
      scanInclusion,
      forbidTransmit,
      txPermit,
      comment,
      location: reconciled.location,
      useLocation: reconciled.useLocation,
      maidenheadLocator: reconciled.maidenheadLocator,
      modeProfiles,
      primaryMode:
        modeProfiles.length > 0 ? reconcilePrimaryMode(modeEdit.primaryMode, modeProfiles) : null,
    };
    if (trimmedAbbrev) {
      row.abbreviation = trimmedAbbrev;
    } else {
      delete row.abbreviation;
    }
    const trimmedScanListId = scanListId.trim();
    if (trimmedScanListId) {
      row.scanListId = trimmedScanListId;
    } else {
      delete row.scanListId;
    }
    if (location.hideFromInternalMap) {
      row.hideFromInternalMap = true;
    } else {
      delete row.hideFromInternalMap;
    }
    const normalizedAprs = normalizeOptionalChannelAprs(aprsBinding);
    if (normalizedAprs) {
      row.aprs = normalizedAprs;
    } else {
      delete row.aprs;
    }
    return row;
  }

  const { permitNavigationOnce, modalOpen, stay, leave, isDirty } =
    useEntityEditorUnsavedGuard(buildRow);

  function applyDirectoryPatch(patched: Channel) {
    setName(patched.name);
    setCallsign(patched.callsign);
    setRx(hzToMhzString(patched.rxFrequency));
    setTx(hzToMhzString(patched.txFrequency));
    setComment(patched.comment);
    const normalized = patched.modeProfiles.map(normalizeModeProfile);
    setModeEdit((e) => ({
      ...e,
      modeProfiles: normalized,
      primaryMode: reconcilePrimaryMode(e.primaryMode, normalized),
    }));
    setLocation(channelLocationValuesFromChannel(patched));
  }

  function handleApplyAndSave(patched: Channel) {
    permitNavigationOnce();
    if (!entity) {
      navigate(channelEditPath(patched.id));
    }
  }

  function handleSave() {
    const profileErrors = validateModeProfiles(modeProfiles, library.ownDigitalIds);
    if (profileErrors.length > 0) {
      setValidationError(profileErrors[0] ?? 'Invalid mode profiles');
      return;
    }
    if (rx.trim() && !tx.trim()) {
      setValidationError(
        "TX frequency can't be blank — use Simplex above or enter a value manually.",
      );
      return;
    }
    setValidationError(null);
    const row = buildRow();
    row.modeProfiles = row.modeProfiles.map((profile) =>
      profile.mode === 'm17' ? normalizeModeProfile(profile) : profile,
    );
    void save(() => persistence.putChannel(row, entity ? entity.revision : null), {
      permitNavigation: permitNavigationOnce,
    }).then((saved) => {
      if (saved) navigate(channelViewPath(row.id));
    });
  }

  function handleCancel() {
    navigate(entity ? channelViewPath(entity.id) : '/library/channels');
  }

  function patchModeProfile(index: number, patch: Partial<ChannelModeProfile>) {
    setModeEdit((e) => ({
      ...e,
      modeProfiles: e.modeProfiles.map((p, i) =>
        i === index ? ({ ...p, ...patch } as ChannelModeProfile) : p,
      ),
    }));
  }

  const liveRxHz = mhzStringToHz(rx);
  const liveTxHz = mhzStringToHz(tx);
  const liveChannel = buildRow();
  const editorPageTitle = channelEditorPageTitle(!entity, liveChannel);

  const txFieldError =
    rx.trim() && !tx.trim()
      ? "TX frequency can't be blank — use Simplex above or enter a value manually."
      : undefined;
  const footerDirty = isDirty || txFieldError != null;

  const headerTitle = entity
    ? [liveChannel.callsign.trim(), liveChannel.name.trim()].filter(Boolean).join(' ') ||
      'Untitled channel'
    : 'New channel';
  const headerSubtitle = entity
    ? modeProfiles.length === 0
      ? 'No mode set'
      : channelModeSummaryText(liveChannel, library)
    : 'Set up the identity, frequency and mode for this channel.';

  useEffect(() => {
    onPageTitle?.(editorPageTitle);
  }, [editorPageTitle, onPageTitle]);

  const { hash } = useLocation();
  useEffect(() => {
    if (!hash || loadingProp) return;
    const frame = requestAnimationFrame(() => scrollToPageSection(hash.slice(1)));
    return () => cancelAnimationFrame(frame);
  }, [hash, loadingProp]);

  const scanListOptions = [
    { value: '', label: 'None' },
    ...library.scanLists.map((list) => ({ value: list.id, label: list.name })),
  ];

  const editorSections = useMemo(
    () => channelEditorSections({ isNew: !entity, modeCount }),
    [entity, modeCount],
  );
  const sectionIds = useMemo(() => editorSections.map((s) => s.id), [editorSections]);
  const activeSectionId = useSectionScrollSpy(sectionIds);

  const modePanelContext: ModePanelContext = {
    library,
    savedChannel: entity ? liveChannel : null,
    rxFrequency: liveRxHz,
    txFrequency: liveTxHz,
    compact: isMobile ?? false,
  };

  const browseChannelIds = useMemo(
    () => [...library.channels].sort((a, b) => a.name.localeCompare(b.name)).map((ch) => ch.id),
    [library.channels],
  );

  const browseIndex = entity ? browseChannelIds.indexOf(entity.id) : -1;
  const prevChannelId = browseIndex > 0 ? browseChannelIds[browseIndex - 1] : null;
  const nextChannelId =
    browseIndex >= 0 && browseIndex < browseChannelIds.length - 1
      ? browseChannelIds[browseIndex + 1]
      : null;

  if (loadingProp) {
    return (
      <DesignSystemV2Provider>
        <div className={classes.root}>
          <p className={classes.loading}>Loading…</p>
        </div>
      </DesignSystemV2Provider>
    );
  }

  return (
    <DesignSystemV2Provider>
      <div className={classes.root}>
        <EditorHeader
          crumb={entity ? 'View channel' : 'Channels'}
          crumbTo={entity ? channelViewPath(entity.id) : '/library/channels'}
          title={headerTitle}
          subtitle={<span className={classes.headerSubtitle}>{headerSubtitle}</span>}
          compact={isMobile}
        />

        <div className={classes.stickyNav}>
          <SectionNav
            items={editorSections}
            active={activeSectionId}
            onChange={scrollToPageSection}
            orientation="horizontal"
          />
        </div>

        <div className={[classes.scrollBody, isMobile ? classes.scrollBodyCompact : ''].join(' ')}>
          {!entity ? (
            <Alert color="blue" variant="light" className={classes.alert}>
              Browse <Link to="/library/channels/add-from-ukrepeater">ukrepeater.net</Link> or{' '}
              <Link to="/library/channels/add-from-brandmeister">BrandMeister</Link>.
            </Alert>
          ) : null}

          <Panel id="identity" title="Identity">
            <div className={classes.identityCallsign}>
              <FormField label="Callsign (optional)">
                <TextInput
                  variant="plain"
                  value={callsign}
                  onChange={(e) => setCallsign(e.currentTarget.value)}
                  mono
                  aria-label="Callsign"
                />
              </FormField>
              <details>
                <summary>{entity ? 'Verify with a directory' : 'Look up a callsign'}</summary>
                <ChannelDirectoryVerifyActions
                  channel={liveChannel}
                  onApplyAndSave={handleApplyAndSave}
                  onApplyAndContinue={applyDirectoryPatch}
                  mode={entity ? 'verify' : 'lookup'}
                />
              </details>
            </div>
            <div className={classes.identityName}>
              <FormField label="Name">
                <TextInput
                  variant="plain"
                  value={name}
                  onChange={(e) => setName(e.currentTarget.value)}
                  aria-label="Name"
                />
              </FormField>
            </div>
          </Panel>

          <Panel id="mode" title="Mode and frequency">
            <div className={classes.modePicker}>
              <ChannelModePicker
                modes={selectedModes}
                onSwitch={(mode) => setModeEdit((e) => switchChannelMode(e, mode))}
                onAdd={addModeWithTracking}
                onRemove={(mode) => setModeEdit((e) => removeChannelMode(e, mode))}
                onPreset={applyPresetWithTracking}
                compact={isMobile}
              />
            </div>
            <FormField label="RX frequency (MHz)" mono>
              <TextInput
                variant="plain"
                value={rx}
                onChange={(e) => setRx(e.currentTarget.value)}
                mono
                aria-label="RX frequency"
              />
            </FormField>
            <div className={classes.modeGap}>
              <TxOffsetControls
                rxFrequencyHz={liveRxHz}
                txFrequencyHz={liveTxHz}
                onTxFrequencyChange={setTx}
              />
            </div>
            <FormField label="TX frequency (MHz)" mono error={txFieldError}>
              <TextInput
                variant="plain"
                value={tx}
                onChange={(e) => setTx(e.currentTarget.value)}
                mono
                aria-label="TX frequency"
              />
            </FormField>
            <p className={classes.bandHint}>
              Offsets shown match this frequency&apos;s band when RX is set.
            </p>
            {modeCount <= 1 ? (
              <div className={classes.inlineModeSettings}>
                {modeCount === 0 ? (
                  <p className={classes.modeSettingsPlaceholder}>
                    The mode&apos;s settings appear here once you pick it.
                  </p>
                ) : (
                  <>
                    <ModePanel
                      profile={modeProfiles[0]!}
                      onPatch={(patch) => patchModeProfile(0, patch)}
                      context={modePanelContext}
                    />
                    <AddModeMenu modes={selectedModes} onAdd={addModeWithTracking} variant="link" />
                  </>
                )}
              </div>
            ) : null}
          </Panel>

          {modeCount >= 2 ? (
            <div id="modes" className={classes.modesBlock}>
              {modeProfiles.map((profile, index) => {
                const mode = profile.mode as ChannelMode;
                const isMain = mode === resolvedMainMode;
                return (
                  <ModeSection
                    key={mode}
                    mode={mode}
                    isMain={isMain}
                    onMakeMain={() => setModeEdit((e) => setChannelMainMode(e, mode))}
                    summary={modeProfileSummary(profile, library)}
                    defaultCollapsed={modeSectionStartsFolded({
                      modeCount,
                      compact: isMobile ?? false,
                      isMain,
                      addedThisEdit: addedModes.has(mode),
                    })}
                  >
                    <ModePanel
                      profile={profile}
                      onPatch={(patch) => patchModeProfile(index, patch)}
                      context={modePanelContext}
                    />
                  </ModeSection>
                );
              })}
            </div>
          ) : null}

          <Panel
            id="transmit"
            title="Transmit"
            collapsible
            defaultCollapsed={isMobile}
            summary={transmitPanelSummary(power, forbidTransmit)}
          >
            <div className={classes.powerRow}>
              <PercentLevelSlider
                label="Power"
                value={power}
                onChange={setPower}
                min={1}
                step={1}
                extraEndpoint={POWER_EXTRA_ENDPOINT}
              />
              {isMobile ? (
                <details className={classes.hintDetails}>
                  <summary>Power examples</summary>
                  <PowerLadderHints power={power} />
                </details>
              ) : (
                <PowerLadderHints power={power} />
              )}
            </div>
            <Stack gap="lg" className={classes.transmitControls}>
              <ForbidTransmitSegment
                value={forbidTransmit}
                onChange={setForbidTransmit}
                layout="row"
              />
              <TxPermitSegment value={txPermit} onChange={setTxPermit} layout="row" />
            </Stack>
          </Panel>

          <Panel id="naming" title="Names and notes" collapsible defaultCollapsed={isMobile}>
            <div
              className={[classes.fieldGrid, isMobile ? classes.fieldGridCompact : ''].join(' ')}
            >
              <FormField label="Abbreviation (optional)">
                <TextInput
                  variant="plain"
                  value={abbreviation}
                  onChange={(e) => setAbbreviation(e.currentTarget.value)}
                  aria-label="Abbreviation"
                />
              </FormField>
              <FormField label="Comment">
                <TextInput
                  variant="plain"
                  value={comment}
                  onChange={(e) => setComment(e.currentTarget.value)}
                  aria-label="Comment"
                />
              </FormField>
            </div>
            <div className={classes.namingWireExamples}>
              <ChannelWireNameExamples
                callsign={callsign}
                name={name}
                abbreviation={abbreviation}
              />
            </div>
          </Panel>

          <Panel id="location" title="Location">
            {callsign.trim() && !location.maidenheadLocator && !location.lat && !location.lon ? (
              <button
                type="button"
                className={classes.locationDirectoryHint}
                onClick={() => scrollToPageSection('identity')}
              >
                Set from a directory in Identity
              </button>
            ) : null}
            <ChannelLocationSection
              value={location}
              onChange={setLocation}
              compact={isMobile}
              placeQuery={placeQueryFromChannelName(name, callsign)}
            />
          </Panel>

          {entity ? (
            <Panel id="zones" title="Zones">
              <ChannelZoneMembershipSection channelId={entity.id} library={library} />
            </Panel>
          ) : null}

          <Panel id="scanning" title="Scanning">
            <Stack gap="lg">
              <ScanInclusionSegment value={scanInclusion} onChange={setScanInclusion} />
              <FormField label="Scan list">
                <Select
                  data={scanListOptions}
                  value={scanListId}
                  onChange={(value) => setScanListId(value ?? '')}
                  clearable
                  searchable
                />
              </FormField>
              <ScanListSummary listId={scanListId || null} library={library} />
            </Stack>
          </Panel>

          <Panel id="aprs" title="APRS">
            <ChannelAprsBindingSection
              aprsConfiguration={library.aprsConfiguration}
              channels={library.channels}
              value={aprsBinding}
              onChange={setAprsBinding}
            />
          </Panel>

          {entity ? (
            <div className={classes.browseBar}>
              <div className={classes.browseNav}>
                <Button
                  variant="outline"
                  size="sm"
                  disabled={!prevChannelId}
                  onClick={() => prevChannelId && navigate(channelEditPath(prevChannelId))}
                >
                  ← Previous
                </Button>
                <Button
                  variant="outline"
                  size="sm"
                  disabled={!nextChannelId}
                  onClick={() => nextChannelId && navigate(channelEditPath(nextChannelId))}
                >
                  Next →
                </Button>
              </div>
              <TextBrowseHint index={browseIndex} total={browseChannelIds.length} />
            </div>
          ) : null}

          {entity ? (
            <div className={classes.legacyActions}>
              <ChannelDuplicateButton
                projectId={projectId}
                getSource={buildRow}
                includesUnsavedEdits={isDirty}
                variant="ghost"
              />
              <ChannelDeleteButton
                channel={entity}
                onDeleted={() => navigate('/library/channels')}
              />
            </div>
          ) : null}

          {validationError ? (
            <Alert color="red" className={classes.alert}>
              {validationError}
            </Alert>
          ) : null}
          {error ? (
            <Alert color="red" className={classes.alert}>
              {error}
            </Alert>
          ) : null}
        </div>

        <StickyFooter
          saveLabel="Save channel"
          dirty={footerDirty}
          onCancel={handleCancel}
          onSave={handleSave}
          saving={saving}
          compact={isMobile}
        />

        <UnsavedChangesModal opened={modalOpen} onStay={stay} onLeave={leave} />
      </div>
    </DesignSystemV2Provider>
  );
}

function TextBrowseHint({ index, total }: { index: number; total: number }) {
  if (index < 0 || total === 0) return null;
  return (
    <span className={classes.browseHint}>
      Channel {index + 1} of {total}
    </span>
  );
}
