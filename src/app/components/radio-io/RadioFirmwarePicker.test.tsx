import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import type { RadioFirmwareChoice } from '@integrations/radio-io/readIntoLibrary.ts';
import DesignSystemV2Provider from '../v2/DesignSystemV2Provider.tsx';
import RadioFirmwarePicker from './RadioFirmwarePicker.tsx';

const choice: RadioFirmwareChoice = {
  prompt: 'Which firmware is it?',
  options: [
    { profileId: 'a', firmwareLabel: 'Alpha firmware' },
    { profileId: 'b', firmwareLabel: 'Beta firmware' },
  ],
  recommendedProfileId: 'b',
};

function setup(c: RadioFirmwareChoice = choice) {
  const onConfirm = vi.fn();
  const onCancel = vi.fn();
  render(
    <DesignSystemV2Provider>
      <RadioFirmwarePicker choice={c} onConfirm={onConfirm} onCancel={onCancel} />
    </DesignSystemV2Provider>,
  );
  return { onConfirm, onCancel };
}

describe('RadioFirmwarePicker', () => {
  it('shows the prompt, the options with the recommended one ticked, and the target line', () => {
    setup();
    expect(screen.getByText('Which firmware is it?')).toBeInTheDocument();
    expect(screen.getByLabelText('Alpha firmware')).not.toBeChecked();
    expect(screen.getByLabelText('Beta firmware')).toBeChecked();
    expect(screen.getByText("This picks the build's target.")).toBeInTheDocument();
  });
  it('confirms the ticked option', () => {
    const { onConfirm, onCancel } = setup();
    fireEvent.click(screen.getByRole('button', { name: 'Use this firmware' }));
    expect(onConfirm).toHaveBeenCalledWith('b');
    fireEvent.click(screen.getByLabelText('Alpha firmware'));
    fireEvent.click(screen.getByRole('button', { name: 'Use this firmware' }));
    expect(onConfirm).toHaveBeenLastCalledWith('a');
    expect(onCancel).not.toHaveBeenCalled();
  });
  it('without a recommendation ticks nothing and waits for a choice', () => {
    const { onConfirm } = setup({
      ...choice,
      options: [
        { profileId: 'a', firmwareLabel: 'Alpha firmware', description: 'As the radio came.' },
        { profileId: 'b', firmwareLabel: 'Beta firmware', description: 'Flashed with Beta.' },
      ],
      recommendedProfileId: undefined,
    });
    expect(screen.getByLabelText('Alpha firmware')).not.toBeChecked();
    expect(screen.getByLabelText('Beta firmware')).not.toBeChecked();
    expect(screen.getByText('As the radio came.')).toBeInTheDocument();
    expect(screen.getByText('Flashed with Beta.')).toBeInTheDocument();
    expect(screen.getByText(/Choose one to go on\./)).toBeInTheDocument();
    const use = screen.getByRole('button', { name: 'Use this firmware' });
    expect(use).toBeDisabled();
    fireEvent.click(use);
    expect(onConfirm).not.toHaveBeenCalled();
    fireEvent.click(screen.getByLabelText('Beta firmware'));
    expect(use).toBeEnabled();
    fireEvent.click(use);
    expect(onConfirm).toHaveBeenCalledWith('b');
  });
  it('cancels', () => {
    const { onConfirm, onCancel } = setup();
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(onCancel).toHaveBeenCalled();
    expect(onConfirm).not.toHaveBeenCalled();
  });
});
