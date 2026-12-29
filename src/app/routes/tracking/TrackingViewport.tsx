import { Component, lazy, Suspense, type ReactNode } from 'react';
import type { View } from './useTrackingView.tsx';
import classes from './TrackingDashboardPage.module.css';

export const SatelliteGlobe = lazy(
  () => import('../../components/SatelliteGlobe/SatelliteGlobe.tsx'),
);
class GlobeBoundary extends Component<{ children: ReactNode; fallback: ReactNode }> {
  state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  render() {
    return this.state.failed ? (
      <>
        <p role="status">Globe unavailable. Showing the map instead.</p>
        {this.props.fallback}
      </>
    ) : (
      this.props.children
    );
  }
}

export default function TrackingViewport({
  view,
  map,
  globe,
}: {
  view: View;
  map: ReactNode;
  globe: ReactNode;
}) {
  return view === 'map' ? (
    map
  ) : (
    <GlobeBoundary fallback={map}>
      <Suspense fallback={<div className={classes.globeLoading}>Loading 3D globe…</div>}>
        {globe}
      </Suspense>
    </GlobeBoundary>
  );
}
