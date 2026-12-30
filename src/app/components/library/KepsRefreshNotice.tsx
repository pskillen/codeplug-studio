import { useState } from 'react';
import { useMediaQuery } from '@mantine/hooks';
import type { useSatelliteKepsRefresh } from '../../hooks/useSatelliteKepsRefresh.ts';
import { outcomeLabels } from '../../services/satelliteKepsRefresh.ts';
import { MOBILE_MAX_WIDTH_MEDIA_QUERY } from '../../lib/breakpoints.ts';
import { Button, ModalShell } from '../v2/index.ts';
import classes from './KepsRefreshNotice.module.css';

export default function KepsRefreshNotice({
  keps,
}: {
  keps: ReturnType<typeof useSatelliteKepsRefresh>;
}) {
  const [open, setOpen] = useState(false);
  const mobile = useMediaQuery(MOBILE_MAX_WIDTH_MEDIA_QUERY);
  const { report, error, message, dismiss, dismissed } = keps;
  if (!error && !report) return null;
  const fallback = report?.source === 'AMSAT' ? 'CelesTrak unavailable. Used AMSAT.' : null;
  const retry =
    error || fallback || report?.warnings.length ? (
      <Button
        variant="secondary"
        onClick={() => {
          setOpen(false);
          void keps.refresh();
        }}
      >
        Retry
      </Button>
    ) : null;
  return (
    <>
      <div className={dismissed ? classes.history : classes.notice}>
        {!dismissed && (
          <>
            <div role={error ? 'alert' : 'status'} className={classes.text}>
              {message}
              {fallback && <div>{fallback}</div>}
              {error && <strong>{error}</strong>}
            </div>
            {retry}
          </>
        )}
        <Button variant="secondary" onClick={() => setOpen(true)}>
          {dismissed ? 'Last Keps report' : 'Details'}
        </Button>
        {!dismissed && (
          <Button variant="secondary" aria-label="Dismiss Keps report" onClick={dismiss}>
            ×
          </Button>
        )}
      </div>
      {open && (
        <ModalShell
          open
          title={report ? `${report.source} · Keps report` : 'Keps report'}
          onClose={() => setOpen(false)}
          fullScreen={mobile}
          footer={
            <>
              {retry}
              <Button onClick={() => setOpen(false)}>Done</Button>
            </>
          }
        >
          {error && <strong>{error}</strong>}
          {fallback && <div>{fallback}</div>}
          {report && (
            <>
              <p>
                The feed check date and the age of each orbit are separate. Spacecraft absent from
                the feed or with a newer saved orbit were kept.
              </p>
              {(Object.keys(outcomeLabels) as (keyof typeof outcomeLabels)[]).map((key) => {
                const group = report.groups[key];
                return group.length ? (
                  <section key={key}>
                    <strong>
                      {group.length} {outcomeLabels[key]}
                    </strong>
                    <ul className={classes.names}>
                      {group.map((s) => (
                        <li key={s.id}>
                          {s.name} · NORAD {s.noradId}
                        </li>
                      ))}
                    </ul>
                  </section>
                ) : null;
              })}
              {report.warnings.length > 0 && (
                <div>
                  {report.warnings.length} invalid entries skipped<p>{report.warnings.join(' ')}</p>
                </div>
              )}
            </>
          )}
        </ModalShell>
      )}
    </>
  );
}
