import { act, renderHook } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { defaultRadioSettings } from '@core/radios/qyt/kt-wp12-mm9pdy/radioSettings.ts';
import {
  clearKtWp12Mm9pdyRadioSettings,
  editSettings,
  ktWp12Mm9pdySettingsForWrite,
  replaceSettings,
  setRead,
  useKtWp12Mm9pdyRadioSettings,
} from './ktWp12Mm9pdyRadioSettingsSession.ts';

afterEach(() => act(() => clearKtWp12Mm9pdyRadioSettings()));

const other = { ...defaultRadioSettings(), startLines: ['A', 'B'] as [string, string] };

describe('ktWp12Mm9pdyRadioSettingsSession', () => {
  it('has none for a build until it is given a set, and keeps builds apart', () => {
    expect(ktWp12Mm9pdySettingsForWrite('a')).toBeUndefined();
    editSettings('a', 0, () => other);
    expect(ktWp12Mm9pdySettingsForWrite('a')).toBeUndefined();
    replaceSettings('a', other);
    expect(ktWp12Mm9pdySettingsForWrite('a')).toEqual(other);
    expect(ktWp12Mm9pdySettingsForWrite('b')).toBeUndefined();
    replaceSettings('a', null);
    expect(ktWp12Mm9pdySettingsForWrite('a')).toBeUndefined();
  });

  it('changes nothing in the build when a radio is read', () => {
    const calibration = { state: 'none', label: 'Not done', text: 'It won’t transmit.' } as const;
    const read = { readAt: 1, settings: other, unknown: [], calibration };
    setRead('a', read);
    expect(ktWp12Mm9pdySettingsForWrite('a')).toBeUndefined();
    replaceSettings('a', defaultRadioSettings());
    setRead('a', read);
    expect(ktWp12Mm9pdySettingsForWrite('a')).toEqual(defaultRadioSettings());
  });

  it('takes no edit that was meant for a set since replaced', () => {
    replaceSettings('a', other);
    replaceSettings('a', defaultRadioSettings());
    editSettings('a', 1, () => other);
    expect(ktWp12Mm9pdySettingsForWrite('a')).toEqual(defaultRadioSettings());
  });

  it('counts replacements, not edits', () => {
    const { result } = renderHook(() => useKtWp12Mm9pdyRadioSettings('a'));
    act(() => replaceSettings('a', defaultRadioSettings()));
    act(() => editSettings('a', 1, () => other));
    expect(result.current).toMatchObject({ settings: other, revision: 1 });
  });
});
