import type { ComponentType } from 'react';
import type { AppDetail } from '../lib/types';
import { OverviewSection } from '../components/public/detail/OverviewSection';
import { ScreenshotsSection } from '../components/public/detail/ScreenshotsSection';
import { ReleasesSection } from '../components/public/detail/ReleasesSection';

export interface DetailSectionProps {
  app: AppDetail;
}

export interface DetailSectionDefinition {
  /** Stable module id; also used by modules to reference each other. */
  id: string;
  /** Optional visibility predicate. */
  when?: (app: AppDetail) => boolean;
  Component: ComponentType<DetailSectionProps>;
}

/**
 * Detail-page module registry.
 *
 * The download page is assembled by mapping over this list, so a new section
 * (FAQ, system requirements, video, compatibility table, …) can be added by
 * registering one entry here without touching `AppDetailPage`.
 *
 * Example — appending a collapsible FAQ module:
 *
 *   import { FaqSection } from '../components/public/detail/FaqSection';
 *   // ...
 *   detailSections.push({
 *     id: 'faq',
 *     when: (app) => app.faq.length > 0,
 *     Component: FaqSection,
 *   });
 */
export const detailSections: DetailSectionDefinition[] = [
  {
    id: 'overview',
    Component: OverviewSection,
  },
  {
    id: 'screenshots',
    when: (app) => app.screenshots.length > 0,
    Component: ScreenshotsSection,
  },
  {
    id: 'releases',
    when: (app) => app.releases.length > 0,
    Component: ReleasesSection,
  },
];
