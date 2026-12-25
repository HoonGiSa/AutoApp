import {canUse, HUNBIS} from '../auth/access.mjs';
import {createSettingsStore} from '../settings-store.mjs';

// 둘러보기: 하루가 해 줄 수 있는 일을 업무 단위로 정리해 둔 목록 (사용자 결정 2026-12-15, 피클처럼 쉽게 보이게).
// 한 곳(SERVICES)에 적어 두고 세 군데서 씀:
//   - 하루 탭의 '둘러보기' 화면(/api/hunbis/explore): 업무 카드 + 이 계정이 바로 쓸 수 있는지·남은 준비
//   - 하루 도구 hunbis_services: 사용자가 무엇을 할 수 있는지 묻거나 둘러보기에서 업무를 골랐을 때, 하루가 이 계정의 준비 상태를 보고 도움
//   - 미리 챙기기: 그런 말이 오면 서버가 먼저 붙여 보냄
// 준비됐는지는 코드가 확인(권한·메일 연결·알림 켠 기기·저장한 길·저장한 지역). 어떻게 이끌지는 하루가 판단 — setup에는 사실만 적음.
// 새 업무는 여기에 한 항목을 더하면 화면·도구에 함께 나옴.

const TRIPS_KEY = 'commute-pilot-trips-v2';
const PLACES_KEY = 'haru-weather-places-v1';
const LOCATION_KEY = 'haru-location-v1';

// 확인할 것들: ok(ctx) → 됐는지, label = 화면에 보이는 이름, how = 어떻게 준비하는지(사실), link = 화면에서 바로 갈 곳
const CHECKS = {
  push: {label: '휴대폰 알림 켜기', how: '설정 › 알림에서 이 기기의 알림을 켜요. 아이폰은 홈 화면에 추가한 하루 앱에서만 켤 수 있어요.', link: '/settings/notifications/', ok: ctx => ctx.pushDevices > 0},
  mail: {label: '메일 연결', how: '하루에게 "네이버 메일 연결해 줘"(지메일도 같음)라고 하면 하루가 대신 연결해요 — 사용자는 로그인·본인 확인만 직접 해요. 설정 › 메일에서 앱 비밀번호로 직접 연결할 수도 있어요.', link: '/settings/mail/', ok: ctx => ctx.mailBoxes > 0},
  trips: {label: '자주 가는 길 저장', how: '대중교통 화면에서 출발·도착을 찾아 길을 저장해요. 저장한 길은 "회사 가는 길 어때?"처럼 이름으로 물을 수 있어요.', link: '/transit/', ok: ctx => ctx.trips > 0},
  guide: {label: '출발·환승 알림(위치 앱)', how: '설정 › 위치에서 위치 토큰을 만들고 폰의 OwnTracks 앱에 설정 링크를 넣은 뒤 길 안내를 켜요. 집·회사를 나설 때와 환승역에 닿을 때 도착 정보 알림이 와요.', link: '/settings/location/', ok: ctx => ctx.guide},
  places: {label: '날씨 지역 저장', how: '날씨 화면에서 자주 보는 지역을 저장해요. 저장한 첫 지역이 "날씨 어때?"의 기본 지역이에요.', link: '/weather/', ok: ctx => ctx.places > 0},
};

