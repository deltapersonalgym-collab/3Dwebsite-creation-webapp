import type { Evidence, Metric, Proposal, ProposalChange } from '@/server/insights/proposals';
import type { MessageKey, Translate } from './t';

/**
 * Texts of the suggestions from the numbers of a site. The server builds them in Japanese for the history of the
 * draft, the screens in the language of the reader.
 */

type Suggestion = Pick<Proposal, 'kind' | 'facts'>;

export function suggestionText(
  t: Translate,
  { kind, facts }: Suggestion,
): Pick<Proposal, 'title' | 'reason' | 'expectedAction'> {
  const text = (part: 'title' | 'reason' | 'outcome') =>
    t(`extend.insights.suggestion.${kind}.${part}`, facts);
  return { title: text('title'), reason: text('reason'), expectedAction: text('outcome') };
}

const METRIC: Record<Metric, MessageKey> = {
  impressions: 'extend.insights.search.impressions',
  clicks: 'extend.insights.search.clicks',
  ctr: 'extend.insights.search.ctr',
  position: 'extend.insights.search.position',
  entrances: 'extend.insights.suggestion.metric.entrances',
  pageviews: 'extend.insights.suggestion.metric.pageviews',
  formPageviews: 'extend.insights.suggestion.metric.formPageviews',
  submissions: 'extend.insights.suggestion.metric.submissions',
  submissionRate: 'extend.insights.suggestion.metric.submissionRate',
  failedDeliveries: 'extend.insights.suggestion.metric.failedDeliveries',
  deliveries: 'extend.insights.suggestion.metric.deliveries',
};
export const metricText = (t: Translate, e: Pick<Evidence, 'metric'>) => t(METRIC[e.metric]);

/** What a change is called and what it changes. The words of the page itself stay as they are */
export function changeText(
  t: Translate,
  { facts }: Suggestion,
  c: Pick<ProposalChange, 'field' | 'from' | 'to'>,
): Pick<ProposalChange, 'label' | 'from' | 'to'> {
  switch (c.field) {
    case 'seo.title':
      return { ...c, label: t('extend.insights.suggestion.change.title') };
    case 'seo.description':
      return {
        ...c,
        label: t('extend.insights.suggestion.change.description', {
          source: t(`extend.insights.suggestion.description.${facts.description ?? 'none'}`),
        }),
      };
    case 'section':
      return {
        label: t('extend.insights.suggestion.change.section'),
        from: t('extend.insights.proposals.emptyValue'),
        to: t('extend.insights.suggestion.change.sectionTo', facts),
      };
    case 'fields':
      return { ...c, label: t('extend.insights.suggestion.change.fields') };
  }
}

export const linkText = (t: Translate, link: { kind: 'forms' | 'studio' }) =>
  t(`extend.insights.suggestion.open.${link.kind}`);
