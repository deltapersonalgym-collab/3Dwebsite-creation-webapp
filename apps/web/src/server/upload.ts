import type { NextRequest } from 'next/server';
import { limitedBody } from './body-limit';
import { getConfig } from './config';
import { AppError, badRequest } from './errors';

/** Space for the other form fields and the multipart boundaries around the file */
const FORM_OVERHEAD = 1024 * 1024;

/** multipart/form-data から1ファイルとメタ情報を取り出す。 */
export async function readUpload(
  req: NextRequest,
): Promise<{ bytes: Buffer; filename: string; fields: Record<string, string> }> {
  const max = getConfig().UPLOAD_MAX_BYTES;
  const tooLarge = () =>
    new AppError(
      413,
      'too_large',
      `ファイルが大きすぎます（上限 ${Math.floor(max / 1024 / 1024)}MB）`,
    );
  const declared = Number(req.headers.get('content-length') ?? '0');
  if (declared > max + FORM_OVERHEAD) throw tooLarge();
  const notMultipart = () => badRequest('multipart/form-data で送信してください');
  if (!req.body) throw notMultipart();
  const { stream, exceeded } = limitedBody(req.body, max + FORM_OVERHEAD);
  let form: FormData;
  try {
    form = await new Response(stream, {
      headers: { 'content-type': req.headers.get('content-type') ?? '' },
    }).formData();
  } catch {
    throw exceeded() ? tooLarge() : notMultipart();
  }
  const file = form.get('file');
  if (!(file instanceof File)) throw badRequest('file がありません');
  const fields: Record<string, string> = {};
  for (const [k, v] of form.entries()) if (k !== 'file' && typeof v === 'string') fields[k] = v;
  return { bytes: Buffer.from(await file.arrayBuffer()), filename: file.name || 'upload', fields };
}
