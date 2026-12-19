import { ALL_BRANCHES, BRANCH_CHOICES, branchesOf, branchPhrase, FALLBACK, createCatalog, createProfileQueries, filterCandidates, recruitmentGroups, branchGroups, searchNames, enterSuggestion, selectionKey, blendSimilarity, normalizeCompare, toggleCompare, COMPARE_LIMIT } from './logic.js';
import { createDataStore } from './data.js';
import { withApplicants } from './applicants.js';
import { scoringMarkup, MAJOR_KEY } from './scoring-view.js';
import { PROFILES_KEY, LEGACY_PROFILE_KEY, PROFILE_LIMIT, PROFILE_NAME_MAX, DEFAULT_PROFILE_NAME, DEFAULT_BRANCH, emptyStore, readStore, activeProfile, legacyValue, addProfile, switchProfile, renameProfile, removeProfile, updateActive } from './profiles.js';
import { STATUS_SOURCE, STATUS_PAGE, COUNT_FIELDS, getStatusPhase, formatStatusDate, formatStatusMonth } from './status.js';
import { createSimilarityClient } from './ai.js';
import { adviceCatalog, findBranches, mentionedNames } from './advice.js';
import { createAdviceScreen } from './advice-screen.js';
import { createMascot, mimiSvg } from './mascot.js';
import { renderGuide, guideIntro } from './guide.js';
import { setupFeedback } from './feedback.js';
import { trackViewport, holdTouchScroll, holdDialogScroll } from './viewport.js';
import { formatKoreanDate, escape, URLS, link, official, raw, dateMarkup, source, sourcesBox, sourceFootnote, identity, recruitment, schedule, conditionBadges, evidenceSummary, evidence, rawConditions, compareTable } from './view.js';

import { aboutDuty, glance, hasConditionValue } from './view.js'; // 특기 상세 화면(하는 일·한눈에 보기·접힌 원문)
const main = document.querySelector('#main');
const store = createDataStore();
const aiClient = createSimilarityClient();
const storageKey = 'mimipa.compare.v2';
const emptyConditions = () => ({ branch: DEFAULT_BRANCH, selected: [], recruitment: '', joinedOnly: false, listBranch: '', type: '전공', workText: '', aiEnabled: false });
let conditions = emptyConditions();
let profileSavedAt = '';
// 프로필(이름 + 관심 군 + 담은 전공·자격·면허)만 이 브라우저에 저장한다. 자유 입력 문장은 저장하지 않는다.
// 여러 개(나, 동생 등)를 저장해 두고 하나를 골라 쓴다. 특기 찾기·연결 근거·맞춤 조언은 모두 고른 프로필을 쓴다.
let profiles = emptyStore();
let renamingProfile = false;
const activeName = () => activeProfile(profiles).name;
// 프로필이 둘 이상일 때만 이름을 붙여 부른다(하나뿐이면 예전처럼 '내 프로필').
// 프로필이 둘 이상이거나 이름을 바꿨으면 후보 목록 조건 줄에 어느 프로필 결과인지 보여 준다.
const showProfileName = () => profiles.profiles.length > 1 || activeName() !== DEFAULT_PROFILE_NAME;
const profileLabel = () => profiles.profiles.length > 1 ? `‘${activeName()}’ 프로필` : '내 프로필';
function applyActive() {
  const p = activeProfile(profiles);
  conditions.branch = p.branch;
  conditions.selected = p.selected.map(s => ({ ...s }));
  profileSavedAt = p.savedAt;
}
function loadProfiles() {
  let text = null, legacy = null;
  try { text = localStorage.getItem(PROFILES_KEY); legacy = localStorage.getItem(LEGACY_PROFILE_KEY); } catch { /* 저장소를 못 쓰면 빈 프로필로 시작 */ }
  return readStore(text, legacy, BRANCH_CHOICES);
}
function readProfile() { profiles = loadProfiles(); applyActive(); }
function persistProfiles() {
  try {
    localStorage.setItem(PROFILES_KEY, JSON.stringify(profiles));
    // 지금 고른 프로필은 예전 키에도 써 둔다(예전 화면이 열린 탭과 되돌리기 대비).
    localStorage.setItem(LEGACY_PROFILE_KEY, JSON.stringify(legacyValue(activeProfile(profiles))));
  } catch { storageWarning(); }
}
function saveProfile() {
  profiles = updateActive(profiles, { branch: conditions.branch, selected: conditions.selected });
  profileSavedAt = activeProfile(profiles).savedAt;
  persistProfiles();
  updateProfileCount();
  mascot?.setBranch(conditions.branch, true);
}
// 고른 프로필이 바뀌면(전환·새로 만들기·지우기·다른 탭) 화면 조건을 그 프로필로 맞춘다.
function activeChanged() {
  const branch = conditions.branch;
  applyActive();
  if (conditions.branch !== branch) resetListFilters();
  changedConditions(); updateProfileCount(); mascot?.setBranch(conditions.branch);
}
function switchToProfile(id) {
  if (id === profiles.active) return;
  profiles = switchProfile(profiles, id);
  renamingProfile = false;
  persistProfiles(); activeChanged(); render(false);
  announce(`‘${activeName()}’ 프로필로 바꿨어요. 담은 항목 ${conditions.selected.length}개예요.`);
}
// 다른 탭에서 프로필을 바꾸거나 비우면 이 탭도 따라간다(비교함과 같은 방식).
function syncProfile() {
  const before = JSON.stringify(profiles);
  profiles = loadProfiles();
  if (JSON.stringify(profiles) === before) return;
  renamingProfile = false;
  activeChanged();
  render(false);
}
function clearProfile() {
  profiles = updateActive(profiles, { branch: DEFAULT_BRANCH, selected: [] }, '');
  profileSavedAt = '';
  persistProfiles(); updateProfileCount(); mascot?.setBranch(DEFAULT_BRANCH);
}
// 군이 바뀌면 그 군에만 있던 목록 필터(모집구분·조건 정보·전체일 때의 군 칩)를 처음으로 돌린다.
function resetListFilters() { conditions.recruitment = ''; conditions.joinedOnly = false; conditions.listBranch = ''; }
const isAll = () => conditions.branch === ALL_BRANCHES;
// '육군 군사특기 전체 보기' / 전체일 때 '모든 군의 군사특기 보기'
const browseLabel = () => isAll() ? '육·해·공·해병 군사특기 모두 보기' : `${conditions.branch} 군사특기 전체 보기`;
// 관심 군 '전체'면 네 군 이름 목록을 합친다(같은 공식 이름은 한 번만). 담기는 값은 여전히 공식 이름 그대로다.
async function namesAcross(branch, type) {
  const lists = await Promise.all(branchesOf(branch).map(b => store.names(manifest, b, type)));
  return lists.length === 1 ? lists[0] : [...new Set(lists.flat())];
}
const NAME_TYPE_ORDER = ['전공', '자격', '면허'];
const nameTypes = branch => [...new Set(branchesOf(branch).flatMap(b => Object.keys(manifest.branches[b]?.nameFiles ?? {})))]
  .sort((a, b) => (NAME_TYPE_ORDER.indexOf(a) + 9) % 9 - (NAME_TYPE_ORDER.indexOf(b) + 9) % 9);
function updateProfileCount() { const node = document.querySelector('#profile-count'); if (node) { node.textContent = conditions.selected.length; node.hidden = !conditions.selected.length; } }
export const currentProfile = () => ({ name: activeName(), branch: conditions.branch, selected: [...conditions.selected] });
let d1, manifest, report, applicantMeta = null, positions = [], compared = [], namesState, profileQueries, ai, advice;
let suggestions = [], activeSuggestion = -1, unjoinedOpen = false;
const validIds = () => positions.map(p => p.id);
const queryKey = () => JSON.stringify([conditions.branch, conditions.selected]);
const aiKey = () => JSON.stringify([queryKey(), conditions.workText.trim(), conditions.aiEnabled]);
let announcementTimer;
function announce(message) {
  clearTimeout(announcementTimer);
  document.querySelector('#announcement').textContent = message;
  announcementTimer = setTimeout(() => { document.querySelector('#announcement').textContent = ''; }, 8000);
}
function storageWarning() {
  const node = document.querySelector('#storage-warning');
  node.hidden = false;
  node.textContent = '브라우저 저장소를 사용할 수 없습니다. 현재 비교함은 사용할 수 있지만 새로고침 후 유지되지 않을 수 있습니다.';
}
function readCompare() {
  try { return normalizeCompare(JSON.parse(localStorage.getItem(storageKey) || '[]'), validIds()); }
  catch { storageWarning(); return []; }
}
function saveCompare() {
  try { localStorage.setItem(storageKey, JSON.stringify(compared)); } catch { storageWarning(); }
}
function compareButton(p) {
  const selected = compared.includes(p.id);
  return `<button type="button" class="button secondary compare-toggle" data-compare="${escape(p.id)}" aria-pressed="${selected}" aria-label="${escape(p.특기명)} ${selected ? '비교에서 빼기' : '비교에 담기'}">${selected ? '비교에서 빼기' : '비교에 담기'}</button>`;
}
function updateCompare() {
  document.querySelector('#compare-count').textContent = compared.length;
  document.querySelectorAll('[data-compare]:not(.aside-remove)').forEach(button => {
    const p = positions.find(p => p.id === button.dataset.compare);
    const selected = compared.includes(p.id);
    button.textContent = selected ? '비교에서 빼기' : '비교에 담기';
    button.setAttribute('aria-pressed', String(selected));
    button.setAttribute('aria-label', `${p.특기명} ${button.textContent}`);
  });
}
function clearAI() { const loading = ai?.status === 'loading'; ai = undefined; if (loading) aiClient.cancel(); }
function changedConditions() { clearAI(); unjoinedOpen = false; }
const caution = () => sourcesBox(d1.meta, manifest.meta);

