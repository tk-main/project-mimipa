// 내 프로필 기반 맞춤 인사이트(P13).
// 사실 값은 모두 병무청 사본에서 코드가 계산한다. 문장은 고정 틀이며, 생성형 답변은 이 facts만 근거로 쓴다.
import { BRANCHES, ALL_BRANCHES, branchesOf, branchPhrase, matchPositions, compareCandidates } from './logic.js';
import { URLS, escape, source, official, formatKoreanDate } from './view.js';

const TOP = 3;
const latestReceipt = specialty => {
  const rows = (specialty?.모집일정 ?? []).filter(s => s.접수시작 && s.접수종료);
  rows.sort((a, b) => String(b.접수시작).localeCompare(String(a.접수시작)));
  return rows[0];
};
const interview = specialty => {
  const raw = specialty?.조건?.면접실시여부?.최저;
  return raw === 'Y' ? '예' : raw === 'N' ? '아니요' : '';
};

// 미미(AI)에게 넘길 관심 군 설명. '전체'는 네 군 모두라는 뜻을 풀어 쓴다.
export const branchText = branch => branch === ALL_BRANCHES ? '전체(육군·해군·공군·해병 모두)' : branch;

export function profileLabel(profile) {
  return profile.selected.map(s => `${s.name}(${s.type})`).join(', ');
}

export async function buildProfileInsight(profile, { d1, manifest, store, positions }) {
  const facts = [];
  const add = (label, value, meta) => {
    const id = `f${facts.length + 1}`;
    facts.push({ id, label, value, source: meta.source, checkedAt: formatKoreanDate(meta.fetchedAt) });
    return id;
  };
  const counts = {};
  for (const branch of BRANCHES) {
    const rows = (await Promise.all(profile.selected.map(s => store.lookup(manifest, branch, s)))).flat();
    counts[branch] = matchPositions(positions, { branch, selected: profile.selected }, rows);
  }
  // 관심 군 '전체'면 네 군 결과를 합쳐 같은 순서 규칙으로 다시 정렬한다.
  const all = profile.branch === ALL_BRANCHES;
  const where = branchPhrase(profile.branch);
  const main = all ? branchesOf(profile.branch).flatMap(b => counts[b]).sort(compareCandidates) : counts[profile.branch] ?? [];
  const joined = main.filter(r => r.position.specialty);
  const direct = main.filter(r => r.links.some(l => l.relation === '직접'));
  const groups = new Map();
  // 전체일 때는 같은 이름의 모집구분(예: 어학병)이 군마다 따로 있으므로 '육군 어학병'처럼 군을 붙여 센다.
  const groupName = p => all ? `${p.군} ${p.모집구분}` : p.모집구분;
  for (const r of joined) groups.set(groupName(r.position), (groups.get(groupName(r.position)) ?? 0) + 1);
  const sortedGroups = [...groups].sort((a, b) => b[1] - a[1]).slice(0, all ? 6 : undefined);
  const picks = joined.filter(r => r.links.some(l => l.relation === '직접')).slice(0, TOP);

  const fProfile = add('내 프로필', profileLabel(profile), { source: URLS.d2, fetchedAt: manifest.meta.fetchedAt });
  const fTotal = add(`${where} 연결 군사특기 수`, `${main.length}개`, manifest.meta);
  const fDirect = add(`${where} 직접 관련 군사특기 수`, `${direct.length}개`, manifest.meta);
  const groupIds = sortedGroups.map(([name, n]) => add(`모집구분 · ${name}`, `${n}개`, d1.meta));
  const otherIds = BRANCHES.filter(b => b !== profile.branch).map(b => add(`${b} 연결 군사특기 수`, `${counts[b].length}개`, manifest.meta));
  const pickIds = picks.map(({ position: p }) => {
    const r = latestReceipt(p.specialty);
    const parts = [p.모집구분, r ? `최근 접수 ${formatKoreanDate(r.접수시작, true)} ~ ${formatKoreanDate(r.접수종료, true)}` : '', interview(p.specialty) ? `면접 ${interview(p.specialty)}` : ''].filter(Boolean);
    return [p, add(`추천 후보 · ${p.특기명}`, (all ? [p.군, ...parts] : parts).join(' · '), d1.meta)];
  });

  if (!profile.selected.length) return null;
  const others = BRANCHES.filter(b => b !== profile.branch).map(b => `${b} ${counts[b].length}개`).join(', ');
  const insight = [
    all ? `<p>프로필에 담은 ${profile.selected.length}개와 연결된 군사특기는 <strong>육·해·공·해병 모두 합쳐 ${main.length}개</strong>예요. 그중 ${direct.length}개는 직접 관련으로 표시돼 있어요.</p>`
      : `<p>프로필에 담은 ${profile.selected.length}개와 연결된 <strong>${escape(profile.branch)} 군사특기는 ${main.length}개</strong>예요. 그중 ${direct.length}개는 직접 관련으로 표시돼 있어요.</p>`,
    sortedGroups.length ? `<p>모집 조건 정보가 있는 후보를 모집구분으로 나누면 <strong>${escape(sortedGroups[0][0])}</strong>이 ${sortedGroups[0][1]}개로 가장 많아요.</p>` : '',
    picks.length ? `<p>먼저 살펴볼 만한 직접 관련 후보예요.</p><ul class="advice-picks">${picks.map(({ position: p }) => `<li><a href="#/position/${encodeURIComponent(p.id)}">${escape(p.특기명)}</a> <small>${escape(all ? `${p.군} · ${p.모집구분}` : p.모집구분)}</small></li>`).join('')}</ul>` : '',
    all ? `<p>군별로 나누면 ${escape(others)}예요.</p>` : `<p>다른 군도 비교해 보세요: ${escape(others)}.</p>`,
    '<p>마음에 드는 후보는 비교함에 담아 조건과 일정을 나란히 보고, 실제 접수 일정은 병무청 모집계획에서 확인하세요.</p>',
  ].join('');
  const body = `<ul class="advice-facts">${facts.map(f => `<li><strong>${escape(f.label)}</strong> · ${escape(f.value)}</li>`).join('')}</ul>`;
  const footer = `<footer class="advice-sources">${source(manifest.meta, all ? '육·해·공·해병 4개 군 · 프로필 연결 집계' : `${profile.branch} 외 3개 군 · 프로필 연결 집계`)}${source(d1.meta, '모집구분·접수 일정 · 자료 내 최신 회차')}</footer>`;
  return {
    body, footer, insight, facts, canGenerate: true, note: '',
    // 전체일 때는 군별 연결 수 막대(4개)가 더 한눈에 들어온다.
    chart: all ? { type: 'bar', title: '전체 군 · 군별 연결 군사특기 수', factIds: otherIds }
      : groupIds.length ? { type: 'bar', title: `${profile.branch} · 모집구분별 후보 수 (조건 정보 있음)`, factIds: groupIds } : null,
    allowedLinks: [URLS.d1, URLS.d2, URLS.plan],
    extra: official(URLS.plan, '병무청 이달의 모집계획'),
    ids: { fProfile, fTotal, fDirect, otherIds, pickIds },
  };
}
