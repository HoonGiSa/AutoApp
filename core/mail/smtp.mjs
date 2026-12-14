import tls from 'node:tls';
import {MailError} from './imap.mjs';

// 메일 보내기 (SMTP, RFC 5321, 465 포트 TLS). 승인된 초안만 service가 이 함수를 부릅니다.
// 답 코드만 보고 판단하고, 서버가 준 글이나 비밀번호는 오류에 담지 않습니다.
export async function sendMail({host, port = 465, user, pass, from, to, message, connect = tls.connect, timeoutMs = 20000}) {
  let socket;
  let buffer = '';
  let waiter = null;
  let failed = null;
  const fail = error => { failed = failed || error; if (waiter) { waiter.reject(failed); waiter = null; } };
  const take = () => {
    // 여러 줄 답은 '250-…'으로 이어지다 '250 …'으로 끝남
    const lines = buffer.split('\r\n');
    for (let i = 0; i < lines.length - 1; i += 1) {
      if (/^\d{3} /.test(lines[i])) {
        buffer = lines.slice(i + 1).join('\r\n');
        return Number(lines[i].slice(0, 3));
      }
    }
    return null;
  };
  const reply = () => new Promise((resolve, reject) => {
    const code = take();
    if (code) return resolve(code);
    if (failed) return reject(failed);
    waiter = {resolve, reject};
  });
  await new Promise((resolve, reject) => {
    socket = connect({host, port, servername: host}, resolve);
    socket.once('error', () => reject(new MailError('network', '메일 보내는 서버에 접속하지 못했어요.')));
  });
  socket.setTimeout?.(timeoutMs, () => { fail(new MailError('network', '메일 보내는 서버가 답하지 않아요.')); socket.destroy(); });
  socket.on('error', () => fail(new MailError('network', '메일 보내는 서버와 연결이 끊겼어요.')));
  socket.on('close', () => fail(new MailError('network', '메일 보내는 서버와 연결이 끊겼어요.')));
  socket.on('data', chunk => {
    buffer += chunk.toString('latin1');
    if (!waiter) return;
    const code = take();
    if (code) { const {resolve} = waiter; waiter = null; resolve(code); }
  });
  const say = async (line, want, error) => {
    socket.write(`${line}\r\n`, 'latin1');
    const code = await reply();
    if (code !== want) throw error || new MailError('no', '메일 보내는 서버가 요청을 받지 않았어요.');
  };
  const clean = address => String(address).replace(/[\r\n<>\s]/g, '');
  try {
    if (await reply() !== 220) throw new MailError('protocol', '메일 보내는 서버가 접속을 받지 않았어요.');
    await say('EHLO haru.local', 250);
    await say(`AUTH PLAIN ${Buffer.from(`\0${user}\0${pass}`).toString('base64')}`, 235,
      new MailError('auth', '메일 보내는 서버가 로그인을 받지 않았어요. 앱 비밀번호와 SMTP 사용 설정을 확인해 주세요.'));
    await say(`MAIL FROM:<${clean(from)}>`, 250);
    for (const address of to) await say(`RCPT TO:<${clean(address)}>`, 250, new MailError('no', '받는 사람 주소를 메일 서버가 받지 않았어요.'));
    await say('DATA', 354);
    // 점으로 시작하는 줄은 점을 하나 더 (본문 끝 표시와 헷갈리지 않게)
    socket.write(`${message.replace(/\r?\n/g, '\r\n').replace(/^\./gm, '..')}\r\n.\r\n`, 'utf8');
    if (await reply() !== 250) throw new MailError('no', '메일 서버가 메일을 받지 않았어요.');
    socket.write('QUIT\r\n');
  } finally {
    socket.destroy();
  }
}