function ensureNames() {
  const key = JSON.stringify([conditions.branch, conditions.type]);
  if (namesState?.key === key) return;
  const job = namesState = { key, status: 'loading', names: [] };
  namesAcross(conditions.branch, conditions.type).then(names => {
    if (namesState !== job) return;
    job.names = names; job.status = 'ready';
    if (isProfile()) render(false);
  }).catch(() => { if (namesState === job) { job.status = 'failed'; if (isProfile()) render(false); } });
}
function querySettled(branch, query) {
  if (location.hash !== '#/candidates' || branch !== conditions.branch) {
    updateEvidence(branch);
    return;
  }
  render(false);
  if (query.status !== 'ready') return;
  const n = query.results.length;
  const key = queryKey();
  setTimeout(() => {
    if (location.hash !== '#/candidates' || queryKey() !== key) return;
    if (n) mascot?.react(document.querySelector('.heading-count'), conditions.selected.length
      ? `${branchPhrase(branch)}에서 ${n}개 찾았어요! 조건 정보가 있는 후보가 먼저 나와요.`
      : `${branch === ALL_BRANCHES ? '육·해·공·해병' : branch} 군사특기 ${n}개예요. 프로필을 담으면 나와 연결된 것만 볼 수 있어요.`);
    else mascot?.react(document.querySelector('.empty'), '이 조건으로는 연결된 군사특기를 못 찾았어요. 다른 군이나 프로필 항목을 바꿔 볼까요?');
  }, 300);
}
function ensureAI(queryState) {
  if (!conditions.aiEnabled || !conditions.workText.trim() || queryState?.status !== 'ready' || !queryState.results.length) return;
  const key = aiKey();
  if (ai?.key === key) return;
  const job = ai = { key, status: 'loading' };
  if (navigator.onLine === false) { job.status = 'failed'; return; }
  const inputs = queryState.results.map(({ position, links }) => ({ id: position.id, 특기명: position.특기명,
    모집구분: position.모집구분, linkedNames: [...new Set(links.map(r => r.name))].sort() }));
  aiClient.score(conditions.workText, inputs).then(scores => {
    if (ai !== job) return;
    job.status = 'ready'; job.scores = scores;
    if (location.hash === '#/candidates') render(false);
  }).catch(() => { if (ai === job) { job.status = 'failed'; if (location.hash === '#/candidates') render(false); } });
}
function aiStatus() {
  if (!conditions.aiEnabled || !conditions.workText.trim()) return '';
  const message = ai?.status === 'ready' ? 'AI 명칭 유사도를 반영했습니다. 모집 조건 연결 여부·직접/간접 관련·연결 이름 수가 같은 후보 안에서만 순서를 조정합니다.'
    : ai?.status === 'loading' ? '명칭 비교용 AI 모델을 준비하고 있습니다. 기본 후보를 먼저 보여드립니다.'
    : ai?.status === 'skipped' ? 'AI를 중단했습니다. 기본 후보 순서입니다.' : 'AI를 사용할 수 없거나 후보가 없어 기본 결과를 보여드립니다.';
  return `<aside class="panel ai-status"><strong>실험 기능 · 명칭 유사도</strong><p role="status">${message}</p><p class="hint">특기명·모집구분·선택한 연결 이름만 비교합니다. 업무 적합성이나 지원 자격을 판단하지 않습니다. AI 표시는 모델의 추정입니다.</p>${ai?.status === 'loading' ? '<button class="button secondary" data-ai-stop>AI 중단</button>' : '<button class="button secondary" data-ai-retry>AI 다시 시도</button>'}</aside>`;
}
function segmented(name, values, current, label) {
  return `<fieldset class="segmented"><legend class="sr-only">${escape(label)}</legend>${values.map(v => `<label><input type="radio" name="${name}" value="${escape(v)}" ${v === current ? 'checked' : ''}><span>${escape(v)}</span></label>`).join('')}</fieldset>`;
}
function profileSwitcher() {
  const list = profiles.profiles;
  return `<div class="profile-switch"><p class="profile-switch-label" id="profile-switch-label">저장된 프로필 <span>${list.length} / ${PROFILE_LIMIT}</span></p>
    <div class="profile-tabs" role="group" aria-labelledby="profile-switch-label">${list.map(p => `<button type="button" class="profile-tab" data-profile-switch="${escape(p.id)}" aria-pressed="${p.id === profiles.active}"><span class="profile-tab-name">${escape(p.name)}</span><span class="profile-tab-count" aria-label="담은 항목 ${p.selected.length}개">${p.selected.length}</span></button>`).join('')}
    ${list.length < PROFILE_LIMIT ? '<button type="button" class="profile-tab profile-add" data-profile-add><span aria-hidden="true">＋</span> 새 프로필</button>' : ''}</div>
    ${list.length === 1 ? '<p class="profile-switch-hint">동생·친구 것이나 다른 경우(예: 자격증 딴 뒤)도 따로 저장해 두고 바꿔 가며 볼 수 있어요.</p>' : ''}</div>`;
}
function profileCart() {
  const groups = ['전공', '자격', '면허'].map(type => [type, conditions.selected.map((s, i) => [s, i]).filter(([s]) => s.type === type)]).filter(([, items]) => items.length);
  const saved = profileSavedAt ? `이 브라우저에 저장됨 · ${new Date(profileSavedAt).toLocaleString('ko-KR', { month: 'long', day: 'numeric', hour: '2-digit', minute: '2-digit' })}` : '담으면 이 브라우저에 자동 저장돼요';
  const name = activeName();
  const title = renamingProfile
    ? `<form class="profile-rename" data-profile-rename><label class="sr-only" for="profile-name">프로필 이름</label><input id="profile-name" name="profileName" value="${escape(name)}" maxlength="${PROFILE_NAME_MAX}" autocomplete="off" enterkeyhint="done"><button type="submit" class="button primary">저장</button></form>`
    : `<h2><span class="cart-name">${escape(name)}</span> <span class="cart-count">${conditions.selected.length}</span></h2><span class="cart-tools"><button type="button" class="text-link" data-profile-rename-open aria-label="${escape(name)} 이름 바꾸기">이름 바꾸기</button>${profiles.profiles.length > 1 ? `<span class="dot" aria-hidden="true">·</span><button type="button" class="text-link danger" data-profile-delete aria-label="${escape(name)} 프로필 지우기">지우기</button>` : ''}</span>`;
  return `${profileSwitcher()}<div class="cart-head">${title}</div>
    ${groups.length ? groups.map(([type, items]) => `<section class="cart-group"><h3>${escape(type)}</h3><ul>${items.map(([s, i]) => `<li><span>${escape(s.name)}</span><button type="button" class="cart-remove" data-remove-name="${i}" aria-label="${escape(s.name)} 빼기">×</button></li>`).join('')}</ul></section>`).join('')
      : '<div class="cart-empty"><span aria-hidden="true">＋</span><p>전공·자격증·면허를 검색해 <strong>담아</strong> 보세요. 여러 개 담을수록 더 많은 군사특기를 찾을 수 있어요.</p></div>'}
    <p class="cart-saved" role="status">${saved}</p>
    <button class="button primary large cart-submit" type="submit" form="profile-form">${conditions.selected.length ? `이 프로필로 군사특기 찾기` : escape(browseLabel())}</button>
    ${conditions.selected.length ? '<div class="cart-links"><a href="#/advice" data-profile-advice>AI 맞춤 조언 받기 →</a><button type="reset" form="profile-form" class="text-link">프로필 비우기</button></div>' : ''}`;
}
function nameSearch() {
  const nameReady = namesState?.status === 'ready';
  const types = nameTypes(conditions.branch);
  const typeWord = { 전공: '전공', 자격: '자격증', 면허: '면허' }[conditions.type] || '이름';
  return `${segmented('type', types, conditions.type, '이름 종류')}
      <div class="search-field">
        <label class="sr-only" for="name-search">${typeWord} 검색</label>
        <input id="name-search" type="search" role="combobox" aria-autocomplete="list" aria-controls="name-suggestions" aria-describedby="name-status" aria-expanded="false" autocomplete="off" ${nameReady ? '' : 'disabled'} placeholder="${nameReady ? `${typeWord} 검색 · 예: ${conditions.type === '전공' ? '컴퓨터공학' : conditions.type === '자격' ? '정보처리기사' : '운전면허'}` : '이름 목록을 불러오는 중…'}">
        <ul id="name-suggestions" class="suggestions" role="listbox" aria-label="공식 이름 검색 결과" hidden></ul>
      </div>
      <p id="name-status" class="hint" role="status">${nameReady ? '검색한 뒤 목록에서 골라 프로필에 담으세요. 병무청 자료에 있는 공식 이름만 담을 수 있어요.' : namesState?.status === 'failed' ? '이름 목록을 불러오지 못했습니다.' : '이름 목록을 불러오고 있습니다.'}</p>${namesState?.status === 'failed' ? '<button type="button" class="button secondary" data-names-retry>이름 목록 재시도</button>' : ''}`;
}
function renderLanding() {
  const ready = conditions.selected.length > 0;
  return `<section class="landing">
    <div class="landing-mimi" aria-hidden="true">${mimiSvg()}</div>
    <p class="landing-hello">안녕하세요, 저는 <strong>미미</strong>예요!</p>
    <h1>내 전공·자격증과 연결된<br>군사특기를 함께 찾아요</h1>
    <p class="landing-sub">병무청 공공데이터로 육군·해군·공군·해병의 군사특기를 찾고, 모집 조건과 일정을 비교해요.${ready ? ` 지난번에 담아 둔 프로필(${conditions.selected.length}개)이 있어요.` : ''}</p>
    <div class="landing-actions">
      <button type="button" class="button primary large" data-start="guided">미미와 함께 시작하기</button>
      <a class="button secondary large" href="${ready ? '#/search' : '#/profile'}" data-start="direct">바로 시작하기</a>
    </div>
    <p class="landing-note">미미가 화면을 하나씩 안내하고, 궁금한 건 대화로 답해 드려요. 지원 자격이나 합격 여부는 판정하지 않아요.</p>
    <button type="button" class="landing-more" data-jump="landing-guide-title">입대 과정 먼저 알아보기 <span aria-hidden="true">↓</span></button>
  </section>${guideIntro()}`;
}
function renderProfile() {
  ensureNames();
  return `<section class="page-heading compact"><span class="eyebrow">내 프로필</span><h1>전공·자격증·면허 담기</h1><p>내 전공과 가진 자격증·면허를 장바구니처럼 담아 두세요. 이 브라우저에 자동 저장되고, 군사특기 찾기와 AI 맞춤 조언에 그대로 쓰여요.</p></section>
    <div class="profile-layout">
    <form id="profile-form" class="search-card">
      <h2 class="card-title"><span class="step-no">+</span> 담을 항목 찾기</h2>
      ${nameSearch()}
      <p class="hint profile-branch-note">검색 목록은 <strong>${isAll() ? '육·해·공·해병 전체' : escape(conditions.branch)}</strong> 자료 기준이에요. 관심 군은 군사특기 찾기 화면에서 바꿀 수 있어요.</p>
    </form>
    <aside class="profile-cart" aria-label="내 프로필">${profileCart()}</aside>
    </div>`;
}
// 프로필이 둘 이상이면 특기 찾기 화면에서도 바로 바꿀 수 있게 고르기 칸을 보여 준다.
function profilePicker() {
  if (profiles.profiles.length < 2) return '';
  return `<div class="profile-picker"><label for="profile-select">쓸 프로필</label><select id="profile-select" name="profileSelect">${profiles.profiles.map(p => `<option value="${escape(p.id)}" ${p.id === profiles.active ? 'selected' : ''}>${escape(p.name)} (${p.selected.length}개)</option>`).join('')}</select></div>`;
}
function renderHome() {
  const scope = branchesOf(conditions.branch);
  const recruitments = [...new Set(d1.specialties.filter(s => scope.includes(s.군)).map(s => s.모집구분))].sort();
  const items = conditions.selected;
  return `<section class="page-heading compact centered"><span class="eyebrow">군사특기 찾기</span><h1>내 프로필과 연결된 군사특기 찾기</h1><p>관심 군을 고르면 내 프로필의 전공·자격증·면허와 연결된 군사특기를 찾아 드려요.</p></section>
    <form id="conditions-form" class="search-card">
      <h2 class="card-title"><span class="step-no">1</span> 관심 군</h2>
      ${segmented('branch', BRANCH_CHOICES, conditions.branch, '관심 군')}
      <p class="hint branch-note">${isAll() ? '육군·해군·공군·해병 군사특기를 한꺼번에 찾아요. 결과에서 군별로 나눠 볼 수 있어요.' : `${escape(conditions.branch)} 군사특기만 찾아요. 네 군을 한꺼번에 보려면 ‘전체’를 고르세요.`}</p>
      <h2 class="card-title"><span class="step-no">2</span> 내 프로필</h2>
      ${profilePicker()}
      ${items.length ? `<div class="profile-summary"><ul>${items.slice(0, 8).map(s => `<li>${escape(s.name)} <small>${escape(s.type)}</small></li>`).join('')}${items.length > 8 ? `<li class="more">외 ${items.length - 8}개</li>` : ''}</ul><a class="button secondary" href="#/profile">프로필 수정</a></div>`
        : `<div class="profile-summary empty"><p>아직 담은 전공·자격증·면허가 없어요. 프로필을 만들면 나와 연결된 군사특기만 골라 볼 수 있어요.</p><a class="button secondary" href="#/profile">프로필 만들기</a></div>`}
      <details class="more-options" ${conditions.recruitment ? 'open' : ''}><summary>세부 조건 · 모집구분</summary>
        <label class="field-title" for="recruitment">모집구분</label><select id="recruitment" name="recruitment"><option value="">전체</option>${recruitments.map(r => `<option ${r === conditions.recruitment ? 'selected' : ''}>${escape(r)}</option>`).join('')}</select><p class="hint">구분을 고르면 모집 조건 정보가 있는 해당 구분의 후보만 보여 드려요.</p>

      </details>
      <div class="search-actions"><button class="button primary large" type="submit">${items.length ? `${escape(branchPhrase(conditions.branch))}에서 내 프로필로 군사특기 찾기` : escape(browseLabel())}</button></div>
    </form>
    ${caution()}`;
}
function compareAside() {
  const items = compared.map(id => positions.find(p => p.id === id)).filter(Boolean);
  return `<h2>비교함 <span>${items.length} / ${COMPARE_LIMIT}</span></h2>${items.length ? `<ul>${items.map(p => `<li><span><strong>${escape(p.특기명)}</strong><small>${escape(p.군)} · ${escape(p.모집구분 || (p.specialty ? '모집구분 확인 필요' : '최근 모집 자료에 없음'))}</small></span>${compareButton(p).replace('비교에서 빼기</button>', '<span aria-hidden="true">×</span></button>').replace('class="button secondary compare-toggle"', 'class="aside-remove compare-toggle"')}</li>`).join('')}</ul>` : '<p class="hint">후보 카드의 ‘비교에 담기’를 누르면 여기에 모여요. 최대 3개까지 담을 수 있어요.</p>'}<a class="button ${items.length >= 2 ? 'primary' : 'secondary'}" href="#/compare">${items.length >= 2 ? `${items.length}개 비교하기` : '비교함 열기'}</a>`;
}
function candidateCard({ position: p, links, aiLabel }) {
  return `<article class="candidate panel ${p.specialty ? '' : 'unjoined-card'}">
    <div class="card-top">${isAll() ? `<span class="branch-tag" data-branch-tag="${escape(p.군)}">${escape(p.군)}</span>` : ''}<span class="${p.specialty ? 'tag' : 'meta'}">${p.specialty ? escape(p.모집구분 || FALLBACK.unknown) : '최근 모집 자료에 없음'}</span></div>
    <h2>${escape(p.특기명)}</h2>
    <div class="match-reasons">${evidenceSummary(links, !conditions.selected.length)}</div>
    ${p.specialty ? `<h3>자료 내 최신 접수기간</h3>${schedule(p, d1.meta, '접수', true, false)}${conditionBadges(p)}`
      : `<p class="hint">${FALLBACK.unjoined}</p>${official(URLS.requirements, '병무청 지원요건 검색')}`}
    ${aiLabel ? `<p class="hint">${escape(aiLabel)} · 모델 추정</p>` : ''}
    <div class="card-actions"><a class="button primary" href="#/position/${encodeURIComponent(p.id)}" aria-label="${escape(p.특기명)} 상세 보기">상세 보기</a>${compareButton(p)}</div>
    ${sourceFootnote()}</article>`;
}
// 정렬 설명. 접수 인원 스냅샷이 있으면 마지막 기준과 그 자료 날짜를 함께 밝힌다.
function sortNote() {
  const base = '모집 조건 정보가 있는 후보 → 직접 관련 → 간접 관련 → 연결 이름이 많은 순서입니다.';
  if (!applicantMeta) return `${base} 지원 우선순위나 공식 배점이 아닙니다.`;
  return `${base} 이 순서가 같으면 최근 1년 접수 인원이 많은 군사특기가 먼저입니다(병무청 접수현황, ${escape(formatKoreanDate(applicantMeta.fetchedAt))} 받은 자료 기준). 지원 우선순위·공식 배점·경쟁률·합격 가능성이 아닙니다.`;
}
function renderCandidates() {
  const queryState = profileQueries.get(conditions.branch, conditions.selected);
  ensureAI(queryState);
  const results = ai?.status === 'ready' && ai.key === aiKey() ? blendSimilarity(queryState.results, ai.scores) : queryState.results;
  const visible = filterCandidates(results, conditions);
  const header = `<section class="page-heading compact"><h1>군사특기 후보 <span class="heading-count">${queryState.status === 'ready' ? `${visible.length}개` : ''}</span></h1><p>${conditions.selected.length ? '고른 전공·자격 중 하나 이상과 연결된 군사특기예요.' : '선택한 군의 군사특기 전체예요. 전공·자격을 고르면 관련 후보만 볼 수 있어요.'}</p></section>
    <section class="condition-bar" aria-label="현재 조건"><dl>${showProfileName() ? `<div><dt>프로필</dt><dd class="condition-profile">${escape(activeName())}</dd></div>` : ''}<div><dt>군</dt><dd>${isAll() ? '전체 <small>육·해·공·해병</small>' : escape(conditions.branch)}</dd></div><div><dt>전공·자격·면허</dt><dd>${conditions.selected.length ? conditions.selected.map(s => escape(s.name)).join(', ') : '선택 안 함'}</dd></div><div><dt>모집구분</dt><dd>${escape(conditions.recruitment || '전체')}</dd></div></dl><a class="button primary" href="#/search">조건 수정하기</a></section>`;
  if (queryState.status === 'loading') return header + '<p class="loading" role="status">선택한 이름의 연결 자료를 불러오고 있습니다.</p>';
  if (queryState.status === 'failed') return header + `<section class="empty panel" role="alert"><h2>연결 자료를 불러오지 못했습니다</h2><p>다시 시도해 주세요. 조회 실패로 지원 가능 여부를 판단할 수 없습니다.</p><button class="button primary" data-query-retry>다시 불러오기</button></section>`;
  if (!results.length) return header + `<section class="empty panel"><h2>확인된 연결 결과가 없습니다</h2><p>${FALLBACK.empty}</p>${official(URLS.search, '병무청 지원가능분야 검색')}<a class="button primary" href="#/search">조건 수정</a></section>`;
  const groups = recruitmentGroups(results, conditions.joinedOnly, conditions.listBranch);
  // Keep a selected chip available even when this search has zero candidates in that group.
  if (conditions.recruitment && !groups.some(([name]) => name === conditions.recruitment)) groups.push([conditions.recruitment, 0]);
  const allCount = filterCandidates(results, { joinedOnly: conditions.joinedOnly, listBranch: conditions.listBranch }).length;
  // 관심 군이 '전체'면 결과를 한 군으로 좁혀 볼 수 있는 칩을 먼저 보여 준다(프로필의 관심 군은 그대로 '전체').
  const byBranch = isAll() ? branchGroups(results, conditions) : [];
  const branchFilter = isAll() ? `<fieldset><legend>군</legend><div class="filter-chips">${[['', byBranch.reduce((n, [, c]) => n + c, 0)], ...byBranch].map(([name, count]) => `<button type="button" class="chip filter-chip" data-list-branch="${escape(name)}" aria-pressed="${conditions.listBranch === name}">${escape(name || '모든 군')} <span>${count}개</span></button>`).join('')}</div></fieldset>` : '';
  const filters = `<section class="list-filters panel" aria-label="후보 목록 필터">${branchFilter}<fieldset><legend>모집구분</legend><div class="filter-chips">${[['', allCount], ...groups].map(([name, count]) => `<button type="button" class="chip filter-chip" data-recruitment="${escape(name)}" aria-pressed="${conditions.recruitment === name}">${escape(name || '전체')} <span>${count}개</span></button>`).join('')}</div></fieldset>
    <label class="choice joined-toggle"><input id="joined-only" type="checkbox" name="joinedOnly" ${conditions.joinedOnly ? 'checked' : ''}>조건 정보 있는 후보만</label>
    <p id="result-count" class="hint" role="status" aria-live="polite">전체 ${results.length}개 중 ${visible.length}개 · 모집 조건 정보와 연결된 후보 ${visible.filter(r => r.position.specialty).length}개</p>
    <p class="sort-note">${sortNote()}</p></section>`;
  if (!visible.length) return header + filters + `<section class="empty panel"><h2>이 필터에 해당하는 후보가 없습니다</h2><p>선택한 모집구분이나 조건 정보 필터를 바꾸면 다른 후보를 볼 수 있습니다.</p><button class="button secondary" data-clear-filters>목록 필터 초기화</button></section>`;
  const joined = visible.filter(r => r.position.specialty), unjoined = visible.filter(r => !r.position.specialty);
  return header + `<div class="results-layout"><div class="results-main">` + filters + aiStatus() + `${joined.length ? `<div class="candidate-grid">${joined.map(candidateCard).join('')}</div>` : ''}
    ${unjoined.length ? `<details class="unjoined-group" ${unjoinedOpen ? 'open' : ''}><summary>최근 모집 조건 자료에 없는 후보 ${unjoined.length}개 보기</summary><p class="hint">전공·자격 연결은 확인됐지만 ${FALLBACK.unjoinedNote}</p><div class="candidate-grid">${unjoined.map(candidateCard).join('')}</div></details>` : ''}</div><aside id="compare-aside" class="compare-aside ${compared.length ? '' : 'is-empty'}" aria-label="비교함 미리보기">${compareAside()}</aside></div>${caution()}`;
}
function profileEvidence(p, detailed) {
  if (!conditions.selected.length) return '<p class="hint">내 프로필에 담은 항목이 없습니다. <a href="#/profile">전공·자격증·면허 담기</a></p>';
  const query = profileQueries.get(p.군, conditions.selected);
  if (query.status === 'loading') return '<p class="hint" role="status">프로필 연결 근거를 불러오고 있습니다.</p>';
  if (query.status === 'failed') return `<p class="hint">프로필 연결 자료를 불러오지 못했습니다.</p><button type="button" class="button secondary" data-evidence-retry="${escape(p.군)}">연결 근거 다시 불러오기</button>`;
  const links = query.results.find(result => result.position.id === p.id)?.links;
  if (!links?.length) return `<p class="hint">공식 자료에서 내 프로필과 이 군사특기의 연결을 찾지 못했습니다.</p>${detailed ? source(manifest.meta, `${p.군} · 선택한 전공·자격·면허 기준`) + official(URLS.requirements, '병무청 지원요건 검색') : ''}`;
  return detailed ? evidence(links, manifest.meta, p.군) : evidenceSummary(links);
}
function evidenceSlot(p, detailed = false) {
  return `<div data-profile-evidence="${escape(p.id)}" aria-live="polite" tabindex="-1">${profileEvidence(p, detailed)}</div>`;
}
function updateEvidence(branch) {
  // Preserve expanded source details and the comparison table's scroll position.
  for (const slot of main.querySelectorAll('[data-profile-evidence]')) {
    const p = positions.find(position => position.id === slot.dataset.profileEvidence);
    if (p.군 === branch) slot.innerHTML = profileEvidence(p, location.hash.startsWith('#/position/'));
  }
  // 상세 화면의 배점 칸도 '내 프로필로 찾은 칸'을 새 연결로 다시 그린다.
  const scoringPanel = main.querySelector('#scoring-content[data-ready]');
  const shown = scoringPanel && positions.find(position => position.id === scoringPanel.dataset.position);
  if (shown?.군 === branch) fillScoring(scoringPanel, shown);
}
// 배점(D6)·육군 합격선(F1) 사본. 상세 화면을 처음 열 때 한 번 받는다. 하나가 없어도 다른 하나는 보여 준다.
async function loadScoring(branch) {
  const [scoring, cutlines] = await Promise.all([store.get(`scoring/${branch}.json`).catch(() => null), store.get('cutlines.json').catch(() => null)]);
  return { scoring, cutlines };
}
const readMajor = () => { try { return localStorage.getItem(MAJOR_KEY) ?? ''; } catch { return ''; } };
function profileLinksFor(p) {
  if (!conditions.selected.length) return [];
  const query = profileQueries.get(p.군, conditions.selected);
  if (query.status === 'loading') return null;
  return query.results?.find(result => result.position.id === p.id)?.links ?? [];
}
async function fillScoring(panel, position) {
  const route = location.hash;
  const data = await loadScoring(position.군);
  if (!panel.isConnected || location.hash !== route) return;
  panel.innerHTML = scoringMarkup(position, data, profileLinksFor(position), conditions.selected.length > 0, readMajor());
  panel.dataset.ready = '';
}
const statusRequests = new Map();
function loadStatus(position) {
  const query = new URLSearchParams({ 군: position.군, 특기코드: position.특기코드, 특기명: position.특기명 }).toString();
  const cached = statusRequests.get(query);
  if (cached && Date.now() < cached.expires) return cached.promise;
  // 같은 군사특기의 진행 중인 요청을 공유하고, 성공한 응답을 받은 시점부터 5분간 재사용한다.
  const entry = { expires: Infinity };
  entry.promise = fetch(`/api/status?${query}`).then(async response => {
    if (!response.ok) throw new Error('접수현황 조회 실패');
    const data = await response.json();
    if (data?.ok !== true || data.confirmed !== true || !Array.isArray(data.rows)) throw new Error('접수현황 응답 오류');
    entry.expires = Date.now() + 5 * 60_000;
    return data;
  }).catch(() => {
    statusRequests.delete(query);
    return null;
  });
  statusRequests.set(query, entry);
  return entry.promise;
}
const seoulDate = new Intl.DateTimeFormat('ko-KR', {
  timeZone: 'Asia/Seoul', year: 'numeric', month: '2-digit', day: '2-digit',
});
// 시작일이 올바른 날짜일 때만 끝 날짜에서 같은 연도를 생략한다.
const validStatusYear = value => formatStatusDate(value) !== value ? value : '';
function statusPeriod(row, today) {
  const phase = getStatusPhase(row, today);
  const badge = phase === '접수 중' ? 'badge verified' : phase === '마감' ? 'badge neutral' : 'badge';
  return `${raw(formatStatusDate(row.접수시작))} ~ ${raw(formatStatusDate(row.접수종료, validStatusYear(row.접수시작)))}${phase ? ` <span class="${badge}">${escape(phase)}</span>` : ''}`;
}
function statusMarkup(data) {
  const menu = link(STATUS_PAGE, '병무청 군지원 메뉴');
  if (data?.confirmed !== true) return `<p>현재 지원현황을 확인하지 못했습니다. 병무청 군지원 메뉴에서 확인해 주세요.</p>${menu}`;
  const rows = data.rows;
  if (!rows.length) return `<p>이 군사특기의 접수현황 자료를 찾지 못했습니다. 취업맞춤 특기병이거나 병무청 자료의 군사특기 이름·코드가 다를 수 있습니다.</p>${menu}`;
  const { year, month, day } = Object.fromEntries(seoulDate.formatToParts(new Date()).map(part => [part.type, part.value]));
  const today = `${year}${month}${day}`;
  const fields = ['모집분야', '입영부대', '입영월', ...COUNT_FIELDS];
  return `<div class="table-scroll status-table" role="region" aria-label="회차별 접수현황" tabindex="0"><table>
    <caption class="sr-only">회차별 모집인원과 접수현황</caption>
    <thead><tr><th scope="col">년도·회차</th><th scope="col">접수기간</th>${fields.map(field => `<th scope="col">${field}</th>`).join('')}</tr></thead>
    <tbody>${rows.map(row => `<tr><th scope="row">${/^\d{4}$/.test(row.년도 ?? '') && /^\d+$/.test(row.회차 ?? '') ? `${escape(row.년도)}년 ${escape(row.회차)}회차` : `${raw(row.년도)} · ${raw(row.회차)}`}</th><td>${statusPeriod(row, today)}</td>${fields.map(field => `<td>${raw(field === '입영월' ? formatStatusMonth(row[field]) : row[field])}</td>`).join('')}</tr>`).join('')}</tbody></table></div>
    <p class="meta">조회 시각(한국시간) ${dateMarkup(data.fetchedAt, true)} · 출처 ${link(STATUS_SOURCE, '병무청 모집병 군지원 접수현황')} · ${menu}</p>
    <p class="hint">지원율은 병무청 자료 원문 값이며 합격 가능성을 뜻하지 않습니다. 자료에는 마감된 회차도 포함되며, 최근 3개 회차만 표시합니다.</p>`;
}
async function fillStatus(panel, position) {
  const route = location.hash;
  const data = await loadStatus(position);
  if (panel.isConnected && location.hash === route) panel.innerHTML = statusMarkup(data);
}
function renderDetail(p) {
  // 읽는 순서: 무슨 군사특기인지(하는 일) → 한눈에 보기 → 모집구분·연결 근거·일정 → 접수현황 → 배점·지난 합격선 → (접힌) 조건 원문
  const entries = Object.entries(p.specialty?.조건 ?? {});
  const filled = entries.filter(([, values]) => hasConditionValue(values));
  const blank = entries.filter(([, values]) => !hasConditionValue(values)).map(([name]) => name);
  return `<a class="back-link" href="#/candidates">후보 목록으로 돌아가기</a><section class="page-heading detail-hero"><span class="eyebrow">${escape(p.군)} · ${escape(p.모집구분 || (p.specialty ? '모집구분 확인 필요' : FALLBACK.unjoined))}</span><h1>${escape(p.특기명)}</h1><div class="detail-identity">${identity(p, manifest.meta)}</div><div class="actions">${compareButton(p)}<a class="button secondary" href="#/compare">비교함 보기</a></div></section>
    ${aboutDuty(p)}${glance(p)}
    <div class="detail-grid"><section class="panel detail-panel"><h2>모집구분</h2>${recruitment(p, d1.meta, manifest.meta)}<h2>내 프로필과의 연결 근거</h2>${evidenceSlot(p, true)}</section>
    <section class="panel detail-panel"><h2>모집일정 · 자료 내 최신 회차</h2><h3>접수기간 <span class="optional">한국시간</span></h3>${schedule(p, d1.meta, '접수', false)}<h3>입영시기 <span class="optional">월 단위</span></h3>${schedule(p, d1.meta, '입영', false)}${official(URLS.plan, '현재 모집계획 확인')}</section>
    <section class="panel detail-panel full-width"><h2>최근 접수현황 <span class="optional">병무청 자료</span></h2><div id="status-content" aria-live="polite"><p>접수현황을 불러오는 중입니다.</p></div></section>
    <section class="panel detail-panel full-width scoring-panel"><h2>선발 배점 · 지난 합격선 <span class="optional">병무청 자료</span></h2><div id="scoring-content" data-position="${escape(p.id)}" aria-live="polite"><p>배점 자료를 불러오는 중입니다.</p></div></section>
    <details class="panel detail-panel full-width detail-raw"><summary><span class="detail-raw-title">모집 조건 원문 보기</span><span class="meta">${entries.length ? `병무청 자료 그대로 · 값이 있는 항목 ${filled.length}개${blank.length ? ` · 빈 항목 ${blank.length}개` : ''}` : '이 군사특기는 모집 조건 자료가 없어요'}</span></summary>
      ${filled.length || !entries.length ? rawConditions(p, d1.meta, entries.length ? filled : undefined) : ''}${blank.length ? `<p class="hint detail-raw-blank"><strong>자료에 값이 없는 항목</strong> ${blank.map(escape).join(', ')}. 기준이 없다는 뜻인지는 자료에 나와 있지 않으니 모집 공고에서 확인해 주세요.</p>` : ''}</details></div>${caution()}`;
}
function renderCompare() {
  const selected = compared.map(id => positions.find(p => p.id === id));
  const detailHref = p => `#/position/${encodeURIComponent(p.id)}`;
  return `<section class="page-heading"><h1>내 비교함 <span class="heading-count">${selected.length} / ${COMPARE_LIMIT}</span></h1><p>모집 조건과 일정을 나란히 비교해 보세요. 항목별 출처와 전체 원문은 상세 보기에서 확인할 수 있습니다.</p></section>${selected.length
    ? `<p class="hint">전공·자격 연결은 내 프로필을 기준으로 각 군의 자료에서 조회합니다. 코드의 의미와 단위는 병무청 모집 공고에서 확인해 주세요.</p>${compareTable(selected, {
      meta: d1.meta,
      links: p => evidenceSlot(p),
      title: p => `<a class="table-title" href="${detailHref(p)}">${escape(p.특기명)}</a>`,
      actions: p => `<div class="compare-actions">${compareButton(p)}<a href="${detailHref(p)}">상세 보기</a>${sourceFootnote()}</div>`,
    })}` : '<section class="empty panel"><h2>아직 담은 후보가 없습니다</h2><p>후보 목록에서 ‘비교에 담기’를 눌러 최대 3개까지 담아 보세요.</p><a class="button primary" href="#/candidates">후보 살펴보기</a></section>'}${caution()}`;
}
function notFound() { return '<section class="empty panel"><h1>페이지를 찾을 수 없습니다</h1><a href="#/search">군사특기 찾기로 돌아가기</a></section>'; }
function isProfile() { return location.hash === '#/profile'; }
function isHome() { return !location.hash || location.hash === '#/' || location.hash === '#main'; }
function isSearch() { return location.hash === '#/search'; }
function render(focus = true) {
  const previous = document.activeElement;
  const compareIndex = [...main.querySelectorAll('[data-compare]')].indexOf(previous);
  const focusSelector = previous?.id ? `#${CSS.escape(previous.id)}` : previous?.tagName === 'H1' ? 'h1' :
    previous?.matches('.unjoined-group > summary') ? '.unjoined-group > summary' :
    ['data-recruitment', 'data-list-branch', 'data-compare', 'data-ai-stop', 'data-ai-retry'].filter(attr => previous?.hasAttribute(attr))
      .map(attr => `[${attr}="${CSS.escape(previous.getAttribute(attr))}"]`).join('');
  let active = 'candidates';
  document.body.classList.toggle('on-landing', isHome());
  if (isHome()) { main.innerHTML = renderLanding(); active = 'landing'; }
  else if (isSearch()) { main.innerHTML = renderHome(); active = 'home'; }
  else if (isProfile()) { main.innerHTML = renderProfile(); active = 'profile'; }
  else if (location.hash === '#/candidates') main.innerHTML = renderCandidates();
  else if (location.hash === '#/advice') {
    // AI 조언은 이제 마스코트 대화창에서 연다. 예전 주소로 오면 홈을 보여 주고 대화창을 연다.
    history.replaceState(null, '', '#/search');
    main.innerHTML = renderHome(); active = 'home';
    openDrawer();
  }
  else if (location.hash === '#/compare') { main.innerHTML = renderCompare(); active = 'compare'; }
  else if (location.hash === '#/guide') { main.innerHTML = renderGuide(); active = 'guide'; }
  else if (location.hash.startsWith('#/position/')) {
    let id; try { id = decodeURIComponent(location.hash.slice('#/position/'.length)); } catch { /* invalid URL */ }
    const p = positions.find(p => p.id === id);
    main.innerHTML = p ? renderDetail(p) : notFound();
    if (p) { fillStatus(main.querySelector('#status-content'), p); fillScoring(main.querySelector('#scoring-content'), p); }
  } else main.innerHTML = notFound();
  document.querySelectorAll('[data-nav]').forEach(a => a.dataset.nav === active ? a.setAttribute('aria-current', 'page') : a.removeAttribute('aria-current'));
  updateCompare();
  document.title = `${main.querySelector('h1')?.textContent || '군사특기 후보 비교'} | 미미파`;
  if (focus) { const h = main.querySelector('h1'); if (h) { h.tabIndex = -1; h.focus(); } window.scrollTo(0, 0); }
  else {
    let next = focusSelector ? main.querySelector(focusSelector) : null;
    if (!next && compareIndex >= 0) {
      const buttons = [...main.querySelectorAll('[data-compare]')];
      next = buttons[Math.min(compareIndex, buttons.length - 1)] || main.querySelector('h1');
    }
    if (next?.tagName === 'H1') next.tabIndex = -1;
    next?.focus({ preventScroll: true });
  }
}
function updateSuggestions() {
  const input = document.querySelector('#name-search');
  suggestions = searchNames(namesState?.names ?? [], input.value, conditions.selected, conditions.type);
  activeSuggestion = -1;
  input.removeAttribute('aria-activedescendant');
  input.setAttribute('aria-expanded', String(suggestions.length > 0));
  const list = document.querySelector('#name-suggestions');
  list.hidden = !suggestions.length;
  list.innerHTML = suggestions.map((name, i) => `<li role="option" id="suggestion-${i}" aria-selected="false" data-add-name="${i}">${escape(name)}</li>`).join('');
  const quick = enterSuggestion(suggestions, input.value);
  document.querySelector('#name-status').textContent = suggestions.length
    ? `공식 이름 ${suggestions.length}개 표시 · ${quick >= 0 ? `Enter를 누르면 ‘${suggestions[quick]}’을(를) 담아요.` : '목록에서 선택하세요. 더 구체적으로 입력하면 결과를 좁힐 수 있습니다.'}`
    : input.value.trim() ? '일치하는 이름이 없습니다. 임의 입력은 선택되지 않습니다.' : '이름 일부를 입력한 뒤 목록에서 선택하세요.';
}
function addName(index) {
  const name = suggestions[index];
  if (!name || !namesState?.names.includes(name)) return;
  const selection = { name, type: conditions.type };
  if (!conditions.selected.some(s => selectionKey(s) === selectionKey(selection))) conditions.selected.push(selection);
  changedConditions(); saveProfile(); render(false); document.querySelector('#name-search').focus();
  announce(`${name}을(를) 프로필에 담았어요. 지금 ${conditions.selected.length}개예요.`);
  // 이름이 다른 이름에 포함되는 경우(예: 공학 ⊂ 컴퓨터공학)에도 방금 담은 항목 옆에서 반응하도록 정확히 비교한다.
  const added = [...document.querySelectorAll('.cart-group li')].find(li => li.querySelector('span')?.textContent === name);
  mascot?.react(added, conditions.selected.length === 1 ? `${name} 담기 완료! 하나 더 담아도 좋아요.` : `${name}까지 ${conditions.selected.length}개! 다 담았으면 아래 버튼으로 군사특기를 찾아요.`);
}
main.addEventListener('input', event => {
  if (event.target.id === 'name-search') updateSuggestions();
  if (event.target.name === 'workText') { conditions.workText = event.target.value.slice(0, 500); clearAI(); }
});
main.addEventListener('keydown', event => {
  if (event.target.id === 'profile-name' && event.key === 'Escape') {
    event.preventDefault(); event.stopPropagation(); renamingProfile = false; render(false);
    document.querySelector('[data-profile-rename-open]')?.focus({ preventScroll: true });
    return;
  }
  if (event.target.id !== 'name-search') return;
  if (event.key === 'Enter') {
    event.preventDefault();
    if (event.isComposing) return; // 한글 조합을 끝내는 Enter는 담기로 쓰지 않는다.
    // 화살표로 고른 항목이 없으면 입력과 똑같은 이름이나 하나뿐인 후보를 담는다.
    const index = activeSuggestion >= 0 ? activeSuggestion : enterSuggestion(suggestions, event.target.value);
    if (index >= 0) addName(index);
    else if (suggestions.length) announce('후보가 여러 개예요. ↑↓ 키나 마우스로 목록에서 골라 주세요.');
  }
  if (event.key === 'Escape') { document.querySelector('#name-suggestions').hidden = true; event.target.setAttribute('aria-expanded', 'false'); activeSuggestion = -1; event.target.removeAttribute('aria-activedescendant'); }
  if (['ArrowDown', 'ArrowUp'].includes(event.key) && suggestions.length) {
    event.preventDefault();
    activeSuggestion = activeSuggestion < 0 ? (event.key === 'ArrowDown' ? 0 : suggestions.length - 1)
      : (activeSuggestion + (event.key === 'ArrowDown' ? 1 : -1) + suggestions.length) % suggestions.length;
    document.querySelector('#name-suggestions').hidden = false;
    event.target.setAttribute('aria-expanded', 'true'); event.target.setAttribute('aria-activedescendant', `suggestion-${activeSuggestion}`);
    document.querySelectorAll('[data-add-name]').forEach((node, i) => node.setAttribute('aria-selected', String(i === activeSuggestion)));
    document.querySelector(`#suggestion-${activeSuggestion}`).scrollIntoView({ block: 'nearest' });
  }
});
main.addEventListener('change', event => {
  const { name, value, checked } = event.target;
  if (name === 'branch' && BRANCH_CHOICES.includes(value)) {
    conditions.branch = value; resetListFilters(); changedConditions(); saveProfile(); render(false);
    mascot?.react(document.querySelector('input[name=branch]:checked')?.closest('label'), mascot.branchLine(value));
  } else if (name === 'type') { conditions.type = value; render(false); }
  else if (name === 'recruitment') { conditions.recruitment = value; }
  else if (name === 'joinedOnly') { conditions.joinedOnly = checked; render(false); announce(document.querySelector('#result-count').textContent); }
  else if (name === 'aiEnabled') { conditions.aiEnabled = checked; clearAI(); }
  else if (name === 'profileSelect') switchToProfile(value);
  else if (event.target.matches('[data-scoring-major]')) {
    // 고른 학교·학년은 이 브라우저에만 남긴다(서버로 보내지 않음). 다시 그린 뒤 같은 칸에 초점을 둔다.
    try { value ? localStorage.setItem(MAJOR_KEY, value) : localStorage.removeItem(MAJOR_KEY); } catch { /* 저장 못 해도 이번 화면엔 반영 */ }
    const panel = main.querySelector('#scoring-content');
    const shown = panel && positions.find(position => position.id === panel.dataset.position);
    if (shown) fillScoring(panel, shown).then(() => panel.querySelector('[data-scoring-major]')?.focus());
  }
});
main.addEventListener('toggle', event => {
  if (event.target.matches('.unjoined-group')) unjoinedOpen = event.target.open;
}, true);
function commitRename(input) {
  if (!renamingProfile) return;
  renamingProfile = false;
  const before = activeName();
  profiles = renameProfile(profiles, profiles.active, input?.value);
  persistProfiles(); render(false);
  document.querySelector('[data-profile-rename-open]')?.focus({ preventScroll: true });
  if (activeName() !== before) announce(`프로필 이름을 ‘${activeName()}’(으)로 바꿨어요.`);
}
main.addEventListener('submit', event => {
  if (event.target.matches('[data-profile-rename]')) { event.preventDefault(); commitRename(event.target.querySelector('#profile-name')); }
});
main.addEventListener('focusout', event => {
  // 이름 칸 밖으로 나가면(저장 버튼 제외) 쓴 이름을 저장한다.
  if (event.target.id === 'profile-name' && !event.relatedTarget?.closest('[data-profile-rename]')) commitRename(event.target);
});
main.addEventListener('submit', event => { if (['conditions-form', 'profile-form'].includes(event.target.id)) { event.preventDefault(); location.hash = '/candidates'; } });
main.addEventListener('reset', event => { event.preventDefault(); if (conditions.selected.length && !confirm(`${profileLabel()}에 담은 항목을 모두 비울까요? 이 브라우저에 저장된 내용도 지워져요.`)) return; conditions = emptyConditions(); clearProfile(); changedConditions(); render(false); document.querySelector('input[name=branch]:checked')?.focus(); });
main.addEventListener('click', event => {
  if (event.target.closest('[data-start="guided"]')) { startGuided(); return; }
  const jump = event.target.closest('[data-jump]');
  if (jump) {
    const target = document.getElementById(jump.dataset.jump);
    target?.focus({ preventScroll: true }); target?.scrollIntoView({ block: 'start', behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
    return;
  }
  if (event.target.closest('[data-profile-advice]')) { event.preventDefault(); openDrawer(); advice.profileAdvice(); return; }
  const switchButton = event.target.closest('[data-profile-switch]');
  if (switchButton) { switchToProfile(switchButton.dataset.profileSwitch); document.querySelector(`[data-profile-switch="${CSS.escape(profiles.active)}"]`)?.focus({ preventScroll: true }); return; }
  if (event.target.closest('[data-profile-add]')) {
    const before = profiles;
    profiles = addProfile(profiles); // 새 프로필은 관심 군 '전체'로 시작한다.
    if (profiles === before) { announce(`프로필은 ${PROFILE_LIMIT}개까지 저장할 수 있어요.`); return; }
    // 새 프로필은 빈 상태로 시작하고, 바로 이름을 쓸 수 있게 이름 칸을 연다.
    renamingProfile = true;
    persistProfiles(); activeChanged(); render(false);
    const input = document.querySelector('#profile-name');
    input?.focus(); input?.select();
    announce(`새 프로필 ‘${activeName()}’을(를) 만들었어요. 이름을 바꾸고 전공·자격증을 담아 보세요.`);
    return;
  }
  if (event.target.closest('[data-profile-rename-open]')) {
    renamingProfile = true; render(false);
    const input = document.querySelector('#profile-name'); input?.focus(); input?.select();
    return;
  }
  if (event.target.closest('[data-profile-delete]')) {
    const name = activeName();
    if (!confirm(`‘${name}’ 프로필을 지울까요? 담아 둔 항목 ${conditions.selected.length}개도 함께 지워져요.`)) return;
    profiles = removeProfile(profiles, profiles.active);
    renamingProfile = false;
    persistProfiles(); activeChanged(); render(false);
    document.querySelector(`[data-profile-switch="${CSS.escape(profiles.active)}"]`)?.focus({ preventScroll: true });
    announce(`‘${name}’ 프로필을 지웠어요. 지금은 ‘${activeName()}’ 프로필이에요.`);
    return;
  }
  if (event.target.closest('[data-source-link]')) {
    event.preventDefault();
    const target = document.querySelector('#data-sources');
    target?.focus({ preventScroll: true }); target?.scrollIntoView({ block: 'start' });
    return;
  }
  const branchChip = event.target.closest('[data-list-branch]');
  if (branchChip) {
    conditions.listBranch = branchChip.dataset.listBranch;
    render(false);
    announce(document.querySelector('#result-count').textContent);
    return;
  }
  const recruitmentChip = event.target.closest('[data-recruitment]');
  if (recruitmentChip || event.target.closest('[data-clear-filters]')) {
    conditions.recruitment = recruitmentChip?.dataset.recruitment ?? '';
    if (!recruitmentChip) { conditions.joinedOnly = false; conditions.listBranch = ''; }
    render(false);
    if (!recruitmentChip) document.querySelector('[data-recruitment]')?.focus();
    announce(document.querySelector('#result-count').textContent);
    return;
  }
  const add = event.target.closest('[data-add-name]'); if (add) addName(Number(add.dataset.addName));
  const remove = event.target.closest('[data-remove-name]'); if (remove) { conditions.selected.splice(Number(remove.dataset.removeName), 1); changedConditions(); saveProfile(); render(false); document.querySelector('#name-search')?.focus(); }
  if (event.target.closest('[data-names-retry]')) { namesState = undefined; render(false); }
  if (event.target.closest('[data-query-retry]')) { profileQueries.retry(conditions.branch); render(false); }
  const retry = event.target.closest('[data-evidence-retry]');
  if (retry) {
    retry.closest('[data-profile-evidence]').focus({ preventScroll: true });
    profileQueries.retry(retry.dataset.evidenceRetry);
    updateEvidence(retry.dataset.evidenceRetry);
  }
  if (event.target.closest('[data-ai-stop]')) { clearAI(); ai = { key: aiKey(), status: 'skipped' }; render(false); }
  if (event.target.closest('[data-ai-retry]')) { clearAI(); render(false); }
  const button = event.target.closest('[data-compare]');
  if (button) {
    const result = toggleCompare(compared, button.dataset.compare, validIds());
    if (result.status === 'full') { mascot?.react(document.querySelector('#compare-aside') || document.querySelector('[data-nav=compare]'), '비교함이 꽉 찼어요! 하나 빼고 다시 담아 주세요.'); return announce('비교함에는 최대 3개까지 담을 수 있습니다.'); }
    if (result.status === 'invalid') return;
    compared = result.ids; saveCompare();
    if (location.hash === '#/compare') render(false); else { updateCompare(); const aside = document.querySelector('#compare-aside'); if (aside) { aside.innerHTML = compareAside(); aside.classList.toggle('is-empty', !compared.length); } }
    announce(`비교함 ${compared.length}개 · ${result.status === 'added' ? '담았습니다.' : '뺐습니다.'}`);
    if (result.status === 'added' && location.hash !== '#/compare') mascot?.react(document.querySelector('#compare-aside') || document.querySelector('[data-nav=compare]'),
      compared.length >= 2 ? `비교함 ${compared.length}개! 이제 나란히 비교해 볼까요?` : '비교함에 담았어요. 하나 더 담으면 비교할 수 있어요.');
  }
});
window.addEventListener('offline', () => { if (ai?.status === 'loading') aiClient.cancel(); });
document.querySelector('.skip-link').addEventListener('click', event => { event.preventDefault(); main.focus(); main.scrollIntoView(); });
const drawer = document.querySelector('#assistant-drawer');
const backdrop = document.querySelector('.drawer-backdrop');
let mascot;
// 대화창 안에서 보던 자리 지키기. 창을 닫았다 열거나 '크게 보기'로 폭이 바뀌어 글이 다시 흘러도
// 보던 내용이 그 자리에 있게 한다(예전에는 스크롤 숫자만 남아 엉뚱한 곳이 보였다).
// 열릴 때 커지는 애니메이션(transform) 중에도 맞도록 화면 좌표가 아니라 offsetTop으로 잰다.
const chatBody = drawer.querySelector('.drawer-body');
const chatFoot = drawer.querySelector('.drawer-foot');
function topInChat(el) {
  let y = 0, node = el;
  while (node && node !== chatBody) { y += node.offsetTop; node = node.offsetParent; }
  return node === chatBody ? y : null;
}
function chatAnchor(el) {
  const y = el && topInChat(el);
  return y === null || y === undefined ? null : { el, offset: y - chatBody.scrollTop };
}
function restoreChat(anchor) {
  const y = anchor?.el.isConnected ? topInChat(anchor.el) : null;
  if (y !== null && y !== undefined) chatBody.scrollTop = y - anchor.offset;
}
// 맨 위에 보이는 대화 차례(li). 닫았다 열면 대화가 새로 그려지므로 몇 번째 차례인지로 기억한다.
let savedChat = null;
function rememberChat() {
  if (!chatBody.scrollTop) { savedChat = null; return; }
  const items = [...chatBody.querySelectorAll('.advice-thread > li')];
  const index = items.findIndex(li => topInChat(li) + li.offsetHeight > chatBody.scrollTop);
  savedChat = index < 0 ? { bottom: true } : { index, offset: topInChat(items[index]) - chatBody.scrollTop };
}
// 넓은 화면(1100px 이상)에서는 대화창 자리를 비우려고 본문 폭이 줄었다 늘었다 한다. 그때 글이 다시 흘러
// 읽던 곳이 다른 내용으로 바뀌어 보였다(브라우저의 자동 위치 보정은 폭 변경 때 꺼진다). 보던 요소를 같은 높이에 다시 맞춘다.
function keepPagePosition(change) {
  if (innerWidth < 1100 || scrollY < 1) return change();
  const box = main.getBoundingClientRect(), top = (document.querySelector('.site-header')?.offsetHeight ?? 0) + 24;
  const el = [0, 60, 140].map(dy => document.elementFromPoint(box.left + box.width / 2, top + dy))
    .find(hit => hit && hit !== main && main.contains(hit));
  const before = el?.getBoundingClientRect().top;
  change();
  if (el) window.scrollBy(0, el.getBoundingClientRect().top - before);
}
function openDrawer() {
  if (!advice) return;
  // 열 때마다 다시 그려 프로필 변경을 반영한다. 대화 내역(turns)은 advice 화면이 기억한다.
  chatBody.innerHTML = advice.html();
  advice.mount(chatBody);
  // 입력칸은 스크롤되는 대화 밖, 창 바닥에 둔다. 대화 안(sticky)에 있으면 iPhone에서 대화를 끝까지 끌어올릴 때
  // 튕기는 동작에 입력칸도 딸려 올라가 그 아래가 비어 보였다. 입력칸 이벤트는 폼에 직접 걸려 있어 옮겨도 그대로 동작한다.
  chatFoot.replaceChildren(...chatBody.querySelectorAll('.advice-composer'));
  if (drawer.classList.contains('expanded') !== wantExpanded) setExpanded(wantExpanded, { walk: false, remember: false });
  drawer.hidden = false;
  backdrop.hidden = false;
  keepPagePosition(() => document.body.classList.add('drawer-open'));
  document.body.classList.toggle('drawer-expanded', drawer.classList.contains('expanded'));
  const li = savedChat?.index >= 0 && chatBody.querySelectorAll('.advice-thread > li')[savedChat.index];
  if (li) restoreChat({ el: li, offset: savedChat.offset });
  else chatBody.scrollTop = savedChat?.bottom ? chatBody.scrollHeight : 0;
  advice.warm();
  mascot?.setOpen(true, drawer);
  // 휴대폰에서는 열자마자 키보드가 올라와 창 절반을 가리고 시트가 들썩이므로 입력칸 대신 창에 초점을 둔다(누르면 바로 입력).
  if (matchMedia('(pointer: coarse)').matches) drawer.focus({ preventScroll: true });
  else drawer.querySelector('#advice-question')?.focus({ preventScroll: true });
}
// 크게 보기: 화면 가운데에 넓게 펼친다(다시 누르면 원래 크기). 이번 방문 동안 고른 크기를 기억한다.
const expandButton = drawer.querySelector('.drawer-expand');
let wantExpanded = false;
function setExpanded(on, { walk = true, remember = true } = {}) {
  // 폭이 바뀌면 글줄이 다시 흐른다. 맨 위에 보이던 내용을 기준으로 같은 자리를 다시 맞춘다.
  let anchor = null;
  if (!drawer.hidden && chatBody.scrollTop) {
    const box = chatBody.getBoundingClientRect();
    const hit = document.elementFromPoint(box.left + box.width / 2, box.top + 12);
    anchor = chatBody.contains(hit) && hit !== chatBody ? chatAnchor(hit) : null;
  }
  drawer.classList.toggle('expanded', on);
  restoreChat(anchor);
  document.body.classList.toggle('drawer-expanded', on && !drawer.hidden);
  expandButton.setAttribute('aria-pressed', String(on));
  expandButton.setAttribute('aria-label', on ? '대화창 원래 크기로' : '대화창 크게 보기');
  expandButton.title = on ? '원래 크기로' : '크게 보기';
  if (remember) { wantExpanded = on; try { sessionStorage.setItem('mimi.expanded', on ? '1' : ''); } catch { /* ignore */ } }
  if (walk && !drawer.hidden) mascot?.setOpen(true, drawer);
}
expandButton.addEventListener('click', () => setExpanded(!drawer.classList.contains('expanded')));
try { if (sessionStorage.getItem('mimi.expanded')) setExpanded(true, { walk: false }); } catch { /* ignore */ }
// 크게 본 채로 답 속 링크(군사특기 상세, 후보 목록 등)를 누르면 뒤 화면만 바뀌어 보이지 않는다.
// 화면이 바뀌면 원래 크기로 줄여 바뀐 화면을 보여 준다. 고른 크기는 그대로 기억해 다음에 열 때 다시 크게 연다.
// 휴대폰은 원래 크기의 시트도 화면 대부분을 덮으므로 아예 닫는다(대화 내용은 남아 미미를 누르면 이어서 볼 수 있다).
addEventListener('hashchange', () => {
  if (drawer.hidden) return;
  if (innerWidth <= 600) closeDrawer();
  else if (drawer.classList.contains('expanded')) setExpanded(false, { remember: false });
});
function closeDrawer() {
  rememberChat();
  drawer.hidden = true;
  document.body.classList.remove('drawer-expanded');
  backdrop.hidden = true;
  drawer.style.transform = '';
  keepPagePosition(() => document.body.classList.remove('drawer-open'));
  mascot?.setOpen(false);
  mascot?.home();
  document.querySelector('.mimi-button')?.focus();
}
drawer.querySelector('.drawer-close').addEventListener('click', closeDrawer);
backdrop.addEventListener('click', closeDrawer);
// 휴대폰: 키보드가 올라온 동안 시트·의견 창을 실제로 보이는 칸에 맞추고(css --vv-*), 시트 위에서 끌 때 뒤 화면이 따라 스크롤되거나 시트가 튕기지 않게 한다.
trackViewport();
holdTouchScroll(drawer);
holdTouchScroll(backdrop);
holdDialogScroll();
// 휴대폰 시트: 위쪽 손잡이(머리 줄)를 아래로 끌어내리면 닫힌다. 조금만 끌면 제자리로 돌아간다.
{
  const head = drawer.querySelector('.drawer-head');
  let start = null, dy = 0;
  head.addEventListener('pointerdown', event => {
    if (innerWidth > 600 || event.button !== 0 || event.target.closest('button')) return;
    event.preventDefault();
    start = event.clientY; dy = 0;
    head.setPointerCapture(event.pointerId);
    drawer.classList.add('dragging');
  });
  head.addEventListener('pointermove', event => {
    if (start === null) return;
    dy = Math.max(0, event.clientY - start);
    drawer.style.transform = `translateY(${dy}px)`;
    mascot?.perch(true, dy);
  });
  const end = () => {
    if (start === null) return;
    start = null;
    drawer.classList.remove('dragging');
    if (dy > Math.min(120, drawer.offsetHeight * .25)) { closeDrawer(); return; }
    drawer.classList.add('settling');
    drawer.style.transform = '';
    mascot?.perch();
    setTimeout(() => drawer.classList.remove('settling'), 220);
  };
  head.addEventListener('pointerup', end);
  head.addEventListener('pointercancel', end);
}
// 새 답이 대화에 올라오면 모서리의 미미가 입을 뻥긋한다.
new MutationObserver(records => {
  if (drawer.hidden) return;
  const answered = records.some(r => [...r.addedNodes].some(n => n.nodeType === 1 && (n.matches?.('.advice-answer, .agent-answer') || n.querySelector?.('.advice-answer, .agent-answer'))));
  if (answered) mascot?.chatter();
}).observe(drawer.querySelector('.drawer-body'), { childList: true, subtree: true });
document.addEventListener('keydown', event => { if (event.key === 'Escape' && !drawer.hidden) closeDrawer(); });
const routeKey = () => isHome() ? '' : isSearch() ? 'home' : isProfile() ? 'profile' : location.hash === '#/candidates' ? 'candidates' : location.hash === '#/compare' ? 'compare' : location.hash === '#/guide' ? 'guide' : location.hash.startsWith('#/position/') ? 'detail' : '';
const TIPS = {
  home: () => conditions.selected.length ? '프로필이 준비됐어요! 관심 군을 고르고 아래 버튼을 눌러 보세요.' : '안녕하세요, 미미예요! 먼저 “내 프로필”에 전공이나 자격증을 담아 볼까요?',
  profile: () => '전공·자격증·면허를 검색해서 담아 주세요. 담은 건 이 브라우저에 저장돼요.',
  candidates: () => '모집구분 버튼으로 후보를 좁혀 보세요. 마음에 들면 비교함에 담기!',
  compare: () => '담은 군사특기를 나란히 비교하는 곳이에요. 궁금한 건 저를 눌러 물어보세요.',
  detail: () => '모집 조건 원문과 일정을 확인할 수 있어요.',
  guide: () => '입대 과정과 군사특기 뜻을 정리했어요. 궁금한 군사특기는 “군사특기 찾기”에서 찾아봐요!',
};
const TOURS = {
  home: [
    { selector: '#conditions-form .segmented', text: '① 여기서 관심 있는 군을 골라요.' },
    { selector: '.profile-summary', text: '② 내 프로필이에요. 담은 전공·자격으로 군사특기를 찾아요. “프로필 수정”으로 바꿀 수 있어요.' },
    { selector: '#conditions-form button[type=submit]', text: '③ 준비됐으면 이 버튼으로 군사특기를 찾아요!' },
    { selector: '.mimi-button', text: '궁금한 게 생기면 언제든 저를 눌러 물어보세요. 프로필 맞춤 조언도 해 드려요!' },
  ],
  profile: [
    { selector: '#profile-form .segmented', text: '전공·자격·면허 중 무엇을 담을지 골라요.' },
    { selector: '#name-search', text: '여기에 이름을 입력하고 목록에서 고르면 담겨요.' },
    { selector: '.profile-tabs', text: '“새 프로필”로 동생·친구 것이나 다른 경우도 따로 저장하고, 눌러서 바꿔 볼 수 있어요.' },
    { selector: '.profile-cart', text: '담은 항목은 여기 모여요. ×로 뺄 수 있어요.' },
    { selector: '.cart-submit', text: '다 담았으면 이 버튼으로 군사특기를 찾아요.' },
  ],
  candidates: [
    { selector: '.condition-bar', text: '지금 적용된 조건이에요. 바꾸려면 “조건 수정하기”.' },
    { selector: '.list-filters', text: '모집구분으로 후보를 좁힐 수 있어요.' },
    { selector: '.candidate .compare-toggle', text: '마음에 드는 군사특기는 비교함에 담아요.' },
    { selector: '#compare-aside', text: '담은 군사특기는 여기 모이고, 2개 이상이면 비교할 수 있어요.' },
  ],
  compare: [{ selector: '.compare-table', text: '항목별로 나란히 비교해요. 표는 좌우로 넘겨 볼 수 있어요.' }],
  detail: [{ selector: '.detail-grid', text: '모집구분, 일정, 조건 원문이 여기 있어요.' }],
};
const tipped = new Set();
function routeTip() {
  const key = routeKey();
  // 후보 목록은 결과가 나오면 개수와 함께 반응하므로 도착 인사는 생략한다.
  if (!mascot || !key || key === 'candidates' || tipped.has(key) || !drawer.hidden) return;
  tipped.add(key);
  setTimeout(() => {
    // 0.6초 사이에 다른 화면으로 옮겼거나 대화창을 열었으면 이전 화면의 인사를 띄우지 않는다.
    if (routeKey() !== key || !drawer.hidden) return;
    mascot.say(TIPS[key](), { actions: TOURS[key] ? [{ label: '화면 안내', run: () => routeKey() === key && mascot.tour(TOURS[key]) }] : [], ms: 0, unprompted: true });
  }, 600);
}
// 자동입력 제안: 질문에 나온 군·공식 이름을 찾아 "담을까요?"라고 묻고, 사용자가 누를 때만 프로필에 반영한다.
const allNames = new Map();
async function namesFor(branch) {
  if (!allNames.has(branch)) {
    allNames.set(branch, Promise.all(nameTypes(branch).map(async type => (await namesAcross(branch, type)).map(name => ({ type, name })))).then(r => r.flat()));
  }
  return allNames.get(branch);
}
async function suggestFromQuestion(question) {
  const offers = [];
  // 관심 군이 '전체'면 이미 네 군을 다 보고 있으니 군을 바꾸자고 묻지 않는다(이름은 네 군 목록에서 찾는다).
  const branches = isAll() ? [] : findBranches(question).filter(b => b !== conditions.branch);
  if (branches.length === 1) offers.push({ kind: 'branch', value: branches[0], text: `관심 군을 <strong>${escape(branches[0])}</strong>으로 바꿀까요?` });
  try {
    const names = await namesFor(branches.length === 1 ? branches[0] : conditions.branch);
    for (const n of mentionedNames(question, names)) {
      if (conditions.selected.some(s => selectionKey(s) === selectionKey(n))) continue;
      offers.push({ kind: 'name', value: n, text: `<strong>${escape(n.name)}</strong>(${escape(n.type)})을 내 프로필에 담을까요?` });
    }
  } catch { /* 이름 목록을 못 불러오면 제안하지 않는다 */ }
  if (!offers.length) return;
  const form = drawer.querySelector('#advice-form');
  if (!form) return;
  let box = drawer.querySelector('.autofill');
  if (!box) { box = document.createElement('section'); box.className = 'autofill'; box.setAttribute('aria-label', '미미의 입력 제안'); (chatBody.querySelector('.advice') ?? chatBody).append(box); }
  box.innerHTML = `<p class="autofill-title"><span class="advice-avatar small" aria-hidden="true"></span>대화에서 알게 된 내용을 채워 둘까요?</p><ul>${offers.map((o, i) =>
    `<li data-offer="${i}"><span>${o.text}</span><span class="autofill-actions"><button type="button" class="button primary" data-accept="${i}">${o.kind === 'branch' ? '바꾸기' : '담기'}</button><button type="button" class="button text-button" data-skip="${i}">괜찮아요</button></span></li>`).join('')}</ul>`;
  box._offers = offers;
}
drawer.addEventListener('click', event => {
  const box = event.target.closest('.autofill');
  if (!box) return;
  const accept = event.target.closest('[data-accept]'), skip = event.target.closest('[data-skip]');
  if (!accept && !skip) return;
  const i = Number((accept || skip).dataset.accept ?? (accept || skip).dataset.skip);
  const offer = box._offers[i];
  const item = box.querySelector(`[data-offer="${i}"]`);
  if (accept && offer) {
    // 군사특기 찾기 화면에서 군을 바꿀 때와 똑같이 군별 세부 필터를 초기화한다.
    if (offer.kind === 'branch') { conditions.branch = offer.value; resetListFilters(); }
    else if (!conditions.selected.some(s => selectionKey(s) === selectionKey(offer.value))) conditions.selected.push({ ...offer.value });
    changedConditions(); saveProfile();
    render(false);
    const cta = drawer.querySelector('[data-profile-advice]');
    if (cta) cta.textContent = `내 프로필(${conditions.selected.length}개)로 맞춤 조언 받기`;
    item.innerHTML = `<span>✓ ${offer.kind === 'branch' ? `관심 군을 ${escape(offer.value)}으로 바꿨어요.` : `${escape(offer.value.name)}을(를) 프로필에 담았어요.`}</span>`;
    announce(offer.kind === 'branch' ? `관심 군을 ${offer.value}으로 바꿨어요.` : `${offer.value.name}을(를) 프로필에 담았어요.`);
  } else item?.remove();
  if (!box.querySelector('[data-accept]')) setTimeout(() => box.remove(), 2500);
});

// 미미와 함께 시작하기: 프로필이 없으면 담기 화면, 있으면 군사특기 찾기 화면으로 데려가 안내한다.
function startGuided() {
  const next = conditions.selected.length ? '#/search' : '#/profile';
  tipped.add(next === '#/search' ? 'home' : 'profile');
  location.hash = next;
  setTimeout(() => {
    if (location.hash !== next || !drawer.hidden) return;
    mascot.say(conditions.selected.length ? '좋아요! 담아 둔 프로필로 군사특기를 찾아볼게요. 화면을 같이 볼까요?' : '먼저 내 전공이나 자격증을 담아 볼게요. 어디에 담는지 보여 드릴게요!', {
      // 누르는 시점의 화면 기준으로 안내한다(그사이 다른 화면으로 옮겼으면 그 화면 안내).
      actions: [{ label: '안내 시작', run: () => { const steps = TOURS[routeKey()]; if (steps) mascot.tour(steps); } }, { label: '혼자 해 볼게요', run: () => mascot.hush() }], ms: 0,
    });
  }, 500);
}
function startTour() { closeDrawer(); const steps = TOURS[routeKey()]; if (steps) mascot.tour(steps); else mascot.say('이 화면은 따로 안내할 게 없어요.'); }

async function start() {
  try {
    // 접수 인원 스냅샷은 마지막 정렬 기준일 뿐이라, 못 불러와도 나머지 화면은 그대로 연다.
    let applicants;
    [d1, manifest, report, applicants] = await Promise.all([...['specialties.json', 'eligibility/index.json', 'join-report.json'].map(store.get), store.get('applicants.json').catch(() => null)]);
    if (d1.meta.complete !== true || manifest.meta.complete !== true || manifest.version !== 2) throw new Error('완성 사본 필요');
    applicantMeta = applicants?.meta ?? null;
    positions = withApplicants(createCatalog(d1, manifest, report), applicants);
    profileQueries = createProfileQueries(positions, (branch, item) => store.lookup(manifest, branch, item), querySettled);
    advice = createAdviceScreen({ d1, manifest, store, positions, loadStatus, profile: () => ({ branch: conditions.branch, selected: [...conditions.selected] }), onTour: startTour, onQuestion: question => { suggestFromQuestion(question); } }, adviceCatalog(d1, positions), aiClient);
    readProfile(); updateProfileCount();
    compared = readCompare();
    mascot = createMascot({ onOpen: () => (drawer.hidden ? openDrawer() : closeDrawer()) });
    mascot.setBranch(conditions.branch);
    mascot.setIdleLine(() => { const key = routeKey(); return key && TIPS[key] ? TIPS[key]() : ''; });
    render(false); routeTip();
    window.addEventListener('hashchange', () => { render(); routeTip(); });
    window.addEventListener('storage', event => {
      if (event.key === storageKey || event.key === null) { compared = readCompare(); if (location.hash === '#/compare') render(false); else updateCompare(); }
      if ([PROFILES_KEY, LEGACY_PROFILE_KEY].includes(event.key) || event.key === null) syncProfile();
    });
  } catch {
    main.innerHTML = `<section class="empty panel" role="alert"><h1>공식 자료를 불러오지 못했습니다</h1><p>정적 서버와 연결 상태를 확인한 뒤 다시 시도해 주세요. 지원 가능 여부를 판단할 수 없습니다.</p>${source({ source: URLS.d1 }, '조회 실패 · 확인 불가')}${source({ source: URLS.d2 }, '조회 실패 · 확인 불가')}<button class="button primary" data-reload>다시 불러오기</button></section>`;
    main.querySelector('[data-reload]').addEventListener('click', () => location.reload());
  }
}
start();
setupFeedback({ isChatOpen: () => !drawer.hidden, mimi: mimiSvg }); // 베타 피드백: 맨 위 안내 줄·푸터 버튼·/feedback 안내(받는 곳이 설정됐을 때만 보임)
