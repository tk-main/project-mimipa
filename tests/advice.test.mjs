import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createSimilarityClient } from '../js/ai.js';
import { createExampleScorer } from '../js/embeddings.js';
import { PATTERNS, PATTERN_EXAMPLES, adviceCatalog, choosePattern, findBranches, findNamedSlots, findSpecialties, keywordPattern } from '../js/advice.js';
import { adviceFallback, buildAdviceAnswer, buildAdviceResult } from '../js/advice-answers.js';
import { buildProfileInsight } from '../js/insight.js';
import { createDataStore } from '../js/data.js';
import { createCatalog, FALLBACK } from '../js/logic.js';
import { condition, conditionBadges, rawConditions, URLS } from '../js/view.js';

// 실제 값(개수·날짜)을 확인하는 테스트라 2026-11-30 사본을 고정해 쓴다. data/는 자동 갱신으로 바뀐다(docs/05 '자동 갱신').
const load = path => readFile(new URL(`./fixtures/data-2026-11-30/${path}`, import.meta.url), 'utf8').then(JSON.parse);
const [d1, manifest, report] = await Promise.all(['specialties.json', 'eligibility/index.json', 'join-report.json'].map(load));
const positions = createCatalog(d1, manifest, report);
const catalog = adviceCatalog(d1, positions);
const store = createDataStore(load);
const context = { d1, manifest, positions, store };
const ai = catalog.find(p => p.군 === '공군' && p.특기명 === 'AI·데이터개발병' && p.specialty);
const unknown = { id: 'unknown', 군: '해군', 특기코드: '0', 특기명: '자료 미확인 특기', 모집구분: '' };
const compile = (pattern, slots = {}, inputs = context) => buildAdviceAnswer(pattern, slots, inputs);
const hasFooter = html => assert.match(html, /<footer class="advice-sources">.*출처:.*자료 확인일.*<\/footer>$/s);
const noDenial = html => assert.doesNotMatch(html.replaceAll(FALLBACK.empty, ''), /지원 불가/);

test('classifier picks the closest pattern above threshold and discards near ties or invalid scores', () => {
  assert.equal(PATTERNS.length, 12);
  assert(PATTERNS.every(p => p.examples.length >= 2));
  assert.equal(choosePattern({ 'P05:0': 0.85, 'P05:1': 0.93, 'P06:0': 0.88 }), 'P05');
  assert.equal(choosePattern({ 'P05:0': 0.79 }), null);
  assert.equal(choosePattern({ 'P05:0': 0.9, 'P06:0': 0.89 }), null);
  assert.equal(choosePattern({ 'P05:0': 0.9, 'P06:0': 0.9 }), null);
  assert.equal(choosePattern({ 'P05:0': Infinity, 'P06:2': 2, invalid: 0.95 }), null);
  assert.equal(choosePattern({}), null);
});

test('intent worker request is lazy and fake embeddings use query prefixes and cache examples only', async () => {
  const inputs = [];
  const scorer = createExampleScorer(async (text, options) => {
    inputs.push(text);
    assert.deepEqual(options, { pooling: 'mean', normalize: true });
    return { data: text.includes('면접') ? [1, 0] : [0, 1] };
  });
  const examples = PATTERN_EXAMPLES.filter(e => ['P05:0', 'P07:0'].includes(e.id));
  let constructed = 0;
  let posted;
  const client = createSimilarityClient({ createWorker: () => {
    constructed++;
    return { terminate() {}, async postMessage(data) {
      posted = data;
      this.onmessage({ data: { id: data.id, type: 'result', scores: await scorer(data.text, data.examples) } });
    } };
  } });
  assert.equal(constructed, 0);
  assert.deepEqual(await client.scoreExamples(' ', examples), {});
  const scores = await client.scoreExamples(' 이 특기는 면접을 봐? ', examples);
  assert.equal(choosePattern(scores), 'P05');
  assert.deepEqual(posted.examples, examples);
  assert.equal(constructed, 1);
  await client.scoreExamples(' 이 특기는 면접을 봐? ', examples);
  assert.deepEqual(inputs, ['query: 이 특기는 면접을 봐?', ...examples.map(e => `query: ${e.text}`), 'query: 이 특기는 면접을 봐?']);
});

