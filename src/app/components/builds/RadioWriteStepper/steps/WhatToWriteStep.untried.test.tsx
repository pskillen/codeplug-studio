import { fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { describe, expect, it, vi } from 'vitest';
import DesignSystemV2Provider from '../../../v2/DesignSystemV2Provider.tsx';
import { demoFlowView, demoStepperConfig, noopActions } from '../stepperDemo.ts';
import { WhatToWriteBody, WhatToWriteFooter } from './WhatToWriteStep.tsx';

function mount(checked: boolean, onUntriedWriteChange = vi.fn()) {
  const props = {
    config: demoStepperConfig({ radioLabel: 'Test radio' }),
    view: demoFlowView({
      untriedWrite: { warning: 'Never tried.', label: 'Write anyway', checked },
    }),
    actions: { ...noopActions(() => () => {}), onUntriedWriteChange },
  };
  render(
    <MemoryRouter>
      <DesignSystemV2Provider>
        <WhatToWriteBody {...props} />
        <WhatToWriteFooter {...props} />
      </DesignSystemV2Provider>
    </MemoryRouter>,
  );
  return onUntriedWriteChange;
}

describe('What to write with an untried Bluetooth target', () => {
  it('shows the warning and box, and Read & write waits for the tick', () => {
    const change = mount(false);
    expect(screen.getByText('Never tried.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Read & write' })).toBeDisabled();
    fireEvent.click(screen.getByRole('checkbox', { name: 'Write anyway' }));
    expect(change).toHaveBeenCalledWith(true);
  });

  it('ticked: Read & write is on', () => {
    mount(true);
    expect(screen.getByRole('button', { name: 'Read & write' })).toBeEnabled();
  });
});
