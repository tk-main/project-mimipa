import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { setImmediate as nextTurn } from 'node:timers/promises';
import { createCatalog, createProfileQueries, matchPositions, filterCandidates, recruitmentGroups, branchGroups, branchesOf, searchNames, enterSuggestion, blendSimilarity, similarityBucket, cosineSimilarity, normalizeCompare, toggleCompare, FALLBACK } from '../js/logic.js';
import { createSimilarityClient } from '../js/ai.js';
import { createNameScorer } from '../js/embeddings.js';
import { createDataStore, encodeNames, decodeNames, nameHash } from '../js/data.js';
import { condition, rawConditions, evidence, schedule, raw, source, link } from '../js/view.js';
const read = path => readFile(new URL(`../data/${path}`, import.meta.url), 'utf8').then(JSON.parse);
const [d1, manifest, report] = await Promise.all(['specialties.json', 'eligibility/index.json', 'join-report.json'].map(read));
const positions = createCatalog(d1, manifest, report);
const ids = positions.map(p => p.id);
const store = createDataStore(read);

test('catalog joins only report-approved exact branch/code/name; missing/stale reports fail closed', () => {
  assert.equal(new Set(ids).size, ids.length);
  for (const p of positions) if (p.specialty) {
    assert.equal(p.군, p.specialty.군); assert.equal(p.특기코드, p.specialty.특기코드); assert.equal(p.특기명, p.specialty.특기명);
    assert(report.branches[p.군].matches.some(m => m.code === p.특기코드 && m.name === p.특기명 && m.recruitments.includes(p.모집구분)));
  }
  // 결합 보고서가 센 '코드·이름 동시 일치' 수와 카탈로그가 실제로 붙인 수가 같아야 한다(값은 자료 갱신마다 바뀜).
  assert.equal(new Set(positions.filter(p => p.specialty).map(p => JSON.stringify([p.군, p.특기코드, p.특기명]))).size, report.total.codeAndName);
  assert(report.total.codeAndName > 0);
  assert(createCatalog(d1, manifest, {}).every(p => !p.specialty));
  assert(createCatalog(d1, manifest, { ...report, sources: [{ ...d1.meta, fetchedAt: 'stale' }, manifest.meta] }).every(p => !p.specialty));
  const fixture = { ...manifest, branches: { 육군: { specialties: [['wrong-code', d1.specialties[0].특기명], [d1.specialties[0].특기코드, 'wrong-name']] } } };
  assert(createCatalog(d1, fixture, report).every(p => !p.specialty));
});

test('real lookup for all four branches preserves official selection, OR matching and scope filters', async () => {
  for (const branch of ['육군', '해군', '공군', '해병']) {
    const names = await store.names(manifest, branch, '전공');
    assert(names.length > 10000);
    const name = names.find(n => n.includes('컴퓨터'));
    const selection = { name, type: '전공' };
    const rows = await store.lookup(manifest, branch, selection);
    assert(rows.length > 0);
    const matches = matchPositions(positions, { branch, selected: [selection, selection] }, rows);
    assert(matches.length > 0); assert(matches.every(r => r.score === 1 && r.links.every(row => row.name === name && row.branch === branch)));
    const more = matchPositions(positions, { branch, selected: [selection, { name: '없는 공식 이름', type: '전공' }] }, rows);
    assert.equal(more.length, matches.length);
    const recruitment = matches.find(r => r.position.specialty)?.position.모집구분;
    if (recruitment) assert(matchPositions(positions, { branch, selected: [selection], recruitment }, rows).every(r => r.position.모집구분 === recruitment));
    assert.equal(matchPositions(positions, { branch, selected: [{ name: '없는 이름', type: '전공' }] }, rows).length, 0);
  }
});

