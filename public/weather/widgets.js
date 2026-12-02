// 날씨 모듈이 홈 화면에 올리는 위젯. 위젯 약속은 AGENTS.md "홈 위젯 규칙" 참고.
import {loadStyle} from '/shell.js';
import {loadRegions, loadWeather, shareMood} from '/weather/weather-data.js';
import {currentBlock, el, factsLine, hourlyStrip} from '/weather/weather-view.js';

// 홈 화면에서도 날씨 위젯 모양이 나오도록 이 기능의 CSS를 불러옵니다.
loadStyle('/weather/weather.css');

const REFRESH_MS = 15 * 60 * 1000; // 서버도 10분 캐시하므로 자주 부르지 않습니다.

const today = {
  async options() {
    const regions = await loadRegions();
    return {
      choices: [
        {label: '현재 위치', detail: '휴대폰 위치를 써요 (처음에 권한을 물어봐요)', settings: {current: true}},
        ...regions.map(region => ({label: region.name, detail: '고정 지역', settings: {region: region.id}})),
      ],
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
        const weather = await loadWeather(settings);
        if (stopped) return;
        frame.setTitle(weather.place);
        frame.body.replaceChildren(currentBlock(weather), factsLine(weather), hourlyStrip(weather, 4));
        shareMood(weather);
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
