/**
 * Review step sections (#1393, workflow design §2.4). `reviewSectionsFor` returns the generic
 * sections every radio gets (identity, channels, contacts, keps, time) followed by whatever
 * per-radio providers registered for that descriptor. PR 4c registers the D890's (range,
 * receive-only channels, settings, backup).
 *
 * `reviewPauseReasons` says whether Review needs the user at all (#1638): the generic sections are
 * facts only, so only a provider can ask for the pause, for each warning, refusal or choice its
 * sections show. No reason: the stepper writes straight after the read.
 */

import { Fragment, type ReactNode } from 'react';
import { Alert, Text } from '@mantine/core';
import type { ExportWarning } from '@core/import-export/exportWarning.ts';
import { hasProblemWarnings } from '@core/import-export/exportWarning.ts';
import { programHoldSafeMs } from '@integrations/radio-io/programHold.ts';
import type { RadioDescriptor } from '@integrations/radio-io/types.ts';
import { WarningsList } from '../../egress/index.ts';
import {
  KepsBuildOmissions,
  IdentitySection,
  Section,
  TimeSection,
} from './reviewSectionParts.tsx';
import type { AtD890ReviewController } from './d890/atD890ReviewController.ts';
import type { Rt95ReviewController } from './rt95/rt95ReviewController.ts';
import type { RadioIdentityView } from './types.ts';
import type { ContactsReview } from './contactsText.ts';
import type { WriteParts } from './writeParts.ts';
import { nothingSentYetText } from '../../../services/egress/writeErrorOutcome.ts';
import type { RadioReviewGate } from '../../../services/egress/radioSettingsParts.ts';

export interface ReviewContext {
  identity: RadioIdentityView | null;
  parts: WriteParts;
  channelCount: number;
  /** What the Write does to contacts, and what the user has to agree to. */
  contacts?: ContactsReview;
  /** The radio's contacts are not as the earlier Review counted them. */
  contactsChanged?: boolean;
  kepsCount: number | null;
  kepsReview?: {
    summary: string;
    names: string[];
    buildName: string;
    buildOmissions?: string[];
    warnings: ExportWarning[];
  };
  estimateSeconds: number | null;
  /** The radio's read happens inside upload(): Review has the ident only. */
  identityOnly: boolean;
  /** An earlier write stopped part way: the radio may hold part of it. */
  earlierTryStopped?: boolean;
  /** The radio restarts after the write. */
  restartsAfterWrite: boolean;
  /** AT-D890UV only: this Review's range, receive-only channels and live choices. */
  atD890?: AtD890ReviewController;
  /** RT95: optional settings Review controller and/or MM9PDY mod-data summary. */
  rt95?: {
    settings?: Rt95ReviewController;
    modData?: { zones: number; descriptions: number; zoneKey?: { group: number; key: number } };
  };
  /** The radio's own condition on Write, from `RadioWriteExtras.createReviewGate`. */
  gate?: RadioReviewGate;
  buildWarnings?: readonly ExportWarning[];
  radioWarnings?: readonly ExportWarning[];
  channelLabel?: (entityId: string) => string | undefined;
}

export interface ReviewSectionProvider {
  /** Which radios this provider applies to. */
  matches(descriptor: RadioDescriptor): boolean;
  /** Extra rows for the "This radio" block, after Firmware. */
  identityRows?(ctx: ReviewContext): [string, string][];
  /** Extra content under the Channels line (warnings, lists). */
  channelNotes?(ctx: ReviewContext): ReactNode[];
  /** Extra sections, shown after the generic identity and channel sections and before time. */
  sections(ctx: ReviewContext, descriptor: RadioDescriptor): ReactNode[];
  /**
   * Why Review must stop for the user (#1638): one reason per warning, refusal or choice this
   * provider's sections or notes would show. A provider without it that renders any section
   * makes Review pause (fail closed), so it is never skipped unseen.
   */
  pauseReasons?(ctx: ReviewContext): ReviewPauseReason[];
}

/**
 * Something on Review the user must act on (#1638). Facts (identity, counts, time, the settings
 * the user chose, an offer such as Save backup) are not reasons.
 */
