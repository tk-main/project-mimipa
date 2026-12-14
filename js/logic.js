export const BRANCHES = ['육군', '해군', '공군', '해병'];
// 관심 군 '전체': 네 군의 군사특기를 한꺼번에 찾는다. 저장·화면에서는 이 글자 그대로 쓴다.
export const ALL_BRANCHES = '전체';
export const BRANCH_CHOICES = [ALL_BRANCHES, ...BRANCHES];
export const branchesOf = branch => branch === ALL_BRANCHES ? BRANCHES : BRANCHES.includes(branch) ? [branch] : [];
// 문장 속에서 부를 이름: '전체 군에서 12개', '육군에서 12개'.
export const branchPhrase = branch => branch === ALL_BRANCHES ? '전체 군' : branch;
export const FALLBACK = {
  unknown: '확인 필요',
  empty: '선택한 전공·자격과 일치하는 공식 연결을 확인하지 못했습니다. 지원 불가라는 뜻은 아닙니다. 병무청 지원가능분야 검색에서 확인해 주세요.',
  links: '이 군사특기의 인정 목록을 확인하지 못했습니다. 병무청 지원요건 검색에서 전공·자격을 확인해 주세요.',
  unjoined: '최근 모집 조건 자료에 없는 군사특기',
  unjoinedNote: '병무청 군사특기 정보(모집구분·일정·조건)에 같은 군·코드·이름의 군사특기가 없어요. 지금은 모집하지 않거나 다른 이름·코드로 모집할 수 있어요. 지원 불가라는 뜻은 아니에요.',
  blank: '자료에 값 없음',
  blankNote: '병무청 자료에 이 칸의 값이 없어요. 기준이 없다는 뜻인지는 자료에 나와 있지 않으니 모집 공고에서 확인해 주세요.',
  condition: '신체조건의 값·단위·적용 회차를 확인하지 못했습니다. 병무청의 해당 군사특기 안내를 확인해 주세요.',
  interview: '면접 여부를 확인할 공식 값을 확보하지 못했습니다. 면접이 없다고 안내할 수 없습니다.',
  annual: '연간 모집 여부와 현재 접수 가능 여부를 확인하지 못했습니다. 병무청 모집계획에서 접수기간을 확인해 주세요.',
  schedule: '최신 모집 일정을 확인하지 못했습니다. 날짜를 추정하지 않으며, 병무청 모집계획으로 안내합니다.',
  work: '확인된 업무 설명 데이터가 없어 업무 내용을 작성할 수 없습니다. 병무청 공식 설명으로 안내합니다.',
  compare: '두 군사특기를 같은 기준으로 비교할 자료가 부족합니다. 확인된 항목만 표시하며, 나머지는 공식 안내에서 확인해 주세요.',
  conflict: '공식 자료 사이에 차이가 있어 이 항목을 확정해 안내할 수 없습니다. 해당 회차 모집공고를 확인해 주세요.',
};

export const selectionKey = selection => JSON.stringify([selection.type, selection.name]);
const sameMeta = (a, b) => a?.complete === true && b?.complete === true &&
  ['source', 'fetchedAt', 'fetchStartedAt', 'totalCount'].every(key => a[key] === b[key]);

// Explicit report allowlist AND a live exact match. Never fall back to code-only or name-only.
export function createCatalog(d1, manifest, report) {
  const reportCurrent = sameMeta(d1.meta, report.sources?.[0]) && sameMeta(manifest.meta, report.sources?.[1]);
  return BRANCHES.flatMap(branch => (manifest.branches[branch]?.specialties ?? []).flatMap(([code, name]) => {
    const approved = reportCurrent && report.branches?.[branch]?.matches?.find(m => m.code === code && m.name === name);
    const matches = approved ? d1.specialties.filter(s => s.군 === branch && s.특기코드 === code && s.특기명 === name && approved.recruitments.includes(s.모집구분)) : [];
    return (matches.length ? matches : [null]).map(specialty => ({
      id: JSON.stringify([branch, code, name, specialty?.모집구분 ?? null]),
      군: branch, 특기코드: code, 특기명: name, 모집구분: specialty?.모집구분 ?? '', specialty,
    }));
  }));
}

