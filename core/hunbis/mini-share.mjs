import {createHash} from 'node:crypto';
import {canUse, HUNBIS} from '../auth/access.mjs';
import {ApiError} from '../errors.mjs';

// 미니앱 같이 쓰기 (설계 docs/미니앱-설계.md '둘째 묶음 결정'): 만든 사람이 초대 → 상대가 수락 → 같은 내용을 함께 씀.
// - 하루 권한이 있는 계정끼리. 내용은 모두가 읽고 쓰고, 앱 고치기·되돌리기·지우기·사람 넣고 빼기는 만든 사람만. '보기만'은 두지 않음(사용자 결정).
// - 끊기: 만든 사람은 한 명 빼기·모두 끝내기·초대 취소, 받은 사람은 나가기. 적은 내용은 앱에 그대로 남음.
// - 사본: 빠지는 사람이 그때까지의 내용이 담긴 앱을 자기 것으로 가져감. 만든 사람이 허락한 앱(copy_ok)에서만, 또는 만든 사람이 빼면서 줄 때.
// - 초대는 받은 사람이 스스로 수락해야 보임(남의 계정에 앱을 밀어 넣지 않게).

export const PEOPLE_MAX = 10;
// 앱 코드에 알려 주는 사람 표시: 계정 ID 대신 되돌릴 수 없는 짧은 값 (모든 앱에서 같음 → 사본에서도 '누가 했는지'가 이어짐)
export const personId = userId => createHash('sha256').update(`mini-person:${userId}`).digest('hex').slice(0, 10);

// 사본 이름: '장보기 사본', 이미 있으면 '장보기 사본 (2)', '(3)'… 사본의 사본도 '사본 사본'이 되지 않고 번호만 이어짐
export function copyName(name, taken, max = 24) {
  const base = name.replace(/ 사본(?: \(\d+\))?$/, '');
  for (let n = 1; ; n += 1) {
    const tail = n === 1 ? ' 사본' : ` 사본 (${n})`;
    const wanted = base.slice(0, max - tail.length).trimEnd() + tail; // 길면 앞 이름을 줄이고 번호는 남김
    if (!taken.includes(wanted)) return wanted;
  }
}