export type ReviewPauseReason =
  /** Write would send nothing (settings alone with Keep, or no override left). */
  | 'satellite-selection'
  | 'nothing-to-write'
  /** The radio's contact list is full: some of its own contacts would go. */
  | 'contacts-removed'
  /** The radio's contact list is full: some library contacts would not be sent. */
  | 'contacts-left-out'
  /** Library contacts without the codeplug: the user sees the counts first. */
  | 'contacts-only'
  /** The radio keeps contacts of its own under other names than the library's. */
  | 'contacts-other-names'
  /** The radio will list the talk groups in another order than the library. */
  | 'talk-groups-reordered'
  /** The radio's contacts changed after the user agreed to what an earlier Review counted. */
  | 'contacts-changed'
  /** AT-D890UV: channels the radio's range makes receive-only. */
  | 'receive-only-channels'
  /** AT-D890UV: Master Id is on, so per-channel IDs have no effect. */
  | 'master-id-on'
  /** AT-D890UV MM9PDY: P1/P2 are not the step keys and the user has not chosen for them. */
  | 'step-keys-nudge'
  /** AT-D890UV: the settings to apply include a language this radio's region forbids. */
  | 'settings-blocked'
  /** AT-D890UV: the radio will switch repeater mode off at start-up. */
  | 'repeater-mode-caution'
  /** AT-D890UV, RT95: not the radio the settings were read from: Apply or Keep. */
  | 'settings-choice'
  /** RT95: an advanced setting (password, remote stun/kill) changes and no backup is held. */
  | 'advanced-settings-no-backup'
  /** RT95 MM9PDY: zones are written but no key opens the zone selector. */
  | 'zone-key-nudge'
  /** KT-WP12 MM9PDY: a load replaces everything, over a memory whose state the user has to know. */
  | 'whole-load'
  /** The build has a problem warning: something built won't arrive as built. */
  | 'build-problems'
  /** The radio reported a problem at the pause. */
  | 'radio-findings'
  /** A provider with no `pauseReasons` rendered sections: shown rather than skipped unseen. */
  | 'unclassified-sections';

function formatProgramHoldSeconds(ms: number): string {
  const seconds = ms / 1000;
  if (seconds < 10) return `${seconds.toFixed(1)} s`;
  return `${Math.round(seconds)} s`;
}

const providers: ReviewSectionProvider[] = [];

/** Register a per-radio provider. Returns an unregister function (tests). */
export function registerReviewSectionProvider(provider: ReviewSectionProvider): () => void {
  providers.push(provider);
  return () => {
    const i = providers.indexOf(provider);
    if (i >= 0) providers.splice(i, 1);
  };
}

