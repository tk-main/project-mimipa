import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { verifyAnswer, requestAnswer, FALLBACK_NOTE } from '../js/llm.js';
import { buildChart, renderChart } from '../js/advice-charts.js';
import { buildAdviceResult } from '../js/advice-answers.js';
import { renderAdviceResult } from '../js/advice-screen.js';
import { createDataStore } from '../js/data.js';
import { createCatalog } from '../js/logic.js';

const allowed = 'https://www.mma.go.kr/contents.do?mc=mma0000743';
const fact = (id, value) => ({ id, label: '공식 자료', value, source: allowed, checkedAt: '2026년 11월 30일' });
const payload = { question: '언제인가요?', pattern: 'P07', allowedLinks: [allowed],
  facts: [fact('f1', '1,250개 · 15.2%'), fact('f2', '2026년 11월 30일 14:00'), fact('f3', '03')] };
const json = (answer, usedFactIds = ['f1'], chart) => JSON.stringify({ answer, usedFactIds, chart });
const good = json('공식 자료에 1250개가 있어요 [f1].');

test('verifier accepts exact grounded numbers, percentages, dates and allowed URLs', () => {
  for (const answer of [good, json('자료에는 1 250개와 15.2 %가 있어요 [f1].'),
    json('확인된 값은 15.2%예요. [f1]'), json('접수일은 2026년 11월 30일이에요 [f2].', ['f2']), json('공식 링크 ' + allowed + ' [f1].'),
    json('접수는 2026년 11월 30일 14:00이에요 [f2]. 확인된 값은 1250개예요 [f1].', ['f2', 'f1'])]) {
    assert.ok(verifyAnswer(answer, payload), answer);
  }
});

test('verifier rejects invented, uncited, malformed, overlong or prohibited output', () => {
  for (const answer of [
    '{}', 'not json', json('자료입니다.'), json('[f1].'), json('자료 [f9].', ['f9']),
    json('자료 [f1][f9].'), json('자료 [f2].'), json('자료 [f1].', ['f1', 'f2']),
    json('자료 [f1][f0].'), json('자료 [f1].', ['f1','f1']),
    json('확인된 값은 250개예요 [f1].'), json('비율은 2%예요 [f1].'), json('1250%예요 [f1].'),
    json('코드는 3이에요 [f3].', ['f3']), json('30개예요 [f1]. 별도 일정입니다 [f2].', ['f1', 'f2']),
    json('확인된 값은 15.2%예요 [f2].', ['f2']), json('확인일은 2026년 11월 30일 [f1].'),
    json('접수는 2026년 11월 30일 14:01이에요 [f2].', ['f2']),
    json('자료예요 [f1]. '.repeat(7)), json('관심이 있으시군요. 면접은 2번이에요. 자료예요 [f1].'), json('자료예요 [f1]. 두 번 확인해 보세요.'),
    json('관심이 있으시군요. 궁금하셨죠. 반가워요. 자료예요 [f1]. '.repeat(1) + '자료예요 [f1]. '.repeat(6)),
    ...['합격', '지원 불가', '지원할 수 없는', '확실히', '보장', 'https://evil.test', allowed + '1',
      'www.evil.test', '알수없는주소.kr', 'localhost:8080', 'evil.test', '//evil.test', 'ftp://evil.test', 'javascript:alert(1)', '<img>', '두 개', '５０개']
      .map(word => json('자료 ' + word + ' [f1].')),
  ]) assert.equal(verifyAnswer(answer, payload), null, answer);
});

test('verifier hides uncited greetings and claims without numbers instead of discarding the answer', () => {
  for (const [answer, kept] of [
    ['육군 사이버작전병에 관심이 있으시군요. 확인된 값은 1250개예요 [f1]. 비교함에 담아 보세요.', '확인된 값은 1250개예요 [f1]. 비교함에 담아 보세요.'],
    ['확인된 값은 1250개예요 [f1]. 궁금증이 조금은 풀리셨기를 바라요. 공고를 확인해 보세요.', '확인된 값은 1250개예요 [f1]. 공고를 확인해 보세요.'],
    ['기한은 확정입니다. 자료에도 있어요 [f1].', '자료에도 있어요 [f1].'],
    ['면접이 없어요. 자료예요 [f1].', '자료예요 [f1].'],
    ['자료예요 [f1]. 담아 보세요. 확인해 보세요. 살펴보세요.', '자료예요 [f1]. 담아 보세요. 확인해 보세요.'],
    ['자료예요 [f1]. 공고에서 일정을 다시 한번 확인해 보세요.', '자료예요 [f1]. 공고에서 일정을 다시 한번 확인해 보세요.'],
  ]) assert.equal(verifyAnswer(json(answer), payload)?.answer, kept, answer);
});

