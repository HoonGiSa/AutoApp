// 같이 쓰는 앱의 내용에 내 일정·길이 적히려는지: 앱에 건넨 말 가운데 이번에 새로 들어가는 것이 있나
export function wordsOf(what, value) {
  const words = what === 'events' ? (value?.events || []).flatMap(one => [one.title, one.place]) : what === 'trips' ? (value || []).flatMap(one => [one.from, one.to]) : what === 'arrivals' ? [value?.from, value?.to] : [];
  return words.filter(word => typeof word === 'string' && word.trim().length >= 2);
}
export function leaks(words, before, after) {
  const [old, next] = [before, after].map(value => { const all = new Set(); JSON.stringify(value ?? null, (_, item) => { if (typeof item === 'string') all.add(item); return item; }); return [...all]; });
  const added = next.filter(text => !old.includes(text));
  return [...words].some(word => added.some(text => text.includes(word)));
}
