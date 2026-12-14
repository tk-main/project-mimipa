import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { buildApplicantSnapshot, withApplicants, applicantKey } from '../js/applicants.js';
import { createCatalog, matchPositions, compareCandidates, blendSimilarity } from '../js/logic.js';

const read = path => readFile(new URL(`../data/${path}`, import.meta.url), 'utf8').then(JSON.parse);
const row = (군, 특기코드, 특기명, 접수종료, 접수인원, extra = {}) => ({
  군, 특기코드, 특기명, 모집분야: '기술행정병', 년도: 접수종료.slice(0, 4), 회차: '1', 접수시작: 접수종료, 접수종료, 접수인원, ...extra,
});

test('snapshot sums closed rounds of the last year per exact 군·코드·이름, including every 입영월 row', () => {
  // 2026-12-13T16:00Z = 한국 12월 14일 01시 → 기간 20251214 이상 20261214 미만
  const snap = buildApplicantSnapshot([
    row('육군', '1', '가', '20260301', '10', { 입영월: '202605' }),
    row('육군', '1', '가', '20260301', '7', { 입영월: '202606' }), // 같은 회차의 다른 입영월 줄도 더한다
    row('육군', '1', '가', '20260801', '3', { 회차: '2' }),
    row('육군', '1', '가', '20251213', '1000'), // 1년보다 이전
    row('육군', '1', '가', '20261214', '1000'), // 아직 안 끝난(오늘 마감) 회차
    row('육군', '1', '가', '20260901', ''), // 값 없음
    row('육군', '1', '나', '20260301', '50'), // 이름이 다르면 다른 군사특기
    row('해군', '1', '가', '20260301', '0'),
  ], '2026-12-13T16:00:00Z');
  assert.equal(snap.meta.from, '20251214');
  assert.equal(snap.meta.to, '20261214');
  assert.deepEqual(snap.counts, [['육군', '1', '나', 50, 1], ['육군', '1', '가', 20, 2], ['해군', '1', '가', 0, 1]]);
  assert.throws(() => buildApplicantSnapshot([], 'not a date'));
});

test('withApplicants attaches a number or null and ignores a broken snapshot', () => {
  const positions = [{ 군: '육군', 특기코드: '1', 특기명: '가' }, { 군: '육군', 특기코드: '2', 특기명: '다' }];
  const snap = { counts: [['육군', '1', '가', 20, 2], ['육군', '2', '다', -1, 1], null] };
  assert.deepEqual(withApplicants(positions, snap).map(p => p.recentApplicants), [20, null]);
  assert.deepEqual(withApplicants(positions, null).map(p => p.recentApplicants), [null, null]);
  assert.equal(positions[0].recentApplicants, undefined, 'original catalog is not changed');
});

const result = (id, recentApplicants, score = 1) => ({ position: { id, specialty: {}, recentApplicants }, links: [{ relation: '직접' }], score });
test('applicants are the last key: only a full tie is broken, and specialties without data go last', () => {
  const cases = [result('none', null), result('few', 5), result('zero', 0), result('many', 900), result('more-links', 1, 2)];
  assert.deepEqual([...cases].sort(compareCandidates).map(r => r.position.id), ['more-links', 'many', 'few', 'zero', 'none']);
  // AI 유사도가 있으면 그것이 먼저다(접수 인원은 그다음).
  const ai = blendSimilarity(cases, { few: 1, many: -1 });
  assert.deepEqual(ai.map(r => r.position.id), ['more-links', 'few', 'many', 'zero', 'none']);
});

test('real snapshot matches the catalog and orders the no-profile list by applicants within joined/unjoined', async () => {
  const [d1, manifest, report, applicants] = await Promise.all(['specialties.json', 'eligibility/index.json', 'join-report.json', 'applicants.json'].map(read));
  assert.equal(applicants.meta.source, 'https://www.data.go.kr/data/15031295/openapi.do');
  assert(applicants.counts.every(([, , , total, rounds]) => Number.isSafeInteger(total) && total >= 0 && rounds >= 1));
  assert.equal(new Set(applicants.counts.map(([b, c, n]) => applicantKey(b, c, n))).size, applicants.counts.length);
  const positions = withApplicants(createCatalog(d1, manifest, report), applicants);
  assert(positions.filter(p => p.recentApplicants !== null).length > 250, 'most D2 specialties have recent data');
  const list = matchPositions(positions, { branch: '전체' });
  const joined = list.filter(r => r.position.specialty).map(r => r.position.recentApplicants ?? -1);
  assert.deepEqual(joined, [...joined].sort((a, b) => b - a));
});
