import type { Cta } from '@mirai/site-schema';
import type { RenderContext } from './types';

/** リンク先の種類（ページ・URL・セクション・電話・メール）から href を作る */
export function actionHref(a: Cta['action'], ctx: Pick<RenderContext, 'pageHref'>): string {
  switch (a.type) {
    case 'page':
      return ctx.pageHref(a.pageId);
    case 'url':
      return a.href;
    case 'section':
      return `#${a.sectionId}`;
    case 'tel':
      return `tel:${a.number.replace(/[^0-9+]/g, '')}`;
    case 'email':
      return `mailto:${a.address}`;
  }
}
