import { Alert, Anchor, Stack, Text } from '@mantine/core';
import { Link } from 'react-router-dom';
import type { ReadTransmitNote } from '@core/import-export/channelBehaviourDefaults/buildDefaultNotes.ts';
import { quantity } from './buildDefaultCopy.ts';

interface Props {
  note: ReadTransmitNote;
  buildName: string;
  fromFile?: boolean;
}

/** Keep the source state distinct from what this build would write. */
export default function ReadTransmitNotice({ note, buildName, fromFile = false }: Props) {
  const { newlyDefault, alreadyDefault, source, receiveOnly, libraryForbids } = note;
  const count = newlyDefault + alreadyDefault;
  const input = fromFile ? 'The file' : 'The radio';
  const name = buildName || 'this build';
  const subject = quantity(count, 'channel');
  const outcome = receiveOnly
    ? (count === 1 ? ' is' : ' are') + ' receive only'
    : (count === 1 ? ' allows' : ' allow') + ' TX';
  const title = fromFile
    ? subject + (count === 1 ? ' follows' : ' follow') + ' Default for transmit'
    : subject + outcome + ' in ' + name;
  const value = receiveOnly ? 'RX only' : 'Allow TX';
  return (
    <Alert
      color={receiveOnly ? 'orange' : undefined}
      variant={receiveOnly ? 'light' : 'transparent'}
      p={receiveOnly ? 'sm' : 0}
      role="status"
      title={title}
    >
      <Stack gap={4}>
        <Text size="sm">
          {input} allows TX on {count === 1 ? 'this channel' : 'these channels'}.{' '}
          {newlyDefault > 0 &&
            'It doesn’t say why, so Studio saved ' +
              quantity(newlyDefault, 'channel') +
              ' as Default for transmit.'}{' '}
          {alreadyDefault > 0 &&
            quantity(alreadyDefault, 'channel') +
              (alreadyDefault === 1 ? ' already uses' : ' already use') +
              ' Default.'}
        </Text>
        <Text size="sm">
          {source === 'build'
            ? 'The build default is ' + value + '.'
            : 'Your library default is ' + value + '.'}{' '}
          {source === 'build' &&
            libraryForbids &&
            !receiveOnly &&
            'Your library default is RX only.'}{' '}
          {fromFile
            ? 'If included in ' +
              name +
              ', ' +
              (count === 1 ? 'it' : 'they') +
              ' will use ' +
              value +
              '.'
            : 'The radio is unchanged.'}
        </Text>
        {fromFile && (
          <Anchor component={Link} to="/library/channels" size="sm">
            Open channels
          </Anchor>
        )}
      </Stack>
    </Alert>
  );
}
