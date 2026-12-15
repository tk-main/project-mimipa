import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createCatalog, matchPositions, compareCandidates, filterCandidates, recruitmentGroups, blendSimilarity, FALLBACK } from '../js/logic.js';
import { createDataStore } from '../js/data.js';
import { formatKoreanDate, dateMarkup, sourcesBox, schedule, conditionBadges, evidenceSummary, source, official, URLS } from '../js/view.js';

const read = path => readFile(new URL(`../data/${path}`, import.meta.url), 'utf8').then(JSON.parse);

test('Korean dates use explicit KST, including UTC day/year boundaries and midnight', () => {
  assert.equal(formatKoreanDate('2026-11-29T16:20:13.486Z'), '2026년 11월 30일');
  assert.equal(formatKoreanDate('2026-11-29T14:59:59Z'), '2026년 11월 29일');
  assert.equal(formatKoreanDate('2026-12-31T15:00:00Z', true), '2027년 1월 1일 00:00');
  assert.equal(formatKoreanDate('2026-09-30T14:00:00+09:00', true), '2026년 9월 30일 14:00');
  assert.equal(formatKoreanDate('2026-11-29'), '2026년 11월 29일');
  assert.equal(formatKoreanDate('2024-02-29T00:00:00+09:00', true), '2024년 2월 29일 00:00');
  for (const invalid of ['', ' ', null, undefined, '202609', '2026-11-29T16:20:13', '2026-02-29', '2026-04-31', '2026-13-01', '2026-01-01T24:00:00Z', '2026-01-01T00:60:00Z', '<script>']) {
    assert.equal(formatKoreanDate(invalid), FALLBACK.unknown, String(invalid));
    assert.equal(dateMarkup(invalid), FALLBACK.unknown);
  }
  assert.equal(formatKoreanDate('2026-11-29', true), FALLBACK.unknown, 'do not invent a time for date-only data');
  assert(dateMarkup('2026-11-29T16:20:13.486Z').includes('datetime="2026-11-29T16:20:13.486Z"'));
});

const result = (id, joined, relations, score) => ({
  position: { id, specialty: joined ? {} : null }, links: relations.map(relation => ({ relation })), score,
});
test('order is joined first, exact direct before indirect, then unique linked names; ties are stable', () => {
  const cases = [
    result('unjoined-direct', false, ['직접'], 8),
    result('joined-indirect-many', true, ['간접'], 6),
    result('joined-unknown', true, ['01'], 20),
    result('joined-direct-one', true, ['직접'], 1),
    result('joined-direct-many', true, ['간접', '직접'], 2),
    result('unjoined-indirect', false, ['간접'], 9),
    result('joined-direct-tie', true, ['직접'], 1),
  ];
  const expected = ['joined-direct-many', 'joined-direct-one', 'joined-direct-tie', 'joined-indirect-many', 'joined-unknown', 'unjoined-direct', 'unjoined-indirect'];
  assert.deepEqual([...cases].sort(compareCandidates).map(r => r.position.id), expected);
  const ai = blendSimilarity(cases, Object.fromEntries(cases.map(r => [r.position.id, r.position.id.includes('many') ? -1 : 1])));
  assert.deepEqual(ai.map(r => r.position.id), expected, 'AI never crosses joined/relation/count priorities');
  const tie = blendSimilarity(cases, { 'joined-direct-one': -1, 'joined-direct-tie': 1 });
  assert.equal(tie[1].position.id, 'joined-direct-tie', 'AI can break a true tie');
});

test('real computer engineering search keeps all 83 candidates and consistent group/toggle counts', async () => {
  // 실제 개수를 확인하므로 고정 사본을 쓴다(data/는 자동 갱신으로 바뀜).
  const read = path => readFile(new URL(`./fixtures/data-2026-11-30/${path}`, import.meta.url), 'utf8').then(JSON.parse);
  const [d1, manifest, report] = await Promise.all(['specialties.json', 'eligibility/index.json', 'join-report.json'].map(read));
  const selected = [{ name: '컴퓨터공학', type: '전공' }];
  const rows = await createDataStore(read).lookup(manifest, '육군', selected[0]);
  const results = matchPositions(createCatalog(d1, manifest, report), { branch: '육군', selected }, rows);
  const original = JSON.stringify(results);
  assert.equal(results.length, 83);
  assert.equal(filterCandidates(results, { joinedOnly: true }).length, 39);
  assert(results.slice(0, 39).every(r => r.position.specialty));
  assert(results.slice(39).every(r => !r.position.specialty));
  assert.deepEqual([...results].sort(compareCandidates), results);
  assert.equal(recruitmentGroups(results).reduce((sum, [, count]) => sum + count, 0), 39);
  for (const [recruitment, count] of recruitmentGroups(results)) {
    assert.equal(filterCandidates(results, { recruitment }).length, count);
    assert.equal(filterCandidates(results, { recruitment, joinedOnly: true }).length, count);
  }
  assert.equal(filterCandidates(results, { recruitment: '없는 모집구분' }).length, 0);
  assert.equal(filterCandidates(results).length, 83);
  assert.equal(JSON.stringify(results), original);
  // Repeated guidelines/rows do not increase the number of selected linked names.
  assert(matchPositions(createCatalog(d1, manifest, report), { branch: '육군', selected }, [...rows, ...rows]).every(r => r.score === 1));
});

