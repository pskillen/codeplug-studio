/**
 * Step 1: what to write (#1393). One tick per part; options only under ticked parts; rows a radio
 * does not support are not shown. Primary button: Read & write, the user's consent to write (#1638).
 */

import { Link } from 'react-router-dom';
import { Alert, Anchor, Switch, Text } from '@mantine/core';
import { hasProblemWarnings } from '@core/import-export/exportWarning.ts';
import { WarningsList } from '../../../egress/index.ts';
import type { DigitalContactsWriteSource } from '@core/domain/digitalIdDirectoryProjection.ts';
import KepsLastUpdated from '../../../library/KepsLastUpdated.tsx';
import { Button, FormField, SegmentedControl } from '../../../v2/index.ts';
import RadioLinkChoice from '../../../radio-io/RadioLinkChoice.tsx';
import UntriedWriteWarning from '../../../radio-io/UntriedWriteWarning.tsx';
import { KepsBuildOmissions } from '../reviewSectionParts.tsx';
import WritePartRow from '../WritePartRow.tsx';
import classes from '../RadioWriteStepper.module.css';
import type { WriteFlowActions, WriteFlowView, WriteStepperConfig } from '../types.ts';
import { changesLabel } from '../../../../lib/atD890RadioSettingsText.ts';
import { contactSourceHint } from '../contactSourceHint.ts';
import { contactsStepNotes } from '../contactsText.ts';
import { tickedPartCount } from '../writeParts.ts';

const CONTACT_SOURCE_OPTIONS: {
  value: Exclude<DigitalContactsWriteSource, 'none'>;
  label: string;
}[] = [
  { value: 'library', label: 'Contacts' },
  { value: 'directory', label: 'ID directory' },
  { value: 'both', label: 'Both' },
];

interface StepProps {
  config: WriteStepperConfig;
  view: WriteFlowView;
  actions: WriteFlowActions;
}

