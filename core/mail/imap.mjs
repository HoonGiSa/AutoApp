import tls from 'node:tls';

// IMAP 클라이언트 (RFC 3501, 외부 패키지 없음). 하루 서버가 메일 앱처럼 메일 서버에 접속해 목록·읽기·옮기기를 합니다.
// 메일은 구글·네이버 서버에 그대로 있고 여기로 옮겨 오지 않습니다. 필요한 명령만 구현: 로그인, 폴더 목록, 고르기, 찾기, 가져오기, 휴지통으로 옮기기.
// 비밀번호는 명령에 한 번 실어 보낼 뿐 로그·오류에 담지 않습니다(오류는 서버가 준 글 가운데 상태 줄만, 그것도 MailError가 사람 말로 바꿈).

export class MailError extends Error {
  constructor(kind, message) {
    super(message);
    this.kind = kind; // auth(로그인 거절) · network(접속 안 됨) · protocol(서버 답을 못 알아봄) · no(명령 거절)
  }
}

export const PROVIDERS = {
  gmail: {name: '지메일', imap: 'imap.gmail.com', smtp: 'smtp.gmail.com', domains: ['gmail.com', 'googlemail.com']},
  naver: {name: '네이버 메일', imap: 'imap.naver.com', smtp: 'smtp.naver.com', domains: ['naver.com']},
};

// ── 응답 읽기 ─────────────────────────────────────────────────────────────
// 서버 응답 한 줄은 중간에 {n} 뒤로 n바이트(리터럴)가 끼어들 수 있어요. 줄 조각(글)과 리터럴(Buffer)을 순서대로 모아 한 응답으로 만듭니다.
export function createReader(onResponse) {
  let buffer = Buffer.alloc(0);
  let parts = [];
  let need = 0; // 받아야 할 리터럴 바이트 수
  return chunk => {
    buffer = buffer.length ? Buffer.concat([buffer, chunk]) : chunk;
    for (;;) {
      if (need) {
        if (buffer.length < need) return;
        parts.push(buffer.subarray(0, need));
        buffer = buffer.subarray(need);
        need = 0;
      }
      const end = buffer.indexOf('\r\n');
      if (end < 0) return;
      const line = buffer.subarray(0, end).toString('latin1');
      buffer = buffer.subarray(end + 2);
      parts.push(line);
      const literal = /\{(\d+)\}$/.exec(line);
      if (literal) { need = Number(literal[1]); continue; }
      onResponse(parts);
      parts = [];
    }
  };
}

// 응답 조각 → 값 나무: 원자(글), 따옴표 글, 리터럴(Buffer), 괄호 목록(배열), NIL(null). BODY[HEADER.FIELDS (FROM)]처럼 대괄호가 든 원자는 통째로.
export function parseResponse(parts) {
  const out = [];
  const stack = [out];
  const top = () => stack[stack.length - 1];
  for (let p = 0; p < parts.length; p += 1) {
    const part = parts[p];
    if (Buffer.isBuffer(part)) { top().push(part); continue; }
    let text = part;
    if (Buffer.isBuffer(parts[p + 1])) text = text.replace(/\{\d+\}$/, '');
    let i = 0;
    while (i < text.length) {
      const ch = text[i];
      if (ch === ' ') { i += 1; continue; }
      if (ch === '(') { const list = []; top().push(list); stack.push(list); i += 1; continue; }
      if (ch === ')') { if (stack.length > 1) stack.pop(); i += 1; continue; }
      if (ch === '"') {
        let value = '';
        i += 1;
        while (i < text.length && text[i] !== '"') {
          if (text[i] === '\\') i += 1;
          value += text[i] ?? '';
          i += 1;
        }
        i += 1;
        top().push({quoted: value});
        continue;
      }
      let j = i;
      let depth = 0;
      while (j < text.length) {
        const c = text[j];
        if (c === '[') depth += 1;
        else if (c === ']') depth = Math.max(0, depth - 1);
        else if (!depth && (c === ' ' || c === '(' || c === ')')) break;
        j += 1;
      }
      const atom = text.slice(i, j);
      top().push(atom.toUpperCase() === 'NIL' ? null : atom);
      i = j;
    }
  }
  return out;
}

