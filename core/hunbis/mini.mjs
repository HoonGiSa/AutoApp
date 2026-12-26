import {randomBytes} from 'node:crypto';
import {HUNBIS} from '../auth/access.mjs';
import {ApiError} from '../errors.mjs';
import {createMiniStore} from '../mini-store.mjs';
import {addressAt, searchPlaces} from '../places.mjs';
import {fetchJson} from '../upstream.mjs';
import {askHunbis, GatewayError, gatewaySettings} from './gateway.mjs';
import {AI_ALL_MAX, AI_APP_MAX, AI_BODY_MAX, createMiniAi, usesAi} from './mini-ai.mjs';
import {checkCode, editPrompt, fixPrompt, lookPrompt, lookupPrompt, makePrompt, NOTES_MAX, parseBuild} from './mini-build.mjs';
import {applyChanges, forReading, merge, readySums, summarize} from './mini-data.mjs';
import {createMiniFonts, FONT_PATH} from './mini-fonts.mjs';
import {frameHeaders, framePage} from './mini-frame.mjs';
import {createPlaceFinder, mapOrigin, mapPage} from './mini-map.mjs';
import {createMiniNotices} from './mini-notify.mjs';
import {createSharing} from './mini-share.mjs';
import {createMiniSources} from './mini-sources.mjs';
import {miniIdFor} from './names.mjs';
import {contextText, WORK_SAY} from './work.mjs';

// 미니앱: 하루에게 말로 부탁하면 만들어지는 작은 앱 (설계 docs/미니앱-설계.md). 화면은 public/hunbis/mini/, 목록은 하루 탭의 왼쪽 패널.
// 만들기: 하루 도구 hunbis_app_make → 뒤 작업(작업 카드·중지·알림은 work.mjs와 같음) → 필요하면 일꾼이 웹에서 자료를 찾아 정리(찾는 일) →
//   만드는 비서(haru-mini-<표시>, 도구가 하나도 없음)가 코드를 씀(만드는 일) → 코드 검사(mini-build.mjs) → 미니서버에서 실제로 열어 봄(mini-try.mjs) → 문제가 있으면 고치게 함.
// 돌리기: 하루가 쓴 스크립트라 하루 화면과 같은 권한으로 돌면 로그인으로 모든 API를 부를 수 있음 → 가둔 틀에서만. 가두는 방법 두 겹, 어느 하나만 남아도 막히게:
//   ① 화면 쪽 iframe sandbox="allow-scripts allow-forms" ② 이 응답의 보안 정책(FRAME_POLICY, sandbox 포함 — 주소를 직접 열어도 같음)
//   → 출처가 없는(opaque) 문서라 하루의 쿠키·저장소·화면·API에 못 닿고, 인터넷 요청도 막힘. 틀이 바깥 주소로 이동하는 것은 부모 화면의 정책(core/app.mjs PAGE_POLICY)이 막음.
//   남은 틈(2026-12-22 측정): 내용은 안 나가지만 주소 이동·미리 연결·양식·틀 안의 틀은 접속하려는 서버 이름이 새어 나감 → 만드는 비서에게 웹을 안 보여 주고, 코드 검사가 그런 코드를 받지 않음.
// 하루와는 창구(window.haru — mini-frame.mjs, 화면 쪽 public/hunbis/mini/host.js, postMessage)로만. 저장·권한은 앱 코드가 아니라 여기 한 곳에서 검사.
// 유튜브 같은 바깥 화면은 하루 화면이 대신 얹음(haru.video — 그 화면만 frame-src 허락, app.mjs PAGE_EXTRA). 새 사이트를 허락할 때는 '받는 쪽이 정해진 회사뿐인지'를 볼 것.

export const APPS_MAX = 20;
export const DATA_MAX = 400 * 1024;
export const REQUEST_MAX = 4000;
const FIXES = 2;                          // 문제가 있을 때 다시 고치게 하는 횟수
const BUILD_TIMEOUT_MS = 10 * 60 * 1000;
const LOOKUP_TIMEOUT_MS = 6 * 60 * 1000;
const SESSION_PREFIX = 'haru-mini-';
const SAMPLE_MAX = 6000;
const READ_MAX = 9000;
export const openMark = id => `[미니앱 열기: ${id}]`; // 화면이 여는 단추로 바꿈 (public/hunbis/markdown.js)

const cut = (text, max) => (text.length > max ? `${text.slice(0, max)}…(뒤는 줄임)` : text);