test('request uses only the contract and falls back on disabled, empty, timeout or upstream failure', async () => {
  const url = 'https://example.test/api/answer';
  const never = () => assert.fail('unexpected fetch');
  assert.equal(await requestAnswer(payload, { url: '', fetcher: never }), null);
  assert.equal(await requestAnswer({ ...payload, facts: [] }, { url, fetcher: never }), null);
  assert.equal(await requestAnswer({ ...payload, question: '가'.repeat(301) }, { url, fetcher: never }), null);
  assert.ok(await requestAnswer(payload, { url, fetcher: async (address, init) => {
    assert.equal(address, url); assert.deepEqual(JSON.parse(init.body), payload);
    return new Response(good);
  } }));
  let signal;
  for (const fetcher of [() => { throw Error(); }, () => new Response('', { status: 429 }),
    () => new Response(null, { status: 502 }),
    () => new Response(json('55명 [f1].')), () => new Response('bad json'),
    (_, init) => { signal = init.signal; return { ok: true, text: () => new Promise(() => {}) }; }]) {
    assert.equal(await requestAnswer(payload, { url, fetcher, timeout: 10 }), null);
  }
  assert.equal(signal.aborted, true);
});

test('chart selections use compatible local rows and titles; invalid choices restore the default', () => {
  const result = { facts: [fact('f1', '4개'), fact('f2', '7개')], chart: { type: 'bar', title: '집계', factIds: ['f1', 'f2'] } };
  const chart = buildChart(result);
  const choice = { type: 'bar', title: '999명', factIds: ['f2'], values: [100] };
  assert.equal(buildChart(result, choice).rows[0].count, 7);
  assert.equal(buildChart(result, choice).title, '집계');
  for (const bad of [{ ...choice, type: 'range' }, { ...choice, factIds: ['f7'] }, { ...choice, factIds: [] }]) {
    assert.deepEqual(buildChart(result, bad), chart);
  }
  const range = { type: 'range', title: '범위', factIds: ['f1', 'f2'] };
  const valid = { facts: [fact('f1', '최저 152.5 · 최고 185'), fact('f2', '최저 80 · 최고 40')], chart: range };
  assert.deepEqual(buildChart(valid).rows.map(r => [r.min, r.max]), [[152.5, 185]]);
  assert.equal(buildChart({ facts: [fact('f1', '최저 150')], chart: range }), null);
  assert.match(renderChart(buildChart(valid)), /<title>범위<\/title><desc>.*<table>/s);
});

test('snapshot charts and source footers appear offline and after generation', async () => {
  // 실제 개수를 확인하므로 고정 사본을 쓴다(data/는 자동 갱신으로 바뀜).
  const load = path => readFile(new URL('./fixtures/data-2026-11-30/' + path, import.meta.url), 'utf8').then(JSON.parse);
  const [d1, manifest, report] = await Promise.all(['specialties.json', 'eligibility/index.json', 'join-report.json'].map(load));
  const positions = createCatalog(d1, manifest, report);
  const ctx = { d1, manifest, positions, store: createDataStore(load) };
  const ai = positions.find(p => p.특기명 === 'AI·데이터개발병' && p.specialty);
  const physical = d1.specialties.find(s => s.조건.신장?.최저 && s.조건.신장?.최고);
  const ranges = await buildAdviceResult('P03', { targets: [{ ...physical, specialty: physical }] }, ctx);
  assert.equal(buildChart(ranges).type, 'range');
  const p1 = await buildAdviceResult('P01', { branch: '육군', selection: { type: '전공', name: '컴퓨터공학' } }, ctx);
  assert.equal(buildChart(p1).rows.reduce((sum, r) => sum + r.count, 0), 39);
  const compared = await buildAdviceResult('P04', { targets: [ai, positions.find(p => p.id !== ai.id && p.specialty)] }, ctx);
  assert.equal(buildChart(compared).rows.length, 2);
  assert.match(renderChart(buildChart(compared)), /<th scope="col">.*<th scope="col">/s);
  const p7 = await buildAdviceResult('P07', { targets: [ai] }, ctx);
  const offline = renderAdviceResult(p7, null, false, true);
  assert(offline.includes(p7.body) && offline.includes(FALLBACK_NOTE) && offline.includes('<svg'));
  const [date] = buildChart(p7).rows;
  const generated = verifyAnswer(json('접수 시작은 ' + date.value + '예요 [f2].', ['f2']), p7);
  assert.ok(generated);
  const online = renderAdviceResult(p7, generated);
  // 확인된 정보(공식 자료)가 먼저, 맞춤 조언(AI 설명)이 뒤에 온다.
  assert(online.includes('확인된 정보') && online.includes('맞춤 조언') && online.includes('<sup class="cite"') && online.includes('<svg'));
  assert(online.indexOf(p7.body) < online.indexOf(p7.footer) && online.indexOf(p7.footer) < online.indexOf('맞춤 조언'));
  assert(!online.includes(FALLBACK_NOTE));
  // 근거 없는 제안 문장은 제안형 어미일 때만 두 개까지 통과한다.
  assert.ok(verifyAnswer(json('접수 시작은 ' + date.value + '예요 [f2]. 비교함에 담아 보세요.', ['f2']), p7));
  const noFacts = await buildAdviceResult('P09', {}, ctx);
  assert.deepEqual(noFacts.facts, []);
});