// feature: 필요한 기능 권한(모듈 id, 없으면 하루 권한만). needs: 꼭 필요한 준비, nice: 있으면 좋은 준비.
// setup: 하루에게 주는 사실(무엇이 가능하고 준비가 어떻게 되는지). 순서·말투는 하루가 판단.
export const SERVICES = [
  {
    id: 'notice', name: '알림 설정', hue: 'peach', feature: 'schedule', needs: ['push'], nice: [],
    line: '정한 때에 휴대폰으로 알려 드려요.',
    about: '한 번만 울리는 알림과 매일·매주·매달 되풀이하는 알림을 말로 걸 수 있어요. 예약 화면에서 직접 만들고 고칠 수도 있어요.',
    examples: ['20분 뒤에 빨래 꺼내라고 알려 줘', '매주 월요일 아침 8시에 분리수거 알려 줘', '걸어 둔 알림 보여 줘'],
    setup: '알림은 schedule_add로 바로 걸 수 있어요(계정당 30개). 휴대폰 알림을 켠 기기가 없으면 때가 돼도 폰이 울리지 않아요.',
  },
  {
    id: 'briefing', name: '브리핑', hue: 'butter', feature: 'schedule', needs: [], nice: ['push'],
    line: '정한 시각에 알고 싶은 것들을 한 번에 정리해 드려요.',
    about: '날씨·오늘 일정·출근길·뉴스처럼 알고 싶은 것을 시간대에 담아 두면, 그 시각에 하루가 찾아 정리한 글을 대화에 올리고 알려 드려요.',
    examples: ['매일 아침 7시에 날씨랑 오늘 일정 브리핑해 줘', '평일 저녁 6시에 퇴근길 교통 알려 줘', '아침 브리핑에 환율도 넣어 줘'],
    setup: '브리핑은 schedule_briefing_add로 걸어요(시간대 5개, 시간대마다 5가지). 알림을 켠 기기가 없어도 결과 글은 대화에 올라와요.',
  },
  {
    id: 'watch', name: '모니터링', hue: 'sky', feature: 'schedule', needs: [], nice: ['push'],
    line: '지켜보다가 알릴 일이 생겼을 때만 알려 드려요.',
    about: '웹사이트(상품 재입고·가격·예매·공지)나 내 자료(일정·메일·날씨)를 정한 간격으로 확인해요. 알릴 일이 없으면 조용하고, 생기면 대화와 휴대폰으로 알려요. 확인만 하고 구매·예매는 하지 않아요.',
    examples: ['이 상품 다시 들어오면 알려 줘', '중요한 메일 오면 알려 줘', '오늘 일정 중에 준비할 게 있으면 아침에 챙겨 줘'],
    setup: '모니터링은 schedule_watch_add로 걸어요(계정당 5개, 간격 1시간~하루). 메일을 보는 모니터링은 메일이 연결돼 있어야 하고, 로그인이 필요한 사이트는 확인하다 필요해질 때 대화창에서 로그인해요.',
  },
  {
    id: 'mail', name: '메일 정리 및 요약', hue: 'mint', feature: null, needs: ['mail'], nice: [],
    line: '지메일·네이버 메일을 찾고, 요약하고, 정리해 드려요.',
    about: '메일을 찾아 읽고 요약하거나, 광고·알림 메일을 골라 휴지통으로 옮겨요(옮기기 전에 꼭 승인받아요). 답장 초안을 쓰고 확인받은 뒤 보낼 수도 있어요.',
    examples: ['네이버 메일 연결해 줘', '오늘 온 메일 요약해 줘', '광고 메일 정리해 줘'],
    setup: '메일이 연결돼 있지 않으면 먼저 연결이 필요해요. 사용자가 맡기면 하루가 대신 연결할 수 있어요(hunbis_work_start — 사용자는 로그인·본인 확인만, 2단계 인증이 켜져 있어야 함). 연결된 뒤에는 hunbis_mail_ 도구로 찾기·읽기·정리(승인 뒤 휴지통으로)·보내기(초안 승인 뒤)를 바로 해요. 메일은 4개까지 연결돼요.',
  },
  {
    id: 'docs', name: '문서 작성 및 수정', hue: 'lavender', feature: null, needs: [], nice: [],
    line: '워드·엑셀·파워포인트·PDF를 만들고 고쳐 드려요.',
    about: '내용을 말하거나 자료를 보내면 문서 파일로 만들어 대화에 올려요. 받은 워드·엑셀·파워포인트·한글·PDF 파일을 읽고 고쳐 새 파일로 드릴 수도 있어요.',
    examples: ['이 내용으로 발표 자료 만들어 줘', '가계부 엑셀 양식 만들어 줘', '첨부한 문서 맞춤법 고쳐서 다시 줘'],
    setup: '준비할 것이 없어요. hunbis_work_start로 뒤에서 만들고 결과 글에 파일이 첨부돼요(몇 분 걸릴 수 있음).',
  },
  {
    id: 'mini', name: '미니앱 만들기', hue: 'mint', feature: null, needs: [], nice: [],
    line: '말하면 나한테 맞는 작은 앱을 만들어 드려요.',
    about: '준비물 체크, 가계부, 기록장, 계산기, 퀴즈 게임처럼 휴대폰에서 눌러 쓰는 작은 앱을 만들어요. 적은 내용은 저장되고, 하루에게 말로 넣거나 물어볼 수도 있어요. 날씨·내 일정·출근길 도착을 보여 주거나, 버튼을 누르면 AI가 답을 채우는 앱도 돼요. 고치고 싶으면 말하면 되고, 마음에 안 들면 이전으로 되돌려요.',
    examples: ['아이 준비물 체크하는 앱 만들어 줘', '우리 집 가계부 앱 만들어 줘', '구구단 퀴즈 게임 만들어 줘', '냉장고 재료로 메뉴 추천해 주는 앱 만들어 줘'],
    setup: '준비할 것이 없어요. hunbis_app_make로 뒤에서 만들고(1~5분) 결과 글에 앱을 여는 단추가 붙어요. 계정당 20개. 만든 앱은 하루 탭 왼쪽 패널에 앱마다 한 줄씩 있어요.',
  },
  {
    id: 'shop', name: '물건 구매', hue: 'rose', feature: null, needs: [], nice: [],
    line: '상품을 찾아 비교하고 장바구니에 담아 드려요.',
    about: '원하는 조건으로 상품을 찾아 비교하고, 고른 것을 장바구니에 담아요. 결제는 내용을 정리해 승인받은 뒤 비밀번호 입력 화면 앞까지만 진행해요 — 결제 비밀번호는 직접 넣어요.',
    examples: ['가습기 세 개 비교해서 추천해 줘', '네이버에서 손선풍기 찾아서 장바구니에 담아 줘'],
    setup: '준비할 것이 없어요. 쇼핑몰 로그인이 필요하면 일하다가 대화창에서 [로그인 화면 열기]로 사용자가 직접 로그인해요(아이디·비밀번호는 하루에게 오지 않음). 결제·주문은 승인 뒤, 비밀번호 화면 직전까지.',
  },
  {
    id: 'calendar', name: '일정 관리', hue: 'sky', feature: 'calendar', needs: [], nice: ['push'],
    line: '일정을 말로 넣고, 찾고, 고쳐 드려요.',
    about: '일정을 만들고 고치고 찾아요. 반복 일정·음력 기념일·가족과 공유하는 캘린더도 돼요. 일정 알림은 원할 때만 붙여요.',
    examples: ['다음 주 금요일 저녁 7시 저녁 약속 넣어 줘', '이번 주 일정 알려 줘', '엄마 생신 음력으로 매년 넣어 줘'],
    setup: '준비할 것이 없어요. 캘린더 도구로 바로 해요. 일정 알림을 받으려면 휴대폰 알림을 켠 기기가 있어야 해요.',
  },
  {
    id: 'transit', name: '대중교통 길 안내', hue: 'mint', feature: 'transit', needs: [], nice: ['trips', 'guide', 'push'],
    line: '가는 길과 지금 도착 정보를 알려 드려요.',
    about: '출발지·도착지로 경로를 찾고 버스·지하철 실시간 도착 정보를 알려요. 자주 가는 길을 저장해 두면 이름으로 물을 수 있고, 위치 앱을 연결하면 집·회사를 나설 때와 환승역에서 알림이 와요.',
    examples: ['회사 가는 길 지금 어때?', '강남역에서 서울역 가는 길 알려 줘'],
    setup: '경로·도착 정보는 대중교통 도구로 바로 돼요. 저장한 길이 있으면 이름으로 물을 수 있어요(대중교통 화면에서 저장). 출발·환승 알림은 설정 › 위치에서 폰의 OwnTracks 앱을 연결하고 길 안내를 켜야 와요.',
  },
  {
    id: 'weather', name: '날씨 안내', hue: 'butter', feature: 'weather', needs: [], nice: ['places'],
    line: '오늘·내일 날씨와 우산이 필요한지 알려 드려요.',
    about: '지금 날씨와 시간대별·날짜별 예보, 어제와 비교를 알려요. 자주 보는 지역을 저장해 두면 지역을 말하지 않아도 돼요.',
    examples: ['내일 우산 필요해?', '주말 부산 날씨 어때?'],
    setup: '날씨 도구로 바로 돼요. 저장한 지역이 없으면 지역을 말해 줘야 해요(날씨 화면에서 저장).',
  },
];

