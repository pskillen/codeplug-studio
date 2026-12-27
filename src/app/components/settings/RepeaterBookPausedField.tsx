import { Link } from 'react-router-dom';
import { useRepeaterBookSettings } from '../../hooks/useRepeaterBookSettings.ts';
import { REPEATERBOOK_PAUSED_PATH } from '../../lib/channelPaths.ts';
import { SETTINGS_REPEATERBOOK_SECTION_ID } from '../../lib/settingsSections.ts';
import { Button, Pill } from '../v2/index.ts';
import classes from './CredentialSetupField.module.css';
import noticeClasses from './CredentialMissingNotice.module.css';

/** Settings block shown while RepeaterBook access is suspended: no input, only removal. */
export default function RepeaterBookPausedField() {
  const { hasToken, clearToken } = useRepeaterBookSettings();

  return (
    <section
      id={SETTINGS_REPEATERBOOK_SECTION_ID}
      className={classes.root}
      aria-labelledby={`${SETTINGS_REPEATERBOOK_SECTION_ID}-title`}
    >
      <div className={classes.header}>
        <h3 className={classes.title} id={`${SETTINGS_REPEATERBOOK_SECTION_ID}-title`}>
          RepeaterBook
        </h3>
        <Pill tone="warning">Paused</Pill>
      </div>
      <p className={classes.purpose}>
        RepeaterBook search is paused in Studio, so there&apos;s no token to set up. Tokens made for
        other apps won&apos;t work here. Your RepeaterBook account isn&apos;t affected.{' '}
        <Link to={REPEATERBOOK_PAUSED_PATH} className={noticeClasses.link}>
          Why RepeaterBook is paused
        </Link>
      </p>
      <p className={classes.purpose} aria-live="polite">
        {hasToken
          ? 'You have a token saved in this browser. Studio no longer uses it, so you can remove it.'
          : 'No RepeaterBook token is saved in this browser.'}
      </p>
      {hasToken ? (
        <div className={classes.actions}>
          <Button variant="secondary" size="sm" onClick={clearToken}>
            Remove saved token
          </Button>
        </div>
      ) : null}
    </section>
  );
}
