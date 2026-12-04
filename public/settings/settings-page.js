// 설정 첫 화면: 항목마다 지금 값을 보여줍니다. 실제 조정은 하위 화면(/settings/<항목>/)에서 합니다.
import {readSettings} from '/settings.js';
import {loadMe} from '/shell.js';
import {displaySummary, notificationsSummary} from '/settings/summary.js';

function showValues() {
  const settings = readSettings();
  const permission = 'Notification' in window ? Notification.permission : 'unsupported';
  document.getElementById('display-value').textContent = displaySummary(settings);
  document.getElementById('notifications-value').textContent = notificationsSummary(settings, permission);
}

showValues();
// 하위 화면에서 뒤로 돌아오면 브라우저가 이전 화면을 그대로 되살리므로(bfcache) 값을 다시 읽습니다.
window.addEventListener('pageshow', showValues);

// 계정 줄: 로그인했으면 이름과 이메일, 로그인이 꺼져 있으면 '설정 전'
loadMe().then(me => {
  if (me.account) {
    document.getElementById('account-title').textContent = me.account.name;
    document.getElementById('account-sub').textContent = me.account.email;
    document.getElementById('account-value').textContent = '계정 정보';
  } else if (me.enabled === false) {
    document.getElementById('account-value').textContent = '로그인 설정 전';
  }
});
