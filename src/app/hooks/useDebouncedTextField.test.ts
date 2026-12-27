import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { LIST_NAME_FILTER_DEBOUNCE_MS } from '@integrations/listPrefs/index.ts';
import { useDebouncedTextField } from './useDebouncedTextField.ts';

beforeEach(() => void vi.useFakeTimers());
afterEach(() => void vi.useRealTimers());

describe('useDebouncedTextField', () => {
  const setup = () => {
    const commit = vi.fn();
    return { commit, ...renderHook(() => useDebouncedTextField('a', commit)) };
  };

  it('commits once, a moment after the last key', () => {
    const { commit, result } = setup();
    act(() => result.current.setValue('ab'));
    act(() => void vi.advanceTimersByTime(LIST_NAME_FILTER_DEBOUNCE_MS - 1));
    act(() => result.current.setValue('abc'));
    expect(result.current.value).toBe('abc');
    act(() => void vi.advanceTimersByTime(LIST_NAME_FILTER_DEBOUNCE_MS - 1));
    expect(commit).not.toHaveBeenCalled();
    act(() => void vi.advanceTimersByTime(1));
    expect(commit.mock.calls).toEqual([['abc']]);
  });

  it('commits at once on flush, and not again', () => {
    const { commit, result } = setup();
    act(() => result.current.flush());
    expect(commit).not.toHaveBeenCalled();
    act(() => result.current.setValue('ab'));
    act(() => result.current.flush());
    act(() => void vi.advanceTimersByTime(1000));
    expect(commit.mock.calls).toEqual([['ab']]);
  });

  it('commits nothing once it is gone', () => {
    const { commit, result, unmount } = setup();
    act(() => result.current.setValue('ab'));
    unmount();
    vi.advanceTimersByTime(1000);
    expect(commit).not.toHaveBeenCalled();
  });
});
