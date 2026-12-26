// 같이 쓰는 앱의 내용에 내 일정·길이 적히려는지: 앱에 건넨 말 가운데 이번에 새로 들어가는 것이 있나
export function wordsOf(what, value) {
  const words = what === 'events' ? (value?.events || []).flatMap(one => [one.title, one.place]) : what === 'trips' ? (value || []).flatMap(one => [one.from, one.to]) : what === 'arrivals' ? [value?.from, value?.to] : [];
  return words.filter(word => typeof word === 'string' && word.trim().length >= 2);
}
// 내 위치가 적히려는지: 앱에 건넨 자리와 10m쯤 안의 위도·경도가 새로 들어가는지
export function leaksSpot(spots, before, after) {
  const numbers = value => { const all = []; JSON.stringify(value ?? null, (_, item) => { const n = typeof item === 'number' ? item : typeof item === 'string' && /^-?\d{1,3}\.\d{3,}$/.test(item) ? Number(item) : NaN; if (Number.isFinite(n)) all.push(n); return item; }); return all; };
  const old = new Set(numbers(before));
  const added = numbers(after).filter(n => !old.has(n));
  const has = target => added.some(n => Math.abs(n - target) < 1e-4);
  return spots.some(spot => has(spot.lat) && has(spot.lng));
}
export function leaks(words, before, after) {
  const [old, next] = [before, after].map(value => { const all = new Set(); JSON.stringify(value ?? null, (_, item) => { if (typeof item === 'string') all.add(item); return item; }); return [...all]; });
  const added = next.filter(text => !old.includes(text));
  return [...words].some(word => added.some(text => text.includes(word)));
}
