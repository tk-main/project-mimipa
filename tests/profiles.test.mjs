import test from 'node:test';
import assert from 'node:assert/strict';
import { readStore, activeProfile, addProfile, switchProfile, renameProfile, removeProfile, updateActive, legacyValue, PROFILE_LIMIT, PROFILE_NAME_MAX, DEFAULT_PROFILE_NAME } from '../js/profiles.js';

const BRANCHES = ['육군', '해군', '공군', '해병'];
const legacy = JSON.stringify({ branch: '공군', selected: [{ name: '컴퓨터공학', type: '전공' }, { name: '정보처리기사', type: '자격' }], savedAt: '2026-12-01T00:00:00.000Z' });

test('아무것도 없으면 빈 프로필 하나로 시작한다', () => {
  const store = readStore(null, null, BRANCHES);
  assert.equal(store.profiles.length, 1);
  assert.equal(activeProfile(store).name, DEFAULT_PROFILE_NAME);
  assert.deepEqual(activeProfile(store).selected, []);
  assert.equal(activeProfile(store).branch, '전체', '새로 시작하면 관심 군은 전체');
});

test('예전 한 개짜리 프로필을 그대로 옮긴다', () => {
  const store = readStore(null, legacy, BRANCHES);
  const p = activeProfile(store);
  assert.equal(p.name, DEFAULT_PROFILE_NAME);
  assert.equal(p.branch, '공군');
  assert.equal(p.selected.length, 2);
  assert.equal(p.savedAt, '2026-12-01T00:00:00.000Z');
  assert.deepEqual(legacyValue(p), JSON.parse(legacy));
});

test('새 저장 모양이 있으면 예전 키는 무시한다', () => {
  const saved = JSON.stringify({ active: 'p2', profiles: [{ id: 'p1', name: '나', branch: '육군', selected: [] }, { id: 'p2', name: '동생', branch: '해군', selected: [{ name: '전기기사', type: '자격' }] }] });
  const store = readStore(saved, legacy, BRANCHES);
  assert.equal(store.profiles.length, 2);
  assert.equal(activeProfile(store).name, '동생');
  assert.equal(activeProfile(store).branch, '해군');
});

test('망가진 저장값은 고쳐서 읽는다', () => {
  const saved = JSON.stringify({ active: 'zz', profiles: [
    { id: 'p1', name: '   ', branch: '우주군', selected: [{ name: 'A', type: '전공' }, { name: 'A', type: '전공' }, { bad: 1 }, null] },
    { id: 'p1', name: '아주아주아주긴이름입니다정말로', branch: '공군', selected: 'x' },
    null,
  ] });
  const store = readStore(saved, null, BRANCHES);
  assert.equal(store.profiles.length, 2);
  assert.notEqual(store.profiles[0].id, store.profiles[1].id);
  assert.equal(store.active, store.profiles[0].id);
  assert.equal(store.profiles[0].name, '프로필 1');
  assert.equal(store.profiles[0].branch, '전체', '모르는 군은 전체로');
  assert.deepEqual(store.profiles[0].selected, [{ name: 'A', type: '전공' }]);
  assert.equal(store.profiles[1].name.length, PROFILE_NAME_MAX);
  assert.deepEqual(store.profiles[1].selected, []);
  assert.equal(readStore('{not json', legacy, BRANCHES).profiles[0].branch, '공군');
});

test('만들기·바꾸기·이름 바꾸기·지우기', () => {
  let store = readStore(null, legacy, BRANCHES);
  store = addProfile(store, { branch: '해병' });
  assert.equal(store.profiles.length, 2);
  assert.equal(activeProfile(store).name, '프로필 2');
  assert.equal(activeProfile(store).branch, '해병');
  assert.deepEqual(activeProfile(store).selected, []);
  store = renameProfile(store, store.active, '  동생  ');
  assert.equal(activeProfile(store).name, '동생');
  store = renameProfile(store, store.active, '');
  assert.equal(activeProfile(store).name, '동생', '빈 이름이면 원래 이름을 지킨다');
  store = updateActive(store, { selected: [{ name: '전기기사', type: '자격' }] }, 't');
  assert.equal(activeProfile(store).savedAt, 't');
  assert.equal(store.profiles[0].selected.length, 2, '다른 프로필은 그대로');
  store = switchProfile(store, 'p1');
  assert.equal(activeProfile(store).branch, '공군');
  assert.equal(switchProfile(store, 'nope'), store);
  store = switchProfile(store, 'p2');
  store = removeProfile(store, 'p2');
  assert.equal(store.profiles.length, 1);
  assert.equal(store.active, 'p1');
  assert.equal(removeProfile(store, 'p1'), store, '마지막 하나는 지우지 않는다');
});

test(`프로필은 ${PROFILE_LIMIT}개까지`, () => {
  let store = readStore(null, null, BRANCHES);
  for (let i = 0; i < 10; i++) store = addProfile(store);
  assert.equal(store.profiles.length, PROFILE_LIMIT);
  assert.equal(new Set(store.profiles.map(p => p.id)).size, PROFILE_LIMIT);
  assert.equal(new Set(store.profiles.map(p => p.name)).size, PROFILE_LIMIT);
});

test('원본 저장 모양은 바꾸지 않는다', () => {
  const store = readStore(null, legacy, BRANCHES);
  const copy = JSON.stringify(store);
  addProfile(store); renameProfile(store, 'p1', 'x'); updateActive(store, { selected: [] });
  assert.equal(JSON.stringify(store), copy);
});

test("관심 군 '전체'를 저장하고 읽는다. 예전에 고른 군은 그대로 둔다", () => {
  const CHOICES = ['전체', ...BRANCHES];
  const saved = JSON.stringify({ active: 'p1', profiles: [{ id: 'p1', name: '나', branch: '전체', selected: [] }, { id: 'p2', name: '동생', branch: '해군', selected: [] }] });
  const store = readStore(saved, null, CHOICES);
  assert.equal(store.profiles[0].branch, '전체');
  assert.equal(store.profiles[1].branch, '해군');
  assert.equal(activeProfile(addProfile(store)).branch, '전체', '새 프로필은 전체로 시작');
  assert.equal(readStore(null, JSON.stringify({ branch: '전체', selected: [] }), CHOICES).profiles[0].branch, '전체');
});
