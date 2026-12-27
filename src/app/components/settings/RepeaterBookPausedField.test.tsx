import { fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, describe, expect, it } from 'vitest';
import { loadRepeaterBookToken, saveRepeaterBookToken } from '@integrations/preferences/index.ts';
import { DesignSystemV2Provider } from '../v2/index.ts';
import RepeaterBookPausedField from './RepeaterBookPausedField.tsx';

function renderField() {
  render(
    <MemoryRouter>
      <DesignSystemV2Provider>
        <RepeaterBookPausedField />
      </DesignSystemV2Provider>
    </MemoryRouter>,
  );
}

afterEach(() => {
  saveRepeaterBookToken('');
});

describe('RepeaterBookPausedField', () => {
  it('explains the pause without asking for a token', () => {
    renderField();
    expect(screen.getByText('Paused')).toBeInTheDocument();
    expect(screen.getByText('No RepeaterBook token is saved in this browser.')).toBeInTheDocument();
    expect(screen.queryByRole('textbox')).not.toBeInTheDocument();
    expect(screen.queryByRole('button')).not.toBeInTheDocument();
  });

  it('removes a token saved by an earlier version', () => {
    saveRepeaterBookToken('rbuapp_test');
    renderField();
    fireEvent.click(screen.getByRole('button', { name: 'Remove saved token' }));
    expect(loadRepeaterBookToken()).toBe('');
    expect(screen.queryByRole('button', { name: 'Remove saved token' })).not.toBeInTheDocument();
  });
});
