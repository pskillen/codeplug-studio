/**
 * `/firmware` — flash firmware to a radio over Web Serial, or over USB serial in the Android app. Firmware belongs to
 * the radio, not to a project: no active project is needed and nothing is stored. See docs/features/firmware-flashing/.
 */
import { useCallback, useMemo, useReducer, useState } from 'react';

import { isCapacitorSerialSupported, isWebSerialSupported } from '@integrations/radio-io';

import {
  Button,
  DesignSystemV2Provider,
  EmptyState,
  Stepper,
  type StepperStep,
} from '../../components/v2/index.ts';
import { listOfferedFirmwareUpdaters } from '../../services/firmwareFlashEnvGate.ts';
import classes from './FirmwareFlasherPage.module.css';
import FirmwareCompatibilityMatrix from './FirmwareCompatibilityMatrix.tsx';
import {
  canAdvance,
  firmwareWizardReducer,
  firmwareWizardSteps,
  INITIAL_FIRMWARE_WIZARD_STATE,
  type FirmwareWizardStep,
} from './firmwareWizardState.ts';
import { FirmwareProjectLink } from './FirmwareGuideLinks.tsx';
import ReleaseBrowser from './ReleaseBrowser.tsx';
import FirmwareStep from './steps/FirmwareStep.tsx';
import FlashStep from './steps/FlashStep.tsx';
import PreflightStep from './steps/PreflightStep.tsx';
import PrepareStep from './steps/PrepareStep.tsx';
import RadioCheckStep from './steps/RadioCheckStep.tsx';
import RadioStep from './steps/RadioStep.tsx';
import StockStep from './steps/StockStep.tsx';
import UpdateModeStep from './steps/UpdateModeStep.tsx';

const STEP_LABELS: Record<FirmwareWizardStep, string> = {
  radio: 'Radio',
  firmware: 'Firmware',
  check: 'Your radio',
  stock: 'Stock firmware',
  prepare: 'Prepare',
  preflight: 'Before you flash',
  updateMode: 'Update mode',
  flash: 'Flash',
};

export const FIRMWARE_UNAVAILABLE_ON_SITE =
  'The firmware flasher is not available on this site yet.';
export const FIRMWARE_DESKTOP_ONLY =
  'Firmware flashing is available in a desktop browser (Chrome or Edge) for now.';

function Unavailable({ message }: { message: string }) {
  return (
    <DesignSystemV2Provider>
      <div className={classes.page}>
        <h1 className={classes.title}>Firmware flasher</h1>
        <EmptyState title="Firmware flasher unavailable" description={message} />
      </div>
    </DesignSystemV2Provider>
  );
}

export default function FirmwareFlasherPage() {
  // Read once when the page opens, developer mode included (#1650): flipping developer mode never changes the
  // offered radios under an open wizard, so a run is never cut off mid-flash. The new state applies on the next visit.
  const offered = useMemo(() => listOfferedFirmwareUpdaters(), []);
  const [state, dispatch] = useReducer(firmwareWizardReducer, INITIAL_FIRMWARE_WIZARD_STATE);
  const [running, setRunning] = useState(false);
  const onRunningChange = useCallback((r: boolean) => setRunning(r), []);

  if (offered.length === 0) {
    return (
      <Unavailable
        message={
          isCapacitorSerialSupported() ? FIRMWARE_DESKTOP_ONLY : FIRMWARE_UNAVAILABLE_ON_SITE
        }
      />
    );
  }
  // The wizard needs a serial path: Web Serial in a browser, or the USB-serial plugin in the Android app (where only
  // radios the platform check lets through are offered, #1657). Without one, the release browser.
  if (!isWebSerialSupported() && !isCapacitorSerialSupported()) {
    return (
      <DesignSystemV2Provider>
        <div className={classes.page}>
          <h1 className={classes.title}>Firmware flasher</h1>
          <FirmwareProjectLink />
          <FirmwareCompatibilityMatrix offered={offered} />
          <ReleaseBrowser offered={offered} />
        </div>
      </DesignSystemV2Provider>
    );
  }

  const updater = offered.find((d) => d.radioId === state.radioId) ?? null;
  // A radio with a radio check gets the "Your radio" step before any stock file is asked for (#1670).
  const wizardSteps = firmwareWizardSteps(state);
  const currentIndex = wizardSteps.indexOf(state.step);
  const steps: StepperStep[] = wizardSteps.map((id, i) => ({
    id,
    label: STEP_LABELS[id],
    status: i < currentIndex ? 'done' : i === currentIndex ? 'current' : 'pending',
  }));

  const stepProps = updater ? { state, dispatch, updater } : null;

  let body;
  if (state.step === 'radio' || !stepProps) {
    body = <RadioStep offered={offered} state={state} dispatch={dispatch} />;
  } else {
    switch (state.step) {
      case 'firmware':
        body = <FirmwareStep {...stepProps} />;
        break;
      case 'check':
        body = <RadioCheckStep {...stepProps} />;
        break;
      case 'stock':
        body = <StockStep {...stepProps} />;
        break;
      case 'prepare':
        body = <PrepareStep {...stepProps} />;
        break;
      case 'preflight':
        body = <PreflightStep {...stepProps} />;
        break;
      case 'updateMode':
        body = <UpdateModeStep {...stepProps} />;
        break;
      case 'flash':
        body = state.image ? (
          <FlashStep
            {...stepProps}
            image={state.image}
            onReenterUpdateMode={() => dispatch({ type: 'goTo', step: 'updateMode' })}
            onChooseFirmware={() => dispatch({ type: 'goTo', step: 'firmware' })}
            onRunningChange={onRunningChange}
          />
        ) : null;
        break;
    }
  }

  return (
    <DesignSystemV2Provider>
      <div className={classes.page}>
        <h1 className={classes.title}>Firmware flasher</h1>
        <p className={classes.description}>
          Flash firmware to your radio over USB. Firmware belongs to the radio, not to a project:
          nothing here changes your codeplug, and nothing is stored.
        </p>
        <FirmwareProjectLink />
        {/* The radio step's cards say it too; from there on the chosen radio's line stays in view (#1670). */}
        {/* On "Your radio" the chosen radio's compatibility table says the same, row by row. */}
        {updater?.stock.supportedRadios &&
        state.step !== 'radio' &&
        !(state.step === 'check' && updater.stock.compatibility) ? (
          <p className={classes.description}>Supported: {updater.stock.supportedRadios}</p>
        ) : null}
        <div className={classes.stepperRow}>
          <Stepper className={classes.stepper} ariaLabel="Firmware flasher steps" steps={steps} />
          {currentIndex > 0 && !running ? (
            <button
              type="button"
              className={classes.startOver}
              onClick={() => dispatch({ type: 'restart' })}
            >
              Start over
            </button>
          ) : null}
        </div>
        {body}
        {/* Every offered radio, below the radio cards on the first step only; "Your radio" shows the chosen radio's own. */}
        {state.step === 'radio' ? <FirmwareCompatibilityMatrix offered={offered} /> : null}
        <div className={classes.actions}>
          <Button
            variant="secondary"
            onClick={() => dispatch({ type: 'back' })}
            disabled={currentIndex === 0 || running}
          >
            Back
          </Button>
          {state.step !== 'flash' ? (
            <Button
              variant="primary"
              onClick={() => dispatch({ type: 'next' })}
              disabled={!canAdvance(state)}
            >
              Continue
            </Button>
          ) : null}
        </div>
      </div>
    </DesignSystemV2Provider>
  );
}
