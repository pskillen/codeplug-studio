import { useMemo, useState } from 'react';
import { useMediaQuery } from '@mantine/hooks';
import { useNavigate } from 'react-router-dom';
import type {
  NumericOwnDigitalIdProtocol,
  OwnDigitalId,
  OwnDigitalIdProtocol,
} from '@core/models/library.ts';
import { newOwnDigitalId } from '@core/domain/factories.ts';
import {
  OWN_DIGITAL_ID_PROTOCOLS,
  OWN_ID_RANGE,
  isCallsignOwnIdProtocol,
  normalizeOwnCallsign,
  ownDigitalIdLabel,
  p25UnitIdHint,
  ownDigitalIdProtocolLabel,
  validateOwnDigitalId,
} from '@core/domain/ownDigitalIds.ts';
import EntityDeleteButton from '../../components/library/EntityDeleteButton.tsx';
import {
  DesignSystemV2Provider,
  EditorHeader,
  FormField,
  Panel,
  SegmentedControl,
  StickyFooter,
  TextInput,
  UnsavedChangesModal,
} from '../../components/v2/index.ts';
import { useEntityEditorUnsavedGuard } from '../../hooks/useEntityFormDirty.ts';
import { MOBILE_MAX_WIDTH_MEDIA_QUERY } from '../../lib/breakpoints.ts';
import { OWN_ID_FIELD_HINTS } from '../../lib/ownDigitalIdOptions.ts';
import { referenceCount } from '../../lib/listReferences.ts';
import { parseOptionalInt } from '../../lib/units.ts';
import { LibraryService } from '../../state/libraryService.ts';
import { persistence } from '../../state/persistence.ts';
import { useLibrary } from '../../state/useLibrary.ts';
import { useEntitySave } from './useEntitySave.ts';
import classes from './CompactFormEditor.module.css';

const PROTOCOL_OPTIONS = OWN_DIGITAL_ID_PROTOCOLS.map((value) => ({
  value,
  label: ownDigitalIdProtocolLabel(value),
}));

const service = new LibraryService(persistence);

function numberHint(protocol: NumericOwnDigitalIdProtocol): string {
  const [min, max] = OWN_ID_RANGE[protocol];
  return `${ownDigitalIdProtocolLabel(protocol)} ID, ${min}–${max}`;
}

