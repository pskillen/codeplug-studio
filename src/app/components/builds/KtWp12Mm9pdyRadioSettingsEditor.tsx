/** The KT-WP12 MM9PDY settings page: a whole set of settings for this build, or none. */
import { useId, useState } from 'react';
import { NativeSelect } from '@mantine/core';
import type { EgressPath } from '@core/models/egressPath.ts';
import {
  SETTING_FIELDS,
  SETTING_SECTIONS,
  START_LINE_LABELS,
  defaultRadioSettings,
  settingLines,
  startLineProblem,
  type RadioSettings,
  type SettingField,
} from '@core/radios/qyt/kt-wp12-mm9pdy/radioSettings.ts';
import { calibrationCheckText } from '../../services/ktWp12Mm9pdyCalibrationText.ts';
import { useDebouncedTextField } from '../../hooks/useDebouncedTextField.ts';
import {
  editSettings,
  replaceSettings,
  useKtWp12Mm9pdyRadioSettings,
  type KtWp12Mm9pdySettingsRead,
} from '../../state/ktWp12Mm9pdyRadioSettingsSession.ts';
import { Button, ConfirmModal, Panel, StatusBanner, TextInput } from '../v2/index.ts';
import KtWp12Mm9pdyRadioSettingsReadButton from './KtWp12Mm9pdyRadioSettingsReadButton.tsx';
import KtWp12Mm9pdyTransmitRanges from './KtWp12Mm9pdyTransmitRanges.tsx';
import classes from './KtWp12Mm9pdyRadioSettingsEditor.module.css';

export interface KtWp12Mm9pdyRadioSettingsEditorProps {
  buildId: string;
  egress: EgressPath;
}

function SettingRow({
  field,
  value,
  onChange,
}: {
  field: SettingField;
  value: number;
  onChange: (value: number) => void;
}) {
  const id = useId();
  const options = field.choices.map((v) => ({ value: String(v), label: field.text(v) }));
  if (!field.choices.includes(value)) {
    options.push({ value: String(value), label: `${field.text(value)} (not one Studio offers)` });
  }
  return (
    <div className={classes.row}>
      <div>
        <label className={classes.label} htmlFor={id}>
          {field.label}
        </label>
        <div className={classes.help} id={`${id}-help`}>
          {field.help}
        </div>
      </div>
      <NativeSelect
        id={id}
        aria-describedby={`${id}-help`}
        data={options}
        value={String(value)}
        onChange={(e) => onChange(Number(e.currentTarget.value))}
      />
    </div>
  );
}

function StartLine({
  label,
  text,
  onChange,
}: {
  label: string;
  text: string;
  onChange: (text: string) => void;
}) {
  const field = useDebouncedTextField(text, (next) => {
    if (startLineProblem(next) === null) onChange(next);
  });
  const problem = startLineProblem(field.value);
  return (
    <div className={classes.row}>
      <TextInput
        label={label}
        mono
        autoComplete="off"
        value={field.value}
        error={problem !== null}
        hint={
          problem
            ? `${problem} Until then the line stays ${text === '' ? 'empty' : `“${text}”`}.`
            : 'Shown when the radio starts.'
        }
        onChange={(e) => field.setValue(e.currentTarget.value)}
        onBlur={field.flush}
      />
    </div>
  );
}

