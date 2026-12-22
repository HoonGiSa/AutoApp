// 관리자 › 미니앱 시제품: 가둔 틀에서 미니앱이 앱처럼 쓰이는지 시험
import {toast} from '/shell.js';
import {openMini} from '/admin/mini/host.js';

const stage = document.getElementById('mini-stage');
const choices = document.querySelectorAll('input[name=mini]');
let open = null;

function show(app) {
  open?.close();
  open = openMini(stage, app, {onLeave: () => { toast('바깥으로 나가려는 것을 막았어요.'); show(app); }});
}
for (const choice of choices) choice.addEventListener('change', () => show(choice.value));
show(document.querySelector('input[name=mini]:checked').value);