test('deterministic extraction preserves the official name, independent mentions, and ambiguous choices', async () => {
  assert.deepEqual(findBranches('해병대와 육군'), ['육군', '해병']);
  assert.deepEqual(findBranches('지원하고 싶어'), []);
  const officialName = { type: '전공', name: '컴퓨터공학' };
  const names = [officialName, { type: '전공', name: '공학' }, { type: '자격', name: '정보처리기사' }];
  assert.deepEqual(findNamedSlots('컴퓨터공학', names), [officialName]);
  assert.deepEqual(findNamedSlots('컴퓨터공학을 전공했고 정보처리기사도 있어요', names), [officialName, names[2]]);
  assert.deepEqual(findNamedSlots('컴퓨터공학과 별도로 공학도 찾아줘', names), names.slice(0, 2));
  assert.deepEqual(findNamedSlots('존재하지 않는 이름', names), []);
  const tied = { type: '자격', name: '컴퓨터공학' };
  assert.deepEqual(findNamedSlots(officialName.name, [officialName, tied]), [officialName, tied]);
  const index = (await store.names(manifest, '육군', '전공')).map(name => ({ name, type: '전공' }));
  assert.deepEqual(findNamedSlots('육군에서 컴퓨터공학 전공으로 특기 찾기', index), [officialName]);
  assert.equal(findSpecialties('공군 AI·데이터개발병 면접 있나요?', catalog, 'P05').selected[0]?.id, ai.id);
  const shared = [
    { id: '1', 군: '육군', 특기명: '특기A', specialty: {} },
    { id: '2', 군: '해군', 특기명: '특기A', specialty: {} },
    { id: '3', 군: '공군', 특기명: '특기B', specialty: {} },
  ];
  assert.deepEqual(findSpecialties('특기A 면접 여부', shared, 'P05').matches, shared.slice(0, 2));
  assert.deepEqual(findSpecialties('특기A 면접 여부', shared, 'P05').selected, []);
  assert.deepEqual(findSpecialties('특기A와 비교해 줘', shared, 'P04').selected, []);
  assert.deepEqual(findSpecialties('해군 특기A와 공군 특기B 비교', shared, 'P04').selected, [shared[1], shared[2]]);
  const d1Only = adviceCatalog(d1, []).find(p => p.id === ai.id);
  assert.equal(d1Only.eligibility, false);
  assert.equal(findSpecialties('공군 AI·데이터개발병 전공 목록', [d1Only], 'P02').options.length, 0);
});

test('P01 and P02 use exact D2 connections, counts, real name examples, and full-list links', async () => {
  const selection = { type: '전공', name: '컴퓨터공학' };
  const p1 = await compile('P01', { branch: '육군', selection });
  for (const expected of [selection.name, '육군 군사특기 후보', '특기코드', URLS.search, URLS.d2, '2026년 11월 30일']) assert(p1.includes(expected));
  const p2 = await compile('P02', { targets: [ai] });
  for (const expected of ['AI·데이터개발병', '전공', '자격', '전체 목록', URLS.requirements, URLS.d2, '2026년 11월 30일']) assert(p2.includes(expected));
  const sample = [{ name: '가', type: '전공' }, { name: '나', type: '전공' }, { name: '다', type: '전공' }, { name: '라', type: '전공' }, { name: '가', type: '전공' }];
  const summary = await compile('P02', { targets: [ai] }, { ...context, store: { specialtyNames: () => sample } });
  assert.match(summary, /전공 4개<\/strong> · 가, 나, 다/);
  assert(!summary.includes('가, 나, 다, 라'));
  for (const html of [p1, p2]) { hasFooter(html); noDenial(html); }
  const rows = await store.specialtyNames(manifest, ai);
  assert(rows.length > 0);
  for (const name of rows.slice(0, 12)) {
    assert((await store.lookup(manifest, ai.군, name)).some(row => row.code === ai.특기코드 && row.specialty === ai.특기명));
  }
  assert.deepEqual(await store.specialtyNames(manifest, { ...ai, 특기명: '다른 이름' }), []);
});

test('P03–P07 show original conditions, shared comparisons, Y/N, and latest numeric round only', async () => {
  const p3 = await compile('P03', { targets: [ai] });
  for (const expected of ['신체등급코드', '색각장애코드허용값', '코드 의미 확인 필요', '최저']) assert(p3.includes(expected));
  assert(!p3.includes('면접실시여부'));
  assert(!p3.includes('4급 이하'));
  const p4 = await compile('P04', { targets: [ai, unknown] });
  for (const expected of ['군사특기 비교표', ai.특기명, unknown.특기명, FALLBACK.compare, '전공·자격 연결', URLS.d1, URLS.d2]) assert(p4.includes(expected));
  assert.equal((p4.match(/<th scope="col">/g) ?? []).length, 3);
  const p5 = await compile('P05', { targets: [ai] });
  const p6 = await compile('P06', { targets: [ai] });
  assert.match(p5, /면접실시여부.*예 <small[^>]*>원문 Y/);
  assert.match(p6, /연간모집여부.*예 <small[^>]*>원문 Y/);
  assert(!p5.includes('최저'));
  assert(!p6.includes('상시 모집'));
  const period = { 접수시작: '2026-11-29T16:00:00Z', 접수종료: '2026-12-01T00:00:00Z' };
  const target = { ...ai, specialty: { 모집일정: [
    { 년도: '2025', 회차: '99', ...period, 접수시작: '2027-01-01T00:00:00Z' },
    { 년도: '2026', 회차: '2', ...period },
    { 년도: '2026', 회차: '10', ...period, 입영시작월: '202701', 입영종료월: '202701' },
  ] } };
  const p7 = await compile('P07', { targets: [target] });
  for (const expected of ['2026년 10회차', '2026년 11월 30일 01:00', '2027년 1월', URLS.plan, '현재 접수 여부']) assert(p7.includes(expected));
  assert(!p7.includes('2025년') && !p7.includes('2026년 2회차'));
  for (const html of [p3, p4, p5, p6, p7]) { hasFooter(html); noDenial(html); }
});

