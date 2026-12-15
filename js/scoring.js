// 선발 배점 기준(D6)과 육군 기술행정병 지난 1차 합격선(F1) 사본.
// 원칙: 병무청 숫자를 출처·확인일과 함께 보여 준다. 합격 여부·합격 가능성은 판정하거나 예측하지 않는다.
// - D6: 공공데이터포털 '병무청_모집병 선발배점기준' API. 군사특기·회차별 평가 항목과 점수(2026-12-16 전체 411,934행 확인).
//   구분(bjgijunGbnm)은 자격면허·전공·운전면허·유급지원병전공점수 네 가지. 자격면허는 상세=등급(기사급이상 등)이고 직접·간접 점수가 따로,
//   전공은 상세=학제(4년제대학이상 등), 등급=학년·상태(4년수료/졸업 등)이고 점수는 직접 칸에만 있다. 최저·최고 기준값은 오지 않는다.
// - F1: 공공데이터포털 파일 '병무청_육군 기술행정병 1차합격 커트라인'(최근 3년, 연 1회 갱신).
// - 내 점수는 공식 배점표에서 '내 프로필의 공식 연결(직접/간접·등급)'에 해당하는 칸을 찾아 읽어 주는 것까지만 한다.
//   가산점·출결처럼 프로필에 없는 정보는 넣지 않고, 합격선과 빼거나 비교한 결론을 내지 않는다.
export const SCORING_SOURCE = 'https://www.data.go.kr/data/3066490/openapi.do';
export const CUTLINE_SOURCE = 'https://www.data.go.kr/data/15130030/fileData.do';
export const SCORING_PAGES = {
  army: 'https://www.mma.go.kr/contents.do?mc=mma0000387', // 육군 기술행정병 평가요소 및 배점기준
  cutlines: 'https://www.mma.go.kr/board/boardList.do?gesipan_id=91&mc=mma0003717', // 지난회차 합격점수
};
// 병무청 누리집(육군 기술행정병 평가요소 및 배점기준, 2026-12-16 확인)에 적힌 바뀐 규칙.
// API에 예전 항목이 남아 있을 수 있어, 화면에서는 이 항목을 점수에서 빼고 '제외됨'으로 표시한다.
export const RETIRED_RULES = [
  { 군: '육군', pattern: /출결|결석/, note: "육군은 '25.12.30. 접수부터 출결 배점이 없어졌어요(병무청 누리집)." },
  { 군: '육군', pattern: /면접/, note: "육군 기술행정병은 '25.12.30. 접수부터 면접이 없어졌어요(병무청 누리집)." },
];
export const CUTLINE_NOTE = "이 합격선은 출결 점수(최대 5점)가 들어 있던 '25.12.30. 이전 기준으로 나온 숫자예요. 지금 기준(자격·면허 50 + 전공 40 + 가산점 10)과 그대로 견줄 수 없어요.";

const SCORE = /^-?\d+(\.\d+)?$/;
export const scoringKey = (군, 특기코드, 특기명) => JSON.stringify([군, 특기코드, 특기명]);
const num = value => SCORE.test(String(value ?? '').trim()) ? Number(value) : null;
const roundOrder = (a, b) => Number(a.년도) - Number(b.년도) || Number(a.회차) - Number(b.회차) || Number(a.모집일정번호 || 0) - Number(b.모집일정번호 || 0);

// ---------- D6 ----------
export const SCORING_FIELDS = {
  군: 'gunGbnm', 특기코드: 'gsteukgiCd', 특기명: 'gsteukgiNm', 년도: 'mojipYy', 회차: 'mojipTms', 모집일정번호: 'mjiljeongNo',
  접수시작: 'jeopsuSjdtm', 접수종료: 'jeopsuJrdtm', 구분코드: 'bjgijunGbcd', 구분: 'bjgijunGbnm', 상세코드: 'bjgjsangseCd', 상세: 'bjgjsangseNm',
  등급코드: 'bjgijunDgcd', 등급: 'bjgijunDgnm', 최저: 'cjgijunVl', 최고: 'cggijunVl', 직접: 'jjgwanryeonScor', 간접: 'gjgwanryeonScor',
};
export function normalizeScoringRow(item) {
  return Object.fromEntries(Object.entries(SCORING_FIELDS).map(([name, key]) => [name, typeof item?.[key] === 'string' ? item[key].trim() : '']));
}