test('profile evidence for a mixed-branch comparison matches the exact branch, code, name and selected qualification', async () => {
  const catalog = [
    { id: 'army', 군: '육군', 특기코드: '01', 특기명: '기록' },
    { id: 'navy', 군: '해군', 특기코드: '01', 특기명: '기록' },
    { id: 'other-name', 군: '육군', 특기코드: '01', 특기명: '행정' },
    { id: 'other-code', 군: '육군', 특기코드: '02', 특기명: '기록' },
  ];
  const major = { type: '전공', name: '문헌정보학' };
  const license = { type: '자격', name: '정사서' };
  const armyRow = { branch: '육군', code: '01', specialty: '기록', ...major, relation: '직접' };
  const navyRow = { branch: '해군', code: '01', specialty: '기록', ...license, relation: '간접' };
  const otherType = { ...armyRow, code: '02', type: '자격' };
  const calls = [];
  const queries = createProfileQueries(catalog, async (branch, selection) => {
    calls.push([branch, selection.name]);
    return [armyRow, navyRow, otherType].filter(row => row.name === selection.name);
  }, () => {});
  const selected = [major, license];
  const army = queries.get('육군', selected);
  const navy = queries.get('해군', selected);
  assert.equal(queries.get('육군', structuredClone(selected)), army, 'a second card shares the pending branch query');
  assert.equal(army.status, 'loading');
  assert.equal(navy.status, 'loading');
  await nextTurn();
  assert.equal(army.status, 'ready');
  assert.equal(navy.status, 'ready');
  assert.deepEqual(army.results.map(({ position, links }) => [position.id, links]), [['army', [armyRow]]]);
  assert.deepEqual(navy.results.map(({ position, links }) => [position.id, links]), [['navy', [navyRow]]]);
  assert.equal(queries.get('해군', structuredClone(selected)), navy);
  assert.deepEqual(calls.sort(), [['육군', major.name], ['육군', license.name], ['해군', major.name], ['해군', license.name]].sort());
});

test('an older profile lookup finishing last cannot replace the current branch result or notify the view', async () => {
  const before = { type: '전공', name: '이전 전공' };
  const after = { type: '전공', name: '현재 전공' };
  const position = { id: 'record', 군: '육군', 특기코드: '01', 특기명: '기록' };
  const row = { branch: '육군', code: '01', specialty: '기록', ...after };
  let finishOlder;
  const olderRows = new Promise(resolve => { finishOlder = resolve; });
  const settled = [];
  const queries = createProfileQueries([position], async (_branch, selection) =>
    selection.name === before.name ? olderRows : [row], (branch, job) => settled.push([branch, job]));
  const old = queries.get('육군', [before]);
  const current = queries.get('육군', [after]);
  assert.notEqual(current, old);
  await nextTurn();
  finishOlder([{ ...row, ...before }]);
  await nextTurn();
  assert.deepEqual(settled, [['육군', current]]);
  assert.equal(queries.get('육군', [after]), current);
  assert.equal(current.status, 'ready');
  assert.deepEqual(current.results[0].links, [row]);
});

test('retrying a failed comparison branch preserves results already loaded for the other branch', async () => {
  const selected = [{ type: '전공', name: '문헌정보학' }];
  const calls = { 육군: 0, 해군: 0 };
  const position = { id: 'record', 군: '육군', 특기코드: '01', 특기명: '기록' };
  const row = { ...selected[0], branch: '육군', code: '01', specialty: '기록' };
  const queries = createProfileQueries([position], async branch => {
    calls[branch]++;
    if (branch === '해군' && calls[branch] === 1) throw new Error('offline');
    return branch === '육군' ? [row] : [];
  }, () => {});
  const army = queries.get('육군', selected);
  const navy = queries.get('해군', selected);
  await nextTurn();
  assert.equal(army.status, 'ready');
  assert.equal(navy.status, 'failed');
  assert.equal(queries.get('해군', selected), navy, 'rendering a failed query does not trigger another request');
  queries.retry('해군');
  const retry = queries.get('해군', selected);
  assert.notEqual(retry, navy);
  assert.equal(retry.status, 'loading');
  await nextTurn();
  assert.equal(retry.status, 'ready');
  assert.equal(queries.get('육군', selected), army);
  assert.deepEqual(army.results[0].links, [row]);
  assert.deepEqual(calls, { 육군: 1, 해군: 2 });
});