test('compact sources use public names, formatted dates and caveat; official links do not claim a check date', () => {
  const meta = { source: URLS.d1, fetchedAt: '2026-11-29T16:20:13.486Z' };
  const html = sourcesBox(meta, { ...meta, source: URLS.d2 });
  assert(html.includes('병무청 군사특기 정보'));
  assert(html.includes('병무청 지원가능 분야 정보'));
  assert(html.includes('2026년 11월 30일'));
  assert(html.includes('현재 접수 중이라는 뜻은 아닙니다'));
  assert(html.includes('같은 회차에 적용되는지 확인되지 않았습니다'));
  assert(!/D1|D2|링크 확인일/.test(html + official() + source(meta)));
  assert(sourcesBox({}, {}).includes(FALLBACK.unknown));
});

test('schedule summaries preserve latest rounds, label missing/invalid values and retain detail provenance', () => {
  const p = { 군: '육군', 모집구분: '기술행정병', specialty: { 모집일정: [
    { 년도: '2025', 회차: '1', 접수시작: '2025-09-30T14:00:00+09:00', 접수종료: '2025-10-07T14:00:00+09:00' },
    { 년도: '2026', 회차: '2', 접수시작: '2026-09-30T14:00:00+09:00', 접수종료: '2026-10-07T14:00:00+09:00', 입영시작월: '202701', 입영종료월: '202703' },
    { 년도: '2026', 회차: '3', 접수시작: '2026-09-30T14:00:00+09:00', 접수종료: '' },
  ] } };
  const meta = { source: URLS.d1, fetchedAt: '2026-11-29T16:20:13.486Z' };
  const summary = schedule(p, meta, '접수', true, false);
  assert(!summary.includes('2025년'));
  assert(summary.includes('2026년 2회차') && summary.includes('2026년 3회차'));
  assert(summary.includes('2026년 9월 30일 14:00'));
  assert(summary.includes(FALLBACK.unknown) && summary.includes(FALLBACK.schedule));
  assert(!summary.includes('provenance'));
  const detail = schedule(p, meta, '접수', false);
  assert(detail.includes('2025년 1회차'));
  assert.equal((detail.match(/class="provenance"/g) ?? []).length, 6);
  const months = schedule(p, meta, '입영');
  assert(months.includes('2027년 1월') && months.includes('2027년 3월'), 'year-month values are spelled out');
  assert(months.includes('datetime="2027-01"') && months.includes('자료 원문 202701'), 'raw month stays available');
  assert(schedule({ 군: '육군', specialty: { 모집일정: [{ 년도: '2026', 회차: '1', 입영시작월: '202613', 입영종료월: '' }] } }, meta, '입영').includes('202613'), 'invalid month stays raw');
  assert(schedule({ specialty: { 모집일정: [{ 접수시작: 'bad', 접수종료: 'bad' }] } }, meta).includes(FALLBACK.schedule));
});

test('badges label Y/N with original codes and match summaries preserve unknown relation codes', () => {
  const html = conditionBadges({ specialty: { 조건: { 면접실시여부: { 최저: 'N', 최고: '' }, 연간모집여부: { 최저: 'Y', 최고: 'X' } } } });
  for (const expected of ['면접 · 아니요', '원문 N', '자료 값 불일치', '원문 Y / X']) assert(html.includes(expected));
  assert(!html.includes('최저') && !html.includes('최고'));
  assert(!/면접 없음|면접 있음|상시 모집/.test(html));
  assert(conditionBadges({ specialty: {} }).includes(FALLBACK.unknown));
  const rows = [{ name: '컴퓨터공학', type: '전공', relation: '직접', grade: 'not-for-summary', guidelineId: 'secret-code' }];
  const summary = evidenceSummary([...rows, ...rows]);
  assert.equal((summary.match(/<li>/g) ?? []).length, 1);
  assert(summary.includes('컴퓨터공학 · 직접 관련'));
  assert(!summary.includes('not-for-summary') && !summary.includes('secret-code'));
  assert(evidenceSummary([{ ...rows[0], relation: '01' }]).includes('코드 의미 확인 필요'));
  assert(!evidenceSummary([{ ...rows[0], name: '<script>', relation: '<script>' }]).includes('<script>'));
  assert(evidenceSummary([]).includes(FALLBACK.links));
});
