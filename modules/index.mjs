import {fetchJson} from '../core/upstream.mjs';
import {createTransitModule} from './transit/index.mjs';
import {createWeatherModule} from './weather/index.mjs';

// 하루에 들어가는 기능 모듈 목록입니다.
// 새 기능을 추가하려면 modules/<이름>/index.mjs를 만들고 아래 목록에 한 줄 추가합니다.
// 목록에서 빼면 그 기능의 API와 메인 화면 항목이 함께 사라집니다.
export function createModules({env = process.env} = {}) {
  return [
    createTransitModule({env, fetchJson}),
    createWeatherModule({env, fetchJson}),
  ];
}
