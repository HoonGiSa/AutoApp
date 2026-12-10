// 날씨 모듈이 홈 화면에 올리는 위젯. 위젯 약속은 AGENTS.md "홈 위젯 규칙" 참고.
import {loadStyle} from '/shell.js';
import {shareMood, watchWeather} from '/weather/weather-data.js';
import {createPlaceStore} from '/weather/my-places.js';
import {syncedStorage} from '/sync.js';
import {currentBlock, el, factsLine, hourlyStrip} from '/weather/weather-view.js';

// 홈 화면에서도 날씨 위젯 모양이 나오도록 이 기능의 CSS를 불러옵니다.
loadStyle('/weather/weather.css');

const REFRESH_MS = 15 * 60 * 1000; // 서버도 10분 캐시하므로 자주 부르지 않습니다.

const today = {
  // 고를 지역: 현재 위치 + 날씨 화면에서 추가한 '내 지역'. 지역 좌표를 위젯 설정에 복사해 두므로,
  // 나중에 내 지역에서 지워도 위젯은 계속 그 지역 날씨를 보여줍니다.
  async options() {
    const places = await createPlaceStore(syncedStorage).list();
    return {
      choices: [
        {label: '현재 위치', detail: '휴대폰 위치를 써요 (처음에 권한을 물어봐요)', settings: {current: true}},
        ...places.map(place => ({label: place.name, detail: place.address || '내 지역', settings: {name: place.name, lat: place.lat, lon: place.lon}})),
      ],
      empty: '날씨 화면에서 지역을 먼저 추가해 주세요.',
    };
  },

  render(frame, settings) {
    let stopped = false;
    let timer = null;
    frame.setLink('/weather/');

    async function load() {
      clearTimeout(timer);
      frame.body.replaceChildren(el('p', 'widget-empty', settings.current ? '현재 위치를 확인하고 있어요…' : '날씨를 불러오는 중…'));
      try {
        // 지난번 날씨를 먼저 그리고, 새 위치·새 날씨가 오면 바꿔 그림
        await watchWeather(settings, weather => {
          if (stopped) return;
          frame.setTitle(weather.place);
          frame.body.replaceChildren(currentBlock(weather), factsLine(weather), hourlyStrip(weather, 4));
          shareMood(weather);
        });
      } catch (error) {
        if (stopped) return;
        frame.body.replaceChildren(el('p', 'widget-empty', error.status === 503 ? '기상청 인증키(KMA_API_KEY) 설정이 필요해요.' : error.message));
      }
      if (!stopped) timer = setTimeout(load, REFRESH_MS);
    }

    frame.onRefresh(load);
    load();
    return () => {
      stopped = true;
      clearTimeout(timer);
    };
  },
};

export const widgets = {today};
