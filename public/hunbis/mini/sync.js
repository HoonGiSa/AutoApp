// 앱이 가진 내용과 서버의 내용을 맞추는 부분 (화면 없이 시험할 수 있게 따로 둠)
//   base = 앱이 지금 가진 내용이 갈라져 나온 자리. 바깥 변경(하루·다른 화면)은 앱이 받아 갔다고 표시(stamp)한 뒤에야 base로 삼음
//   → 앱이 아직 모르는 변경을 '앱이 지웠다'고 잘못 합치지 않게 (합치기는 서버 core/hunbis/mini-data.mjs)
// read(rev) → {rev, value, look, same} · write({base, value, rev}) → {rev, value} · tell({change, value}) 앱에 알림 · onEdited() 앱 화면 자체가 바뀜 · onGone(글) 앱이 지워졌거나 같이 쓰기가 끝남
export function createSync({read, write, tell, onEdited = () => {}, onGone = () => {}, onSeen = () => {}}) {
  let base = null;
  let baseRev = 0; // base가 서버의 몇 번째 내용인지 (0: 서버와 다름 → 합쳐야 함)
  let seenRev = 0; // 서버에서 마지막으로 본 rev
  let look = '';
  let stamps = 0;
  let saving = 0;
  let line = Promise.resolve(); // 저장은 차례로
  const offered = []; // 앱에게 건넸지만 아직 받아 갔는지 모르는 변경 [{stamp, value, rev}]
  const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

  const saw = rev => { seenRev = rev; onSeen(rev); };

  function offer(value, rev) {
    offered.push({stamp: ++stamps, value, rev});
    tell({change: stamps, value});
  }
  async function load() {
    const got = await read(0);
    base = got.value;
    baseRev = got.rev;
    saw(got.rev);
    look = got.look;
    offered.length = 0;
    return got.value;
  }
  function save({value, stamp} = {}) {
    if (value === undefined) return Promise.reject(new Error('저장할 내용이 없어요.'));
    saving += 1;
    const work = line.then(async () => {
      while (offered.length && offered[0].stamp <= (Number(stamp) || 0)) { const one = offered.shift(); base = one.value; baseRev = one.rev; }
      const saved = await write({base, value, rev: baseRev});
      const merged = !same(saved.value, value);
      base = value;
      baseRev = merged ? 0 : saved.rev;
      saw(saved.rev);
      if (merged) offer(saved.value, saved.rev);
      return true;
    }).finally(() => { saving -= 1; });
    line = work.catch(error => { if (error?.status === 404) onGone(error.message); });
    return work;
  }
  async function check() {
    if (saving || !seenRev) return;
    const got = await read(seenRev).catch(error => { if (error?.status === 404) onGone(error.message); return null; });
    if (!got || got.same || saving || got.rev <= seenRev) return;
    saw(got.rev);
    if (got.look !== look) { look = got.look; onEdited(); return; }
    offer(got.value, got.rev);
  }
  return {load, save, check, settled: () => line};
}
