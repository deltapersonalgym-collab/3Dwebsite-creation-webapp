import { createServer, type AddressInfo, type Server, type Socket } from 'node:net';
import { afterEach, describe, expect, it } from 'vitest';
import { smtpDriver } from './index';

/** A mail server that accepts everything and keeps what it was told; it does not offer STARTTLS */
class MailServer {
  readonly commands: string[] = [];
  readonly messages: string[] = [];
  private readonly sockets = new Set<Socket>();
  private readonly server: Server;

  constructor() {
    this.server = createServer((socket) => {
      this.sockets.add(socket);
      socket.on('close', () => this.sockets.delete(socket));
      socket.on('error', () => {});
      let text = '';
      let inData = false;
      socket.write('220 mail.test ESMTP\r\n');
      socket.on('data', (chunk) => {
        text += chunk.toString('utf8');
        for (;;) {
          if (inData) {
            const end = text.indexOf('\r\n.\r\n');
            if (end < 0) return;
            this.messages.push(text.slice(0, end));
            text = text.slice(end + 5);
            inData = false;
            socket.write('250 stored\r\n');
            continue;
          }
          const end = text.indexOf('\r\n');
          if (end < 0) return;
          const line = text.slice(0, end);
          text = text.slice(end + 2);
          this.commands.push(line);
          if (/^EHLO/i.test(line)) socket.write('250-mail.test\r\n250 AUTH PLAIN LOGIN\r\n');
          else if (/^AUTH/i.test(line)) socket.write('235 ok\r\n');
          else if (/^DATA/i.test(line)) {
            inData = true;
            socket.write('354 go on\r\n');
          } else if (/^STARTTLS/i.test(line)) socket.write('502 not implemented\r\n');
          else if (/^QUIT/i.test(line)) socket.end('221 bye\r\n');
          else socket.write('250 ok\r\n');
        }
      });
    });
  }

  async listen() {
    await new Promise<void>((resolve) => this.server.listen(0, '127.0.0.1', resolve));
    return `smtp://user:mail-account-password@127.0.0.1:${(this.server.address() as AddressInfo).port}`;
  }

  close() {
    for (const s of this.sockets) s.destroy();
    return new Promise((resolve) => this.server.close(resolve));
  }
}

const FROM = 'voxigon <no-reply@example.test>';
const MAIL = { to: 'owner@example.test', subject: '【voxigon】確認', text: '本文です。' };

/** The subject of a mail: folded lines joined, encoded words decoded (RFC 2047) */
function subjectOf(head: string): string | undefined {
  const unfolded = head.replace(/\r\n[ \t]+/g, ' ');
  return /^Subject: (.*)$/im
    .exec(unfolded)?.[1]
    ?.replace(/\?= +=\?/g, '?==?')
    .replace(/=\?UTF-8\?([BQ])\?(.*?)\?=/gi, (_, encoding: string, text: string) =>
      encoding.toUpperCase() === 'B'
        ? Buffer.from(text, 'base64').toString('utf8')
        : decodeURIComponent(text.replaceAll('_', ' ').replaceAll('=', '%')),
    );
}

describe('sending over SMTP', () => {
  let server: MailServer;
  afterEach(() => server.close());

  it('delivers the text to exactly the one address of the mail', async () => {
    server = new MailServer();
    await smtpDriver(await server.listen(), FROM).send(MAIL);

    expect(server.commands.filter((c) => c.startsWith('MAIL FROM'))).toEqual([
      'MAIL FROM:<no-reply@example.test>',
    ]);
    expect(server.commands.filter((c) => c.startsWith('RCPT TO'))).toEqual([
      'RCPT TO:<owner@example.test>',
    ]);
    const [message] = server.messages;
    expect(message).toContain('To: owner@example.test');
    const [head, body] = message!.split('\r\n\r\n');
    expect(subjectOf(head!)).toBe(MAIL.subject);
    expect(Buffer.from(body!, 'base64').toString('utf8').trim()).toBe(MAIL.text);
  });

  it('sends answers to the visitor who wrote, and only to them', async () => {
    server = new MailServer();
    const smtp = smtpDriver(await server.listen(), FROM);
    await smtp.send({ ...MAIL, replyTo: 'visitor@example.test' });
    await smtp.send({
      ...MAIL,
      replyTo: 'visitor@example.test\r\nBcc: victim@example.test',
    });
    await smtp.send(MAIL);

    const [answered, broken, plain] = server.messages.map((m) => m.split('\r\n\r\n')[0]!);
    expect(answered).toMatch(/^Reply-To: visitor@example\.test$/im);
    expect(broken).not.toMatch(/^Bcc:/im);
    expect(plain).not.toMatch(/^Reply-To:/im);
    expect(server.commands.filter((c) => c.startsWith('RCPT TO'))).toEqual(
      Array(3).fill('RCPT TO:<owner@example.test>'),
    );
  });

  it('keeps line breaks in a subject from adding a header or a recipient', async () => {
    server = new MailServer();
    await smtpDriver(await server.listen(), FROM).send({
      ...MAIL,
      subject: 'Hello\r\nBcc: victim@example.test\r\n\r\nother text',
    });

    expect(server.commands.filter((c) => c.startsWith('RCPT TO'))).toHaveLength(1);
    const head = server.messages[0]!.split('\r\n\r\n')[0]!;
    expect(head).not.toMatch(/^Bcc:/im);
    expect(head).toMatch(/^Subject: Hello +Bcc: victim@example\.test +other text$/im);
  });

  it('sends neither the account nor the mail when TLS is required and the server offers none', async () => {
    server = new MailServer();
    await expect(smtpDriver(await server.listen(), FROM, true).send(MAIL)).rejects.toThrow();

    expect(server.commands.some((c) => /^(AUTH|MAIL|RCPT|DATA)/i.test(c))).toBe(false);
    expect(server.messages).toEqual([]);
  });

  it('lets the URL allow a relay without TLS', async () => {
    server = new MailServer();
    await smtpDriver(`${await server.listen()}/?requireTLS=false`, FROM, true).send(MAIL);
    expect(server.messages).toHaveLength(1);
  });
});
