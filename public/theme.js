// 화면 테마를 정합니다. 화면이 그려지기 전에 적용되도록 <head>에서 (모듈이 아닌) 일반 스크립트로 불러옵니다.
// 설정값: 'light'(기본) | 'dark' | 'system'(아이폰·PC 설정을 따름). 저장 위치는 settings.js와 같습니다.
(function () {
  var KEY = 'haru-settings-v1';
  var system = window.matchMedia('(prefers-color-scheme: dark)');

  function saved() {
    try {
      var theme = JSON.parse(localStorage.getItem(KEY) || '{}').theme;
      return theme === 'dark' || theme === 'system' ? theme : 'light';
    } catch (e) {
      return 'light';
    }
  }

  function apply(theme) {
    var dark = theme === 'dark' || (theme === 'system' && system.matches);
    document.documentElement.dataset.theme = dark ? 'dark' : 'light';
    // 아이폰 상단 상태 표시줄 색도 맞춥니다.
    var meta = document.querySelector('meta[name="theme-color"]');
    if (meta) meta.content = dark ? '#000000' : '#f2f2f7';
  }

  apply(saved());
  // '시스템'을 고른 경우 기기 설정이 바뀌면 따라 바꿉니다.
  system.addEventListener('change', function () { apply(saved()); });
  // 다른 탭에서 설정을 바꾸면 이 탭에도 반영합니다.
  window.addEventListener('storage', function () { apply(saved()); });
  window.HaruTheme = {apply: apply};
})();