test('front coding round-trips exact Unicode, punctuation, spaces, and group names', () => {
  const names = [' 공학과', '공학', '공학과', '공학과(2)', '공학과 ', '😀과', '😁과'].sort();
  assert.deepEqual(decodeNames(encodeNames(names)), names);
  assert.equal(nameHash('공학과'), nameHash('공학과'));
  assert.notEqual(nameHash('공학과'), nameHash('공학과 '));
  assert.deepEqual(searchNames(names, '공학과', [], '전공').slice(0, 1), ['공학과']);
  assert(!searchNames(names, '공학과', [{ name: '공학과', type: '전공' }], '전공').includes('공학과'));
  assert.deepEqual(searchNames(names, ''), []);
  // 검색 순서: 똑같은 이름 → 이름 앞부분 일치 → 단어 첫머리 일치 → 중간 포함, 같은 단계는 짧은 이름 먼저
  assert.deepEqual(searchNames(['건설안전기사', '전기공사기사', '전기기사', '기술지도사(전기전자)'], '전기'),
    ['전기기사', '전기공사기사', '기술지도사(전기전자)', '건설안전기사']);
  // '운전'으로 찾으면 자동차 운전면허를 먼저 보여 준다(담기는 값은 공식 이름 그대로)
  assert.deepEqual(searchNames(['로더운전기능사', '1종보통(수동)', '2종보통(자동)', '철도차량운전면허'], '운전').slice(0, 2), ['1종보통(수동)', '2종보통(자동)']);
  assert.deepEqual(searchNames(['1종보통(수동)'], '보통'), ['1종보통(수동)']);
  // Enter만 눌렀을 때: 똑같은 공식 이름 > 하나뿐인 후보 > 담지 않음(짐작 금지)
  assert.equal(enterSuggestion(['정보처리산업기사', '정보처리기사'], ' 정보처리기사 '), 1);
  assert.equal(enterSuggestion(['정보처리기사'], '정보처리'), 0);
  assert.equal(enterSuggestion(['정보처리기사', '정보처리산업기사'], '정보처리'), -1);
  assert.equal(enterSuggestion([], '없는 이름'), -1);
});

test('lookup fetches one chunk per name, shares cache and retries failures', async () => {
  const branch = '육군', selection = { name: (await store.names(manifest, branch, '전공'))[0], type: '전공' };
  let calls = 0;
  const cached = createDataStore(path => { calls++; return read(path); });
  await Promise.all([cached.lookup(manifest, branch, selection), cached.lookup(manifest, branch, selection)]);
  assert.equal(calls, 1);
  let failed = true;
  const retried = createDataStore(path => { if (failed) { failed = false; throw new Error('offline'); } return read(path); });
  await assert.rejects(retried.lookup(manifest, branch, selection), /offline/);
  assert((await retried.lookup(manifest, branch, selection)).length > 0);
});

test('raw facts keep codes, source, fetchedAt, missing-value fallbacks, and safe escaping', () => {
  const p = positions.find(p => p.specialty?.조건.신체등급코드?.최저?.trim());
  const html = condition(p, '신체등급코드', d1.meta);
  assert(html.includes(p.specialty.조건.신체등급코드.최저)); assert(html.includes('코드 의미 확인 필요'));
  assert(html.includes(d1.meta.source) && html.includes(d1.meta.fetchedAt) && html.includes('자료 확인일'));
  assert(!html.includes('급 이하'));
  assert.equal(raw(''), FALLBACK.unknown); assert.equal(raw(' '), FALLBACK.unknown);
  assert(raw('03', '신체등급코드').includes('03')); assert.match(raw('Y', '면접실시여부'), /예 <small[^>]*>원문 Y<\/small>/);
  assert(!raw('<script>x</script>').includes('<script>'));
  assert(!link('javascript:alert(1)', 'bad').includes('javascript:'));
  assert(condition({ 군: '육군' }, '면접실시여부', d1.meta).includes(FALLBACK.interview));
  assert(condition({ 군: '육군' }, '연간모집여부', d1.meta).includes(FALLBACK.annual));
  assert(schedule({ 군: '육군' }, d1.meta).includes(FALLBACK.schedule));
  assert(rawConditions({ 군: '육군' }, d1.meta).includes(FALLBACK.condition));
  assert(evidence([], manifest.meta, '육군').includes(FALLBACK.links));
  assert(FALLBACK.empty.includes('지원 불가라는 뜻은 아닙니다'));
  assert(source(d1.meta).includes('적용 범위'));
});

