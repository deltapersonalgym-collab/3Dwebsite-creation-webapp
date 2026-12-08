import { emailSendHandler } from '../mail';
import { aiRunHandler } from '../services/ai';
import { certHandler } from '../services/domains';
import { formDeliverHandler } from '../forms/deliver';
import { publishHandler } from '../services/publish-build';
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
  ];
}
