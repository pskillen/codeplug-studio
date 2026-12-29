import { useState } from 'react';
import { SegmentedControl } from '../../components/v2/index.ts';
const VIEW_KEY = 'codeplug-studio:tracking:viewport';
export type View = 'map' | 'globe';

function initialView(): View {
  try {
    return localStorage.getItem(VIEW_KEY) === 'globe' ? 'globe' : 'map';
  } catch {
    return 'map';
  }
}

export function useTrackingView() {
  const [view, setView] = useState(initialView);
  function select(value: View) {
    setView(value);
    try {
      localStorage.setItem(VIEW_KEY, value);
    } catch {
      /* Storage is optional in private browsing. */
    }
  }
  return {
    view,
    toggle: (
      <SegmentedControl<View>
        aria-label="Tracking view"
        value={view}
        options={[
          { value: 'map', label: 'Map' },
          { value: 'globe', label: 'Globe' },
        ]}
        onChange={select}
      />
    ),
  };
}
