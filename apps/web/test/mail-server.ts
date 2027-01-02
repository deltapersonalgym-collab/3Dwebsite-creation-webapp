import { createServer, type AddressInfo, type Server, type Socket } from 'node:net';

/**
 * A mail server that keeps what it was told; it does not offer STARTTLS. It accepts everything, or refuses every login,
 * or mails with a certain text
 */
export class MailServer {
  readonly commands: string[] = [];
  readonly messages: string[] = [];
  private readonly sockets = new Set<Socket>();
  private readonly server: Server;

  constructor(options: { refuseLogin?: boolean; refuseText?: RegExp } = {}) {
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
            const message = text.slice(0, end);
            text = text.slice(end + 5);
            inData = false;
            if (options.refuseText?.test(message)) {
              socket.write('554 5.7.1 Message rejected as spam\r\n');
              continue;
            }
            this.messages.push(message);
            socket.write('250 stored\r\n');
            continue;
          }
          const end = text.indexOf('\r\n');
          if (end < 0) return;
          const line = text.slice(0, end);
          text = text.slice(end + 2);
          this.commands.push(line);
          if (/^EHLO/i.test(line)) socket.write('250-mail.test\r\n250 AUTH PLAIN LOGIN\r\n');
          else if (/^AUTH/i.test(line))
            socket.write(
              options.refuseLogin ? '535 5.7.8 Authentication failed\r\n' : '235 ok\r\n',
            );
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