// 군·특기코드·특기명마다 자료 안의 가장 최근 회차(년도·회차·모집일정번호 순) 배점표 하나만 남긴다.
// items: [구분, 상세, 등급, 직접점수, 간접점수] 원문 문자열. 같은 줄은 한 번만. (최저·최고는 API가 주지 않아 뺀다.)
// 돌려주는 값은 군별 사본 { 육군: {meta, rules}, … } — 브라우저는 보는 군사특기의 군 파일 하나만 받는다.
export function buildScoringSnapshot(rows, fetchedAt, totalCount = rows.length) {
  const groups = new Map();
  for (const row of rows) {
    if (!row.군 || !row.특기코드 || !row.특기명) continue;
    const key = scoringKey(row.군, row.특기코드, row.특기명);
    const round = { 년도: row.년도, 회차: row.회차, 모집일정번호: row.모집일정번호 };
    const group = groups.get(key);
    if (!group || roundOrder(group.round, round) < 0) groups.set(key, { round, rows: [row] });
    else if (roundOrder(group.round, round) === 0) group.rows.push(row);
  }
  const rules = [...groups.values()].map(({ round, rows: list }) => {
    const first = list[0];
    const items = [...new Map(list.map(r => [r.구분코드, r.상세코드, r.등급코드, r.구분, r.상세, r.등급, r.직접, r.간접])
      .map(r => [JSON.stringify(r), r])).values()]
      .sort((a, b) => a[0].localeCompare(b[0]) || a[1].localeCompare(b[1]) || a[2].localeCompare(b[2]))
      .map(r => r.slice(3));
    return { 군: first.군, 특기코드: first.특기코드, 특기명: first.특기명, 년도: round.년도, 회차: round.회차,
      접수시작: first.접수시작, 접수종료: first.접수종료, items };
  }).sort((a, b) => a.군.localeCompare(b.군, 'ko') || a.특기코드.localeCompare(b.특기코드) || a.특기명.localeCompare(b.특기명, 'ko'));
  // 많은 군사특기가 같은 배점표를 쓴다. 표는 tables에 한 번만 두고 군사특기는 번호(table)로 가리킨다.
  const byBranch = {};
  for (const { items, ...rule } of rules) {
    const branch = byBranch[rule.군] ??= { tables: [], index: new Map(), rules: [] };
    const key = JSON.stringify(items);
    if (!branch.index.has(key)) { branch.index.set(key, branch.tables.length); branch.tables.push(items); }
    branch.rules.push({ ...rule, table: branch.index.get(key) });
  }
  return Object.fromEntries(Object.entries(byBranch).map(([군, { tables, rules: list }]) => [군, {
    meta: { source: SCORING_SOURCE, fetchedAt, totalCount, 군, rule: '군·특기코드·특기명별 자료 내 최신 년도·회차의 배점 기준만 보관. 값은 원문. table은 tables의 번호.',
      columns: ['구분', '상세', '등급', '직접관련점수', '간접관련점수'] },
    tables, rules: list,
  }]));
}

// snapshot: 한 군의 사본({meta, tables, rules}). 돌려주는 규칙에는 items(배점표 줄)가 붙어 있다.
export function findScoring(snapshot, position) {
  const rule = snapshot?.rules?.find(r => r.군 === position.군 && r.특기코드 === position.특기코드 && r.특기명 === position.특기명);
  const items = rule && snapshot.tables?.[rule.table];
  return Array.isArray(items) ? { ...rule, items } : null;
}
export const retiredNote = (군, 구분) => RETIRED_RULES.find(r => r.군 === 군 && r.pattern.test(구분 ?? ''))?.note ?? null;

