// 환영 화면: 구글 이름을 채워 두고, 확인(또는 수정)하면 저장한 뒤 원래 가려던 화면으로 갑니다.
import '/shell.js';
import {postJson} from '/api.js';

const $ = id => document.getElementById(id);
const next = new URLSearchParams(location.search).get('next') || '/';

fetch('/api/auth/me').then(r => r.json()).then(me => {
  if (me.account && !$('welcome-name').value) $('welcome-name').value = me.account.name;
}).catch(() => {});

$('welcome-form').addEventListener('submit', async event => {
  event.preventDefault();
  try {
    const result = await postJson('/api/auth/welcome', {name: $('welcome-name').value, next});
    location.replace(result.next);
  } catch (error) {
    $('welcome-error').textContent = error.message;
    $('welcome-error').hidden = false;
  }
});
