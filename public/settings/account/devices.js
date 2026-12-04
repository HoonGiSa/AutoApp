// 로그인된 기기 목록에 보여줄 이름: 브라우저 정보(User-Agent)에서 기기와 브라우저를 대략 알아냅니다.
// 화면(DOM) 없이 동작해서 테스트에서 바로 불러 씁니다.

export function deviceName(userAgent = '') {
  const ua = String(userAgent);
  const device = /iPhone/.test(ua) ? '아이폰'
    : /iPad/.test(ua) ? '아이패드'
      : /Android/.test(ua) ? '안드로이드'
        : /Macintosh|Mac OS X/.test(ua) ? '맥'
          : /Windows/.test(ua) ? '윈도우 PC'
            : /Linux/.test(ua) ? '리눅스' : '알 수 없는 기기';
  const browser = /Edg\//.test(ua) ? 'Edge'
    : /SamsungBrowser/.test(ua) ? '삼성 인터넷'
      : /CriOS|Chrome\//.test(ua) ? 'Chrome'
        : /FxiOS|Firefox\//.test(ua) ? 'Firefox'
          : /Safari\//.test(ua) ? 'Safari'
            : /iPhone|iPad/.test(ua) ? '홈 화면 앱' : '';
  return browser ? `${device} · ${browser}` : device;
}

// '방금', '5분 전', '3시간 전', '2일 전', 그보다 오래되면 날짜
export function agoText(ms, now = Date.now()) {
  const minutes = Math.floor((now - ms) / 60000);
  if (minutes < 1) return '방금';
  if (minutes < 60) return `${minutes}분 전`;
  if (minutes < 24 * 60) return `${Math.floor(minutes / 60)}시간 전`;
  if (minutes < 30 * 24 * 60) return `${Math.floor(minutes / (24 * 60))}일 전`;
  const date = new Date(ms);
  const sameYear = date.getFullYear() === new Date(now).getFullYear();
  return date.toLocaleDateString('ko-KR', sameYear ? {month: 'long', day: 'numeric'} : {year: 'numeric', month: 'long', day: 'numeric'});
}