const plain = value => (value == null ? '' : Buffer.isBuffer(value) ? value.toString('latin1') : typeof value === 'object' && 'quoted' in value ? value.quoted : String(value));

// 폴더 이름은 '고친 UTF-7'(RFC 3501 5.1.3): &…- 사이가 UTF-16BE를 base64(슬래시 대신 쉼표)로 적은 것
export function decodeFolder(name) {
  return String(name).replace(/&([^-]*)-/g, (_all, b64) => {
    if (!b64) return '&';
    const bytes = Buffer.from(b64.replace(/,/g, '/'), 'base64');
    let text = '';
    for (let i = 0; i + 1 < bytes.length; i += 2) text += String.fromCharCode(bytes.readUInt16BE(i));
    return text;
  });
}

const quote = text => `"${String(text).replace(/[\\"]/g, '\\$&')}"`;
const ascii = text => /^[\x20-\x7e]*$/.test(text);

// 번호 묶음: [1,2,3,7] → '1:3,7'
export function uidSet(uids) {
  const sorted = [...new Set(uids)].sort((a, b) => a - b);
  const ranges = [];
  for (let i = 0; i < sorted.length; i += 1) {
    let j = i;
    while (j + 1 < sorted.length && sorted[j + 1] === sorted[j] + 1) j += 1;
    ranges.push(i === j ? `${sorted[i]}` : `${sorted[i]}:${sorted[j]}`);
    i = j;
  }
  return ranges.join(',');
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
export const imapDate = ms => { const d = new Date(ms); return `${d.getUTCDate()}-${MONTHS[d.getUTCMonth()]}-${d.getUTCFullYear()}`; };

// 휴지통 폴더 고르기: 서버가 알려 주는 표시(\Trash)가 먼저, 없으면 흔한 이름
const TRASH_NAMES = ['[gmail]/trash', '[gmail]/휴지통', '[google mail]/trash', 'trash', '휴지통', 'deleted messages', 'deleted items'];
export function pickFolder(folders, flag, names = []) {
  return folders.find(f => f.flags.includes(flag))
    || names.map(name => folders.find(f => f.name.toLowerCase() === name)).find(Boolean) || null;
}
export const trashFolder = folders => pickFolder(folders, '\\trash', TRASH_NAMES);

const HEADER_FIELDS = 'FROM TO SUBJECT DATE MESSAGE-ID LIST-UNSUBSCRIBE';
const CHUNK = 200; // 한 명령에 실을 메일 수

// ── 접속 ─────────────────────────────────────────────────────────────────
// connect: 테스트에서 가짜 소켓을 넣는 곳. 돌려주는 것은 로그인된 연결 {capabilities, folders, select, search, fetchHeaders, fetchRaw, moveToTrash, close}
export async function openImap({host, port = 993, user, pass, connect = tls.connect, timeoutMs = 20000}) {
  let socket;
  const waiting = []; // 응답을 기다리는 쪽 (한 번에 한 명령)
  const queue = [];
  let failed = null;
  const fail = error => { failed = failed || error; while (waiting.length) waiting.shift().reject(failed); };
  const nextResponse = () => new Promise((resolve, reject) => {
    if (queue.length) return resolve(queue.shift());
    if (failed) return reject(failed);
    waiting.push({resolve, reject});
  });

  await new Promise((resolve, reject) => {
    socket = connect({host, port, servername: host}, resolve);
    socket.once('error', () => reject(new MailError('network', '메일 서버에 접속하지 못했어요.')));
  });
  socket.setTimeout?.(timeoutMs, () => { fail(new MailError('network', '메일 서버가 답하지 않아요.')); socket.destroy(); });
  socket.on('error', () => fail(new MailError('network', '메일 서버와 연결이 끊겼어요.')));
  socket.on('close', () => fail(new MailError('network', '메일 서버와 연결이 끊겼어요.')));
  socket.on('data', createReader(parts => { (waiting.length ? waiting.shift().resolve : r => queue.push(r))(parts); }));

  let count = 0;
  // pieces: 글과 Buffer(리터럴로 보낼 것). 리터럴은 서버가 '+'로 받겠다고 한 뒤에 보냄(지메일은 LITERAL+가 없음)
  async function command(pieces) {
    const tag = `h${(count += 1)}`;
    const list = Array.isArray(pieces) ? pieces : [pieces];
    const untagged = [];
    let line = `${tag} `;
    for (const piece of list) {
      if (!Buffer.isBuffer(piece)) { line += piece; continue; }
      socket.write(`${line}{${piece.length}}\r\n`, 'latin1');
      for (;;) {
        const parts = await nextResponse();
        const head = String(parts[0]);
        if (head.startsWith('+')) break;
        if (head.startsWith(`${tag} `)) throw new MailError('no', '메일 서버가 요청을 받지 않았어요.');
        untagged.push(parts);
      }
      socket.write(piece);
      line = '';
    }
    socket.write(`${line}\r\n`, 'latin1');
    for (;;) {
      const parts = await nextResponse();
      const head = String(parts[0]);
      if (head.startsWith(`${tag} `)) {
        const status = head.slice(tag.length + 1).split(' ')[0].toUpperCase();
        return {ok: status === 'OK', status, text: head.slice(tag.length + 1), untagged};
      }
      untagged.push(parts);
    }
  }
  const must = async pieces => {
    const result = await command(pieces);
    if (!result.ok) throw new MailError('no', '메일 서버가 요청을 받지 않았어요.');
    return result;
  };

  const greeting = String((await nextResponse())[0]);
  if (!/^\* (OK|PREAUTH)/i.test(greeting)) { socket.destroy(); throw new MailError('protocol', '메일 서버가 접속을 받지 않았어요.'); }

  const login = await command(`AUTHENTICATE PLAIN ${Buffer.from(`\0${user}\0${pass}`).toString('base64')}`);
  if (!login.ok) {
    socket.destroy();
    throw new MailError('auth', '메일 서버가 로그인을 받지 않았어요. 메일 주소와 앱 비밀번호, IMAP 사용 설정을 확인해 주세요.');
  }
  const capability = await must('CAPABILITY');
  const capabilities = new Set(capability.untagged.flatMap(parts => String(parts[0]).split(' ')).map(word => word.toUpperCase()));

  let selected = null;
  const api = {
    capabilities,
    async folders() {
      const result = await must('LIST "" "*"');
      return result.untagged.map(parseResponse).filter(r => String(r[1]).toUpperCase() === 'LIST').map(r => ({
        raw: plain(r[4]), name: decodeFolder(plain(r[4])), flags: (r[2] || []).map(flag => String(flag).toLowerCase()),
      })).filter(folder => !folder.flags.includes('\\noselect'));
    },
    // 폴더 고르기 → {exists, uidValidity}
    async select(folder = 'INBOX') {
      const result = await must(`SELECT ${quote(folder)}`);
      const info = {folder, exists: 0, uidValidity: 0};
      for (const parts of result.untagged) {
        const head = String(parts[0]);
        const exists = /^\* (\d+) EXISTS/i.exec(head);
        if (exists) info.exists = Number(exists[1]);
        const validity = /UIDVALIDITY (\d+)/i.exec(head);
        if (validity) info.uidValidity = Number(validity[1]);
      }
      selected = info;
      return info;
    },
    // 찾기 → UID 목록(오름차순). terms: {since, before(밀리초), from, subject, text, unseen}
    async search(terms = {}) {
      const pieces = ['UID SEARCH'];
      const word = text => { if (typeof pieces[pieces.length - 1] === 'string') pieces[pieces.length - 1] += ` ${text}`; else pieces.push(` ${text}`); };
      // 한글 같은 글자는 리터럴로 보냄 (CHARSET UTF-8)
      const add = (key, value) => {
        if (!value) return;
        if (ascii(value)) word(`${key} ${quote(value)}`);
        else { word(`${key} `); pieces.push(Buffer.from(value, 'utf8')); }
      };
      if (['from', 'subject', 'text'].some(key => terms[key] && !ascii(terms[key]))) word('CHARSET UTF-8');
      if (terms.unseen) word('UNSEEN');
      if (terms.since) word(`SINCE ${imapDate(terms.since)}`);
      if (terms.before) word(`BEFORE ${imapDate(terms.before)}`);
      add('FROM', terms.from);
      add('SUBJECT', terms.subject);
      add('TEXT', terms.text);
      if (pieces.length === 1 && pieces[0] === 'UID SEARCH') word('ALL');
      const result = await must(pieces);
      return result.untagged.flatMap(parts => {
        const match = /^\* SEARCH(.*)$/i.exec(String(parts[0]));
        return match ? match[1].trim().split(/\s+/).filter(Boolean).map(Number) : [];
      }).sort((a, b) => a - b);
    },
    // 머리말만 가져오기(읽음 표시 안 바꿈) → [{uid, flags, size, date(밀리초), header(Buffer)}]
    async fetchHeaders(uids) {
      const found = [];
      for (let i = 0; i < uids.length; i += CHUNK) {
        const result = await must(`UID FETCH ${uidSet(uids.slice(i, i + CHUNK))} (UID FLAGS INTERNALDATE RFC822.SIZE BODY.PEEK[HEADER.FIELDS (${HEADER_FIELDS})])`);
        for (const parts of result.untagged) {
          const response = parseResponse(parts);
          if (String(response[2]).toUpperCase() !== 'FETCH' || !Array.isArray(response[3])) continue;
          const item = {uid: 0, flags: [], size: 0, date: 0, header: Buffer.alloc(0)};
          const data = response[3];
          for (let k = 0; k + 1 < data.length; k += 2) {
            const key = String(data[k]).toUpperCase();
            const value = data[k + 1];
            if (key === 'UID') item.uid = Number(value);
            else if (key === 'FLAGS') item.flags = (value || []).map(flag => String(flag).toLowerCase());
            else if (key === 'RFC822.SIZE') item.size = Number(value);
            else if (key === 'INTERNALDATE') item.date = Date.parse(plain(value).replace(/^(\d+)-(\w+)-(\d+) /, '$1 $2 $3 ')) || 0;
            else if (key.startsWith('BODY[')) item.header = Buffer.isBuffer(value) ? value : Buffer.from(plain(value), 'latin1');
          }
          if (item.uid) found.push(item);
        }
      }
      return found;
    },
    // 메일 하나의 원문 앞부분(읽음 표시 안 바꿈)
    async fetchRaw(uid, max = 300000) {
      const result = await must(`UID FETCH ${Number(uid)} (UID BODY.PEEK[]<0.${max}>)`);
      for (const parts of result.untagged) {
        const response = parseResponse(parts);
        if (String(response[2]).toUpperCase() !== 'FETCH' || !Array.isArray(response[3])) continue;
        const data = response[3];
        for (let k = 0; k + 1 < data.length; k += 2) {
          if (String(data[k]).toUpperCase().startsWith('BODY[')) return Buffer.isBuffer(data[k + 1]) ? data[k + 1] : Buffer.from(plain(data[k + 1]), 'latin1');
        }
      }
      return null;
    },
    // 고른 폴더의 메일을 휴지통으로. 완전 삭제는 하지 않음(휴지통은 메일 서비스가 30일쯤 뒤 비움).
    // MOVE가 되면 그것으로(네이버), 안 되면 휴지통에 복사하고 원래 자리에 지움 표시(지메일은 휴지통에 복사하면 그 메일이 휴지통으로 옮겨짐).
    async moveToTrash(uids, trash) {
      if (!selected) throw new MailError('protocol', '폴더를 먼저 골라야 해요.');
      let moved = 0;
      for (let i = 0; i < uids.length; i += CHUNK) {
        const part = uids.slice(i, i + CHUNK);
        const set = uidSet(part);
        if (capabilities.has('MOVE')) {
          await must(`UID MOVE ${set} ${quote(trash)}`);
        } else {
          await must(`UID COPY ${set} ${quote(trash)}`);
          await must(`UID STORE ${set} +FLAGS.SILENT (\\Deleted)`);
          if (capabilities.has('UIDPLUS')) await must(`UID EXPUNGE ${set}`);
        }
        moved += part.length;
      }
      return moved;
    },
    async close() {
      try { if (!failed) await command('LOGOUT'); } catch { /* 이미 끊김 */ }
      socket.destroy();
    },
  };
  return api;
}