export function WhatToWriteBody({ config, view, actions }: StepProps) {
  const { parts } = view;
  const { parts: support } = config.options;
  const contactNotes = contactsStepNotes(
    config.options.contactStore,
    config.options.contactList,
    parts,
    view.contactSource,
    config.codeplugContacts,
  );
  const set = (patch: Partial<typeof parts>) => actions.onPartsChange({ ...parts, ...patch });

  return (
    <div className={classes.stack}>
      <div>
        <WritePartRow
          title="Codeplug"
          summary={
            config.codeplugSummary ??
            'Channels, zones, scan lists and the other modelled lists from this build'
          }
          checked={parts.codeplug}
          onCheckedChange={(codeplug) => set({ codeplug })}
        >
          {config.channelLocationNote ? (
            <Text size="xs" c="dimmed" data-testid="write-radio-channel-location-note">
              {config.channelLocationNote}
            </Text>
          ) : null}
          {contactNotes.codeplug ? (
            <Text size="xs" c="dimmed" data-testid="write-codeplug-contacts-note">
              {contactNotes.codeplug}
            </Text>
          ) : null}
          {config.stepKeys ? (
            <Switch
              label="Assign TG previous and TG next"
              description={`${config.stepKeys.description} Saved with this build.`.trim()}
              checked={config.stepKeys.checked}
              onChange={(event) => config.stepKeys?.onChange(event.currentTarget.checked)}
            />
          ) : null}
        </WritePartRow>

        {support.settings && config.radioSettings ? (
          <WritePartRow
            title="Radio settings"
            summary={
              <span data-testid="write-radio-settings-summary">
                {config.radioSettings.count > 0
                  ? changesLabel(config.radioSettings.count)
                  : 'No changes set'}{' '}
                ·{' '}
                <Anchor component="button" type="button" size="xs" onClick={actions.onEditSettings}>
                  {config.radioSettings.count > 0 ? 'Edit' : 'Set up…'}
                </Anchor>
              </span>
            }
            checked={parts.settings && config.radioSettings.count > 0}
            disabled={config.radioSettings.count === 0}
            onCheckedChange={(settings) => set({ settings })}
          >
            <Text size="xs" c="dimmed" data-testid="write-radio-settings-words">
              {config.radioSettings.words.join(' · ')}
            </Text>
          </WritePartRow>
        ) : null}

        {support.contacts ? (
          <WritePartRow
            title="Digital contacts"
            summary={contactNotes.summary}
            checked={parts.contacts}
            onCheckedChange={(contacts) => set({ contacts })}
          >
            {contactNotes.contacts ? (
              <Text size="sm" data-testid="write-contacts-note">
                {contactNotes.contacts}
              </Text>
            ) : null}
            {view.contactDirectoryStatus === 'checking' ? (
              <Text size="sm" role="status">
                Checking ID directory…
              </Text>
            ) : view.contactDirectoryStatus === 'empty' ? (
              <Alert color="yellow" title="ID directory is empty">
                Fetch or import IDs before writing the ID directory, or select Contacts or untick
                Digital contacts.
              </Alert>
            ) : view.contactDirectoryStatus === 'error' ? (
              <Alert color="red" title="Could not check the ID directory">
                Select Contacts or untick Digital contacts to continue. To retry the directory
                check, select Contacts, then ID directory or Both again.
              </Alert>
            ) : null}
            <FormField
              label="Contact source"
              hint={contactSourceHint(
                config.options.contactStore,
                config.options.contactBankSlots,
                parts.codeplug,
              )}
            >
              <SegmentedControl
                size="sm"
                value={view.contactSource}
                onChange={actions.onContactSourceChange}
                aria-label="Contact source"
                options={CONTACT_SOURCE_OPTIONS}
              />
            </FormField>
          </WritePartRow>
        ) : null}

        {support.keps ? (
          <WritePartRow
            title="Satellite keps"
            summary={
              <>
                {config.kepsSummary ? <span>{config.kepsSummary} · </span> : null}
                <Anchor component={Link} to={`/builds/${config.buildId}/satellite-keps`} size="xs">
                  Preview on the Satellite keps tab
                </Anchor>
              </>
            }
            checked={parts.keps}
            onCheckedChange={(keps) => set({ keps })}
          >
            <Text size="xs" c="dimmed" component="div">
              <KepsLastUpdated
                iso={config.kepsLastUpdatedIso}
                libraryHref="/library/satellite-keps"
              />
            </Text>
            <KepsBuildOmissions names={view.kepsBuildOmissions} />
            {config.kepsFixes ? (
              <details>
                <summary>Update Keps or change this build’s selection</summary>
                {config.kepsFixes}
              </details>
            ) : null}
          </WritePartRow>
        ) : null}
      </div>

      {view.buildChecks.status !== 'idle' ? (
        <section aria-label="Build checks" data-testid="write-build-checks">
          <Text size="md" fw={600}>
            What changes on the radio
          </Text>
          <Text size="xs" c="dimmed">
            Based on the build. Studio hasn’t read the radio yet.
          </Text>
          {view.buildChecks.status === 'checking' ? (
            <Text size="sm" role="status">
              Checking the build…
              {view.buildChecks.progress ? ` ${view.buildChecks.progress}` : ''}
            </Text>
          ) : null}
          {view.buildChecks.status === 'ready' && view.buildChecks.refusals.length > 0 ? (
            <Alert
              color="red"
              title="Studio can't write this build to the radio yet"
              data-testid="write-projection-refusals"
            >
              <ul className={classes.refusalList}>
                {view.buildChecks.refusals.map((refusal) => (
                  <li key={`${refusal.channelIndex ?? 'x'}-${refusal.message}`}>
                    {/* Write projection carries slot index and wire name only — no library id. */}
                    {refusal.message}
                  </li>
                ))}
              </ul>
              <Text size="sm">
                {!view.buildChecks.onlyKepsRefusals &&
                  'Fix these channels in the build, then try again. '}
                Nothing has been sent.
              </Text>
            </Alert>
          ) : null}
          {view.buildChecks.status === 'ready' ? (
            <>
              <WarningsList
                operation="write"
                channelSettings={
                  view.parts.codeplug || view.parts.keps
                    ? view.buildChecks.channelSettings
                    : undefined
                }
                settingsLink={
                  view.busy ? undefined : { buildId: config.buildId, onClose: actions.onClose }
                }
                warnings={view.buildChecks.warnings}
                mode="full"
                channelLabel={view.channelLabel}
              />
              {hasProblemWarnings(view.buildChecks.warnings) ? (
                <Text size="sm" c="dimmed">
                  Studio will stop on Review before writing, so you can cancel then.
                </Text>
              ) : null}
            </>
          ) : null}
          {view.buildChecks.status === 'error' && view.buildChecks.message ? (
            <Text size="sm" c="red">
              {view.buildChecks.message}
            </Text>
          ) : null}
        </section>
      ) : null}

      <Text size="sm" c="dimmed">
        Anything not ticked stays as it is on the radio.
      </Text>
      {config.linkChoice?.visible ? (
        <RadioLinkChoice choice={config.linkChoice} disabled={view.busy} />
      ) : null}
      {view.untriedWrite ? (
        <UntriedWriteWarning
          {...view.untriedWrite}
          disabled={view.busy}
          onChange={(checked) => actions.onUntriedWriteChange?.(checked)}
        />
      ) : null}
      <Text size="sm" c="dimmed" data-testid="write-radio-one-go-note">
        {parts.keps
          ? 'Review the satellite selection after connecting. Studio waits for your confirmation before writing.'
          : 'Read & write reads the radio, then writes it. Studio stops to ask you first only when something needs your attention.'}
      </Text>
    </div>
  );
}

export function WhatToWriteFooter({ config, view, actions }: StepProps) {
  const disabled =
    !config.linkOk ||
    config.writeHidden ||
    tickedPartCount(view.parts) === 0 ||
    view.busy ||
    view.kepsPending ||
    view.untriedWrite?.checked === false ||
    view.buildChecks.refusals.length > 0 ||
    (view.contactDirectoryStatus != null && view.contactDirectoryStatus !== 'ready');
  return (
    <>
      <Button variant="secondary" size="sm" onClick={actions.onClose}>
        Cancel
      </Button>
      <Button variant="primary" size="sm" disabled={disabled} onClick={actions.onConnectAndRead}>
        Read &amp; write
      </Button>
    </>
  );
}
