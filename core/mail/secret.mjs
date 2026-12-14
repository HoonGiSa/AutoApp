import {createCipheriv, createDecipheriv, randomBytes} from 'node:crypto';
import {mkdirSync, readFileSync, writeFileSync} from 'node:fs';
import {dirname, join} from 'node:path';
import {fileURLToPath} from 'node:url';

// 앱 비밀번호 보관: DB에는 암호화한 글만 두고(AES-256-GCM), 열쇠는 DB 밖 파일(data/mail-key.json, git 제외, 위치는 HARU_MAIL_KEY_FILE)에 둡니다.
// DB 백업만 새어 나가서는 풀 수 없게 하려는 것. 열쇠 파일을 잃으면 메일을 다시 연결해야 해요.
// 묶는 값(aad)에 계정과 주소를 넣어, 암호 글을 다른 줄로 옮겨 붙이면 풀리지 않습니다.
const ROOT = fileURLToPath(new URL('../../', import.meta.url));
export const DEFAULT_KEY_FILE = join(ROOT, 'data', 'mail-key.json');

export function loadMailKey(file = DEFAULT_KEY_FILE) {
  try {
    const key = Buffer.from(JSON.parse(readFileSync(file, 'utf8')).key, 'base64');
    if (key.length === 32) return key;
  } catch { /* 없으면 만듦 */ }
  const key = randomBytes(32);
  mkdirSync(dirname(file), {recursive: true});
  writeFileSync(file, JSON.stringify({key: key.toString('base64')}), {mode: 0o600});
  return key;
}

export function seal(key, text, aad) {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key, iv);
  cipher.setAAD(Buffer.from(aad, 'utf8'));
  const body = Buffer.concat([cipher.update(text, 'utf8'), cipher.final()]);
  return ['v1', iv.toString('base64url'), cipher.getAuthTag().toString('base64url'), body.toString('base64url')].join('.');
}

// 못 풀면 null (열쇠가 바뀌었거나 글이 손상됨)
export function unseal(key, sealed, aad) {
  try {
    const [version, iv, tag, body] = String(sealed).split('.');
    if (version !== 'v1') return null;
    const decipher = createDecipheriv('aes-256-gcm', key, Buffer.from(iv, 'base64url'));
    decipher.setAAD(Buffer.from(aad, 'utf8'));
    decipher.setAuthTag(Buffer.from(tag, 'base64url'));
    return Buffer.concat([decipher.update(Buffer.from(body, 'base64url')), decipher.final()]).toString('utf8');
  } catch {
    return null;
  }
}
