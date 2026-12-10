import type { ReactElement } from 'react';

/** The Content page's glyph for the sidebar and tabs: three columns. */
export const ContentIcon = (): ReactElement => (
  <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <rect x="2" y="2.5" width="3.2" height="11" rx="1" /><rect x="6.4" y="2.5" width="3.2" height="7" rx="1" /><rect x="10.8" y="2.5" width="3.2" height="9" rx="1" />
  </svg>
);

/** The Jobs page's glyph for the sidebar and tabs: a briefcase. */
export const JobsIcon = (): ReactElement => (
  <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <rect x="2" y="5" width="12" height="8.5" rx="1.8" /><path d="M5.8 5V3.8a1.2 1.2 0 0 1 1.2-1.2h2a1.2 1.2 0 0 1 1.2 1.2V5M2 8.8h12" />
  </svg>
);

/** The Roadmaps page's glyph for the sidebar and tabs: a winding path between two points. */
export const RoadmapIcon = (): ReactElement => (
  <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <circle cx="3.6" cy="12.4" r="1.6" /><circle cx="12.4" cy="3.6" r="1.6" /><path d="M5.2 12.4h4.1a2.2 2.2 0 0 0 0-4.4H6.7a2.2 2.2 0 0 1 0-4.4h4.1" />
  </svg>
);
