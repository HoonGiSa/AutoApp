// 설정 › 알림: 이 기기에서 하루 알림 받기 (백그라운드 알림, /push.js).
// 켜면 알림 권한을 묻고 이 기기를 서버에 등록합니다. 앱을 닫아 두어도 훈비스 답이 끝나면 알림이 와요.
// 설정의 notifications 값은 첫 화면 요약(켜짐·꺼짐)에 쓰려고 같이 저장합니다.
import {saveSettings} from '/settings.js';
import {toast} from '/shell.js';
import {disablePush, enablePush, pushState, sendTestPush} from '/push.js';

const $ = id => document.getElementById(id);
const STATE_TEXT = {
  unsupported: '이 브라우저는 백그라운드 알림을 지원하지 않아요',
  'home-screen': '홈 화면에 추가한 하루 앱에서 켤 수 있어요',
  denied: '기기 설정에서 알림이 차단돼 있어요',
  on: '이 기기로 알림을 받고 있어요',
  off: '앱을 닫아 두어도 이 기기로 알려 드려요',
};

async function showState() {
  const state = await pushState();
  $('notifications').checked = state === 'on';
  $('notifications').disabled = state === 'unsupported';
  $('notify-test').hidden = state !== 'on';
  $('notify-state').textContent = STATE_TEXT[state];
  saveSettings({notifications: state === 'on'});
}

$('notifications').onchange = async () => {
  const on = $('notifications').checked;
  $('notifications').disabled = true;
  try {
    if (on) {
      await enablePush();
      toast('알림을 켰어요.');
    } else {
      await disablePush();
    }
  } catch (error) {
    toast(error.message);
  }
  $('notifications').disabled = false;
  showState();
};

$('notify-test').onclick = async () => {
  $('notify-test').disabled = true;
  try {
    await sendTestPush();
    toast('시험 알림을 보냈어요. 잠시 뒤 도착해요.');
  } catch (error) {
    toast(error.message);
  }
  $('notify-test').disabled = false;
};

showState();