test('all data fallbacks preserve the exact documented message and source footer', async () => {
  const emptyStore = { lookup: () => [], specialtyNames: () => [] };
  const noValues = { ...ai, specialty: { ...ai.specialty, 조건: { 신체등급코드: { 최저: ' ', 최고: '' } }, 모집일정: [{ 년도: '2026', 회차: '9' }] } };
  const cases = [
    ['P01', { branch: '육군', selection: { name: '미확인', type: '전공' } }, FALLBACK.empty],
    ['P02', { targets: [ai] }, FALLBACK.links],
    ['P03', { targets: [noValues] }, FALLBACK.condition],
    ['P04', { targets: [ai] }, FALLBACK.compare],
    ['P05', { targets: [noValues] }, FALLBACK.interview],
    ['P06', { targets: [noValues] }, FALLBACK.annual],
    ['P07', { targets: [noValues] }, FALLBACK.schedule],
  ];
  for (const [pattern, slots, message] of cases) {
    const html = await compile(pattern, slots, { ...context, store: emptyStore });
    assert(html.includes(message), pattern);
    hasFooter(html);
    noDenial(html);
  }
  const conflicted = { ...ai, specialty: { ...ai.specialty, 조건: { 면접실시여부: { 최저: 'N', 최고: 'Y' } } } };
  assert((await compile('P05', { targets: [conflicted] })).includes(FALLBACK.conflict));
  const partial = await compile('P04', { targets: [ai, unknown] }, { ...context, store: { async specialtyNames() { throw Error('offline'); } } });
  assert(partial.includes('일부 연결 자료를 불러오지 못했습니다'));
  assert(partial.includes('군사특기 비교표'));
});

test('P13 preserves sources on a failed profile lookup and can retry the same selection', async () => {
  const profile = { branch: '육군', selected: [{ type: '전공', name: '컴퓨터공학' }] };
  let requests = 0;
  const inputs = { ...context, store: createDataStore(path => {
    if (++requests === 1) throw new Error('조회 실패');
    return load(path);
  }) };
  await assert.rejects(buildProfileInsight(profile, inputs), /조회 실패/);
  const fallback = adviceFallback('P13', { profile }, inputs);
  for (const expected of ['집계하지 못했습니다', URLS.search, URLS.d2, URLS.d1, '2026년 11월 30일']) assert(fallback.includes(expected));
  hasFooter(fallback);
  const answer = await buildProfileInsight(profile, inputs);
  assert.match(answer.body, /컴퓨터공학/);
  assert.match(answer.insight, /육군 군사특기는 83개/);
});

test("P13 with 관심 군 '전체' sums all four branches and charts per-branch counts", async () => {
  const profile = { branch: '전체', selected: [{ type: '전공', name: '컴퓨터공학' }] };
  const answer = await buildProfileInsight(profile, context);
  const total = Number(answer.insight.match(/모두 합쳐 (\d+)개/)?.[1]);
  const perBranch = ['육군', '해군', '공군', '해병'].map(b => Number(answer.insight.match(new RegExp(`${b} (\\d+)개`))?.[1]));
  assert(total > 0 && perBranch.every(n => Number.isInteger(n)));
  assert.equal(total, perBranch.reduce((a, b) => a + b, 0));
  assert.match(answer.insight, /육군 83개/);
  assert.equal(answer.chart.factIds.length, 4);
  assert.match(answer.footer, /4개 군/);
});

