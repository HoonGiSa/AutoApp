// 메일 글 풀기 (RFC 5322·2045·2047): 머리말(제목·보낸 사람)의 한글 풀기, 본문에서 읽을 글만 꺼내기, 보낼 메일 만들기.
// 외부 패키지 없이 필요한 만큼만: 글 본문(text/plain 먼저, 없으면 text/html에서 태그를 걷어 냄), 첨부는 이름만.

const decoder = charset => {
  const name = String(charset || 'utf-8').toLowerCase().replace(/^(ks_c_5601-1987|ks_c_5601|cp949|x-windows-949|ms949)$/, 'euc-kr');
  try { return new TextDecoder(name); } catch { return new TextDecoder('utf-8'); }
};

// 글자 표시가 없는 바이트: UTF-8로 읽히면 UTF-8, 아니면 한글 옛 방식(EUC-KR)
export function decodeBytes(bytes, charset) {
  if (charset) return decoder(charset).decode(bytes);
  try { return new TextDecoder('utf-8', {fatal: true}).decode(bytes); } catch { return decoder('euc-kr').decode(bytes); }
}

const fromQ = text => Buffer.from(text.replace(/_/g, ' ').replace(/=([0-9A-Fa-f]{2})/g, (_m, hex) => String.fromCharCode(parseInt(hex, 16))), 'latin1');

// '=?UTF-8?B?…?=' 풀기. 이어진 조각 사이의 빈칸은 버림
export function decodeWords(value) {
  const text = String(value ?? '').replace(/(\?=)\s+(=\?)/g, '$1$2');
  const decoded = text.replace(/=\?([^?*]+)(?:\*[^?]*)?\?([bBqQ])\?([^?]*)\?=/g, (_all, charset, kind, body) => {
    try { return decodeBytes(kind.toLowerCase() === 'b' ? Buffer.from(body, 'base64') : fromQ(body), charset); } catch { return body; }
  });
  // 풀 것이 없고 8비트 글자가 그대로 들어 있으면(옛 메일) 바이트로 보고 다시 읽음
  return decoded === text && /[\x80-\xff]/.test(text) ? decodeBytes(Buffer.from(text, 'latin1')) : decoded;
}

// 머리말 덩어리 → {이름(소문자): 값} (접힌 줄 잇기, 같은 이름은 처음 것)
export function parseHeaders(raw) {
  const text = (Buffer.isBuffer(raw) ? raw.toString('latin1') : String(raw)).replace(/\r\n/g, '\n').replace(/\n[ \t]+/g, ' ');
  const headers = {};
  for (const line of text.split('\n')) {
    const colon = line.indexOf(':');
    if (colon <= 0) continue;
    const name = line.slice(0, colon).trim().toLowerCase();
    if (!(name in headers)) headers[name] = line.slice(colon + 1).trim();
  }
  return headers;
}

// '이름 <주소>' → {name, address}. 여러 명이면 첫 사람
export function parseAddress(value) {
  const text = decodeWords(value).trim();
  const angle = /^(.*?)<([^<>\s]+@[^<>\s]+)>/.exec(text);
  if (angle) return {name: angle[1].trim().replace(/^"(.*)"$/, '$1').trim(), address: angle[2].toLowerCase()};
  const bare = /[^\s<>(),;"]+@[^\s<>(),;"]+/.exec(text);
  return {name: '', address: bare ? bare[0].toLowerCase() : ''};
}

const param = (value, name) => {
  const match = new RegExp(`${name}\\*?=(?:"([^"]*)"|([^;\\s]*))`, 'i').exec(value || '');
  return match ? (match[1] ?? match[2] ?? '') : '';
};

const decodeTransfer = (body, encoding) => {
  const kind = String(encoding || '').trim().toLowerCase();
  if (kind === 'base64') return Buffer.from(body.toString('latin1').replace(/[^A-Za-z0-9+/=]/g, ''), 'base64');
  return body;
};
// 본문의 quoted-printable은 머리말과 달리 '_'가 빈칸이 아님
const decodeQuotedBody = body => Buffer.from(body.toString('latin1').replace(/=\r?\n/g, '').replace(/=([0-9A-Fa-f]{2})/g, (_m, hex) => String.fromCharCode(parseInt(hex, 16))), 'latin1');

