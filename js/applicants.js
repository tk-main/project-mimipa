// 군사특기별 '최근 1년 접수 인원'(병무청 군지원 접수현황 D3 스냅샷). 후보 목록의 마지막 정렬 기준으로만 쓴다.
// 원칙: 접수 인원 원문을 더하기만 한다. 경쟁률·인기·합격 가능성으로 해석하거나 그렇게 부르지 않는다.
// 왜 '최근 1년 합계'인가:
// - 특기마다 한 해 모집 횟수가 다르다(연모집은 입영월별로 여러 줄, 어떤 특기는 1년에 한 번). 1년을 더하면 횟수와 상관없이 '한 해에 몇 명이 접수했나'로 맞춰진다.
// - 회차 평균은 1년에 한 번 크게 뽑는 특기를 부풀리고, 4년 전체 합계는 새로 생기거나 없어진 특기에 불리하다.
// - 접수가 아직 끝나지 않은 회차는 숫자가 계속 바뀌므로 넣지 않는다(접수종료가 스냅샷 날짜보다 앞선 회차만).
import { STATUS_SOURCE } from './status.js';

const DATE = /^\d{8}$/;
export const applicantKey = (군, 특기코드, 특기명) => JSON.stringify([군, 특기코드, 특기명]);

// fetchedAt(ISO 시각) → 한국 날짜 YYYYMMDD
function kstDate(iso) {
  const time = Date.parse(iso);
  if (!Number.isFinite(time)) throw new Error('스냅샷 시각 형식 오류');
  return new Date(time + 9 * 3600_000).toISOString().slice(0, 10).replaceAll('-', '');
}

// rows: js/status.js normalize()를 거친 D3 행. 같은 회차의 입영월별 줄은 서로 다른 인원이라 모두 더한다.
export function buildApplicantSnapshot(rows, fetchedAt) {
  const today = kstDate(fetchedAt);
  const from = `${Number(today.slice(0, 4)) - 1}${today.slice(4)}`;
  const totals = new Map();
  for (const row of rows) {
    const end = row.접수종료;
    if (!DATE.test(end ?? '') || end < from || end >= today) continue;
    const count = Number(row.접수인원);
    if (!/^\d+$/.test(row.접수인원 ?? '') || !Number.isSafeInteger(count)) continue;
    const key = applicantKey(row.군, row.특기코드, row.특기명);
    const entry = totals.get(key) ?? { total: 0, rounds: new Set() };
    entry.total += count;
    entry.rounds.add(JSON.stringify([row.모집분야, row.년도, row.회차, row.접수시작, end]));
    totals.set(key, entry);
  }
  const counts = [...totals].map(([key, { total, rounds }]) => [...JSON.parse(key), total, rounds.size])
    .sort((a, b) => b[3] - a[3] || a[0].localeCompare(b[0], 'ko') || a[1].localeCompare(b[1]) || a[2].localeCompare(b[2], 'ko'));
  return {
    meta: {
      source: STATUS_SOURCE, fetchedAt, from, to: today,
      rule: '접수종료일이 from 이상 to 미만인 회차의 접수인원(jeopsuPcnt) 합계. 군·특기코드·특기명이 모두 같은 행만 더함.',
      columns: ['군', '특기코드', '특기명', '접수인원합계', '회차수'],
    },
    counts,
  };
}

// 군사특기 목록에 recentApplicants(숫자, 자료 없으면 null)를 붙인다. 스냅샷이 없거나 깨졌으면 모두 null.
export function withApplicants(positions, snapshot) {
  const totals = new Map();
  for (const entry of Array.isArray(snapshot?.counts) ? snapshot.counts : []) {
    const [군, code, name, total] = entry ?? [];
    if (Number.isSafeInteger(total) && total >= 0) totals.set(applicantKey(군, code, name), total);
  }
  return positions.map(p => ({ ...p, recentApplicants: totals.get(applicantKey(p.군, p.특기코드, p.특기명)) ?? null }));
}
