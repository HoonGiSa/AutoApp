// 화면 테마·분위기·날씨 효과를 정합니다. 화면이 그려지기 전에 적용되도록 <head>에서 (모듈이 아닌) 일반 스크립트로 불러옵니다.
// <html>에 붙이는 표시:
//   data-theme   'light' | 'dark'                       (설정: 라이트·다크·기기 설정)
//   data-time    'dawn'|'morning'|'day'|'evening'|'night' (분위기를 끄면 고른 톤: 'base' 등)
//   data-weather 'clear'|'cloudy'|'rain'|'snow'          (최근 날씨, 3시간 유효)
//   data-fx      'rain'|'snow'|'sun'                    (날씨 효과: 비·눈·맑은 낮 햇살)
//   data-season  'blossom'|'leaves'                     (계절 효과: 벚꽃·단풍 기간, 비·눈이 오면 날씨 효과가 우선)
//   data-windy   '1'                                    (풍속 7m/s 이상: 바람 줄기, 입자가 비스듬히)
// 효과 그리기는 /effects.js가, 색은 style.css가 맡습니다. 설정 저장 위치는 settings.js와 같습니다.
(function () {
  var SETTINGS_KEY = 'haru-settings-v1';
  var WEATHER_KEY = 'haru-weather-mood-v1'; // 날씨 화면·위젯이 마지막으로 받은 날씨
  var WEATHER_VALID_MS = 3 * 60 * 60 * 1000; // 3시간이 지난 날씨는 쓰지 않습니다.
  var WINDY_MS = 7; // 기상청 기준 '약간 강한 바람'(4~9m/s) 중 체감이 큰 7m/s 이상
  var MOODS = ['clear', 'cloudy', 'rain', 'snow'];
  var TONES = ['base', 'dawn', 'morning', 'day', 'evening', 'night'];
  var SEASONS = {blossom: {from: '03-25', to: '04-15'}, leaves: {from: '10-25', to: '11-15'}};
  var MONTH_DAY = /^(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/;
  var system = window.matchMedia('(prefers-color-scheme: dark)');
  var root = document.documentElement;

  function read(key) {
    try {
      return JSON.parse(localStorage.getItem(key) || 'null');
    } catch (e) {
      return null;
    }
  }

  function settings() {
    var saved = read(SETTINGS_KEY) || {};
    var seasons = {};
    for (var name in SEASONS) {
      var range = saved.seasons && saved.seasons[name];
      seasons[name] = range && MONTH_DAY.test(range.from) && MONTH_DAY.test(range.to) ? range : SEASONS[name];
    }
    return {
      theme: saved.theme === 'dark' || saved.theme === 'system' ? saved.theme : 'light',
      mood: saved.mood !== false,
      tone: TONES.indexOf(saved.tone) >= 0 ? saved.tone : 'base',
      effects: saved.effects !== false,
      seasons: seasons,
    };
  }

  // 05~07 새벽, 07~11 아침, 11~17 낮, 17~20 저녁, 20~05 밤
  function timeSlot(date) {
    var hour = date.getHours();
    if (hour >= 5 && hour < 7) return 'dawn';
    if (hour >= 7 && hour < 11) return 'morning';
    if (hour >= 11 && hour < 17) return 'day';
    if (hour >= 17 && hour < 20) return 'evening';
    return 'night';
  }

  function recentWeather(now) {
    var saved = read(WEATHER_KEY);
    if (!saved || MOODS.indexOf(saved.mood) < 0 || !(now - saved.at < WEATHER_VALID_MS)) return null;
    return saved;
  }

  // 기간 안인지 (월-일 비교, 연말을 넘는 기간도 지원)
  function inSeason(date, range) {
    var md = ('0' + (date.getMonth() + 1)).slice(-2) + '-' + ('0' + date.getDate()).slice(-2);
    return range.from <= range.to ? md >= range.from && md <= range.to : md >= range.from || md <= range.to;
  }

  // 설정·최근 날씨·날짜로 붙일 표시를 정합니다 (화면과 상관없는 순수 계산이라 테스트합니다).
  function decide(current, weather, date) {
    var time = current.mood ? timeSlot(date) : current.tone;
    var result = {time: time, weather: null, fx: null, season: null, windy: null};
    if (!current.mood) return result; // 분위기를 끄면 날씨 정보와 효과를 쓰지 않습니다.
    result.weather = weather ? weather.mood : null;
    if (!current.effects) return result;
    var condition = weather ? weather.condition : null;
    if (condition === 'rain' || condition === 'sleet') result.fx = 'rain';
    else if (condition === 'snow') result.fx = 'snow';
    else if (condition === 'clear' && (time === 'morning' || time === 'day')) result.fx = 'sun';
    if (result.fx !== 'rain' && result.fx !== 'snow') {
      if (inSeason(date, current.seasons.blossom)) result.season = 'blossom';
      else if (inSeason(date, current.seasons.leaves)) result.season = 'leaves';
    }
    if (weather && typeof weather.wind === 'number' && weather.wind >= WINDY_MS) result.windy = '1';
    return result;
  }

  function setAttr(name, value) {
    if (value) root.setAttribute(name, value);
    else root.removeAttribute(name);
  }

  function apply() {
    var current = settings();
    var dark = current.theme === 'dark' || (current.theme === 'system' && system.matches);
    var now = new Date();
    var marks = decide(current, recentWeather(now.getTime()), now);
    root.dataset.theme = dark ? 'dark' : 'light';
    setAttr('data-time', marks.time);
    setAttr('data-weather', marks.weather);
    setAttr('data-fx', marks.fx);
    setAttr('data-season', marks.season);
    setAttr('data-windy', marks.windy);
    // 아이폰 상단 상태 표시줄 색도 맞춥니다.
    var meta = document.querySelector('meta[name="theme-color"]');
    if (meta) meta.content = dark ? '#171412' : '#fbf7f2';
  }

  apply();
  // '시스템'을 고른 경우 기기 설정이 바뀌면 따라 바꿉니다.
  system.addEventListener('change', apply);
  // 다른 탭에서 설정이나 날씨가 바뀌면 이 탭에도 반영합니다.
  window.addEventListener('storage', apply);
  // 화면을 켜 둔 동안 시간대가 바뀌면 바탕 색도 바꿉니다 (CSS가 천천히 넘어가게 함).
  setInterval(apply, 60 * 1000);
  document.addEventListener('visibilitychange', function () { if (!document.hidden) apply(); });

  window.HaruTheme = {
    apply: apply,
    decide: decide,
    // 날씨 화면·위젯이 날씨를 받으면 부릅니다: {mood, condition, wind} (서버의 weather.now)
    setWeather: function (now) {
      if (!now || MOODS.indexOf(now.mood) < 0) return;
      try {
        localStorage.setItem(WEATHER_KEY, JSON.stringify({mood: now.mood, condition: now.condition, wind: now.wind, at: Date.now()}));
      } catch (e) {}
      apply();
    },
  };
})();