export function matchPositions(positions, conditions = {}, rows = []) {
  const { branch = '육군', selected = [], recruitment = '' } = conditions;
  const keys = new Set(selected.map(selectionKey));
  const scope = branchesOf(branch);
  return positions.filter(p => scope.includes(p.군) && (!recruitment || p.모집구분 === recruitment)).map(position => {
    const links = rows.filter(row => row.branch === position.군 && row.code === position.특기코드 && row.specialty === position.특기명 && keys.has(selectionKey(row)));
    const unique = [...new Map(links.map(row => [JSON.stringify(row), row])).values()];
    return { position, links: unique, score: new Set(unique.map(selectionKey)).size };
  }).filter(result => !keys.size || result.score > 0).sort(compareCandidates);
}

const relationPriority = result => result.links.some(row => row.relation === '직접') ? 2
  : result.links.some(row => row.relation === '간접') ? 1 : 0;

// Candidate, detail and comparison views share the same exact matches for each branch.
export function createProfileQueries(positions, lookup, onSettled) {
  const byBranch = new Map();
  return {
    get(branch, selected) {
      const key = JSON.stringify(selected.map(selectionKey));
      const cached = byBranch.get(branch);
      if (cached?.key === key) return cached;

      const query = { key, status: 'loading', results: [] };
      byBranch.set(branch, query);
      const selections = selected.map(({ type, name }) => ({ type, name }));
      async function load() {
        try {
          const groups = await Promise.all(branchesOf(branch).flatMap(b => selections.map(item => lookup(b, item))));
          if (byBranch.get(branch) !== query) return;
          query.results = matchPositions(positions, { branch, selected: selections }, groups.flat());
          query.status = 'ready';
        } catch {
          if (byBranch.get(branch) !== query) return;
          query.status = 'failed';
        }
        onSettled(branch, query);
      }
      load();
      return query;
    },
    retry(branch) { byBranch.delete(branch); },
  };
}

// Presentation order only: an exact approved join is never an eligibility judgment.
// 마지막 기준: 앞의 기준이 모두 같을 때만 최근 1년 접수 인원이 많은 군사특기를 먼저(js/applicants.js). 자료 없는 특기는 그 안에서 맨 뒤.
// 경쟁률·합격 가능성이 아니라 '몇 명이 접수했나'일 뿐이다.
const applicantsOf = result => result.position.recentApplicants ?? -1;
export function compareCandidates(a, b) {
  return Number(Boolean(b.position.specialty)) - Number(Boolean(a.position.specialty)) ||
    relationPriority(b) - relationPriority(a) || b.score - a.score ||
    (b.rankingScore ?? b.score) - (a.rankingScore ?? a.score) ||
    applicantsOf(b) - applicantsOf(a);
}

// listBranch: 관심 군이 '전체'일 때 후보 목록에서만 한 군으로 좁혀 보는 필터('' = 모든 군).
export function filterCandidates(results, { recruitment = '', joinedOnly = false, listBranch = '' } = {}) {
  return results.filter(({ position }) => (!joinedOnly || position.specialty) &&
    (!recruitment || position.모집구분 === recruitment) && (!listBranch || position.군 === listBranch));
}

// Counts use the same name-matched pool; the toggle narrows that pool before chips count it.
export function recruitmentGroups(results, joinedOnly = false, listBranch = '') {
  const counts = new Map();
  for (const { position } of filterCandidates(results, { joinedOnly, listBranch })) {
    if (position.모집구분) counts.set(position.모집구분, (counts.get(position.모집구분) ?? 0) + 1);
  }
  return [...counts].sort(([a], [b]) => a.localeCompare(b, 'ko'));
}

// '전체'일 때 군 필터 칩에 붙일 군별 후보 수(모집구분·조건 정보 필터를 먼저 적용한 수).
export function branchGroups(results, { recruitment = '', joinedOnly = false } = {}) {
  const pool = filterCandidates(results, { recruitment, joinedOnly });
  return BRANCHES.map(branch => [branch, pool.filter(({ position }) => position.군 === branch).length]);
}

// 흔히 쓰는 말로 찾을 때 함께 위로 올릴 공식 이름. 담기는 값은 여전히 공식 이름 그대로다.
// 예: '운전'·'운전면허'로 찾으면 자동차 운전면허(1종보통 등)가 로더운전기능사보다 먼저 나온다.
const SEARCH_ALIASES = [[/운전/, /^[12]종(대형|보통|소형|특수)/]];

