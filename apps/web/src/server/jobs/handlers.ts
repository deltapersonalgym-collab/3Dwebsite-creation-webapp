import { extensionDeliverHandler } from '../extensions/deliver';
import { formDeliverHandler } from '../forms/deliver';
import { emailSendHandler } from '../mail';
import { opsAlertHandler } from '../ops/alerts';
import { aiRunHandler } from '../services/ai';
import {
  billingEventHandler,
  billingNoticeHandler,
  billingReconcileHandler,
} from '../services/billing';
import { certHandler } from '../services/domains';
import { billingPurgeHandler } from '../services/lifecycle';
import { orgDeleteHandler, orgExportExpireHandler, orgExportHandler } from '../services/org-data';
import { publishHandler } from '../services/publish-build';
import { searchSyncHandler } from '../services/search-console';
import type { JobHandler } from './worker';

/** 稼働確認用ジョブ。ワーカーがDBから取得・完了できることを示す。 */
export const pingHandler: JobHandler = {
  type: 'system.ping',
  async run({ job }) {
    return { pong: true, echo: job.payload.echo ?? null, at: new Date().toISOString() };
  },
};

export function allHandlers(): JobHandler[] {
  return [
    pingHandler,
    emailSendHandler,
    aiRunHandler,
    publishHandler,
    certHandler,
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
    opsAlertHandler,
  ];
}
