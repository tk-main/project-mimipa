// 군사특기 상세의 '선발 배점 · 지난 합격선' 칸. 숫자는 병무청 자료 원문이고, 합격 여부·가능성은 말하지 않는다.
import { escape, link, raw, dateMarkup } from './view.js';
import { SCORING_PAGES, CUTLINE_NOTE, findScoring, findCutlines, groupScoring, qualificationScore, recentCutlineRounds, majorRows, majorKey, majorScore } from './scoring.js';

// 군별 '안내 및 지원절차' 첫 화면(평가요소·배점은 군·모집구분마다 탭 위치가 다르다).
export const BRANCH_GUIDE = {
  육군: [SCORING_PAGES.army, '병무청 육군 기술행정병 평가요소 및 배점기준'],
  해군: ['https://www.mma.go.kr/contents.do?mc=mma0000537', '병무청 해군 모집안내'],
  해병: ['https://www.mma.go.kr/contents.do?mc=mma0000458', '병무청 해병대 모집안내'],
  공군: ['https://www.mma.go.kr/contents.do?mc=mma0000465', '병무청 공군 모집안내'],
};
const roundLabel = (년도, 회차) => /^\d{4}$/.test(년도 ?? '') && /^\d+$/.test(회차 ?? '') ? `${escape(년도)}년 ${escape(회차)}회차` : `${raw(년도)} · ${raw(회차)}`;
const scoreCell = value => String(value ?? '').trim() ? `${escape(value)}점` : '<span class="meta">-</span>';
export const MAJOR_KEY = 'mimipa.scoring.major.v1';

function groupTable(g) {
  // 자격면허: 상세=등급, 직접·간접 점수. 전공: 상세=학제, 등급=학년·상태, 점수는 직접 칸만. 값이 없는 열은 숨긴다.
  const sub = g.rows.some(r => r.등급), noIndirect = g.rows.every(r => !r.간접), same = noIndirect || g.rows.every(r => r.직접 === r.간접);
  const [head1, head2] = g.구분 === '전공' ? ['학교', '학년·상태'] : g.구분 === '자격면허' ? ['자격·면허 등급', '세부'] : ['항목', '세부'];
  return `<h4>${escape(g.구분 || '구분 없음')}</h4><div class="table-scroll" role="region" aria-label="${escape(g.구분)} 배점" tabindex="0"><table class="scoring-table">
    <thead><tr><th scope="col">${head1}</th>${sub ? `<th scope="col">${head2}</th>` : ''}${same ? '<th scope="col">점수</th>' : '<th scope="col">직접 관련</th><th scope="col">간접 관련</th>'}</tr></thead>
    <tbody>${g.rows.map(r => `<tr><th scope="row">${raw(r.상세)}</th>${sub ? `<td>${raw(r.등급)}</td>` : ''}<td>${scoreCell(r.직접)}</td>${same ? '' : `<td>${scoreCell(r.간접)}</td>`}</tr>`).join('')}</tbody></table></div>`;
}

function scoringTables(rule) {
  const groups = groupScoring(rule);
  const shown = groups.filter(g => g.main && !g.retired), folded = groups.filter(g => !g.main && !g.retired), retired = groups.filter(g => g.retired);
  // 전공 표는 줄이 많아(학교×학년) 접어 두고, 위의 '내 학교·학년' 고르기로 내 칸을 찾게 한다.
  const tableOf = g => g.구분 === '전공' && g.rows.length > 8
    ? `<details class="scoring-full"><summary>전공 점수표 전체 보기 <span class="meta">${g.rows.length}줄</span></summary>${groupTable(g)}</details>` : groupTable(g);
  return `${shown.map(tableOf).join('')}
    ${folded.map(g => `<details class="scoring-retired"><summary>${escape(g.구분)} 표 보기</summary><p class="hint">일반 지원자가 아니라 이 이름의 전형에 쓰이는 표예요. 자세한 적용 대상은 병무청 공고에서 확인해 주세요.</p>${groupTable(g)}</details>`).join('')}
    ${retired.length ? `<details class="scoring-retired"><summary>지금은 쓰지 않는 항목 ${retired.length}개</summary>${retired.map(g => `<p class="hint">${escape(g.retired)}</p>${groupTable(g)}`).join('')}</details>` : ''}`;
}

function majorPicker(rule, chosen) {
  const rows = majorRows(rule);
  if (!rows.length) return '';
  const byLevel = new Map();
  for (const r of rows) { if (!byLevel.has(r.상세)) byLevel.set(r.상세, []); byLevel.get(r.상세).push(r); }
  return `<label class="scoring-major">내 학교·학년 <select data-scoring-major><option value="">고르기</option>${[...byLevel].map(([level, list]) =>
    `<optgroup label="${escape(level)}">${list.map(r => `<option value="${escape(majorKey(r))}"${majorKey(r) === chosen ? ' selected' : ''}>${escape(level)} · ${escape(r.등급 || '구분 없음')}</option>`).join('')}</optgroup>`).join('')}</select></label>`;
}