// accounts {get(id), list()}: 쓰는 중인 계정 찾기(같이 쓰기) · notify(userId, 알림) · devices(userId): 알림을 켠 기기 수 · paused(userId): 예약을 전부 멈췄는지 · modules·userData: 앱이 보는 하루 자료(날씨·일정·길)
export function createMini({db, env = process.env, accounts = {get: () => null, list: () => []}, notify = null, devices, paused, modules, userData, search = options => searchPlaces({...options, env, fetchJson}), addressOf = spot => addressAt({...spot, env, fetchJson}), work, messenger, tester = null, fonts = createMiniFonts(), fetchImpl = fetch, forgetSession = () => {}, now = Date.now, log = console.log}) {
  const store = createMiniStore(db);
  const settings = gatewaySettings(env);
  const busy = new Set(); // 지금 고치는 중인 앱 id

  const sharing = createSharing({store, accounts, notify, appsMax: APPS_MAX, busy, now, log});
  const notices = createMiniNotices({store, accounts, notify, people: sharing.idsOf, nameOf: sharing.nameOf, devices, paused, now, log});

  const ai = createMiniAi({store, settings, fetchImpl, forgetSession, now, log});
  const findPlaces = createPlaceFinder({search, now});
  const sources = createMiniSources({store, modules, userData, now});

  // 내가 만든 앱이거나 함께 쓰는 앱
  const ours = (account, id) => {
    const app = account && store.get(id, account.id);
    if (!app) throw new ApiError(404, '그 미니앱을 찾지 못했어요. 지웠거나 이제 같이 쓰지 않는 앱이에요.');
    return app;
  };
  // 만든 사람만 할 수 있는 일 (고치기·되돌리기·지우기)
  const mine = (account, id) => { const app = ours(account, id); sharing.ownerOnly(account, app); return app; };
  // 하루가 부르는 이름이나 id로 찾기
  const named = (account, key) => {
    const wanted = String(key || '').trim();
    const list = store.list(account.id);
    const found = list.find(app => app.id === wanted) || list.find(app => app.name === wanted) || (list.filter(app => app.name.includes(wanted) || wanted.includes(app.name)).length === 1 && wanted ? list.find(app => app.name.includes(wanted) || wanted.includes(app.name)) : null);
    if (!found) throw new ApiError(404, list.length ? `그 이름의 미니앱이 없어요. 있는 앱: ${list.map(app => app.name).join(', ')}` : '아직 만든 미니앱이 없어요.');
    return store.get(found.id, account.id);
  };
  const publicMeta = (app, account) => ({own: app.userId === account.id, ...(app.userId === account.id ? {} : {owner: sharing.nameOf(app.userId)}), shared: sharing.peopleOf(app).length - 1, id: app.id, name: app.name, about: app.about, emoji: app.emoji, hue: app.hue, rev: app.rev, createdAt: app.createdAt, updatedAt: app.updatedAt});
  const checkSize = value => {
    if (value === undefined) throw new ApiError(400, '저장할 내용이 없어요.');
    if (Buffer.byteLength(JSON.stringify(value)) > DATA_MAX) throw new ApiError(413, `이 앱에 저장할 수 있는 양(${DATA_MAX / 1024}KB)을 넘었어요. 사진이나 오래된 내용을 지워 주세요.`);
  };

  // 만드는 비서에게 시켜 완성된 앱을 받음: 코드 검사 → 실제로 열어 보기 → 문제가 있으면 같은 세션에서 고치게 함
  async function build(account, first, {signal, step, data = null, pictures = []}) {
    const agentId = miniIdFor(account.id);
    const session = `${SESSION_PREFIX}${randomBytes(6).toString('hex')}`;
    let shown = pictures; // 사진은 처음 한 번만
    const ask = (text, extra = []) => { const content = [{type: 'input_text', text}, ...shown, ...extra]; shown = []; return askHunbis({settings, agentId, session, timeoutMs: BUILD_TIMEOUT_MS, fetchImpl, signal, content}); };
    // 자기가 만든 화면을 보고 한 번 다듬게 함. 다듬은 것이 검사를 못 넘으면 다듬기 전 것을 씀
    async function polish(made, shots) {
      if (!shots.length) return made;
      step('모양을 다듬는 중');
      try {
        const better = parseBuild(await ask(lookPrompt(shots), shots.map(shot => ({type: 'input_image', source: {type: 'base64', media_type: 'image/jpeg', data: shot.data}}))));
        if (better.problem || checkCode(better.html).length) return made; // '그대로'라는 답도 여기로
        step('열어서 확인하는 중');
        return (await tester.check(better.html, {hue: better.hue, data, head: await fonts.inline(better.html)}) || []).length ? made : {...better, note: made.note || better.note};
      } catch (error) {
        if (signal.aborted) throw error;
        return made;
      }
    }
    try {
      let prompt = first;
      let problems = [];
      for (let round = 0; round <= FIXES; round += 1) {
        step(round ? '고치는 중' : '만드는 중');
        const made = parseBuild(await ask(prompt));
        problems = made.problem ? [made.problem] : checkCode(made.html);
        if (!problems.length) {
          step('열어서 확인하는 중');
          problems = (await tester?.check(made.html, {hue: made.hue, data, head: await fonts.inline(made.html)})) || [];
        }
        if (!problems.length) return await polish(made, problems.shots || []);
        log(`미니앱: 확인에서 문제 ${problems.length}가지 (${round + 1}번째)`); // 내용은 안 남김
        prompt = fixPrompt(problems);
      }
      throw new ApiError(502, `앱을 만들었지만 열어 보니 제대로 움직이지 않아서 드리지 않았어요(${problems[0]}). 조금 더 단순하게 다시 말씀해 주시면 다시 만들어 볼게요.`);
    } finally {
      forgetSession(agentId, session);
    }
  }

  // 찾는 일: 일꾼이 웹에서 찾아 정리한 글 (못 찾으면 만들기를 멈추지 않고 그 사실을 자료에 적음)
  async function lookUp(account, what, {signal, step}) {
    if (!what) return '';
    step('자료를 찾는 중');
    const found = await work.check(account, lookupPrompt(what), {timeoutMs: LOOKUP_TIMEOUT_MS, signal, label: '미니앱 자료'});
    if (signal.aborted) throw new GatewayError('멈췄어요.');
    return found.ok ? cut(found.text, NOTES_MAX) : `(자료를 찾지 못했어요: ${found.text} — 앱에 지어낸 자료를 넣지 말고, 사용자가 직접 넣을 수 있게 만드세요.)`;
  }

  const textOf = (value, name, max) => {
    const text = typeof value === 'string' ? value.trim() : '';
    if (text.length > max) throw new ApiError(400, `${name}은(는) ${max}자까지예요.`);
    return text;
  };
  const talkNow = talk => { if (talk?.back) throw new ApiError(409, '미니앱을 만들거나 고치는 일은 사용자가 대화에서 부탁했을 때만 할 수 있어요.'); };
  const picturesOf = async (account, talk) => ((talk?.conversationId && await messenger.attachedContent?.(account.id, talk.conversationId).catch(() => [])) || []).filter(part => part.type === 'input_image').slice(0, 4);
  const contextOf = (account, talk) => (talk?.conversationId ? cut(contextText(messenger.store.listMessages(account.id, talk.conversationId, {limit: 8}).messages), 6000) : '');

  function make(account, {request: given, lookup: wanted}, talk) {
    talkNow(talk);
    const request = textOf(given, '설명', REQUEST_MAX);
    if (!request) throw new ApiError(400, '무슨 앱을 만들지 request에 적어 주세요.');
    const lookup = textOf(wanted, '찾을 것', 1000);
    if (store.count(account.id) >= APPS_MAX) throw new ApiError(409, `미니앱은 ${APPS_MAX}개까지예요. 안 쓰는 앱을 지운 뒤 다시 말씀해 달라고 전해 주세요.`);
    const context = contextOf(account, talk);
    const sent = picturesOf(account, talk); // 부탁한 글의 사진 (작업이 도는 동안 다른 글이 와도 이때 것)
    return work.start(account, `미니앱 만들기: ${request}`, {talk, kind: '미니앱', custom: async ({signal, step}) => {
      const pictures = await sent;
      const notes = await lookUp(account, lookup, {signal, step});
      const made = await build(account, makePrompt({request, notes, context, fonts: fonts.list()}), {signal, step, pictures});
      if (signal.aborted) throw new GatewayError('멈췄어요.');
      if (store.count(account.id) >= APPS_MAX) throw new ApiError(409, `미니앱은 ${APPS_MAX}개까지예요. 안 쓰는 앱을 지운 뒤 다시 말씀해 주세요.`);
      const id = store.create({userId: account.id, ...made, now: now()});
      return {ok: true, text: `미니앱 '${made.name}'을(를) 만들었어요. ${made.about}\n(하루 서버가 이 글 아래에 앱을 여는 단추를 붙여 줘요. 무엇을 할 수 있는 앱인지 두세 문장으로만 전하고, 고치고 싶은 것이 있으면 말해 달라고 하세요.)`, append: openMark(id)};
    }});
  }

  function edit(account, {app: key, request: given, lookup: wanted}, talk) {
    talkNow(talk);
    const app = named(account, key);
    sharing.ownerOnly(account, app);
    const request = textOf(given, '설명', REQUEST_MAX);
    if (!request) throw new ApiError(400, '무엇을 고칠지 request에 적어 주세요.');
    const lookup = textOf(wanted, '찾을 것', 1000);
    if (busy.has(app.id)) throw new ApiError(409, '그 앱은 지금 고치는 중이에요. 끝난 뒤 다시 말씀해 달라고 전해 주세요.');
    const context = contextOf(account, talk);
    const sent = picturesOf(account, talk);
    const job = work.start(account, `미니앱 '${app.name}' 고치기: ${request}`, {talk, kind: '미니앱', custom: async ({signal, step}) => {
      try {
        const notes = await lookUp(account, lookup, {signal, step});
        const old = mine(account, app.id); // 차례를 기다리는 동안 바뀌었을 수 있음
        const made = await build(account, editPrompt({request, fonts: fonts.list(), app: old, notes, context, sample: cut(JSON.stringify(forReading(old.data)), SAMPLE_MAX)}), {signal, step, data: old.data, pictures: await sent});
        if (signal.aborted) throw new GatewayError('멈췄어요.');
        mine(account, app.id);
        store.edit(app.id, {...made, note: made.note || request.slice(0, 60), now: now()});
        dropAlarms(app.id, made.html);
        return {ok: true, text: `미니앱 '${made.name}'을(를) 고쳤어요: ${made.note || request}\n(적어 둔 내용은 그대로예요. 마음에 안 들면 되돌릴 수 있어요. 하루 서버가 이 글 아래에 앱을 여는 단추를 붙여 줘요. 두세 문장으로만 전하세요.)`, append: openMark(app.id)};
      } finally { busy.delete(app.id); }
    }});
    busy.add(app.id);
    return job;
  }

  // 화면에서 저장: 그사이 하루나 다른 화면이 바꾼 것과 합침
  function saveFromScreen(account, {id, base, value, rev}) {
    checkSize(value);
    const app = ours(account, id);
    const next = Number(rev) === app.rev ? value : merge(base ?? null, value, app.data);
    checkSize(next);
    if (JSON.stringify(next) === JSON.stringify(app.data)) return {rev: app.rev, value: next};
    const saved = store.saveData(app.id, next, {now: now()});
    notices.changed(account.id, app, next, saved);
    notices.refresh({...app, data: next});
    return {rev: saved, value: next};
  }

  // ── 하루 도구 (hunbis_app_…) ─────────────────────────
  const appKey = {type: 'string', description: '앱 이름이나 id'};
  const say = (account, talk, job) => { messenger.sayNow?.(account.id, WORK_SAY); return {started: Boolean(job), say: WORK_SAY}; };
  const tools = [
    {
      name: 'app_make',
      description: `사용자가 쓸 작은 앱(미니앱)을 새로 만듭니다: 기록·체크 목록·가계부·계산기·일정표·퀴즈·게임·모아 보기처럼 휴대폰에서 눌러 쓰는 화면. 만든 앱은 하루 안에서 열리고, 적은 내용은 계속 저장되며, 하루도 hunbis_app_read·hunbis_app_write로 그 내용을 읽고 고칠 수 있습니다. 뒤에서 1~5분쯤 걸려 만들어지고 끝나면 하루 서버가 이 대화로 알려 줍니다. 부른 뒤에는 say에 적힌 말로 답하세요. 할 수 있는 것(모두 이미 들어 있어 플러그인이나 설치가 필요 없음): 저장, 가족과 같이 쓰기(만든 뒤 hunbis_app_share로 초대 — 누가 했는지 구분하는 앱도 됨), 사진 고르기·찍기, 효과음(누를 때·끝났을 때 나는 소리 — 하루에 이미 들어 있는 신호음을 울리는 것이라 오디오를 생성하는 일이 아님), 그래프(막대·선·도넛·진행률·달력 색칠), 유튜브 영상 보여 주기, 복사·공유·파일로 저장, 링크 열기. 앱이 정해 둔 때에 휴대폰 알림 울리기(약 먹을 시간, 오늘 덜 마신 물처럼 조건이 있는 것도 됨 — 화면 없이 알림만 필요하면 schedule_add가 더 간단함), 함께 적는 앱이면 같이 쓰는 사람이 바꿀 때 저절로 알림, 하루 자료 보여 주기(오늘 날씨·예보·미세먼지, 앱을 연 사람의 캘린더 일정, 저장한 길의 실시간 도착 — 열 때마다 새로 받음, 보기만, 일정·길은 처음에 앱이 허락을 받음), 앱 안에서 AI 쓰기(버튼을 누르면 AI가 답을 채움 — 추천·요약·답장·퀴즈 만들기, 찍은 사진 읽기(영수증 → 가계부, 급식표 → 식단, 안내문 → 할 일). 한 사람이 앱마다 하루 ${AI_APP_MAX}번, 모두 합쳐 ${AI_ALL_MAX}번, 인터넷은 못 봄), 지도(카카오맵에 핀·길 표시, 핀 누르기, 장소 이름으로 찾기), 지금 내 위치(처음에 허락을 받음, 앱이 열려 있을 때만 — 지금 여기 저장, 가까운 곳부터 보기, 거리·주소). 부탁한 앱에 이런 자료가 있으면 더 쓸모 있겠으면 request에 함께 적으세요. 아직 안 되는 것: 그 밖의 실시간 인터넷 정보, 앱을 닫은 동안의 위치 기록, 앱에서 일정을 넣거나 고치기. 앱에 넣을 바깥 자료(가게 목록, 시험 범위, 규칙, 가격표 등)가 필요하면 lookup에 적으면 먼저 웹에서 찾아 넣습니다(${APPS_MAX}개까지 만들 수 있음).`,
      input: {type: 'object', properties: {
        request: {type: 'string', description: `만들 앱 설명: 사용자가 부탁한 기능은 하나도 빼지 않고 모두(되는지 확실하지 않은 것도 그대로 — 못 넣은 것이 있으면 결과 글에 나옴), 누가 무엇에 쓰는지, 꼭 있어야 할 것, 대화에서 나온 조건과 넣을 내용, 사용자가 말한 스타일·분위기·글씨체 느낌(말하지 않았으면 적지 않음 — 앱에 어울리게 정해짐). 사용자가 방금 보낸 사진(참고할 화면 등)도 함께 넘어갑니다. 이 대화의 최근 글도 함께 넘어가니 길게 옮겨 적지 않아도 됩니다. ${REQUEST_MAX}자까지`},
        lookup: {type: 'string', description: '앱에 넣기 위해 웹에서 먼저 찾아야 할 자료(필요할 때만)'},
      }, required: ['request'], additionalProperties: false},
      run: ({args, account, talk}) => say(account, talk, make(account, args, talk)),
    },
    {
      name: 'app_edit',
      description: '이미 만든 미니앱의 화면·기능을 고칩니다(적어 둔 내용은 그대로). 뒤에서 하고 끝나면 이 대화로 알려 줍니다. 부른 뒤에는 say에 적힌 말로 답하세요. 앱에 적힌 내용만 바꾸는 부탁("우유 추가해 줘")은 이 도구가 아니라 hunbis_app_write로 바로 합니다. 고치기 전 모습은 남아 있어 hunbis_app_undo로 되돌릴 수 있습니다.',
      input: {type: 'object', properties: {app: appKey, request: {type: 'string', description: `무엇을 어떻게 고칠지. 앱이 고장 났다면 어떤 문제인지. ${REQUEST_MAX}자까지`}, lookup: {type: 'string', description: '고치는 데 필요해 웹에서 먼저 찾아야 할 자료(필요할 때만)'}}, required: ['app', 'request'], additionalProperties: false},
      run: ({args, account, talk}) => say(account, talk, edit(account, args, talk)),
    },
    {
      name: 'app_list',
      readOnly: true,
      description: '사용자의 미니앱 목록(이름·하는 일·마지막으로 바뀐 때)과, 답에 적으면 앱을 여는 단추로 보이는 표시(open)를 돌려줍니다.',
      input: {type: 'object', properties: {}, additionalProperties: false},
      run: ({account}) => ({apps: store.list(account.id).map(app => ({name: app.name, about: app.about, ...(app.userId === account.id ? {} : {madeBy: sharing.nameOf(app.userId)}), ...(sharing.peopleOf(app).length > 1 ? {sharedWith: sharing.peopleOf(app).filter(one => one.id !== sharing.person(account.id).id).map(one => one.name)} : {}), changed: new Date(app.updatedAt).toLocaleString('ko-KR', {timeZone: 'Asia/Seoul'}), ...(busy.has(app.id) ? {state: '고치는 중'} : {}), open: openMark(app.id)})), ...(sharing.invitesOf(account).length ? {invites: sharing.invitesOf(account).map(one => ({app: one.name, from: one.from}))} : {}), max: APPS_MAX}),
    },
    {
      name: 'app_read',
      readOnly: true,
      description: '미니앱에 적혀 있는 내용(data)과 그 모양 설명(guide)을 읽습니다. 앱에 적힌 것을 묻거나("이번 달 얼마 썼어?"), 내용을 고치기 전에 봅니다. 길면 path로 일부만 볼 수 있습니다. 합계·개수·평균은 목록을 보고 직접 세거나 더하지 말고, 함께 오는 sums(이번 달·지난달·분류별)를 쓰거나 sum으로 조건을 주어 하루 서버가 계산한 값을 쓰세요.',
      input: {type: 'object', properties: {app: appKey, path: {type: 'array', items: {type: 'string'}, description: "일부만 볼 때: 예 ['items'] 또는 ['items', 'id:abc']"},
        sum: {type: 'object', description: "목록의 합계·개수·평균·가장 큰 값을 계산: {list:['expenses'], value:'amount'(더할 칸, 없으면 개수만), by:'category'(나눌 칸) 또는 'day'·'month'·'year'·'weekday', from:'2026-12-01', to:'2026-12-31', where:{type:'expense'}}", properties: {list: {type: 'array', items: {type: 'string'}}, value: {type: 'string'}, by: {type: 'string'}, date: {type: 'string', description: '날짜 칸 이름(보통 저절로 찾음)'}, from: {type: 'string'}, to: {type: 'string'}, where: {type: 'object'}}, required: ['list']}}, required: ['app'], additionalProperties: false},
      run: ({args, account}) => {
        const app = named(account, args.app);
        if (args.sum) return {app: app.name, sum: args.sum, result: summarize(app.data, args.sum)};
        const sums = args.path?.length ? [] : readySums(app.data, new Date(now() + 9 * 3600000).toISOString().slice(0, 10));
        let value = forReading(app.data);
        for (const key of Array.isArray(args.path) ? args.path.map(String) : []) value = (key.startsWith('id:') && Array.isArray(value) ? value.find(item => String(item?.id) === key.slice(3)) : value && typeof value === 'object' && Object.hasOwn(value, key) ? value[key] : undefined) ?? null;
        const text = JSON.stringify(value);
        return {app: app.name, guide: app.guide, open: openMark(app.id), ...(sums.length ? {sums} : {}), ...(text.length > READ_MAX ? {data: `${text.slice(0, READ_MAX)}…`, note: '길어서 앞부분만이에요. path로 나눠 보세요.', ...(Array.isArray(value) ? {length: value.length} : {})} : {data: value}), ...(app.data === null ? {note: '아직 아무것도 적혀 있지 않아요. guide의 모양대로 hunbis_app_write에 whole로 넣을 수 있어요.'} : {})};
      },
      // 앱 이름이 나온 말이면 그 앱의 내용을 먼저 붙임
      prefetch: ({text, account}) => {
        const words = String(text || '').replace(/\s+/g, '');
        const app = account && words ? store.list(account.id).find(one => { const name = one.name.replace(/\s+/g, ''); return name.length > 1 && words.includes(name); }) : null;
        return app ? {app: app.name} : null;
      },
    },
    {
      name: 'app_write',
      description: "미니앱에 적힌 내용을 고칩니다(항목 추가·수정·지우기). 먼저 hunbis_app_read로 본 모양(guide·data)대로 씁니다. changes는 차례로 적용됩니다: {op:'add', path:['items'], value:{…}} 목록 끝에 넣기(at:'start'면 맨 앞, id는 없으면 하루 서버가 붙임), {op:'set', path:['items','id:abc','done'], value:true} 바꾸기, {op:'remove', path:['items','id:abc']} 지우기. 아직 아무것도 적혀 있지 않은 앱(data가 null)에는 whole로 전체 값을 한 번에 넣습니다. 앱을 열어 둔 화면에도 곧 보이고, 쓰기 전 내용은 남아 있어 되돌릴 수 있습니다.",
      input: {type: 'object', properties: {app: appKey, changes: {type: 'array', items: {type: 'object', properties: {op: {type: 'string', enum: ['add', 'set', 'remove']}, path: {type: 'array', items: {type: 'string'}}, value: {}, at: {type: 'string', enum: ['start', 'end']}}, required: ['op', 'path']}}, whole: {description: 'data가 null인 앱에 넣을 전체 값'}, note: {type: 'string', description: '무엇을 바꿨는지 한 줄(되돌리기 목록에 보임)'}}, required: ['app'], additionalProperties: false},
      run: ({args, account}) => {
        const app = named(account, args.app);
        if (args.whole !== undefined && app.data !== null) throw new ApiError(409, '이미 적힌 내용이 있어요. whole 말고 changes로 필요한 곳만 바꿔 주세요.');
        const next = args.whole !== undefined ? args.whole : applyChanges(app.data, args.changes);
        checkSize(next);
        notices.changed(account.id, app, next, store.saveData(app.id, next, {note: String(args.note || '하루가 내용을 바꿈').slice(0, 60), now: now()}));
        notices.refresh({...app, data: next});
        const text = JSON.stringify(forReading(next));
        return {ok: true, app: app.name, open: openMark(app.id), ...(text.length <= 4000 ? {data: JSON.parse(text)} : {})};
      },
    },
    {
      name: 'app_undo',
      description: '미니앱을 이전 모습으로 되돌립니다. 화면과 적어 둔 내용이 함께 그때로 돌아갑니다(그 뒤에 적은 내용은 빠지지만, 되돌리기 전 모습도 남아 다시 돌아올 수 있음). version 없이 부르면 되돌릴 수 있는 목록을 보여 줍니다.',
      input: {type: 'object', properties: {app: appKey, version: {type: 'string', description: '되돌릴 때의 id (목록의 version)'}}, required: ['app'], additionalProperties: false},
      run: ({args, account}) => {
        const app = named(account, args.app);
        sharing.ownerOnly(account, app);
        if (!args.version) return {app: app.name, versions: store.versions(app.id).map(v => ({version: v.id, before: v.kind === 'restore' ? '되돌리기 전' : `'${v.note}' 하기 전`, when: new Date(v.createdAt).toLocaleString('ko-KR', {timeZone: 'Asia/Seoul'})}))};
        return {ok: true, ...restore(account, app.id, args.version), open: openMark(app.id)};
      },
    },
    {
      name: 'app_delete',
      description: '미니앱을 지웁니다. 화면과 적어 둔 내용이 모두 사라지고 되돌릴 수 없으며 같이 쓰던 사람에게서도 없어지니, 사용자가 그 앱을 지워 달라고 분명히 말했을 때만 confirm: true로 부릅니다.',
      input: {type: 'object', properties: {app: appKey, confirm: {type: 'boolean'}}, required: ['app', 'confirm'], additionalProperties: false},
      run: ({args, account, talk}) => {
        talkNow(talk);
        const app = named(account, args.app);
        sharing.ownerOnly(account, app);
        if (args.confirm !== true) throw new ApiError(400, '지우면 되돌릴 수 없어요. 사용자에게 확인한 뒤 confirm: true로 불러 주세요.');
        remove(account, app.id);
        return {ok: true, deleted: app.name};
      },
    },
    {
      name: 'app_notice',
      description: '미니앱이 보내는 휴대폰 알림을 보거나 끄고 켭니다(부탁한 사람에게만 적용). changes: 같이 쓰는 사람이 내용을 바꿨을 때(함께 적는 앱만 — 결과의 together가 false면 각자 자기 기록을 쓰는 앱이라 원래 안 옴. 그래도 받고 싶어 하면 hunbis_app_edit로 함께 적는 앱이라고 알려 고침), alarms: 앱이 정해 둔 때. 둘 다 안 주면 지금 상태와 걸려 있는 알림 목록만 돌려줍니다. 알림의 시각은 보통 앱에 적힌 내용을 따라가니 hunbis_app_write로 바꾸면 함께 바뀌고(바꾼 뒤 이 도구로 확인할 수 있음), 앱 화면에서 정하거나 hunbis_app_edit로 바꿉니다.',
      input: {type: 'object', properties: {app: appKey, changes: {type: 'boolean'}, alarms: {type: 'boolean'}}, required: ['app'], additionalProperties: false},
      run: ({args, account}) => { const app = named(account, args.app); return {app: app.name, ...(args.changes === undefined && args.alarms === undefined ? notices.stateOf(account, app) : notices.setQuiet(account, app, args))}; },
    },
    {
      name: 'app_share',
      description: '미니앱을 가족과 같이 쓰게 하거나 그만둡니다. 하루를 쓸 수 있는 가족만 되고, 초대받은 사람이 수락해야 시작됩니다(그 사람 하루 탭의 왼쪽 패널이나 하루에게 말로). 함께 쓰면 모두 같은 내용을 보고 고칩니다. 앱을 고치거나 지우는 것은 만든 사람만 합니다. what: people(누가 함께 쓰는지·초대할 수 있는 사람 보기) · invite(person 초대) · accept·decline(받은 초대 수락·거절) · leave(함께 쓰던 앱에서 나가기) · remove(만든 사람이 person을 빼기, 초대 중이면 초대 취소) · end(만든 사람이 모두와 같이 쓰기를 끝내기) · allow_copy·deny_copy(나가는 사람이 사본을 가져가도 되는지). leave·remove·end는 먼저 사용자에게 확인한 뒤 confirm: true로. copy: true면 그때까지의 내용이 담긴 사본을 빠지는 사람에게 줍니다(leave는 만든 사람이 허락한 앱에서만). 빠져도 그동안 적은 내용은 앱에 남습니다.',
      input: {type: 'object', properties: {app: appKey, what: {type: 'string', enum: ['people', 'invite', 'accept', 'decline', 'leave', 'remove', 'end', 'allow_copy', 'deny_copy']}, person: {type: 'string', description: '이름'}, copy: {type: 'boolean'}, confirm: {type: 'boolean'}}, required: ['app', 'what'], additionalProperties: false},
      run: ({args, account, talk}) => {
        const {what, person, copy = false} = args;
        if (what !== 'people') talkNow(talk);
        if (what === 'accept' || what === 'decline') {
          const invites = sharing.invitesOf(account);
          const found = invites.filter(one => one.id === args.app || one.name === args.app);
          const pick = found.length === 1 ? found[0] : invites.length === 1 ? invites[0] : null;
          if (!pick) throw new ApiError(404, invites.length ? `어느 초대인지 알 수 없어요. 받은 초대: ${invites.map(one => `${one.name}(${one.from})`).join(', ')}` : '받은 초대가 없어요.');
          const result = sharing.answer(account, pick.id, what === 'accept');
          return {ok: true, ...result, ...(result.joined ? {open: openMark(pick.id)} : {})};
        }
        const app = named(account, args.app);
        if (what === 'people') { const state = sharing.stateOf(account, app); return {app: app.name, madeBy: state.owner, together: state.people.map(one => one.name), ...(state.own ? {invited: state.members.filter(one => one.status === 'invited').map(one => one.name), canInvite: state.others.map(one => one.name)} : {}), copyAllowed: state.copyOk}; }
        if (['leave', 'remove', 'end'].includes(what) && args.confirm !== true) throw new ApiError(400, '먼저 사용자에게 정말 그만둘지 확인한 뒤 confirm: true로 불러 주세요.');
        if (what === 'invite') return {ok: true, ...sharing.invite(account, app, person)};
        if (what === 'leave') return {ok: true, ...sharing.leave(account, app, {copy})};
        if (what === 'remove') return {ok: true, ...sharing.removePerson(account, app, person, {copy})};
        if (what === 'end') return {ok: true, ...sharing.end(account, app, {copy})};
        return {ok: true, ...sharing.allowCopy(account, app, what === 'allow_copy')};
      },
    },
  ];

  // 고치거나 되돌린 앱이 이제 알림을 안 쓰면, 예전 화면이 맡긴 알림이 혼자 남아 울리지 않게
  const dropAlarms = (id, html) => { if (!/\bharu\s*\.\s*alarms\b|\balarms\b/.test(html)) store.clearAlarms(id); };

  function restore(account, id, version) {
    const app = mine(account, id);
    if (busy.has(app.id)) throw new ApiError(409, '지금 고치는 중이라 되돌릴 수 없어요. 끝난 뒤 다시 해 주세요.');
    if (!store.restore(app.id, version, now())) throw new ApiError(404, '그때의 모습이 남아 있지 않아요. 목록을 다시 확인해 주세요.');
    dropAlarms(app.id, mine(account, id).html);
    notices.refresh(mine(account, id));
    return publicMeta(mine(account, id), account);
  }
  function remove(account, id) {
    const app = mine(account, id);
    if (busy.has(app.id)) throw new ApiError(409, '지금 고치는 중이라 지울 수 없어요. 끝난 뒤 다시 해 주세요.');
    sharing.gone(account, app);
    store.remove(app.id);
    return {ok: true};
  }

  // ── 화면이 쓰는 주소 (하루 권한 계정만, 자기 앱만) ─────────────────────────
  const access = `feature:${HUNBIS}`;
  const idOf = url => url.searchParams.get('id');
  const routes = [
    {method: 'GET', path: '/api/mini/apps', handle: ({account}) => ({apps: account ? store.list(account.id).map(app => ({...publicMeta(app, account), addedAt: app.userId === account.id ? app.createdAt : store.members(app.id).find(member => member.userId === account.id)?.joinedAt || app.createdAt, busy: busy.has(app.id)})) : [], invites: account ? sharing.invitesOf(account) : [], max: APPS_MAX})},
    {method: 'GET', path: '/api/mini/app', handle: ({url, account, req}) => { const app = ours(account, idOf(url)); return {app: {...publicMeta(app, account), busy: busy.has(app.id)}, mapAt: mapOrigin(req?.headers?.host, env), versions: app.userId === account.id ? store.versions(app.id) : [], share: sharing.stateOf(account, app), notice: notices.stateOf(account, app), sources: sources.stateOf(account, app), ...(usesAi(app.html) ? {ai: ai.stateOf(account, app)} : {})}; }},
    {method: 'GET', path: '/api/mini/frame', ownResponse: true, handle: async ({url, account, req, res}) => {
      const app = ours(account, idOf(url));
      const host = req?.headers?.host || '';
      res.writeHead(200, frameHeaders(host));
      res.end(framePage(app.html, {theme: url.searchParams.get('theme'), hue: app.hue, head: fonts.css(app.html, `//${host}`)}));
    }},
    // 가둔 틀은 출처가 없어 쿠키 없이 받으러 옴 → 공개 글꼴 파일만 누구나
    {method: 'GET', path: FONT_PATH, access: 'public', ownResponse: true, handle: fonts.serve},
    // rev를 주면 바뀌었을 때만 내용을 줌 (열어 둔 화면이 몇 초마다 물음). edited: 화면 자체가 바뀌었는지 보게 마지막으로 고친 때
    {method: 'GET', path: '/api/mini/data', handle: ({url, account}) => { const app = ours(account, idOf(url)); notices.saw(app.id, account.id, app.rev); return Number(url.searchParams.get('rev')) === app.rev ? {rev: app.rev, same: true} : {rev: app.rev, value: app.data, look: lookOf(app)}; }},
    {method: 'POST', path: '/api/mini/data', handle: ({body, account}) => saveFromScreen(account, body || {})},
    // 지도(haru.map): 카카오맵만 있는 화면. 로그인 정보 없이 누구에게나 같은 것(핀은 하루 화면이 넘겨줌), 하루의 다른 주소에서 연 미니앱 화면에만 얹힘
    {method: 'GET', path: '/api/mini/map', access: 'public', ownResponse: true, handle: ({req, res}) => { const page = mapPage(req?.headers?.host, env); res.writeHead(200, page.headers); res.end(page.body); }},
    {method: 'POST', path: '/api/mini/places', handle: async ({body, account}) => { ours(account, body?.id); return {places: await findPlaces({query: body?.query, near: body?.near})}; }},
    {method: 'POST', path: '/api/mini/address', handle: async ({body, account}) => { ours(account, body?.id); return {found: await addressOf({lat: body?.lat, lng: body?.lng})}; }},
    // 앱 안에서 AI에게 부탁 (haru.ai) → {value, ai: 남은 횟수}
    {method: 'POST', path: '/api/mini/ai', bodyMax: AI_BODY_MAX, handle: ({body, account}) => ai.ask(account, ours(account, body?.id), {text: body?.text, like: body?.like, photos: body?.photos})},
    {method: 'GET', path: '/api/mini/ai', handle: ({url, account}) => ({ai: ai.stateOf(account, ours(account, idOf(url)))})},
    // 앱이 보는 하루 자료(haru.weather·events·trips·arrivals)와 허락
    {method: 'POST', path: '/api/mini/source', handle: ({body, account}) => sources.get(account, ours(account, body?.id), body?.what, body?.args && typeof body.args === 'object' ? body.args : {})},
    {method: 'POST', path: '/api/mini/allow', handle: ({body, account}) => ({sources: sources.allow(account, ours(account, body?.id), body?.what, body?.yes)})},
    // 앱이 정해 둔 때의 알림(haru.alarms)과, 메뉴에서 끄고 켜기
    {method: 'GET', path: '/api/mini/alarms', handle: ({url, account}) => notices.getAlarms(account, ours(account, idOf(url)), url.searchParams.get('everyone') === '1')},
    {method: 'POST', path: '/api/mini/alarms', handle: ({body, account}) => notices.setAlarms(account, ours(account, body?.id), {items: body?.items, everyone: body?.everyone === true})},
    {method: 'POST', path: '/api/mini/notice', handle: ({body, account}) => ({notice: notices.setQuiet(account, ours(account, body?.id), body)})},
    {method: 'POST', path: '/api/mini/restore', handle: ({body, account}) => ({app: restore(account, body?.id, body?.version)})},
    // 같이 쓰기: 바꾼 뒤의 모습을 돌려줌 (나가면 null)
    {method: 'POST', path: '/api/mini/share', handle: ({body, account}) => {
      const {id, what, person, copy = false} = body || {};
      if (what === 'accept' || what === 'decline') return sharing.answer(account, String(id || ''), what === 'accept');
      const app = ours(account, id);
      const act = {invite: () => sharing.invite(account, app, person), remove: () => sharing.removePerson(account, app, person, {copy: copy === true}), end: () => sharing.end(account, app, {copy: copy === true}), leave: () => sharing.leave(account, app, {copy: copy === true}), copy: () => sharing.allowCopy(account, app, body.yes)};
      if (!Object.hasOwn(act, String(what))) throw new ApiError(400, '할 수 없는 일이에요.');
      const result = act[what]();
      const after = store.get(id, account.id);
      return {...result, share: after ? sharing.stateOf(account, after) : null};
    }},
    {method: 'POST', path: '/api/mini/delete', handle: ({body, account}) => remove(account, body?.id)},
  ];
  // 화면 코드가 바뀌었는지 알아보는 짧은 표시
  const lookOf = app => `${app.html.length}-${app.name}-${app.hue}-${[...app.html].reduce((sum, ch) => (sum * 31 + ch.charCodeAt(0)) | 0, 7)}`;

  return {store, make, edit, routes: routes.map(route => ({access, core: true, ...route})), toolModule: {id: HUNBIS, tools}, start: notices.start, tick: notices.tick, removeUser: sharing.removeUser};
}
