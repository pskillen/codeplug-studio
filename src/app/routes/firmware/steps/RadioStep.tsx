import type { Dispatch } from 'react';

import type { FirmwareUpdaterDescriptor } from '@integrations/radio-io';

import { Panel } from '../../../components/v2/index.ts';
import classes from '../FirmwareFlasherPage.module.css';
import type { FirmwareWizardAction, FirmwareWizardState } from '../firmwareWizardState.ts';
import { radioCheckSetup } from '../radioCheck.ts';

export default function RadioStep({
  offered,
  state,
  dispatch,
}: {
  offered: readonly FirmwareUpdaterDescriptor[];
  state: FirmwareWizardState;
  dispatch: Dispatch<FirmwareWizardAction>;
}) {
  return (
    <Panel title="Radio" sub="Which radio are you updating?">
      <div className={classes.cards} role="radiogroup" aria-label="Radio">
        {offered.map((d) => {
          const selected = state.radioId === d.radioId;
          return (
            <button
              key={d.radioId}
              type="button"
              role="radio"
              aria-checked={selected}
              className={`${classes.card} ${selected ? classes.cardSelected : ''}`}
              onClick={() =>
                dispatch({
                  type: 'selectRadio',
                  radioId: d.radioId,
                  stockFlashOffered: d.stock.stockFlashOffered,
                  radioCheck: radioCheckSetup(d),
                  preflight: {
                    attestationIds: d.preflight?.attestations.map((a) => a.id) ?? [],
                    probe: !!d.preflight?.probe,
                    safetyBackup: !!d.preflight?.safetyBackup,
                  },
                })
              }
            >
              <span className={classes.cardTitle}>{d.label}</span>
              <span className={classes.cardMeta}>Stock firmware {d.stock.version}</span>
              <span className={classes.cardMeta}>Takes {d.expectedDuration}</span>
              {/* A radio with per-version rows is listed in full in the compatibility table under the cards. */}
              {d.stock.compatibility ? (
                <span className={classes.cardMeta}>
                  Supported versions: see Firmware compatibility below.
                </span>
              ) : d.stock.supportedRadios ? (
                <span className={classes.cardMeta}>Supported: {d.stock.supportedRadios}</span>
              ) : null}
            </button>
          );
        })}
      </div>
    </Panel>
  );
}