const HELP_WORDS = /둘러보기|할 수 있는 ?(일|게|거|것)|(뭘|무엇을|뭐|무슨 일을|어떤 일을) ?(할|도와|해 ?줄) ?수|(기능|서비스).{0,8}(알려|소개|뭐가|무엇)|뭐 ?부터 ?(해|시작)/;

// featureNames: {모듈 id: 이름}. mailBoxes(account) → 연결한 메일 수, pushDevices(userId) → 알림 켠 기기 수
export function createExplore({db, featureNames = {}, mailBoxes = () => 0, pushDevices = () => 0}) {
  const settings = createSettingsStore(db);
  const read = (values, key) => { try { return JSON.parse(values[key] || 'null'); } catch { return null; } };

  function context(account) {
    const values = settings.list(account.id);
    const trips = read(values, TRIPS_KEY);
    const places = read(values, PLACES_KEY);
    return {
      mailBoxes: mailBoxes(account), pushDevices: pushDevices(account.id),
      trips: Array.isArray(trips) ? trips.length : Array.isArray(trips?.trips) ? trips.trips.length : 0,
      places: Array.isArray(places) ? places.length : Array.isArray(places?.places) ? places.places.length : 0,
      guide: read(values, LOCATION_KEY)?.guide === true,
    };
  }

  // 이 계정에서 본 업무 목록: allowed(기능 권한), ready(꼭 필요한 준비가 끝남), checks(준비 항목들)
  function list(account) {
    const ctx = context(account);
    return SERVICES.map(service => {
      const allowed = !service.feature || canUse(account, service.feature);
      const checks = [...service.needs.map(id => [id, true]), ...service.nice.map(id => [id, false])]
        .map(([id, required]) => ({id, label: CHECKS[id].label, required, ok: Boolean(CHECKS[id].ok(ctx)), how: CHECKS[id].how, link: CHECKS[id].link}));
      return {
        id: service.id, name: service.name, hue: service.hue, line: service.line, about: service.about, examples: service.examples,
        allowed, ...(allowed ? {} : {blocked: `${featureNames[service.feature] || service.feature} 기능을 쓸 수 있게 관리자에게 요청해야 해요.`}),
        ready: allowed && checks.every(check => !check.required || check.ok), checks,
      };
    });
  }

  // 하루에게 주는 모양: 짧게, 준비가 남은 것만 방법을 붙임
  function forHaru(account, id) {
    const all = list(account);
    const pick = id ? all.filter(service => service.id === id || service.name === id) : all;
    return {
      services: pick.map(service => ({
        id: service.id, name: service.name, what: id ? `${service.line} ${service.about}` : service.line,
        state: !service.allowed ? '권한 없음' : service.ready ? '바로 쓸 수 있음' : '준비 필요',
        ...(service.blocked ? {blocked: service.blocked} : {}),
        ...(service.checks.some(check => !check.ok) ? {todo: service.checks.filter(check => !check.ok).map(check => ({what: check.label, need: check.required ? '꼭 필요' : '있으면 좋음', how: check.how}))} : {}),
        ...(id ? {examples: service.examples, facts: SERVICES.find(one => one.id === service.id).setup} : {}),
      })),
      note: '사용자에게는 하루 탭의 대화 목록에서 "둘러보기"를 누르면 이 목록이 화면으로 보여요. 준비가 남은 업무는 사용자가 원하면 todo의 방법대로 대화 안에서 이어서 도울 수 있어요(권한 없음은 관리자만 켤 수 있음).',
    };
  }

  const tools = [{
    name: 'services',
    readOnly: true,
    description: '하루가 사용자에게 해 줄 수 있는 업무 목록(알림·브리핑·모니터링·메일·문서·미니앱·구매·일정·대중교통·날씨)과, 이 사용자가 각 업무를 바로 쓸 수 있는지·준비에 무엇이 남았는지·어떻게 준비하는지를 돌려줍니다. id를 주면 그 업무의 자세한 내용과 예시. 사용자가 무엇을 할 수 있는지 묻거나, 둘러보기에서 업무를 골랐거나, 어떤 업무를 처음 쓰려 할 때 볼 수 있습니다.',
    input: {type: 'object', properties: {id: {type: 'string', description: `업무 id (${SERVICES.map(service => service.id).join('·')}), 비우면 전체`}}, additionalProperties: false},
    run: ({args, account}) => forHaru(account, args?.id),
    // 무엇을 할 수 있는지 묻는 말·둘러보기에서 고른 말에 먼저 붙임 (업무 이름이 들어 있으면 그 업무만 자세히)
    prefetch: ({text}) => {
      const words = String(text || '');
      if (!HELP_WORDS.test(words)) return null;
      const named = SERVICES.find(service => words.includes(service.name));
      return named ? {id: named.id} : {};
    },
  }];

  const routes = [
    {method: 'GET', path: '/api/hunbis/explore', access: `feature:${HUNBIS}`, core: true, handle: ({account}) => ({services: account ? list(account) : []})},
  ];

  return {list, forHaru, routes, toolModule: {id: HUNBIS, tools}};
}

// 둘러보기에서 '시작하기'를 누르면 화면이 대신 보내는 말 (화면 public/hunbis/explore.js와 같은 글 — 테스트가 검사)
export const startText = name => `둘러보기에서 '${name}'을(를) 골랐어요. 시작할 수 있게 도와주세요.`;