/** Sections every radio gets, in order. */
export function genericReviewSections(
  ctx: ReviewContext,
  hooks: {
    identityRows?: [string, string][];
    channelNotes?: ReactNode[];
  } = {},
  descriptor?: RadioDescriptor,
): ReactNode[] {
  const buildWarnings = ctx.buildWarnings ?? [];
  const radioWarnings = ctx.radioWarnings ?? [];
  const out: ReactNode[] = [
    <IdentitySection key="identity" identity={ctx.identity} extraRows={hooks.identityRows} />,
  ];
  if (hasProblemWarnings(buildWarnings)) {
    out.push(
      <Section key="build-problems" title="Build problems">
        <WarningsList warnings={buildWarnings} mode="problems" channelLabel={ctx.channelLabel} />
      </Section>,
    );
  }
  if (radioWarnings.length > 0) {
    out.push(
      <Section key="from-radio" title="From the radio">
        <WarningsList
          operation="write"
          warnings={radioWarnings}
          mode="full"
          channelLabel={ctx.channelLabel}
        />
      </Section>,
    );
  }
  if (ctx.parts.codeplug) {
    out.push(
      <Section key="channels" title="Channels">
        <Text size="sm">
          {ctx.channelCount === 1
            ? '1 channel will be written.'
            : `${ctx.channelCount} channels will be written.`}
        </Text>
        {hooks.channelNotes?.map((n, i) => (
          <Fragment key={i}>{n}</Fragment>
        ))}
      </Section>,
    );
  }
  const contactNotes = ctx.contacts?.notes ?? [];
  const contactWarnings = [
    ...(ctx.contactsChanged
      ? ["The radio's contacts changed after you pressed Write, so Studio counted them again."]
      : []),
    ...(ctx.contacts?.warnings ?? []),
  ];
  if (contactNotes.length > 0 || contactWarnings.length > 0) {
    out.push(
      <Section key="contacts" title="Contacts">
        {contactWarnings.map((text) => (
          <Alert key={text} color="yellow" my="xs" data-testid="review-contacts-warning">
            {text}
          </Alert>
        ))}
        {contactNotes.map((text) => (
          <Text key={text} size="sm">
            {text}
          </Text>
        ))}
      </Section>,
    );
  }
  if (ctx.parts.keps && ctx.kepsCount != null) {
    out.push(
      <Section key="keps" title="Satellite keps">
        <Text size="sm">
          {ctx.kepsReview ? (
            <>
              {ctx.kepsReview.buildName} · {ctx.kepsReview.summary}
            </>
          ) : ctx.kepsCount === 1 ? (
            '1 satellite will be written.'
          ) : (
            `${ctx.kepsCount} satellites will be written.`
          )}
        </Text>
        <KepsBuildOmissions names={ctx.kepsReview?.buildOmissions} />
        {ctx.kepsReview?.warnings.length ? (
          <WarningsList operation="write" mode="full" warnings={ctx.kepsReview.warnings} />
        ) : null}
        {ctx.kepsReview ? (
          <details>
            <summary>Names on the radio</summary>
            <ul>
              {ctx.kepsReview.names.map((name, index) => (
                <li key={index}>{name}</li>
              ))}
            </ul>
          </details>
        ) : null}
      </Section>,
    );
  }
  out.push(
    <Text key="nothing-written" size="sm" c="dimmed">
      {nothingSentYetText(ctx.earlierTryStopped ? 'write' : null)}
    </Text>,
  );
  if (descriptor) {
    const holdMs = programHoldSafeMs(descriptor);
    if (Number.isFinite(holdMs)) {
      out.push(
        <Text key="program-hold" size="sm" c="dimmed">
          Studio reads the radio again before writing if this screen stays open longer than{' '}
          {formatProgramHoldSeconds(holdMs)}.
        </Text>,
      );
    }
  }
  return out;
}

/**
 * Every reason Review must stop for the user, from the providers that match this radio. Empty: the
 * Write goes straight from the read to the first frame, in the same session.
 */
export function reviewPauseReasons(
  descriptor: RadioDescriptor,
  ctx: ReviewContext,
): ReviewPauseReason[] {
  const lead: ReviewPauseReason[] = [];
  if (ctx.parts.keps) lead.push('satellite-selection');
  if (hasProblemWarnings(ctx.buildWarnings ?? [])) lead.push('build-problems');
  if (hasProblemWarnings(ctx.radioWarnings ?? [])) lead.push('radio-findings');
  if (ctx.contactsChanged) lead.push('contacts-changed');
  lead.push(...(ctx.contacts?.reasons ?? []));
  const reasons = providers
    .filter((p) => p.matches(descriptor))
    .flatMap((p) => {
      if (p.pauseReasons) return p.pauseReasons(ctx);
      // Fail closed: no declared reasons but something to show means the user must see it.
      const shows = p.sections(ctx, descriptor).some((n) => n != null && n !== false);
      return shows ? (['unclassified-sections'] as ReviewPauseReason[]) : [];
    });
  return [...new Set([...lead, ...reasons])];
}

/** Generic sections, then registered per-radio sections, then time. */
export function reviewSectionsFor(descriptor: RadioDescriptor, ctx: ReviewContext): ReactNode[] {
  const active = providers.filter((p) => p.matches(descriptor));
  const extra = active.flatMap((p) => p.sections(ctx, descriptor));
  return [
    ...genericReviewSections(
      ctx,
      {
        identityRows: active.flatMap((p) => p.identityRows?.(ctx) ?? []),
        channelNotes: active.flatMap((p) => p.channelNotes?.(ctx) ?? []),
      },
      descriptor,
    ),
    ...extra.map((node, i) => <div key={`extra-${i}`}>{node}</div>),
    <TimeSection key="time" ctx={ctx} />,
  ];
}
