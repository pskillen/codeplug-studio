/** Registers the KT-WP12 MM9PDY's Review sections and its condition on Write. Import for the side effect. */
import { KT_WP12_MM9PDY_MODEL_ID } from '@integrations/radio-io/radios/kt-wp12-mm9pdy/layout.ts';
import { registerRadioWriteExtras } from '../../../../services/egress/radioSettingsParts.ts';
import { ktWp12Mm9pdySettingsForWrite } from '../../../../state/ktWp12Mm9pdyRadioSettingsSession.ts';
import { registerReviewSectionProvider } from '../reviewSections.tsx';
import { KtWp12Mm9pdyLoadGate } from './ktWp12Mm9pdyLoadGate.ts';
import {
  KtWp12Mm9pdyLoadSection,
  KtWp12Mm9pdyMemorySection,
  KtWp12Mm9pdySettingsSection,
} from './KtWp12Mm9pdyReviewSections.tsx';

registerRadioWriteExtras({
  matches: (profileId) => profileId === 'radio-io-kt-wp12-mm9pdy',
  organisation: (buildId) => ({ ktWp12Mm9pdySettings: ktWp12Mm9pdySettingsForWrite(buildId) }),
  createReviewGate: (session) => KtWp12Mm9pdyLoadGate.for(session),
});

registerReviewSectionProvider({
  matches: (d) => d.modelIds.includes(KT_WP12_MM9PDY_MODEL_ID),
  sections: ({ gate }) => [
    gate instanceof KtWp12Mm9pdyLoadGate ? (
      <KtWp12Mm9pdyMemorySection key="memory" gate={gate} />
    ) : null,
    gate instanceof KtWp12Mm9pdyLoadGate && gate.settingsPlan ? (
      <KtWp12Mm9pdySettingsSection key="settings" plan={gate.settingsPlan} />
    ) : null,
    <KtWp12Mm9pdyLoadSection
      key="load"
      check={gate instanceof KtWp12Mm9pdyLoadGate ? gate.check : null}
    />,
  ],
  // Always: a load replaces the whole codeplug, and the user has to know what state it leaves the radio in.
  pauseReasons: () => ['whole-load'],
});
