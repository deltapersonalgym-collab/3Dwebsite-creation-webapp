/** API・サービス層で共通に使う業務エラー。HTTP 応答へそのまま変換できる。 */
export class AppError extends Error {
  constructor(
    public readonly status: number,
    public readonly code: string,
    message: string,
    public readonly details?: unknown,
  ) {
    super(message);
    this.name = 'AppError';
  }
}

export const badRequest = (message: string, details?: unknown) =>
  new AppError(400, 'bad_request', message, details);
export const unauthorized = (message = 'ログインが必要です') =>
  new AppError(401, 'unauthorized', message);
export const forbidden = (message = 'この操作を行う権限がありません') =>
  new AppError(403, 'forbidden', message);
/** 他組織の資源は存在自体を明かさないため 403 ではなく 404 を返す。 */
export const notFound = (what = '対象') =>
  new AppError(404, 'not_found', `${what}が見つかりません`);
export const conflict = (code: string, message: string, details?: unknown) =>
  new AppError(409, code, message, details);
export const tooManyRequests = (retryAfterSeconds: number) =>
  new AppError(
    429,
    'rate_limited',
    `試行回数が上限に達しました。${retryAfterSeconds}秒後に再試行してください`,
    {
      retryAfterSeconds,
    },
  );
