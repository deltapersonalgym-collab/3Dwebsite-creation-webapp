export type PubStatus = 'queued' | 'building' | 'succeeded' | 'failed' | 'cancelled';

export interface Check {
  level: 'error' | 'warning';
  code: string;
  message: string;
  pageId?: string;
  target?: string;
  data?: Record<string, string | number>;
}
export interface Publication {
  id: string;
  number: number;
  kind: 'publish' | 'restore';
  status: PubStatus;
  revisionNumber: number;
  sourceNumber: number | null;
  checks: Check[];
  error: { code: string; message: string; retryable: boolean } | null;
  pageCount: number | null;
  attempts: number;
  live: boolean;
  createdAt: string;
  finishedAt: string | null;
  createdByName: string | null;
  /** Who asked for the approval that this version was published with, and who gave it */
  approval: {
    reviewId: string;
    requestedByName: string;
    approvedByName: string | null;
    approvedAt: string | null;
  } | null;
}

export type ReviewStatus = 'pending' | 'approved' | 'rejected' | 'withdrawn' | 'superseded';
export interface Review {
  id: string;
  kind: 'publish' | 'restore';
  targetPublicationId: string | null;
  targetPublicationNumber: number | null;
  livePublicationId: string | null;
  livePublicationNumber: number | null;
  revisionId: string;
  revisionNumber: number;
  status: ReviewStatus;
  requestNote: string;
  requestedBy: string | null;
  requestedByName: string;
  decidedByName: string | null;
  decidedAt: string | null;
  decisionNote: string | null;
  publicationId: string | null;
  createdAt: string;
}
export interface ReviewSummary {
  required: boolean;
  draft: { revisionId: string; revisionNumber: number };
  current: Review | null;
  /** Assets that were replaced after `current` was approved: it has to be approved again */
  assetsReplacedAfterApproval?: string[];
  /** Why `current` is approved and still cannot be used */
  approvalOutdatedReason?: 'assets' | 'live_changed' | 'no_baseline' | null;
  /** Whether this person may approve the request that is waiting */
  eligibility: {
    canApprove: boolean;
    reason: 'no_permission' | 'requester' | 'contributor' | 'unknown_provenance' | null;
    contributors: string[];
    unknownProvenance: number;
    /** Changes without a known author, which somebody has to make again */
    unknownChanges: {
      kind: 'revision' | 'asset';
      ref: string;
      name: string;
      version?: number;
    }[];
  } | null;
  /** Approvals to go back to an earlier published version */
  restore: {
    pending: Review | null;
    approved: Review | null;
    approvedOutdated: boolean;
    history: Review[];
  };
  history: Review[];
}

/** The approval of the draft as it is now, and what stands in its way */
export interface DraftApproval {
  current: Review | null;
  /** Approved, but something changed afterwards */
  outdated: 'assets' | 'live_changed' | 'no_baseline' | null;
  replacedAssets: number;
  /** The draft may not be published yet */
  blocks: boolean;
}

export interface PageSeo {
  pageId: string;
  path: string;
  title: string;
  description: string | null;
  descriptionSource: 'seo' | 'page' | 'generated' | 'none';
  indexable: boolean;
  types: string[];
}
export interface DraftCheck {
  revision: { id: string; number: number };
  checks: Check[];
  canPublish: boolean;
  seo: PageSeo[];
}

export interface Domain {
  id: string;
  hostname: string;
  status: 'pending' | 'verified' | 'active';
  isPrimary: boolean;
  /** The domain that becomes the main one when this one goes */
  successor: string | null;
  lastError: { code: string; message: string } | null;
  certStatus: 'none' | 'pending' | 'issued' | 'failed';
  certSimulated: boolean;
  url: string;
  dns: {
    txt: { name: string; value: string };
    cname: { name: string; value: string };
    a: string[];
    aaaa: string[];
  };
}
/** The operator has stopped the site: nothing of it can be opened or published until they lift the stop */
export interface SiteStopped {
  at: string;
  reason: string;
}
export interface PublishSettings {
  subdomain: string;
  subdomainUrl: string;
  sitesBaseDomain: string;
  domains: Domain[];
  certDriver: string;
  certSimulated: boolean;
}
export interface SiteSummary {
  id: string;
  name: string;
  /** The operator has stopped it */
  suspendedAt: string | null;
}
export interface Share {
  id: string;
  label: string;
  emails: string[];
  revisionNumber: number | null;
  url: string;
  expiresAt: string;
  active: boolean;
  revokedAt: string | null;
}
