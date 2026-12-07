import type { NextRequest } from 'next/server';
import { getConfig } from './config';
import { AppError, badRequest } from './errors';

/** multipart/form-data から1ファイルとメタ情報を取り出す。 */
export async function readUpload(
  req: NextRequest,
): Promise<{ bytes: Buffer; filename: string; fields: Record<string, string> }> {
  const declared = Number(req.headers.get('content-length') ?? '0');
  const max = getConfig().UPLOAD_MAX_BYTES;
  if (declared > max + 1024 * 1024)
    throw new AppError(
      413,
      'too_large',
      `ファイルが大きすぎます（上限 ${Math.floor(max / 1024 / 1024)}MB）`,
    );
  let form: FormData;
  try {
    form = await req.formData();
  } catch {
    throw badRequest('multipart/form-data で送信してください');
  }
  const file = form.get('file');
  if (!(file instanceof File)) throw badRequest('file がありません');
  const fields: Record<string, string> = {};
  for (const [k, v] of form.entries()) if (k !== 'file' && typeof v === 'string') fields[k] = v;
  return { bytes: Buffer.from(await file.arrayBuffer()), filename: file.name || 'upload', fields };
}
