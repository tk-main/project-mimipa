// 여러 프로필(예: 나, 동생, 친구)을 이 브라우저에 저장하고 하나를 골라 쓴다.
// 서버에는 아무것도 보내지 않는다. 화면(app.js)과 떨어진 순수 함수라 테스트에서 바로 부른다.
//
// 저장 모양(mimipa.profiles.v1):
//   { active: 'p1', profiles: [{ id, name, branch, selected: [{ name, type }], savedAt }] }
// 예전 한 개짜리 프로필(mimipa.profile.v1)은 처음 읽을 때 '내 프로필'이라는 이름으로 옮긴다.
// 지금 고른 프로필은 예전 키에도 같은 모양으로 계속 써 둔다(예전 화면이 열린 탭·되돌리기 대비).

export const PROFILES_KEY = 'mimipa.profiles.v1';
export const LEGACY_PROFILE_KEY = 'mimipa.profile.v1';
export const PROFILE_LIMIT = 5;
export const PROFILE_NAME_MAX = 12;
export const SELECTED_LIMIT = 30;
export const DEFAULT_PROFILE_NAME = '내 프로필';
// 새 프로필은 관심 군 '전체'(육·해·공·해병 모두)로 시작한다. 이미 저장된 프로필의 군은 그대로 둔다.
export const DEFAULT_BRANCH = '전체';

export function cleanName(value, fallback = DEFAULT_PROFILE_NAME) {
  const name = String(value ?? '').replace(/\s+/g, ' ').trim().slice(0, PROFILE_NAME_MAX);
  return name || fallback;
}
function cleanSelected(list) {
  if (!Array.isArray(list)) return [];
  const seen = new Set();
  return list.filter(s => s && typeof s.name === 'string' && typeof s.type === 'string')
    .map(s => ({ name: s.name, type: s.type }))
    .filter(s => { const key = `${s.type}\u0000${s.name}`; if (seen.has(key)) return false; seen.add(key); return true; })
    .slice(0, SELECTED_LIMIT);
}
function cleanProfile(raw, branches, id, fallbackName) {
  if (!raw || typeof raw !== 'object') return null;
  return {
    id,
    name: cleanName(raw.name, fallbackName),
    branch: branches.includes(raw.branch) ? raw.branch : DEFAULT_BRANCH,
    selected: cleanSelected(raw.selected),
    savedAt: typeof raw.savedAt === 'string' ? raw.savedAt : '',
  };
}
const parse = text => { try { return JSON.parse(text || 'null'); } catch { return null; } };

export function emptyStore() {
  return { active: 'p1', profiles: [{ id: 'p1', name: DEFAULT_PROFILE_NAME, branch: DEFAULT_BRANCH, selected: [], savedAt: '' }] };
}

// 저장된 글자 두 개(새 키, 예전 키)를 받아 항상 프로필이 1개 이상인 저장 모양을 돌려준다.
export function readStore(text, legacyText, branches) {
  const saved = parse(text);
  if (saved && Array.isArray(saved.profiles) && saved.profiles.length) {
    const ids = new Set();
    const profiles = saved.profiles.slice(0, PROFILE_LIMIT).map((raw, i) => {
      let id = typeof raw?.id === 'string' && /^p\d{1,6}$/.test(raw.id) ? raw.id : '';
      if (!id || ids.has(id)) { let n = i + 1; while (ids.has(`p${n}`)) n++; id = `p${n}`; }
      ids.add(id);
      return cleanProfile(raw, branches, id, `프로필 ${i + 1}`);
    }).filter(Boolean);
    if (profiles.length) {
      const active = profiles.some(p => p.id === saved.active) ? saved.active : profiles[0].id;
      return { active, profiles };
    }
  }
  const store = emptyStore();
  const legacy = parse(legacyText);
  // 예전 코드와 같은 조건(관심 군이 올바르고 담은 목록이 배열)일 때만 옮긴다.
  if (legacy && branches.includes(legacy.branch) && Array.isArray(legacy.selected)) {
    store.profiles[0] = cleanProfile(legacy, branches, 'p1', DEFAULT_PROFILE_NAME);
  }
  return store;
}

export const activeProfile = store => store.profiles.find(p => p.id === store.active) ?? store.profiles[0];

// 예전 키(mimipa.profile.v1)에 쓸 모양. 예전 화면이 그대로 읽을 수 있다.
export const legacyValue = profile => ({ branch: profile.branch, selected: profile.selected, savedAt: profile.savedAt });

function nextId(store) {
  let n = 1;
  while (store.profiles.some(p => p.id === `p${n}`)) n++;
  return `p${n}`;
}
// '프로필 2'처럼 겹치지 않는 기본 이름.
export function nextName(store) {
  let n = store.profiles.length + 1;
  while (store.profiles.some(p => p.name === `프로필 ${n}`)) n++;
  return `프로필 ${n}`;
}

// 아래 함수들은 원본을 바꾸지 않고 새 저장 모양을 돌려준다. 못 하는 경우(개수 초과 등)엔 원본을 그대로 돌려준다.
export function addProfile(store, { name, branch = DEFAULT_BRANCH } = {}) {
  if (store.profiles.length >= PROFILE_LIMIT) return store;
  const id = nextId(store);
  const profile = { id, name: cleanName(name, nextName(store)), branch, selected: [], savedAt: '' };
  return { active: id, profiles: [...store.profiles, profile] };
}
export function switchProfile(store, id) {
  return store.profiles.some(p => p.id === id) ? { ...store, active: id } : store;
}
export function renameProfile(store, id, name) {
  return { ...store, profiles: store.profiles.map(p => p.id === id ? { ...p, name: cleanName(name, p.name) } : p) };
}
// 마지막 하나는 지우지 않는다(비우기만 가능). 지운 게 고른 프로필이면 바로 앞(없으면 첫) 프로필을 고른다.
export function removeProfile(store, id) {
  const index = store.profiles.findIndex(p => p.id === id);
  if (index < 0 || store.profiles.length <= 1) return store;
  const profiles = store.profiles.filter(p => p.id !== id);
  const active = store.active === id ? profiles[Math.max(0, index - 1)].id : store.active;
  return { active, profiles };
}
// 고른 프로필의 관심 군·담은 목록을 바꾸고 저장 시각을 남긴다.
export function updateActive(store, { branch, selected }, savedAt = new Date().toISOString()) {
  return { ...store, profiles: store.profiles.map(p => p.id === store.active
    ? { ...p, branch: branch ?? p.branch, selected: cleanSelected(selected ?? p.selected), savedAt } : p) };
}