export function createSharing({store, accounts, notify = null, appsMax, busy, now = Date.now, log = console.log}) {
  const nameOf = userId => accounts.get(userId)?.name || '(없는 사람)';
  const usable = userId => { const account = accounts.get(userId); return Boolean(account && account.status === 'active' && canUse(account, HUNBIS)); };
  const tell = (userId, title, body, url = '/hunbis/?panel') => {
    if (!usable(userId)) return;
    Promise.resolve(notify?.(userId, {title, body, url, tag: `haru-mini-share-${now()}`})).catch(error => log(`미니앱 알림 실패: ${error.message}`));
  };
  const person = userId => ({id: personId(userId), name: nameOf(userId)});

  // 이 앱을 함께 쓰는 사람들 (만든 사람 먼저). 권한이 꺼진 계정은 뺌
  const idsOf = app => [app.userId, ...store.members(app.id).filter(member => member.status === 'joined').map(member => member.userId)].filter((id, i) => i === 0 || usable(id));
  const peopleOf = app => idsOf(app).map(person);
  // 같이 쓰기 화면: 만든 사람에게는 초대 중인 사람과 초대할 수 있는 사람까지
  function stateOf(account, app) {
    const own = app.userId === account.id;
    const members = store.members(app.id);
    return {
      own, owner: nameOf(app.userId), copyOk: app.copyOk, me: personId(account.id), people: peopleOf(app),
      ...(own ? {
        members: members.map(member => ({...person(member.userId), status: member.status})),
        others: accounts.list().filter(one => one.id !== account.id && canUse(one, HUNBIS) && !members.some(member => member.userId === one.id)).map(one => person(one.id)),
      } : {}),
    };
  }

  const ownerOnly = (account, app) => { if (app.userId !== account.id) throw new ApiError(403, `이 앱은 ${nameOf(app.userId)}님이 만들어서, 그 일은 ${nameOf(app.userId)}님만 할 수 있어요.`); };
  // 화면·하루가 부르는 사람(표시나 이름) → 계정 ID. pool: 찾을 계정 ID들
  function findPerson(key, pool, none) {
    const wanted = String(key || '').trim().replace(/님$/, '');
    const found = pool.filter(id => personId(id) === wanted || nameOf(id) === wanted);
    if (found.length !== 1) throw new ApiError(found.length ? 409 : 404, found.length ? '같은 이름이 여럿이에요. 화면의 같이 쓰기에서 골라 주세요.' : `${none}${pool.length ? ` (${pool.map(nameOf).join(', ')})` : ''}`);
    return found[0];
  }

  function invite(account, app, who) {
    ownerOnly(account, app);
    const members = store.members(app.id);
    const userId = findPerson(who, accounts.list().filter(one => one.id !== account.id && canUse(one, HUNBIS)).map(one => one.id), '초대할 수 있는 사람이 아니에요. 하루를 쓸 수 있는 가족만 초대할 수 있어요');
    if (members.some(member => member.userId === userId)) throw new ApiError(409, `${nameOf(userId)}님은 이미 초대했거나 같이 쓰고 있어요.`);
    if (members.length >= PEOPLE_MAX) throw new ApiError(409, `한 앱은 ${PEOPLE_MAX}명까지 초대할 수 있어요.`);
    store.addMember(app.id, userId, now());
    tell(userId, '미니앱 초대', `${account.name}님이 '${app.name}' 앱을 같이 쓰자고 했어요. 눌러서 수락해 주세요.`);
    return {invited: nameOf(userId)};
  }
  function answer(account, id, yes) {
    const invited = store.invites(account.id).find(one => one.id === id);
    if (!invited) throw new ApiError(404, '초대가 없어졌어요. 만든 사람이 거뒀을 수 있어요.');
    if (yes) { store.joinMember(id, account.id, now()); tell(invited.userId, '미니앱 같이 쓰기', `${account.name}님이 '${invited.name}' 앱을 같이 쓰기 시작했어요.`, `/hunbis/mini/?app=${id}`); }
    else { store.removeMember(id, account.id); tell(invited.userId, '미니앱 초대 거절', `${account.name}님이 '${invited.name}' 앱을 같이 쓰자는 초대를 거절했어요.`, `/hunbis/mini/?app=${id}`); }
    return {joined: yes, name: invited.name};
  }
  // 그때까지의 내용이 담긴 앱을 그 사람 것으로
  function copyTo(userId, app) {
    if (store.count(userId) >= appsMax) throw new ApiError(409, `${nameOf(userId)}님의 미니앱이 ${appsMax}개라 사본을 만들 수 없어요.`);
    return store.create({userId, name: copyName(app.name, store.list(userId).map(one => one.name)), about: app.about, emoji: app.emoji, hue: app.hue, guide: app.guide, html: app.html, together: app.together, data: app.data, now: now()});
  }
  function drop(account, app, member, copy) {
    if (copy && member.status === 'joined') copyTo(member.userId, app);
    store.removeMember(app.id, member.userId);
    if (member.status === 'joined') tell(member.userId, '미니앱 같이 쓰기 끝', `'${app.name}' 앱을 같이 쓰기가 끝났어요.${copy ? ' 지금까지의 내용이 담긴 사본을 드렸어요.' : ''}`);
  }
  // 만든 사람이 한 명 빼기(초대 중이면 초대 취소). copy: 사본을 주고 뺌
  function removePerson(account, app, who, {copy = false} = {}) {
    ownerOnly(account, app);
    const members = store.members(app.id);
    const userId = findPerson(who, members.map(member => member.userId), '같이 쓰는 사람 가운데 없어요');
    drop(account, app, members.find(member => member.userId === userId), copy);
    return {removed: nameOf(userId)};
  }
  function end(account, app, {copy = false} = {}) {
    ownerOnly(account, app);
    const members = store.members(app.id);
    // 사본을 못 받는 사람이 있으면 아무도 빼기 전에 알림
    if (copy) for (const member of members) if (member.status === 'joined' && store.count(member.userId) >= appsMax) throw new ApiError(409, `${nameOf(member.userId)}님의 미니앱이 ${appsMax}개라 사본을 만들 수 없어요.`);
    for (const member of members) drop(account, app, member, copy);
    return {ended: members.length};
  }
  function leave(account, app, {copy = false} = {}) {
    if (app.userId === account.id) throw new ApiError(400, '내가 만든 앱이에요. 같이 쓰기를 끝내거나 앱을 지울 수 있어요.');
    if (copy && !app.copyOk) throw new ApiError(403, `${nameOf(app.userId)}님이 사본을 허락하지 않은 앱이에요. 사본이 필요하면 ${nameOf(app.userId)}님에게 부탁해 주세요.`);
    const id = copy ? copyTo(account.id, app) : null;
    store.removeMember(app.id, account.id);
    tell(app.userId, '미니앱 같이 쓰기', `${account.name}님이 '${app.name}' 앱에서 나갔어요.`);
    return {left: app.name, ...(id ? {copy: id} : {})};
  }
  function allowCopy(account, app, yes) {
    ownerOnly(account, app);
    store.setCopyOk(app.id, yes === true);
    return {copyOk: yes === true};
  }
  // 앱을 지울 때 같이 쓰던 사람에게 알림
  const gone = (account, app) => { for (const member of store.members(app.id)) if (member.status === 'joined') tell(member.userId, '미니앱이 없어졌어요', `${account.name}님이 '${app.name}' 앱을 지웠어요.`); };

  const invitesOf = account => store.invites(account.id).map(app => ({id: app.id, name: app.name, about: app.about, emoji: app.emoji, from: nameOf(app.userId)}));

  // 계정 완전 삭제: 만든 앱은 가장 오래 함께 쓴 사람이 이어받고, 없으면 지움 (이미 트랜잭션 안에서 불림)
  function removeUser(userId) {
    for (const app of store.list(userId).filter(one => one.userId === userId)) {
      const joined = store.members(app.id).filter(member => member.status === 'joined' && member.userId !== userId);
      const heir = joined.find(member => usable(member.userId)) || joined[0]; // 정지된 계정보다 쓰는 중인 사람 먼저
      if (heir) store.handOver(app.id, heir.userId);
    }
    store.removeUser(userId);
  }

  return {stateOf, idsOf, peopleOf, person, ownerOnly, nameOf, invite, answer, removePerson, end, leave, allowCopy, gone, invitesOf, removeUser};
}