// 배점표를 구분별로 묶는다. [{ 구분, main, retired, rows: [{상세, 등급, 직접, 간접}] }]
// main: 일반 지원자에게 쓰이는 표(자격면허·전공·운전면허). 유급지원병 전공점수 같은 나머지는 화면에서 접어 둔다.
export const MAIN_GROUPS = ['자격면허', '전공', '운전면허'];
export function groupScoring(rule) {
  const groups = new Map();
  for (const [구분, 상세, 등급, 직접, 간접] of rule?.items ?? []) {
    if (!groups.has(구분)) groups.set(구분, { 구분, main: MAIN_GROUPS.includes(구분), retired: retiredNote(rule.군, 구분), rows: [] });
    groups.get(구분).rows.push({ 상세, 등급, 직접, 간접 });
  }
  return [...groups.values()].sort((a, b) => (MAIN_GROUPS.indexOf(a.구분) + 1 || 99) - (MAIN_GROUPS.indexOf(b.구분) + 1 || 99));
}

// 전공 표의 줄(학제 · 학년·상태)을 고를 수 있게 키로 만든다. 군사특기가 달라도 같은 키면 같은 줄이다.
export const majorKey = row => `${row.상세}|${row.등급}`;
export function majorRows(rule) {
  return groupScoring(rule).find(g => g.구분 === '전공' && !g.retired)?.rows ?? [];
}
// 고른 학교·학년 줄과 내 프로필 전공 연결로 전공 배점 칸을 읽는다.
// 연결된 전공이 없으면 이 표가 아니라 비전공 점수가 쓰이므로(자료에 없음) null과 이유를 돌려준다.
export function majorScore(rule, key, links) {
  const row = majorRows(rule).find(r => majorKey(r) === key);
  if (!row) return { score: null, reason: 'no-row' };
  const majors = (links ?? []).filter(l => l.type === '전공' && ['직접', '간접'].includes(l.relation));
  if (!majors.length) return { score: null, reason: 'no-major', row };
  const pick = majors.find(l => l.relation === '직접') ?? majors[0];
  const raw = pick.relation === '직접' ? row.직접 : (row.간접 || row.직접);
  const score = num(raw);
  return score === null ? { score: null, reason: 'no-score', row } : { score, row, name: pick.name, relation: pick.relation };
}

// 공식 자격·면허 배점에서 '내 프로필 연결(직접/간접 + 등급)'에 해당하는 칸을 찾는다.
// links: 지원가능 정보(D2) 연결 근거 { name, type, relation, grade }. 등급 이름이 배점표와 글자 그대로 같을 때만 읽는다.
// 자격면허 표는 상세 칸이 등급 이름이다. 여러 개면 가장 높은 점수 하나(병무청 기준: 여러 자격은 합산하지 않고 최상위만).
export function qualificationScore(rule, links) {
  // '자격면허' 표만 읽는다. '운전면허' 표는 등급 이름(기사급이상 등)과 실제 면허 종류의 대응이 자료에 없어 자동으로 읽지 않는다.
  const rows = groupScoring(rule).filter(g => !g.retired && g.구분 === '자격면허').flatMap(g => g.rows.map(r => ({ ...r, 구분: g.구분 })));
  let best = null;
  for (const link of links ?? []) {
    if (!['자격', '면허'].includes(link.type) || !['직접', '간접'].includes(link.relation)) continue;
    const grade = String(link.grade ?? '').trim();
    if (!grade) continue;
    for (const row of rows) {
      if (row.등급 !== grade && row.상세 !== grade) continue;
      const score = num(link.relation === '직접' ? row.직접 : row.간접);
      if (score === null) continue;
      if (!best || score > best.score) best = { score, name: link.name, type: link.type, relation: link.relation, grade, 구분: row.구분 };
    }
  }
  return best;
}