export function OwnDigitalIdEditor({
  projectId,
  entity,
}: {
  projectId: string;
  entity: OwnDigitalId | null;
}) {
  const [base] = useState(() => entity ?? newOwnDigitalId(projectId));
  const [name, setName] = useState(base.name);
  const [protocol, setProtocol] = useState<OwnDigitalIdProtocol>(base.protocol);
  const [number, setNumber] = useState(
    'number' in base && base.number > 0 ? String(base.number) : '',
  );
  const [callsign, setCallsign] = useState('callsign' in base ? base.callsign : '');
  const [saveAttempted, setSaveAttempted] = useState(false);
  const { save, saving, error } = useEntitySave('digital-ids');
  const { library } = useLibrary();
  const navigate = useNavigate();
  const isMobile = useMediaQuery(MOBILE_MAX_WIDTH_MEDIA_QUERY);

  const usageCount = useMemo(
    () => (entity ? referenceCount(library, { kind: 'ownDigitalId', id: entity.id }) : 0),
    [entity, library],
  );
  // A channel override must keep the protocol it refers to.
  const protocolLocked = usageCount > 0;

  function buildRow(): OwnDigitalId {
    const { id, revision, updatedAt, isDefault } = base;
    const shared = { id, projectId, revision, updatedAt, isDefault, name: name.trim() };
    return isCallsignOwnIdProtocol(protocol)
      ? { ...shared, protocol, callsign }
      : { ...shared, protocol, number: parseOptionalInt(number) ?? 0 };
  }

  const { permitNavigationOnce, modalOpen, stay, leave, isDirty } =
    useEntityEditorUnsavedGuard(buildRow);

  const errors = validateOwnDigitalId(buildRow(), library.ownDigitalIds);
  const callsignProtocol = isCallsignOwnIdProtocol(protocol) ? protocol : null;
  const protocolLabel = ownDigitalIdProtocolLabel(protocol);
  const value = callsignProtocol ? callsign : number;
  const fieldLabel = `${protocolLabel} ${callsignProtocol ? 'callsign' : 'ID'}`;
  const errorShown = value.trim() === '' && !saveAttempted ? undefined : errors[0];
  const nameMissing = !entity && name.trim() === '' && saveAttempted;
  const isDefault = entity?.protocol === protocol && entity.isDefault;
  const defaultHint = isDefault
    ? `This is your default ${fieldLabel}. ${callsignProtocol ? 'It applies radio-wide.' : 'Channels set to Default send it.'}`
    : `The first ${fieldLabel} you add becomes the default. Use Set as default on the list to change it.`;

  function handleSave() {
    if (errors.length > 0 || (!entity && name.trim() === '')) {
      setSaveAttempted(true);
      return;
    }
    const row = buildRow();
    void save(() => service.saveOwnDigitalId(row, entity ? entity.revision : null), {
      permitNavigation: permitNavigationOnce,
    });
  }

  const headerTitle = entity || name.trim() ? ownDigitalIdLabel(buildRow()) : 'New Digital ID';
  const headerSubtitle = !entity
    ? 'Digital ID'
    : `Digital ID${entity.isDefault ? ` · default ${ownDigitalIdProtocolLabel(entity.protocol)}` : ''}${
        usageCount > 0 ? ` · used by ${usageCount} channel${usageCount === 1 ? '' : 's'}` : ''
      }`;

  return (
    <DesignSystemV2Provider>
      <div className={classes.root}>
        <EditorHeader
          crumb="Digital IDs"
          crumbTo="/library/digital-ids"
          title={headerTitle}
          subtitle={headerSubtitle}
          compact={isMobile}
        />

        <div className={[classes.scrollBody, isMobile ? classes.scrollBodyCompact : ''].join(' ')}>
          {error ? <p className={classes.error}>{error}</p> : null}

          <Panel>
            <div
              className={[classes.fieldGrid, isMobile ? classes.fieldGridCompact : ''].join(' ')}
            >
              <FormField
                label="Name"
                error={nameMissing ? 'Give this ID a name' : undefined}
                hint={
                  callsignProtocol
                    ? 'Shown in Digital IDs.'
                    : "Shown in the channel's ID list, and on the radio where it has a name field."
                }
              >
                <TextInput
                  variant="plain"
                  value={name}
                  onChange={(e) => setName(e.currentTarget.value)}
                  aria-label="Name"
                />
              </FormField>
              <div>
                <p className={classes.segmentLabel}>Protocol</p>
                <SegmentedControl
                  options={PROTOCOL_OPTIONS}
                  value={protocol}
                  aria-label="Protocol"
                  onChange={(next) => {
                    if (!protocolLocked) setProtocol(next);
                  }}
                />
                {protocolLocked ? (
                  <p className={classes.hint}>Channels use this ID, so its protocol is fixed.</p>
                ) : null}
              </div>
            </div>
            <div style={{ marginTop: 14 }}>
              <FormField
                label={fieldLabel}
                mono
                error={errorShown}
                hint={
                  isCallsignOwnIdProtocol(protocol)
                    ? OWN_ID_FIELD_HINTS[protocol]
                    : [
                        numberHint(protocol),
                        protocol === 'p25' ? p25UnitIdHint(parseOptionalInt(number) ?? 0) : null,
                      ]
                        .filter(Boolean)
                        .join(' ')
                }
              >
                <TextInput
                  variant="plain"
                  value={value}
                  onChange={(e) =>
                    (callsignProtocol ? setCallsign : setNumber)(e.currentTarget.value)
                  }
                  onBlur={
                    callsignProtocol
                      ? () =>
                          setCallsign(
                            (draft) => normalizeOwnCallsign(callsignProtocol, draft) ?? draft,
                          )
                      : undefined
                  }
                  mono
                  aria-label={fieldLabel}
                  aria-invalid={errorShown ? true : undefined}
                />
              </FormField>
            </div>
            <p className={classes.hint} style={{ marginTop: 8 }}>
              {defaultHint}
            </p>
          </Panel>

          {entity ? (
            <EntityDeleteButton
              kind="ownDigitalId"
              entityId={entity.id}
              label={ownDigitalIdLabel(entity)}
              onDeleted={() => navigate('/library/digital-ids')}
            />
          ) : null}
        </div>

        <StickyFooter
          saveLabel="Save Digital ID"
          dirty={isDirty}
          onCancel={() => navigate('/library/digital-ids')}
          onSave={handleSave}
          saving={saving}
          compact={isMobile}
        />

        <UnsavedChangesModal opened={modalOpen} onStay={stay} onLeave={leave} />
      </div>
    </DesignSystemV2Provider>
  );
}