function ReadPanel({ read, onUse }: { read: KtWp12Mm9pdySettingsRead; onUse: () => void }) {
  const at = new Date(read.readAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  return (
    <Panel
      id="radio-settings-read"
      title="Read from a radio"
      sub={`At ${at}${read.firmware ? `, ${read.firmware}` : ''}. The build hasn’t taken any of it until you say so.`}
    >
      <ul className={classes.lines} aria-label="Settings read">
        {settingLines(read.settings).map(({ what, text }) => (
          <li key={what}>
            {what}: {text}
          </li>
        ))}
      </ul>
      <StatusBanner tone={read.calibration.state === 'good' ? 'info' : 'warning'}>
        Calibration check: {calibrationCheckText(read.calibration)}
      </StatusBanner>
      {read.unknown.length > 0 ? (
        <StatusBanner tone="warning">
          Studio doesn’t know these, and leaves them out of the build: {read.unknown.join('; ')}.
        </StatusBanner>
      ) : null}
      <div className={classes.actions}>
        <Button variant="primary" size="sm" onClick={onUse}>
          Use these settings in this build
        </Button>
      </div>
    </Panel>
  );
}

export default function KtWp12Mm9pdyRadioSettingsEditor({
  buildId,
  egress,
}: KtWp12Mm9pdyRadioSettingsEditorProps) {
  const { settings, revision, read } = useKtWp12Mm9pdyRadioSettings(buildId);
  const [confirm, setConfirm] = useState<'use' | 'remove' | null>(null);
  const edit = (change: (s: RadioSettings) => RadioSettings) =>
    editSettings(buildId, revision, change);

  return (
    <div className={classes.editor}>
      <StatusBanner tone="info">
        {settings
          ? 'This build has its own settings. A write sends all of them, in place of the radio’s.'
          : 'This build has no settings of its own. A write keeps the ones in the radio, or gives it the defaults if it has none that are good.'}{' '}
        Nobody has tried this on a real radio yet.
      </StatusBanner>
      <div className={classes.actions}>
        {settings ? (
          <Button variant="secondary" size="sm" onClick={() => setConfirm('remove')}>
            Remove from this build
          </Button>
        ) : (
          <Button
            variant="secondary"
            size="sm"
            onClick={() => replaceSettings(buildId, defaultRadioSettings())}
          >
            Start from the defaults
          </Button>
        )}
        <KtWp12Mm9pdyRadioSettingsReadButton buildId={buildId} egress={egress} />
      </div>
      {read ? (
        <ReadPanel
          read={read}
          onUse={() => {
            if (settings) setConfirm('use');
            else replaceSettings(buildId, read.settings);
          }}
        />
      ) : null}
      {settings
        ? SETTING_SECTIONS.map((section) => (
            <Panel
              // A set that was replaced starts the fields again.
              key={`${revision}-${section.id}`}
              id={`radio-settings-${section.id}`}
              title={section.label}
            >
              <div className={classes.rows}>
                {section.id === 'transmit' ? (
                  <KtWp12Mm9pdyTransmitRanges
                    ranges={settings.transmitRanges}
                    onChange={(transmitRanges) => edit((s) => ({ ...s, transmitRanges }))}
                  />
                ) : null}
                {SETTING_FIELDS.filter((f) => f.section === section.id).map((field) => (
                  <SettingRow
                    key={field.name}
                    field={field}
                    value={settings.values[field.name]}
                    onChange={(value) =>
                      edit((s) => ({
                        ...s,
                        values: { ...s.values, [field.name]: value },
                      }))
                    }
                  />
                ))}
                {section.id === 'screen'
                  ? START_LINE_LABELS.map((label, i) => (
                      <StartLine
                        key={label}
                        label={label}
                        text={settings.startLines[i]!}
                        onChange={(text) =>
                          edit((s) => ({
                            ...s,
                            startLines: i === 0 ? [text, s.startLines[1]] : [s.startLines[0], text],
                          }))
                        }
                      />
                    ))
                  : null}
              </div>
            </Panel>
          ))
        : null}
      <ConfirmModal
        open={confirm === 'use'}
        onClose={() => setConfirm(null)}
        onConfirm={() => {
          if (read) replaceSettings(buildId, read.settings);
          setConfirm(null);
        }}
        title="Replace this build’s settings?"
        confirmLabel="Replace"
      >
        The build already has settings, transmit ranges and start-up text. All of them make way for
        the ones read from the radio.
      </ConfirmModal>
      <ConfirmModal
        open={confirm === 'remove'}
        onClose={() => setConfirm(null)}
        onConfirm={() => {
          replaceSettings(buildId, null);
          setConfirm(null);
        }}
        title="Remove the settings from this build?"
        confirmLabel="Remove"
        tone="destructive"
      >
        They are gone for good. A write then keeps the settings in the radio.
      </ConfirmModal>
    </div>
  );
}
