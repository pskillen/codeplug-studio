/**
 * What a build page shows in place of its content when it needs one of the build's egress paths and has
 * none to work with: still loading (a reload or a bookmark opens the page before they arrive), or not there.
 */

import { Text } from '@mantine/core';
import { Link } from 'react-router-dom';
import { FormPage } from '../../components/ui/index.ts';

export function BuildPageLoading() {
  return (
    <FormPage title="Loading…">
      <span />
    </FormPage>
  );
}

export function BuildEgressMissing({
  title,
  message,
  buildId,
}: {
  title: string;
  message: string;
  buildId: string;
}) {
  return (
    <FormPage title={title}>
      <Text>{message}</Text>
      <Text>
        <Link to={`/builds/${buildId}/export`}>← Back to Export</Link>
      </Text>
    </FormPage>
  );
}