test('AI only reorders equal link counts; invalid scores keep the basic result', () => {
  const rules = positions.slice(0, 3).map((position, i) => ({ position, score: i === 0 ? 2 : 1, links: [] }));
  const original = JSON.stringify(rules);
  const blended = blendSimilarity(rules, { [ids[0]]: -1, [ids[1]]: 0.7, [ids[2]]: 1 });
  assert.deepEqual(blended.map(r => r.position.id), [ids[0], ids[2], ids[1]]);
  assert.equal(blended[0].aiLabel, 'AI 명칭 유사도: 낮음');
  assert.equal(JSON.stringify(rules), original);
  for (const invalid of [undefined, null, NaN, Infinity, -Infinity, '0.9', {}, 1.1, -1.1]) {
    assert.equal(similarityBucket(invalid), null);
    assert.deepEqual(blendSimilarity(rules, { [ids[0]]: invalid }), rules);
  }
  assert.deepEqual(blendSimilarity([], { [ids[0]]: 1 }), []);
  assert.equal(cosineSimilarity([3, 4], [6, 8]), 1);
  assert.equal(cosineSimilarity([1, 0], [0, 1]), 0);
  for (const [a, b] of [[[], []], [[0, 0], [1, 1]], [[1], [1, 2]], [[NaN], [1]]]) assert.equal(cosineSimilarity(a, b), null);
});

test('embeddings contain only specialty, recruitment and selected linked names; cache updates with names', async () => {
  const calls = [];
  const scorer = createNameScorer(async text => { calls.push(text); return { data: new Float32Array([1, 0]) }; });
  const input = [{ id: 'test', 특기명: '통신', 모집구분: '기술행정병', linkedNames: ['공학과'], 업무설명: 'must never embed' }];
  await scorer(' 통신 ', input);
  assert.deepEqual(calls, ['query: 통신', 'passage: 통신. 기술행정병. 공학과']);
  await scorer('전기', input); assert.equal(calls.length, 3);
  await scorer('전기', [{ ...input[0], linkedNames: ['전기과'] }]); assert.equal(calls.length, 5);
  assert(!calls.join().includes('must never embed'));
});
test('Worker loading, reuse, stale messages, cancellation, retries and timeouts', async () => {
const mockScores = { [ids[0]]: 0.9 };
// 가짜 Worker로 지연 로딩·재사용·취소·오류·시간 초과를 검사합니다. CDN 요청은 없습니다.
const workers = [];
const createWorker = () => {
  const worker = {
    terminated: false,
    postMessage(message) { this.message = message; },
    terminate() { this.terminated = true; },
    reply(data) { this.onmessage({ data: { id: this.message.id, ...data } }); }
  };
  workers.push(worker);
  return worker;
};
const client = createSimilarityClient({ createWorker });
assert.equal(workers.length, 0, '클라이언트 생성 시 Worker 없음');
assert.deepEqual(await client.score('   ', positions), {});
assert.deepEqual(await client.score('컴퓨터 업무', []), {});
assert.equal(workers.length, 0, '빈 입력이나 빈 후보이면 모델 로딩 없음');
let stage;
const firstScoring = client.score('컴퓨터 업무', positions, value => { stage = value; });
workers[0].reply({ type: 'progress', stage: 'computing' });
assert.equal(stage, 'computing');
workers[0].reply({ type: 'result', scores: mockScores });
assert.deepEqual(await firstScoring, mockScores);
const secondScoring = client.score('차량 정비 업무', positions);
assert.equal(workers.length, 1, '성공 후 Worker와 모델·보직 캐시 재사용');
const secondRejected = assert.rejects(secondScoring);
client.cancel();
await secondRejected;
assert.ok(workers[0].terminated, '취소 시 실행과 다운로드 중단');
const retryScoring = client.score('촬영 업무', positions);
workers[0].reply({ type: 'result', scores: { stale: 1 } });
workers[0].onerror({ preventDefault() {} });
workers[0].onmessageerror();
workers[1].reply({ type: 'result', scores: { 'army-media': 0.9 } });
assert.deepEqual(await retryScoring, { 'army-media': 0.9 }, '이전 작업의 늦은 응답·오류 무시');
for (const errorType of ['message', 'worker']) {
  const failing = client.score('컴퓨터 업무', positions);
  const rejected = assert.rejects(failing);
  const worker = workers.at(-1);
  if (errorType === 'message') worker.reply({ type: 'error' });
  else worker.onerror({ preventDefault() {} });
  await rejected;
  assert.ok(worker.terminated, '실패 후 재시도 가능한 상태로 정리');
}
const timedClient = createSimilarityClient({ createWorker, timeoutMs: 5 });
await assert.rejects(timedClient.score('컴퓨터 업무', positions));
assert.ok(workers.at(-1).terminated, '시간 초과 시 작업 종료');
const unsupportedClient = createSimilarityClient({ createWorker: () => { throw new Error('Worker unavailable'); } });
await assert.rejects(unsupportedClient.score('컴퓨터 업무', positions), 'Worker 미지원도 대체 결과로 이어질 수 있음');
client.cancel();

});

