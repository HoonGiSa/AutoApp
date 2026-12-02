import {createHmac, timingSafeEqual} from 'node:crypto';
import {deflateRawSync, inflateRawSync} from 'node:zlib';

// 경로의 교통 구간 정보를 서명된 토큰으로 만듭니다.
// 서버 인스턴스가 여러 개여도(Vercel) DB 없이 실시간 조회를 이어갈 수 있습니다.
// 토큰에는 역·정류장·노선 정보만 담고 API 키나 검색한 상세주소는 담지 않습니다.

const VERSION = 1;
const LIFETIME_MS = 30 * 60 * 1000;
const MAX_TOKEN_LENGTH = 12000;
const MAX_PAYLOAD_BYTES = 65536;

export function createRouteTokens({secret, now = () => Date.now()}) {
  if (!secret) throw new Error('Route token secret is missing');
  const sign = payload => createHmac('sha256', secret).update('AutoApp-route-v1:' + payload).digest();

  return {
    issue(groups) {
      const json = JSON.stringify({v: VERSION, expires: now() + LIFETIME_MS, groups});
      const payload = deflateRawSync(Buffer.from(json)).toString('base64url');
      return payload + '.' + sign(payload).toString('base64url');
    },

    // 위조·만료·형식 오류는 모두 null을 돌려줍니다.
    read(token) {
      try {
        if (typeof token !== 'string' || token.length > MAX_TOKEN_LENGTH) return null;
        const parts = token.split('.');
        if (parts.length !== 2 || !parts.every(p => /^[A-Za-z0-9_-]+$/.test(p))) return null;

        const [payload, signature] = parts;
        const mac = Buffer.from(signature, 'base64url');
        const expected = sign(payload);
        if (mac.length !== expected.length || !timingSafeEqual(mac, expected)) return null;

        const json = inflateRawSync(Buffer.from(payload, 'base64url'), {maxOutputLength: MAX_PAYLOAD_BYTES}).toString();
        const data = JSON.parse(json);
        if (data.v !== VERSION || !Number.isFinite(data.expires) || data.expires <= now() || !Array.isArray(data.groups)) {
          return null;
        }
        return data.groups;
      } catch {
        return null;
      }
    },
  };
}
