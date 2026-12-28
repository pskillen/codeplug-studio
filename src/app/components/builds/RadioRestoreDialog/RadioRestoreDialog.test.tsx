import { render, screen } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import type { WriteShellOptions } from '../../../services/egress/writeShellOptions.ts';
import { DesignSystemV2Provider } from '../../v2/index.ts';
import RadioRestoreDialog from './RadioRestoreDialog.tsx';
import type { RestoreFlowActions, RestoreFlowView } from './useRadioRestoreFlow.ts';

it('the badge and the error chip speak of a restore', () => {
  const view: RestoreFlowView = {
    open: true,
    step: 'connect',
    busy: false,
    errorOutcome: {
      code: 'radio-timeout',
      kind: 'error',
      sent: 'may-hold-part',
      retry: 'rewrite',
      message: 'Stopped.',
      debugText: '',
    },
    retryLabel: null,
    preflight: { status: 'refused', rows: [] },
    identity: null,
    rangeMismatch: false,
    regionIds: [],
    backup: null,
    progress: null,
    restoreStartedAt: null,
    restoreRows: [],
    restartSecondsLeft: 0,
  };
  render(
    <DesignSystemV2Provider>
      <RadioRestoreDialog
        options={{ radioLabel: 'UV-5R Mini', restartAfterEndSeconds: 0 } as WriteShellOptions}
        view={view}
        actions={{ onClose: vi.fn() } as unknown as RestoreFlowActions}
      />
    </DesignSystemV2Provider>,
  );
  expect(screen.getByTestId('preflight-badge')).toHaveTextContent('Pre-flight: cannot restore');
  expect(screen.getByTestId('restore-dialog-error')).toHaveTextContent(
    'May hold part of the restore',
  );
});
