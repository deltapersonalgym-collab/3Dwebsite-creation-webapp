import { api, requireOrg } from '@/server/http';
import { downloadExportPart } from '@/server/services/org-data';

/** 書き出した ZIP を1つダウンロードする（ログインした所有者・管理者だけ。監査履歴に残る） */
export const GET = api<{ orgId: string; exportId: string; part: string }>(
  async (_req, { orgId, exportId, part }) => {
    const ctx = await requireOrg(orgId, 'org.export');
    const file = await downloadExportPart(ctx, exportId, part);
    return new Response(new Uint8Array(file.body), {
      headers: {
        'content-type': 'application/zip',
        'content-length': String(file.size),
        'content-disposition': `attachment; filename="${file.filename}"`,
        'cache-control': 'no-store',
        'x-content-type-options': 'nosniff',
      },
    });
  },
);