// 검색 결과 순서: 똑같은 이름 → 흔한 말 별칭 → 이름이 입력으로 시작 → 단어 첫머리에서 일치 → 그 밖의 포함.
// 같은 단계 안에서는 짧은 이름(대개 더 일반적인 이름)이 먼저, 그다음 가나다순.
const WORD_BREAK = new Set([' ', '(', '[', '·', '.', ',', '/', '-']);
function matchRank(name, lower, needle, aliases) {
  if (name === needle || lower === needle) return 0;
  if (aliases.some(re => re.test(name))) return 1;
  if (lower.startsWith(needle)) return 2;
  for (let at = lower.indexOf(needle); at > 0; at = lower.indexOf(needle, at + 1)) {
    if (WORD_BREAK.has(lower[at - 1])) return 3;
  }
  return 4;
}

export function searchNames(names, query, selected = [], type = '', limit = 30) {
  // Only autocomplete matching is relaxed; the selected value is always the exact official name.
  const needle = query.trim().toLocaleLowerCase('ko');
  if (!needle) return [];
  const chosen = new Set(selected.filter(s => s.type === type).map(s => s.name));
  const aliases = SEARCH_ALIASES.filter(([trigger]) => trigger.test(needle)).map(([, target]) => target);
  const results = [];
  for (const name of names) {
    if (chosen.has(name)) continue;
    const lower = name.toLocaleLowerCase('ko');
    const alias = aliases.some(re => re.test(name));
    if (!alias && !lower.includes(needle)) continue;
    results.push({ name, rank: matchRank(name, lower, needle, aliases) });
  }
  results.sort((a, b) => a.rank - b.rank || a.name.length - b.name.length || a.name.localeCompare(b.name, 'ko'));
  return results.slice(0, limit).map(result => result.name);
}

// 목록에서 고르지 않고 Enter만 눌렀을 때 담을 후보: 입력과 똑같은 공식 이름, 아니면 후보가 하나뿐일 때 그 이름.
// 여러 후보 중 하나를 짐작해 고르지 않는다(공식 이름만 담는다는 원칙 유지).
export function enterSuggestion(suggestions, query) {
  const typed = query.trim();
  const exact = suggestions.indexOf(typed);
  if (exact >= 0) return exact;
  return suggestions.length === 1 ? 0 : -1;
}

export function latestSchedules(specialty) {
  const schedules = specialty?.모집일정 ?? [];
  if (!schedules.length) return [];
  const latest = [...schedules].sort((a, b) => (b.접수시작 || '').localeCompare(a.접수시작 || ''))[0].접수시작;
  return schedules.filter(s => s.접수시작 === latest);
}

// E5의 코사인 유사도 참고 구간입니다. 검증된 정확도나 지원 확률이 아닙니다.
export function similarityBucket(similarity) {
  if (!Number.isFinite(similarity) || similarity < -1 || similarity > 1) return null;
  if (similarity >= 0.85) return '높음';
  if (similarity >= 0.75) return '보통';
  return '낮음';
}

// AI breaks ties only after joined status, direct/indirect relation and linked-name count.
export function blendSimilarity(results, similarities = {}) {
  return results.map(result => {
    const similarity = similarities?.[result.position.id];
    const bucket = similarityBucket(similarity);
    if (!bucket) return result;
    return {
      ...result,
      rankingScore: result.score + (similarity + 1) / 4,
      aiLabel: `AI 명칭 유사도: ${bucket}`
    };
  }).sort(compareCandidates);
}

export function cosineSimilarity(left, right) {
  if (!left?.length || left.length !== right?.length) return null;
  let dot = 0, leftSquared = 0, rightSquared = 0;
  for (let index = 0; index < left.length; index++) {
    const a = left[index], b = right[index];
    if (!Number.isFinite(a) || !Number.isFinite(b)) return null;
    dot += a * b;
    leftSquared += a * a;
    rightSquared += b * b;
  }
  const norm = Math.sqrt(leftSquared) * Math.sqrt(rightSquared);
  if (!norm || !Number.isFinite(norm) || !Number.isFinite(dot)) return null;
  return Math.max(-1, Math.min(1, dot / norm));
}

export const COMPARE_LIMIT = 3;

export function normalizeCompare(ids, validIds) {
  if (!Array.isArray(ids)) return [];
  const valid = new Set(validIds);
  return [...new Set(ids)].filter(id => typeof id === 'string' && valid.has(id)).slice(0, COMPARE_LIMIT);
}

export function toggleCompare(ids, id, validIds) {
  const current = normalizeCompare(ids, validIds);
  if (!validIds.includes(id)) return { ids: current, status: 'invalid' };
  if (current.includes(id)) return { ids: current.filter(value => value !== id), status: 'removed' };
  if (current.length >= COMPARE_LIMIT) return { ids: current, status: 'full' };
  return { ids: [...current, id], status: 'added' };
}
