import { extensionDeliverHandler } from '../extensions/deliver';
import { certRemoveHandler } from '../domains/cert-removal';
import { formDeliverHandler, withholdFormMail } from '../forms/deliver';
import { createEmailSendHandler } from '../mail';
import { opsAlertHandler } from '../ops/alerts';
import { BrowserRenderer } from '../ai/p1/browser-reviewer';
import { getConfig } from '../config';
import { createAiRunHandler } from '../services/ai';
import {
  billingEventHandler,
  billingNoticeHandler,
  billingReconcileHandler,
} from '../services/billing';
import { certHandler } from '../services/domains';
import { billingPurgeHandler } from '../services/lifecycle';
import { maintenanceHandler } from '../services/maintenance';
import { orgDeleteHandler, orgExportExpireHandler, orgExportHandler } from '../services/org-data';
import { publishHandler } from '../services/publish-build';
import { salesPurgeHandler } from '../services/sales';
import { searchSyncHandler } from '../services/search-console';
import { storageDeleteHandler } from '../storage/deletion';
import type { JobHandler } from './worker';

/** 稼働確認用ジョブ。ワーカーがDBから取得・完了できることを示す。 */
export const pingHandler: JobHandler = {
  type: 'system.ping',
  async run({ job }) {
    return { pong: true, echo: job.payload.echo ?? null, at: new Date().toISOString() };
  },
};

/**
 * AI の依頼の処理。描画の確認（AI_RENDER_REVIEW=on）の部品はここ（ワーカーの側）で渡す。公開ページの描画
 * （react-dom/server）を Next の画面の側に入れないため
 */
export const aiRunHandler = createAiRunHandler({
  renderReviewer: () => new BrowserRenderer(getConfig().SITE_RUNTIME_DIR),
});

export function allHandlers(): JobHandler[] {
  return [
    pingHandler,
    createEmailSendHandler({ withhold: withholdFormMail }),
    aiRunHandler,
    publishHandler,
    certHandler,
    certRemoveHandler,
    formDeliverHandler,
    searchSyncHandler,
    extensionDeliverHandler,
    billingEventHandler,
    billingNoticeHandler,
    billingReconcileHandler,
    billingPurgeHandler,
    orgExportHandler,
    orgExportExpireHandler,
    orgDeleteHandler,
    storageDeleteHandler,
    salesPurgeHandler,
    opsAlertHandler,
    maintenanceHandler,
  ];
}
