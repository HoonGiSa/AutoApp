import http from 'node:http';
import {pathToFileURL} from 'node:url';
import {createApp} from './core/app.mjs';
import {createModules} from './modules/index.mjs';

// 하루(AutoApp) 진입점입니다.
// - 로컬·미니PC: `npm start`로 실행하면 HOST:PORT(기본 127.0.0.1:4317)에서 서버를 엽니다.
// - Vercel: api/ 폴더의 파일들이 이 파일의 기본 내보내기(요청 처리 함수)를 사용합니다.

const app = createApp({modules: createModules()});

export const api = app.api;
export default app.handler;

export function startServer() {
  const host = process.env.HOST || '127.0.0.1';
  const port = Number(process.env.PORT || 4317);
  return http.createServer(app.handler).listen(port, host, () => {
    console.log(`하루 실행 중: http://${host}:${port}`);
  });
}

if (!process.env.VERCEL && process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  startServer();
}
