// 기능 선택 화면: 서버에 등록된 기능 모듈을 카드로 보여줍니다.
// 모듈을 추가·삭제하면 이 화면은 고치지 않아도 자동으로 반영됩니다.
import {loadModules, moduleIcon, hueFor} from '/shell.js';

const status = document.getElementById('status');
const list = document.getElementById('modules');

try {
  const modules = await loadModules();
  list.replaceChildren(...modules.map(module => {
    const card = document.createElement('a');
    card.className = 'card module-card ' + hueFor(module);
    card.href = module.page;
    const icon = document.createElement('span');
    icon.className = 'module-icon';
    icon.innerHTML = moduleIcon(module); // 모듈 정의의 아이콘 (우리 서버가 준 SVG)
    const title = document.createElement('strong');
    title.textContent = module.name;
    const description = document.createElement('p');
    description.textContent = module.description;
    card.append(icon, title, description);
    return card;
  }));
  status.hidden = true;
} catch {
  status.textContent = '서버에 연결하지 못했습니다. 잠시 후 다시 시도하세요.';
}