// 내 프로필 자격·전공 연결로 공식 배점표의 칸을 읽는다. 가산점은 넣지 않고, 합격선과 견주지 않는다.
function myCells(rule, links, hasProfile, chosen) {
  if (!hasProfile) return `<div class="scoring-mine"><p><strong>내 칸 찾기</strong> 내 프로필에 전공·자격증·면허를 담으면, 이 표에서 내 칸을 찾아 드려요. <a href="#/profile">프로필 담기</a></p></div>`;
  if (links === null) return '<p class="hint" role="status">내 프로필 연결을 불러오는 중이에요.</p>';
  const lines = [];
  const qual = qualificationScore(rule, links);
  const hasQualTable = groupScoring(rule).some(g => g.구분 === '자격면허' && !g.retired);
  if (qual) lines.push(`<li>자격·면허: ${escape(qual.name)} · ${escape(qual.relation)} 관련 · ${escape(qual.grade)} → <strong>${escape(String(qual.score))}점</strong></li>`);
  else if (hasQualTable) lines.push('<li>자격·면허: 담은 자격 중 이 표에서 연결·등급이 맞는 칸을 찾지 못했어요.</li>');
  const major = majorRows(rule).length ? majorScore(rule, chosen, links) : null;
  if (major?.score != null) lines.push(`<li>전공: ${escape(major.name)} · ${escape(major.relation)} 관련 · ${escape(major.row.상세)} ${escape(major.row.등급)} → <strong>${escape(String(major.score))}점</strong></li>`);
  else if (major?.reason === 'no-major') lines.push('<li>전공: 담은 전공이 이 군사특기와 연결돼 있지 않아요. 이때는 이 표가 아니라 비전공 점수가 쓰여요(병무청 안내 확인).</li>');
  else if (major) lines.push('<li>전공: 아래에서 학교·학년을 고르면 칸을 찾아 드려요.</li>');
  const sum = qual && major?.score != null ? qual.score + major.score : null;
  return `<div class="scoring-mine"><p><strong>내 프로필로 찾은 칸</strong></p><ul>${lines.join('')}</ul>
    ${sum != null ? `<p>두 칸을 더하면 <strong>${sum}점</strong>이에요(가산점 제외).</p>` : ''}${majorPicker(rule, chosen)}
    <p class="hint">공식 배점표에서 내 자격·전공의 연결(직접/간접)과 등급·학년에 맞는 칸을 읽은 값이에요. 자격은 여러 개여도 가장 높은 하나만 셉니다. 전공 표에 간접 관련 칸이 비어 있으면 같은 줄 점수를 읽어요. 가산점은 서류에 따라 달라 넣지 않았어요.</p></div>`;
}

function cutlineBlock(entry, meta) {
  const rounds = recentCutlineRounds(entry, 6);
  const years = meta.years?.length ? `${meta.years[0]}~${meta.years.at(-1)}년` : '';
  return `<h3>지난 1차 합격선 <span class="optional">육군 기술행정병${years ? ` · ${escape(years)}` : ''}</span></h3>
    <p class="scoring-caution">${escape(CUTLINE_NOTE)}</p>
    <div class="table-scroll" role="region" aria-label="회차별 지난 1차 합격선" tabindex="0"><table class="cutline-table">
    <thead><tr><th scope="col">년도·회차</th><th scope="col">입영부대별 합격선</th></tr></thead>
    <tbody>${rounds.map(r => `<tr><th scope="row">${roundLabel(r.년도, r.회차)}</th><td>${r.rows.map(x => `${escape(x.입영부대)} <strong>${escape(x.점수)}점</strong>`).join(' · ')}</td></tr>`).join('')}</tbody></table></div>
    <p class="hint">합격선은 회차마다 지원자에 따라 달라지고, 미미파는 합격 여부나 가능성을 알려 드리지 않아요.</p>
    <p class="meta">출처 ${link(meta.source, '병무청 육군 기술행정병 1차합격 커트라인')} · 파일 수정일 ${dateMarkup(meta.fileUpdatedAt)} · 받은 날 ${dateMarkup(meta.fetchedAt?.slice(0, 10))} · 최근 ${rounds.length}개 회차 · ${link(SCORING_PAGES.cutlines, '병무청 지난회차 합격점수')}</p>`;
}

// data: { scoring(이 군의 사본), cutlines } (없으면 null). links: 이 군사특기와 내 프로필의 공식 연결(불러오는 중이면 null).
// chosen: 고른 학교·학년 줄의 키(majorKey).
export function scoringMarkup(position, data, links, hasProfile, chosen = '') {
  const rule = findScoring(data?.scoring, position);
  const cut = findCutlines(data?.cutlines, position);
  const [guideUrl, guideLabel] = BRANCH_GUIDE[position.군] ?? [SCORING_PAGES.army, '병무청 평가요소 및 배점기준'];
  const parts = [];
  if (rule) {
    parts.push(`<h3>선발 배점 기준 <span class="optional">자료 내 최신 ${roundLabel(rule.년도, rule.회차)}</span></h3>${myCells(rule, links, hasProfile, chosen)}${scoringTables(rule)}
      <p class="meta">출처 ${link(data.scoring.meta.source, '병무청 모집병 선발배점기준')} · 자료 확인일 ${dateMarkup(data.scoring.meta.fetchedAt?.slice(0, 10))} · ${link(guideUrl, guideLabel)}</p>`);
  }
  if (cut) parts.push(cutlineBlock(cut, data.cutlines.meta));
  if (!parts.length) {
    return `<p>이 군사특기의 배점·지난 합격선 자료를 미미파에서 찾지 못했어요. 병무청 안내에서 확인해 주세요.</p><p class="meta">${link(guideUrl, guideLabel)} · ${link(SCORING_PAGES.cutlines, '병무청 지난회차 합격점수')}</p>`;
  }
  if (!rule) parts.unshift(`<p class="hint">이 군사특기의 공식 배점표는 아직 미미파에 없어요. ${link(guideUrl, guideLabel)}에서 확인해 주세요.</p>`);
  return `${parts.join('')}<p class="hint scoring-principle">미미파는 점수로 합격 여부를 판단하지 않아요. 가산점과 최신 규칙은 해당 회차 병무청 공고가 기준이에요.</p>`;
}
