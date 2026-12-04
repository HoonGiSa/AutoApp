// 설정 › 알림: 이 기기에서 하루 알림 받기.
// 브라우저 권한과 사용자의 켜기/끄기를 함께 봅니다. 권한이 없으면 켜도 알림이 오지 않습니다.
import {readSettings, saveSettings} from '/settings.js';
import {toast} from '/shell.js';

const $ = id => document.getElementById(id);
const supported = 'Notification' in window;

function showNotificationState() {
  const {notifications} = readSettings();
  const permission = supported ? Notification.permission : 'unsupported';
  $('notifications').checked = notifications && permission === 'granted';
  $('notify-test').hidden = !$('notifications').checked;
  $('notify-state').textContent = permission === 'unsupported'
    ? '이 브라우저는 알림을 지원하지 않아요'
    : permission === 'denied'
      ? '브라우저 설정에서 알림이 차단돼 있어요'
      : $('notifications').checked ? '알림을 받고 있어요' : '이 기기에서 하루 알림을 받아요';
}

$('notifications').onchange = async () => {
  if (!$('notifications').checked) {
    saveSettings({notifications: false});
    return showNotificationState();
  }
  if (!supported) {
    toast('이 브라우저는 알림을 지원하지 않아요.');
    return showNotificationState();
  }
  const permission = await Notification.requestPermission();
  saveSettings({notifications: permission === 'granted'});
  if (permission !== 'granted') toast('알림이 허용되지 않았어요.');
  showNotificationState();
};

$('notify-test').onclick = () => {
  try {
    new Notification('하루', {body: '알림이 잘 도착했어요.'});
  } catch {
    toast('이 환경에서는 테스트 알림을 보낼 수 없어요.');
  }
};

showNotificationState();
