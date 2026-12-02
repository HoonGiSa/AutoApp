import test from 'node:test';
import assert from 'node:assert/strict';
import {createLayoutRepository} from '../public/home/layout.js';

function memory(initial = {}) {
  const data = {...initial};
  return {
    data,
    getItem: k => (k in data ? data[k] : null),
    setItem: (k, v) => { data[k] = v; },
    removeItem: k => { delete data[k]; },
  };
}

test('widgets can be added, reordered, updated and removed', async () => {
  const repo = createLayoutRepository(memory());
  assert.deepEqual(await repo.list(), []);
  const a = await repo.add({module: 'transit', type: 'commute', settings: {tripId: 't1'}});
  const b = await repo.add({module: 'transit', type: 'shortcuts'});
  assert.deepEqual((await repo.list()).map(w => w.id), [a.id, b.id]);

  await repo.move(b.id, -1);
  assert.deepEqual((await repo.list()).map(w => w.id), [b.id, a.id]);
  await repo.move(b.id, -1); // 맨 위에서 더 올려도 그대로
  assert.deepEqual((await repo.list()).map(w => w.id), [b.id, a.id]);

  await repo.update(a.id, {tripId: 't2'});
  assert.equal((await repo.list())[1].settings.tripId, 't2');

  await repo.remove(b.id);
  assert.deepEqual((await repo.list()).map(w => w.id), [a.id]);
});

test('invalid widgets and broken storage are rejected without overwriting', async () => {
  const repo = createLayoutRepository(memory());
  await assert.rejects(repo.add({module: '../x', type: 'commute'}));
  await assert.rejects(repo.add({module: 'transit', type: 'commute', settings: []}));

  const storage = memory({'haru-home-widgets-v1': '{"broken":true}'});
  const broken = createLayoutRepository(storage);
  await assert.rejects(broken.list());
  await assert.rejects(broken.add({module: 'transit', type: 'commute'}));
  assert.equal(storage.data['haru-home-widgets-v1'], '{"broken":true}');
});

test('reorder saves a full new order and rejects stale lists', async () => {
  const repo = createLayoutRepository(memory());
  const a = await repo.add({module: 'transit', type: 'commute'});
  const b = await repo.add({module: 'transit', type: 'shortcuts'});
  const c = await repo.add({module: 'transit', type: 'commute'});
  await repo.reorder([c.id, a.id, b.id]);
  assert.deepEqual((await repo.list()).map(w => w.id), [c.id, a.id, b.id]);
  await assert.rejects(repo.reorder([a.id, b.id]));
  await assert.rejects(repo.reorder([a.id, a.id, b.id]));
  assert.deepEqual((await repo.list()).map(w => w.id), [c.id, a.id, b.id]);
});
