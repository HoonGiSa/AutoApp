// 설정 첫 화면: 항목마다 지금 값을 보여줍니다. 실제 조정은 하위 화면(/settings/<항목>/)에서 합니다.
import {readSettings} from '/settings.js';
import '/shell.js';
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
