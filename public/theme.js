// 화면 테마와 분위기를 정합니다. 화면이 그려지기 전에 적용되도록 <head>에서 (모듈이 아닌) 일반 스크립트로 불러옵니다.
// - 테마: 'light'(기본) | 'dark' | 'system'(아이폰·PC 설정을 따름)  → <html data-theme>
// - 분위기: 시간대(새벽·아침·낮·저녁·밤)와 최근 날씨(맑음·흐림·비·눈)  → <html data-time>, <html data-weather>
//   바탕 빛 색(--glow-*)이 바뀝니다. 설정에서 끌 수 있습니다.
// 설정 저장 위치는 settings.js와 같습니다.
(function () {
  var SETTINGS_KEY = 'haru-settings-v1';
  var WEATHER_KEY = 'haru-weather-mood-v1'; // 날씨 화면·위젯이 마지막으로 받은 날씨 분위기
  var WEATHER_VALID_MS = 3 * 60 * 60 * 1000; // 3시간이 지난 날씨는 쓰지 않습니다.
  var WEATHERS = ['clear', 'cloudy', 'rain', 'snow'];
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
    return {
      theme: saved.theme === 'dark' || saved.theme === 'system' ? saved.theme : 'light',
      mood: saved.mood !== false,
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

  function recentWeather() {
    var saved = read(WEATHER_KEY);
    if (!saved || WEATHERS.indexOf(saved.mood) < 0 || !(Date.now() - saved.at < WEATHER_VALID_MS)) return null;
    return saved.mood;
  }

  function setAttr(name, value) {
    if (value) root.setAttribute(name, value);
    else root.removeAttribute(name);
  }

  function apply() {
    var current = settings();
    var dark = current.theme === 'dark' || (current.theme === 'system' && system.matches);
    root.dataset.theme = dark ? 'dark' : 'light';
    setAttr('data-time', current.mood ? timeSlot(new Date()) : null);
    setAttr('data-weather', current.mood ? recentWeather() : null);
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
    // 날씨 화면·위젯이 날씨를 받으면 부릅니다: 'clear' | 'cloudy' | 'rain' | 'snow'
    setWeather: function (mood) {
      if (WEATHERS.indexOf(mood) < 0) return;
      try {
        localStorage.setItem(WEATHER_KEY, JSON.stringify({mood: mood, at: Date.now()}));
      } catch (e) {}
      apply();
    },
  };
})();
