// 메인 화면: 서버에 등록된 기능 모듈 목록을 카드로 보여줍니다.
// 모듈을 추가·삭제하면 이 화면은 고치지 않아도 자동으로 반영됩니다.

const status = document.getElementById('status');
const list = document.getElementById('modules');

async function loadModules() {
  try {
    const response = await fetch('/api/modules');
    const data = await response.json();
    if (!response.ok) throw new Error(data.error);

    list.replaceChildren(...data.modules.map(module => {
      const card = document.createElement('a');
      card.className = 'module-card';
      card.href = module.page;
      const title = document.createElement('strong');
      title.textContent = module.name;
      const description = document.createElement('p');
      description.textContent = module.description;
      card.append(title, description);
      return card;
    }));
    status.hidden = true;
  } catch {
    status.textContent = '서버에 연결하지 못했습니다. 잠시 후 다시 시도하세요.';
  }
}

loadModules();