const ENTITIES = {amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' '};
export function htmlToText(html) {
  return String(html)
    .replace(/<(script|style|head)[\s\S]*?<\/\1>/gi, '')
    .replace(/<br\s*\/?>|<\/(p|div|tr|li|h[1-6]|table)>/gi, '\n')
    .replace(/<[^>]+>/g, '')
    .replace(/&(#x?[0-9a-f]+|[a-z]+);/gi, (all, code) => {
      if (code[0] === '#') { const n = code[1].toLowerCase() === 'x' ? parseInt(code.slice(2), 16) : Number(code.slice(1)); return n > 0 && n < 0x110000 ? String.fromCodePoint(n) : ''; }
      return ENTITIES[code.toLowerCase()] ?? all;
    })
    .replace(/[ \t ]+/g, ' ').replace(/ ?\n ?/g, '\n').replace(/\n{3,}/g, '\n\n').trim();
}

const splitEntity = raw => {
  let cut = raw.indexOf('\r\n\r\n');
  let skip = 4;
  if (cut < 0) { cut = raw.indexOf('\n\n'); skip = 2; }
  return cut < 0 ? {head: raw, body: Buffer.alloc(0)} : {head: raw.subarray(0, cut), body: raw.subarray(cut + skip)};
};

// 메일 원문 → {headers, text(읽을 글), html(글이 html에서 나왔는지), attachments: [이름]}
export function parseMessage(raw, {depth = 0} = {}) {
  const {head, body} = splitEntity(raw);
  const headers = parseHeaders(head);
  const type = headers['content-type'] || 'text/plain';
  const kind = type.split(';')[0].trim().toLowerCase();
  const result = {headers, text: '', html: false, attachments: []};
  const fileName = decodeWords(param(headers['content-disposition'], 'filename') || param(type, 'name'));
  if (/attachment/i.test(headers['content-disposition'] || '') || (fileName && !kind.startsWith('text/'))) {
    result.attachments.push(fileName || '이름 없는 파일');
    return result;
  }
  if (kind.startsWith('multipart/') && depth < 6) {
    const boundary = param(type, 'boundary');
    if (!boundary) return result;
    const parts = body.toString('latin1').split(`--${boundary}`).slice(1).filter(part => !part.startsWith('--'));
    const parsed = parts.map(part => parseMessage(Buffer.from(part.replace(/^\r?\n/, ''), 'latin1'), {depth: depth + 1}));
    for (const part of parsed) result.attachments.push(...part.attachments);
    const texts = parsed.filter(part => part.text);
    if (kind === 'multipart/alternative') {
      const best = texts.find(part => !part.html) || texts[0];
      if (best) { result.text = best.text; result.html = best.html; }
    } else {
      result.text = texts.map(part => part.text).join('\n\n');
      result.html = texts.length > 0 && texts.every(part => part.html);
    }
    return result;
  }
  if (kind !== 'text/plain' && kind !== 'text/html') return result;
  const encoding = String(headers['content-transfer-encoding'] || '').trim().toLowerCase();
  const bytes = encoding === 'quoted-printable' ? decodeQuotedBody(body) : decodeTransfer(body, encoding);
  const text = decodeBytes(bytes, param(type, 'charset') || undefined);
  result.html = kind === 'text/html';
  result.text = result.html ? htmlToText(text) : text.replace(/\r\n/g, '\n').trim();
  return result;
}

// ── 보낼 메일 만들기 ────────────────────────────────────────────────────────
const encodeWord = text => (/^[\x20-\x7e]*$/.test(text) ? text : `=?UTF-8?B?${Buffer.from(text, 'utf8').toString('base64')}?=`);
// 머리말에 줄바꿈을 끼워 다른 머리말을 넣는 것을 막음
const oneLine = text => String(text ?? '').replace(/[\r\n]+/g, ' ').trim();

export function buildMessage({from, fromName = '', to, subject, text, inReplyTo = '', now = Date.now(), id}) {
  const domain = from.split('@')[1] || 'localhost';
  const lines = [
    `From: ${fromName ? `${encodeWord(oneLine(fromName))} ` : ''}<${oneLine(from)}>`,
    `To: ${to.map(address => `<${oneLine(address)}>`).join(', ')}`,
    `Subject: ${encodeWord(oneLine(subject))}`,
    `Date: ${new Date(now).toUTCString().replace('GMT', '+0000')}`,
    `Message-ID: <${id}@${domain}>`,
    ...(inReplyTo ? [`In-Reply-To: ${oneLine(inReplyTo)}`, `References: ${oneLine(inReplyTo)}`] : []),
    'MIME-Version: 1.0',
    'Content-Type: text/plain; charset=UTF-8',
    'Content-Transfer-Encoding: base64',
    '',
    Buffer.from(String(text).replace(/\r?\n/g, '\r\n'), 'utf8').toString('base64').replace(/.{76}/g, '$&\r\n'),
  ];
  return lines.join('\r\n');
}