// ---------- F1 (CSV) ----------
// 열: 모집년도,회차,군사특기,군사특기명,입영부대,커트라인점수. 따옴표 안 쉼표도 처리한다.
export function parseCsv(text) {
  const rows = [];
  let row = [], cell = '', quoted = false;
  const src = String(text).replace(/^﻿/, '');
  for (let i = 0; i < src.length; i++) {
    const c = src[i];
    if (quoted) {
      if (c === '"' && src[i + 1] === '"') { cell += '"'; i++; }
      else if (c === '"') quoted = false;
      else cell += c;
    } else if (c === '"') quoted = true;
    else if (c === ',') { row.push(cell); cell = ''; }
    else if (c === '\n' || c === '\r') {
      if (c === '\r' && src[i + 1] === '\n') i++;
      row.push(cell); cell = '';
      if (row.some(v => v !== '')) rows.push(row);
      row = [];
    } else cell += c;
  }
  row.push(cell);
  if (row.some(v => v !== '')) rows.push(row);
  return rows;
}

export const CUTLINE_HEADER = ['모집년도', '회차', '군사특기', '군사특기명', '입영부대', '커트라인점수'];
export function parseCutlineCsv(text) {
  const [header, ...body] = parseCsv(text);
  if (!header || CUTLINE_HEADER.some((name, i) => header[i]?.trim() !== name)) throw new Error(`합격선 파일 열 이름이 달라요: ${header?.join(',')}`);
  return body.map(r => ({ 년도: r[0].trim(), 회차: r[1].trim(), 특기코드: r[2].trim(), 특기명: r[3].trim(), 입영부대: r[4].trim(), 점수: r[5].trim() }));
}

// 특기코드·특기명별로 [년도, 회차, 입영부대, 점수] 줄을 최신 회차부터 모은다(원문 그대로).
export function buildCutlineSnapshot(rows, meta) {
  const groups = new Map();
  for (const row of rows) {
    if (!/^\d{4}$/.test(row.년도) || !/^\d+$/.test(row.회차) || !row.특기코드 || !row.특기명) continue;
    const key = JSON.stringify([row.특기코드, row.특기명]);
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push([row.년도, row.회차, row.입영부대, row.점수]);
  }
  const years = [...new Set(rows.map(r => r.년도).filter(y => /^\d{4}$/.test(y)))].sort();
  const cutlines = [...groups].map(([key, list]) => {
    const [특기코드, 특기명] = JSON.parse(key);
    list.sort((a, b) => Number(b[0]) - Number(a[0]) || Number(b[1]) - Number(a[1]) || a[2].localeCompare(b[2], 'ko'));
    return { 특기코드, 특기명, rows: [...new Map(list.map(r => [JSON.stringify(r), r])).values()] };
  }).sort((a, b) => a.특기코드.localeCompare(b.특기코드) || a.특기명.localeCompare(b.특기명, 'ko'));
  return {
    meta: { source: CUTLINE_SOURCE, ...meta, 군: '육군', 모집구분: '기술행정병', years, rowCount: rows.length,
      columns: ['년도', '회차', '입영부대', '커트라인점수'] },
    cutlines,
  };
}

// 육군 군사특기만, 특기코드·특기명이 모두 같을 때만 연결한다.
export function findCutlines(snapshot, position) {
  if (position?.군 !== '육군') return null;
  return snapshot?.cutlines?.find(c => c.특기코드 === position.특기코드 && c.특기명 === position.특기명) ?? null;
}

// 회차별로 묶어 최근 n개 회차만. [{ 년도, 회차, rows: [{입영부대, 점수}] }]
export function recentCutlineRounds(entry, limit = 6) {
  const rounds = [];
  for (const [년도, 회차, 입영부대, 점수] of entry?.rows ?? []) {
    let round = rounds.at(-1);
    if (!round || round.년도 !== 년도 || round.회차 !== 회차) { if (rounds.length >= limit) break; round = { 년도, 회차, rows: [] }; rounds.push(round); }
    round.rows.push({ 입영부대, 점수 });
  }
  return rounds;
}
