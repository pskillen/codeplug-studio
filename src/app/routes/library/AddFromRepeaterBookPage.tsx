import { Link, useNavigate } from 'react-router-dom';
import DirectoryIngestPage from '../../components/directories/DirectoryIngestPage.tsx';
import { Button, Panel, StatusBanner } from '../../components/v2/index.ts';
import { NEW_CHANNEL_PATH } from '../../lib/channelPaths.ts';
import { SETTINGS_REPEATERBOOK_SECTION_ID } from '../../lib/settingsSections.ts';
import classes from './AddFromRepeaterBookPage.module.css';

/** Explains the RepeaterBook pause and points to other ways to add repeaters. Makes no lookups. */
export default function AddFromRepeaterBookPage() {
  const navigate = useNavigate();

  return (
    <DirectoryIngestPage
      crumb="Channels"
      crumbTo="/library/channels"
      title="RepeaterBook search is paused"
      subtitle="What this means for you, and other ways to add repeaters."
      footer={
        <Button variant="secondary" onClick={() => navigate('/library/channels')}>
          Back to library
        </Button>
      }
    >
      <StatusBanner tone="warning">
        You can&apos;t search RepeaterBook from Studio at the moment. Channels you&apos;ve already
        added are safe, and you can still edit them and write them to your radio.
      </StatusBanner>

      <Panel title="Add repeaters another way">
        <ul className={classes.list}>
          <li>
            <Link to="/library/channels/add-from-ukrepeater">Search ukrepeater.net</Link> for
            repeaters in the UK.
          </li>
          <li>
            <Link to="/library/channels/add-from-irts">Search IRTS</Link> for repeaters in the
            Republic of Ireland.
          </li>
          <li>
            <Link to="/library/channels/add-from-brandmeister">Look up BrandMeister</Link> for DMR
            repeaters worldwide, if you know the callsign.
          </li>
          <li>
            <Link to={NEW_CHANNEL_PATH}>Add a channel by hand</Link> for anything else.
          </li>
        </ul>
      </Panel>

      <Panel title="Why it's paused">
        <p className={classes.text}>
          RepeaterBook gave Studio permission to use its listings, but the way we connected to them
          went beyond what was agreed. That was our mistake. RepeaterBook has suspended
          Studio&apos;s access, and we&apos;ve switched the search off while we talk to them about
          what comes next.
        </p>
      </Panel>

      <Panel title="Your RepeaterBook account and token">
        <ul className={classes.list}>
          <li>
            Your RepeaterBook account isn&apos;t affected. You can still use the{' '}
            <a href="https://www.repeaterbook.com/" target="_blank" rel="noopener noreferrer">
              RepeaterBook website
            </a>{' '}
            as normal.
          </li>
          <li>
            You don&apos;t need a new token. Tokens made for Studio have stopped working here, and
            tokens made for other apps won&apos;t work in Studio either.
          </li>
          <li>
            If you saved a token in Studio, you can{' '}
            <Link to="/settings" state={{ scrollTo: SETTINGS_REPEATERBOOK_SECTION_ID }}>
              remove it in Settings
            </Link>
            .
          </li>
        </ul>
      </Panel>
    </DirectoryIngestPage>
  );
}