test('P08 directs status questions to the detail panel and official menu without fetching or quoting figures', async t => {
  for (const question of ['지금 경쟁률이 몇 대 일이야?', '최근 접수현황은 어디서 봐?', '지원율은 얼마야?', '접수 인원을 알려줘']) {
    assert.equal(keywordPattern(question), 'P08', question);
  }
  const fetch = t.mock.method(globalThis, 'fetch', () => { throw Error('unexpected fetch'); });
  const { body, footer, facts } = await buildAdviceResult('P08', { targets: [ai] }, {});
  assert.equal(fetch.mock.callCount(), 0);
  assert.deepEqual(facts, []);
  assert.doesNotMatch(body, /\d/);
  for (const expected of ['최근 접수현황', '모집인원·접수인원·지원율', '병무청 자료 원문', '합격 확률을 뜻하지 않습니다', '최신 값은 병무청 군지원 메뉴']) {
    assert(body.includes(expected), expected);
  }
  assert.match(footer, /menuNo=22041/);
});

test('P08–P12 only provide official page links and the exact reasons from section 4', async () => {
  const docs = await readFile(new URL('../docs/04_API구성과제공패턴.md', import.meta.url), 'utf8');
  const links = ['menuNo=22041', 'S_board_text.do', 'mma0000386', 'mma0003717', 'mma0001994'];
  for (const [index, pattern] of PATTERNS.slice(7).entries()) {
    const section = docs.split(`### ${pattern.id}.`)[1].split('\n### ')[0];
    const reason = section.match(/답할 수 없을 때: \*\*“(.+?)”\*\*/)[1];
    const html = await compile(pattern.id, {}, { ...context, store: null });
    assert(html.includes(reason), pattern.id);
    assert(html.includes(links[index]));
    assert(html.includes('자료 확인일:') && html.includes('(공식 링크)'));
    assert(html.includes('2026년 11월 30일'));
    assert(!html.includes(URLS.d1) && !html.includes(URLS.d2));
    hasFooter(html);
  }
});

test('Y/N displays are shared by cards, detail and comparison and unknown values stay unknown', () => {
  const p = { ...ai, specialty: { ...ai.specialty, 조건: {
    면접실시여부: { 최저: 'N', 최고: '' },
    연간모집여부: { 최저: 'Y', 최고: 'Y' },
    문신여부: { 최저: 'X', 최고: '' },
    신체등급코드: { 최저: '03', 최고: '' },
    색각장애코드허용값: { 최저: '02', 최고: '' },
  } } };
  const card = conditionBadges(p);
  for (const expected of ['면접 · 아니요', '원문 N', '연간모집 · 예', '원문 Y']) assert(card.includes(expected));
  assert(!card.includes('최저') && !card.includes('최고'));
  const detail = rawConditions(p, d1.meta);
  for (const expected of ['아니요', '원문 N', '예', '원문 Y', '원문 X', '03', '02', '코드 의미 확인 필요']) assert(detail.includes(expected));
  assert.match(condition(p, '면접실시여부', d1.meta, false), /아니요 <small[^>]*>원문 N/);
  assert.match(condition(p, '문신여부', d1.meta, false), /확인 필요 <small[^>]*>원문 X/);
});

test('blank condition cells say the data has no value instead of guessing or saying 확인 필요', () => {
  const p = { 군: '육군', 특기명: '테스트', specialty: { 모집구분: '기술행정병', 모집일정: [{ 년도: '2026', 회차: '1' }], 조건: {
    신장: { 최저: '', 최고: '' },
    체중: { 최저: '', 최고: '90' },
    직업계고모집여부: { 최저: '', 최고: '' },
  } } };
  const height = condition(p, '신장', d1.meta, false);
  assert(height.includes(FALLBACK.blank) && height.includes(FALLBACK.blankNote));
  assert(!height.includes('조건 없음') && !height.includes('제한 없음'), 'blank is never read as no restriction');
  const weight = condition(p, '체중', d1.meta, false);
  assert(weight.includes(`최저: <span class="meta blank-value">${FALLBACK.blank}</span>`) && weight.includes('90'));
  const detail = rawConditions(p, d1.meta);
  assert(detail.includes(FALLBACK.blank) && !detail.includes(`최저</span> ${FALLBACK.unknown}`));
  // 조건 자료와 연결되지 않은 특기는 빈칸 문구가 아니라 기존 실패 문구를 쓴다.
  assert(condition({ 군: '육군' }, '신장', d1.meta, false).includes(FALLBACK.condition));
});

test('answers about a specialty missing from recent recruitment data explain why first', async () => {
  const missing = { 군: '육군', 특기코드: '133.104', 특기명: '155mm사격지휘', specialty: null };
  const html = await compile('P07', { targets: [missing] });
  assert(html.includes(`155mm사격지휘: ${FALLBACK.unjoined}`) && html.includes('지원 불가라는 뜻은 아니에요'));
  assert(html.includes(FALLBACK.schedule), 'the documented fallback message stays');
});
