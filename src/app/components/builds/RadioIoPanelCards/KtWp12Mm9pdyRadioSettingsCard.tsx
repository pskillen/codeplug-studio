import { useNavigate } from 'react-router-dom';
import { rangesText } from '@core/radios/qyt/kt-wp12-mm9pdy/radioSettings.ts';
import { useKtWp12Mm9pdyRadioSettings } from '../../../state/ktWp12Mm9pdyRadioSettingsSession.ts';
import { Button } from '../../v2/index.ts';
import classes from './RadioIoPanelCards.module.css';

/** KT-WP12 MM9PDY: whether a write sends this build's settings or keeps the radio's own. */
export default function KtWp12Mm9pdyRadioSettingsCard({ buildId }: { buildId: string }) {
  const navigate = useNavigate();
  const { settings } = useKtWp12Mm9pdyRadioSettings(buildId);
  const ranges = settings && rangesText(settings.transmitRanges);
  return (
    <section className={classes.card} aria-label="Radio settings">
      <h3 className={classes.cardTitle}>Radio settings</h3>
      <p className={classes.line}>
        {settings
          ? `Write sends this build’s settings · ${ranges ? `transmits on ${ranges}` : 'never transmits'}`
          : 'The radio keeps its own settings'}
      </p>
      <div className={classes.actions}>
        <Button
          variant="secondary"
          size="sm"
          onClick={() => navigate(`/builds/${buildId}/export/radio-settings`)}
        >
          Edit settings
        </Button>
      </div>
    </section>
  );
}
