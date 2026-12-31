import { uuid } from './uuid';

/**
 * Names what is sent, so that the server counts it once. The same content keeps its name when it is sent again after a lost
 * answer. Other content gets a new one: under the old name the server would keep what came first, and a correction would be
 * gone without a word.
 */
export class RequestIds {
  private last: { content: string; id: string } | null = null;

  constructor(private readonly prefix = 'req') {}

  idFor(content: unknown): string {
    const text = JSON.stringify(content);
    if (this.last?.content !== text)
      this.last = {
        content: text,
        id: `${this.prefix}_${uuid().replace(/-/g, '')}`,
      };
    return this.last!.id;
  }

  /** There was an answer. The same words sent once more are something new */
  done() {
    this.last = null;
  }
}
