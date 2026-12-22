import { AppError } from './errors';

/**
 * Passes a request body through and stops reading as soon as it is larger than `maxBytes`. content-length alone is
 * not enough: it is absent for chunked bodies.
 */
export function limitedBody(
  body: ReadableStream<Uint8Array>,
  maxBytes: number,
): { stream: ReadableStream<Uint8Array<ArrayBuffer>>; exceeded: () => boolean } {
  let size = 0;
  let over = false;
  const stream = body.pipeThrough(
    new TransformStream<Uint8Array, Uint8Array<ArrayBuffer>>({
      transform(chunk, controller) {
        size += chunk.byteLength;
        if (size > maxBytes) {
          over = true;
          controller.error(new Error('request body is too large'));
          return;
        }
        controller.enqueue(chunk as Uint8Array<ArrayBuffer>);
      },
    }),
  );
  return { stream, exceeded: () => over };
}

const declaredLength = (req: Pick<Request, 'headers'>) =>
  Number(req.headers.get('content-length') ?? '0') || 0;

/** The body as text, or 413 without reading the rest of it */
export async function readTextLimited(req: Request, maxBytes: number): Promise<string> {
  const tooLarge = () => new AppError(413, 'too_large', 'リクエストが大きすぎます');
  if (declaredLength(req) > maxBytes) throw tooLarge();
  if (!req.body) return '';
  const { stream, exceeded } = limitedBody(req.body, maxBytes);
  try {
    return await new Response(stream).text();
  } catch (err) {
    if (exceeded()) throw tooLarge();
    throw err;
  }
}
