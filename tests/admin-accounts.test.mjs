import test from 'node:test';
import assert from 'node:assert/strict';
import {createAccountStore} from '../public/admin/accounts.js';

function memory() {
  const data = {};
  return {data, getItem: k => (k in data ? data[k] : null), setItem: (k, v) => { data[k] = v; }, removeItem: k => { delete data[k]; }};
}

test('accounts can be searched and filtered', async () => {
  const store = createAccountStore(memory());
  assert.equal((await store.list()).length, 4);
  assert.deepEqual((await store.list({query: '배우'})).map(a => a.id), ['u2']);
  assert.deepEqual((await store.list({query: 'MOM'})).map(a => a.id), ['u3']);
  assert.deepEqual((await store.list({filter: 'admin'})).map(a => a.id), ['u1']);
  assert.deepEqual((await store.list({filter: 'suspended'})).map(a => a.id), ['u4']);
  assert.deepEqual(await store.summary(), {total: 4, active: 3, suspended: 1, admins: 1});
});

test('role, status and features are updated; the last admin is protected', async () => {
  const storage = memory();
  const store = createAccountStore(storage);
  await store.update('u2', {role: 'admin', modules: ['transit', 'transit'], assistant: false});
  const partner = await store.get('u2');
  assert.equal(partner.role, 'admin');
  assert.deepEqual(partner.modules, ['transit']);
  assert.equal(partner.assistant, false);

  await store.update('u1', {role: 'member'}); // 배우자가 관리자라 가능
  await assert.rejects(store.update('u2', {status: 'suspended'}), /관리자/);
  await assert.rejects(store.update('u3', {role: 'owner'}));
  assert.equal((await store.get('u2')).status, 'active');

  await store.reset();
  assert.equal((await store.get('u1')).role, 'admin');
});