test('comparison add/remove, three-item limit and storage normalization', () => {
// 특정 첫 항목에만 담기가 동작했던 회귀를 모든 후보와 모든 쌍으로 검사합니다.
for (const first of ids.slice(0, 8)) {
  for (const second of ids.slice(0, 8).filter(id => id !== first)) {
    const empty = [];
    const one = toggleCompare(empty, first, ids);
    const two = toggleCompare(one.ids, second, ids);
    assert.equal(one.status, 'added');
    assert.deepEqual(two.ids, [first, second]);
    assert.deepEqual(empty, []);
    assert.deepEqual(one.ids, [first], '입력 배열 불변');
    const removed = toggleCompare(two.ids, first, ids);
    assert.equal(removed.status, 'removed');
    assert.deepEqual(removed.ids, [second]);
  }
}
let compare = [];
for (const id of ids.slice(0, 3)) compare = toggleCompare(compare, id, ids).ids;
assert.equal(toggleCompare(compare, ids[3], ids).status, 'full');
assert.deepEqual(toggleCompare(compare, ids[3], ids).ids, compare);
compare = toggleCompare(compare, ids[1], ids).ids;
assert.deepEqual(toggleCompare(compare, ids[3], ids).ids, [ids[0], ids[2], ids[3]], '제거 후 다른 후보 추가');
assert.equal(toggleCompare(compare, 'unknown', ids).status, 'invalid');
assert.deepEqual(normalizeCompare(JSON.parse(JSON.stringify(compare)), ids), compare, '저장 형식 복원');
assert.deepEqual(normalizeCompare([ids[0], ids[0], 'unknown', null, ...ids], ids), ids.slice(0, 3));
for (const invalid of [null, {}, 'invalid', 3]) assert.deepEqual(normalizeCompare(invalid, ids), []);


});

test("관심 군 '전체'는 네 군 후보를 모두 찾고, 각 후보의 연결 근거는 그 후보의 군 자료만 쓴다", async () => {
  assert.deepEqual(branchesOf('전체'), ['육군', '해군', '공군', '해병']);
  assert.deepEqual(branchesOf('해군'), ['해군']);
  assert.deepEqual(branchesOf('우주군'), []);
  // 프로필 없이 전체 보기: 모든 군의 후보가 다 나온다.
  assert.equal(matchPositions(positions, { branch: '전체' }, []).length, positions.length);
  const name = (await store.names(manifest, '육군', '전공')).find(n => n.includes('컴퓨터'));
  const selected = [{ name, type: '전공' }];
  const rowsBy = {};
  for (const b of branchesOf('전체')) rowsBy[b] = await store.lookup(manifest, b, selected[0]);
  const all = matchPositions(positions, { branch: '전체', selected }, Object.values(rowsBy).flat());
  for (const b of branchesOf('전체')) {
    const one = matchPositions(positions, { branch: b, selected }, rowsBy[b]);
    const part = all.filter(r => r.position.군 === b);
    assert.deepEqual(part.map(r => r.position.id).sort(), one.map(r => r.position.id).sort(), b);
    assert(part.every(r => r.links.every(row => row.branch === b)));
  }
  // 목록에서 한 군으로 좁히기와 군별 칩 수
  const counts = Object.fromEntries(branchGroups(all, {}));
  assert.equal(Object.values(counts).reduce((a, b) => a + b, 0), all.length);
  assert.equal(filterCandidates(all, { listBranch: '해군' }).length, counts.해군);
  assert(recruitmentGroups(all, false, '공군').every(([g]) => all.some(r => r.position.군 === '공군' && r.position.모집구분 === g)));
  // 프로필 조회 묶음도 '전체'면 네 군을 다 조회한다.
  const asked = [];
  const queries = createProfileQueries(positions, async (b, item) => { asked.push(b); return store.lookup(manifest, b, item); }, () => {});
  const q = queries.get('전체', selected);
  while (q.status === 'loading') await nextTurn();
  assert.deepEqual([...new Set(asked)].sort(), ['공군', '육군', '해군', '해병']);
  assert.equal(q.results.length, all.length);
});
