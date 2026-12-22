export type DataState = 'measured' | 'no_data' | 'not_connected';
export type Mode = 'off' | 'consent_required' | 'anonymous';
export type EvidenceSource = 'site_analytics' | 'search_console' | 'forms';

export interface Metrics {
  clicks: number;
  impressions: number;
  position: number;
}
export interface Proposal {
  id: string;
  kind: string;
  title: string;
  pageTitle: string | null;
  reason: string;
  evidence: { label: string; value: string; source: EvidenceSource; simulated: boolean }[];
  period: { start: string; end: string };
  expectedAction: string;
  changes: { field: string; label: string; from: string; to: string; editable: boolean }[];
  ops: unknown[] | null;
  link: { kind: 'forms' | 'studio' | 'publish'; label: string } | null;
  simulated: boolean;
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
    byReferrer: { host: string; source: string; entrances: number }[];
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
