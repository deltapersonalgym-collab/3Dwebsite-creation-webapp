import type { Proposal } from '@/server/insights/proposals';

export type DataState = 'measured' | 'no_data' | 'not_connected';
export type Mode = 'off' | 'consent_required' | 'anonymous';
export interface Metrics {
  clicks: number;
  impressions: number;
  position: number;
}
export interface Insights {
  period: { start: string; end: string; days: number };
  analytics: {
    mode: Mode;
    since: string | null;
    state: DataState;
    pageviews: number;
    entrances: number;
    bySource: { source: string; label: string; entrances: number }[];
    /** The first ten. `host: null` has the sum of all others */
    byReferrer: { host: string | null; entrances: number }[];
    byPage: { path: string; title: string | null; pageviews: number; entrances: number }[];
    byDevice: { device: string; pageviews: number }[];
  };
  forms: {
    state: DataState;
    submissions: number;
    duplicates: number;
    byForm: { sectionId: string; heading: string; submissions: number }[];
    deliveries: { total: number; sent: number; failed: number; waiting: number };
  };
  search: {
    available: boolean;
    simulated: boolean;
    state: 'not_connected' | 'pending_property' | 'connected' | 'error';
    property: string | null;
    lastSyncedAt: string | null;
    dataFrom: string | null;
    dataTo: string | null;
    error: { code: string; message: string } | null;
    dataState: DataState;
    clicks: number;
    impressions: number;
    ctr: number | null;
    position: number | null;
    topQueries: (Metrics & { query: string })[];
    topPages: (Metrics & { path: string })[];
  };
  proposals: Proposal[];
  draftRevisionId: string | null;
}
