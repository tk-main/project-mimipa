import { FALLBACK, latestSchedules } from './logic.js';

export const escape = value => String(value ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
export const URLS = {
  d1: 'https://www.data.go.kr/data/3066488/openapi.do', d2: 'https://www.data.go.kr/data/3066750/openapi.do',
  plan: 'https://www.mma.go.kr/contents.do?mc=mma0000743',
  search: 'https://mwpt.mma.go.kr/caisBMHS/index_mwps.jsp?menuNo=22040',
  requirements: 'https://mwpt.mma.go.kr/caisBMHS/index_mwps.jsp?menuNo=22221',
  mma: 'https://www.mma.go.kr',
};
const datasetName = meta => meta?.source === URLS.d1 ? '병무청 군사특기 정보'
  : meta?.source === URLS.d2 ? '병무청 지원가능 분야 정보' : FALLBACK.unknown;

// Accept only explicit calendar dates or ISO instants with a zone. Never guess a zone
// for partial/unknown values, and reject dates that Date would silently roll forward.
export function formatKoreanDate(value, includeTime = false) {
  if (typeof value !== 'string') return FALLBACK.unknown;
  const parts = /^(\d{4})-(\d{2})-(\d{2})(?:T(\d{2}):(\d{2}):(\d{2})(?:\.\d+)?(Z|[+-]\d{2}:\d{2}))?$/.exec(value);
  if (!parts || (includeTime && !parts[4])) return FALLBACK.unknown;
  const [, year, month, day, hour, minute, second, zone] = parts;
  const calendar = new Date(`${year}-${month}-${day}T00:00:00Z`);
  if (!Number.isFinite(calendar.getTime()) || calendar.toISOString().slice(0, 10) !== `${year}-${month}-${day}` ||
      Number(hour) > 23 || Number(minute) > 59 || Number(second) > 59 ||
      (zone && zone !== 'Z' && (Number(zone.slice(1, 3)) > 23 || Number(zone.slice(4)) > 59))) return FALLBACK.unknown;
  const date = new Date(parts[4] ? value : `${value}T00:00:00+09:00`);
  if (!Number.isFinite(date.getTime())) return FALLBACK.unknown;
  const formatted = Object.fromEntries(new Intl.DateTimeFormat('ko-KR', {
    timeZone: 'Asia/Seoul', year: 'numeric', month: 'numeric', day: 'numeric',
    ...(includeTime ? { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' } : {}),
  }).formatToParts(date).map(part => [part.type, part.value]));
  return `${formatted.year}년 ${formatted.month}월 ${formatted.day}일${includeTime ? ` ${formatted.hour}:${formatted.minute}` : ''}`;
}
// 병무청 자료의 월 값(예: 202702)을 "2027년 2월"로 풀어 쓴다. 형식이 맞지 않으면 원문을 그대로 둔다.
export function formatYearMonth(value) {
  const parts = typeof value === 'string' && /^(\d{4})(\d{2})$/.exec(value);
  if (!parts || Number(parts[2]) < 1 || Number(parts[2]) > 12) return null;
  return `${parts[1]}년 ${Number(parts[2])}월`;
}
export function monthMarkup(value) {
  const formatted = formatYearMonth(value);
  return formatted ? `<time datetime="${value.slice(0, 4)}-${value.slice(4)}" title="자료 원문 ${escape(value)}">${formatted}</time>` : raw(value);
}
export function dateMarkup(value, includeTime = false) {
  const formatted = formatKoreanDate(value, includeTime);
  return formatted === FALLBACK.unknown ? formatted : `<time datetime="${escape(value)}">${formatted}</time>`;
}
// 새 창으로 여는 링크 표시: 글자 '(새 창)' 대신 흔히 쓰는 '상자 밖 화살표' 아이콘. 화면 읽기 프로그램에는 글자로 알려 준다.
export const EXTERNAL_ICON = '<svg class="ext-icon" aria-hidden="true" focusable="false" viewBox="0 0 16 16"><path d="M9.5 2.5h4v4M13.5 2.5 7.5 8.5M11.5 9.5v3a1 1 0 0 1-1 1h-7a1 1 0 0 1-1-1v-7a1 1 0 0 1 1-1h3" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/></svg><span class="sr-only">(새 창에서 열림)</span>';
export function link(url, label) {
  let safe = URLS.mma;
  try { const parsed = new URL(url); if (parsed.protocol === 'https:') safe = parsed.href; } catch { /* safe default */ }
  return `<a href="${escape(safe)}" target="_blank" rel="noopener noreferrer">${escape(label)}${EXTERNAL_ICON}</a>`;
}
export const official = (url = URLS.mma, label = '병무청 공식 안내') => `<p class="meta official-link">${link(url, label)}</p>`;
export function source(meta, scope = '확인 불가') {
  return `<small class="provenance">출처: ${link(meta?.source, datasetName(meta))} · 자료 확인일: ${dateMarkup(meta?.fetchedAt)} · 적용 범위: ${escape(scope)}</small>`;
}
export function sourcesBox(d1, d2) {
  return `<aside id="data-sources" class="source-box" tabindex="-1" aria-labelledby="sources-title">
    <h2 id="sources-title">자료 출처 <span class="optional">한국시간 기준</span></h2>
    <ul>${[d1, d2].map(meta => `<li>${link(meta?.source, datasetName(meta))}<span>자료 확인일: ${dateMarkup(meta?.fetchedAt)}</span></li>`).join('')}</ul>
    <p>전공·자격 연결과 모집 조건은 같은 회차에 적용되는지 확인되지 않았습니다. 일정은 자료 내 최신 회차이며, 현재 접수 중이라는 뜻은 아닙니다. 지원 자격·합격 가능성은 판정하지 않습니다. ${link(URLS.plan, '현재 모집계획 확인')}</p>
  </aside>`;
}
export const sourceFootnote = () => '<a class="source-footnote" href="#data-sources" data-source-link>출처</a>';
export function scope(position) {
  const rounds = [...new Set((position.specialty?.모집일정 ?? []).map(s => `${s.년도 || FALLBACK.unknown}년 ${s.회차 || FALLBACK.unknown}회차`))];
  return `${position.군} · ${position.모집구분 || (position.specialty ? '모집구분 확인 필요' : FALLBACK.unjoined)} · ${rounds.join(', ') || '회차 확인 불가'}`;
}
export function raw(value, field = '') {
  if (typeof value !== 'string' || !value.trim()) return FALLBACK.unknown;
  if (field.endsWith('여부') && ['Y', 'N'].includes(value)) {
    return `${value === 'Y' ? '예' : '아니요'} <small class="meta">원문 ${escape(value)}</small>`;
  }
  return `<span class="raw">${escape(value)}</span>${field.includes('코드') ? ' <small>코드 의미 확인 필요</small>' : ''}`;
}
export const fact = (html, meta, context) => `${html}${source(meta, context)}`;
export function identity(position, meta) {
  return fact(`${escape(position.군)} · 특기코드 ${escape(position.특기코드)}`, meta, `${position.군} · 지원가능 분야 연결 목록, 적용 회차 미제공`);
}
export function recruitment(position, d1, d2) {
  return position.specialty ? fact(raw(position.모집구분), d1, scope(position)) : unjoined(position, d1, d2);
}
export function unjoined(position, d1, d2) {
  return `${FALLBACK.unjoined}<p class="hint">${FALLBACK.unjoinedNote}</p>${source(d1, `${position.군} · 대응하는 모집구분·회차 확인 불가`)}${source(d2, `${position.군} · 적용 회차 미제공`)}${official()}`;
}
export function schedule(position, meta, kind = '접수', latest = true, withSource = true) {
  const schedules = latest ? latestSchedules(position.specialty) : position.specialty?.모집일정 ?? [];
  const fields = kind === '접수' ? ['접수시작', '접수종료'] : ['입영시작월', '입영종료월'];
  const labels = kind === '접수' ? ['시작', '마감'] : ['시작', '종료'];
  const present = value => kind === '접수' ? dateMarkup(value, true) : monthMarkup(value);
  const values = schedules.map(s => `<div class="schedule-entry"><p class="meta">${escape(s.년도 || FALLBACK.unknown)}년 ${escape(s.회차 || FALLBACK.unknown)}회차</p>
    ${fields.map((f, i) => `<div class="schedule-date"><span>${labels[i]}</span><div>${withSource ? fact(present(s[f]), meta, `${position.군} · ${position.모집구분 || FALLBACK.unknown} · ${s.년도 || FALLBACK.unknown}년 ${s.회차 || FALLBACK.unknown}회차`) : present(s[f])}</div></div>`).join('')}
    ${fields.some(f => kind === '접수' ? formatKoreanDate(s[f], true) === FALLBACK.unknown : !s[f]?.trim()) ? `<p class="hint">${FALLBACK.schedule}</p>` : ''}</div>`);
  if (!values.length) return withSource ? fact(`<p class="hint">${FALLBACK.schedule}</p>`, meta, scope(position)) : `<p class="hint">${FALLBACK.schedule}</p>`;
  return values.join('');
}
export const CONDITION_BOUNDS = ['최저', '최고'];
export const hasConditionValue = values => CONDITION_BOUNDS.some(key => values?.[key]?.trim());
// 자료에 칸은 있지만 값이 빈 경우. '조건 없음'으로 해석하지 않고 '자료에 값 없음'이라고만 말한다.
const blankMarkup = () => `<span class="meta blank-value">${FALLBACK.blank}</span>`;
const boundMarkup = (value, name) => typeof value === 'string' && !value.trim() ? blankMarkup() : raw(value, name);
export const conditionFallback = name => name === '면접실시여부' ? FALLBACK.interview
  : name === '연간모집여부' ? FALLBACK.annual : FALLBACK.condition;

function flagMarkup(values, field) {
  const codes = [...new Set(CONDITION_BOUNDS.map(key => values?.[key]).filter(value => value?.trim()))];
  if (!codes.length) return values && typeof values === 'object' ? blankMarkup() : FALLBACK.unknown;
  if (codes.length === 1 && ['Y', 'N'].includes(codes[0])) return raw(codes[0], field);
  const label = codes.length > 1 ? '자료 값 불일치' : FALLBACK.unknown;
  return `${label} <small class="meta">원문 ${codes.map(escape).join(' / ')}</small>`;
}

export function condition(position, name, meta, withSource = true) {
  const values = position.specialty?.조건?.[name];
  const isFlag = name.endsWith('여부');
  let html = conditionFallback(name);
  if (hasConditionValue(values)) {
    if (isFlag) {
      html = flagMarkup(values, name);
      if (html.startsWith('자료 값 불일치')) html += `<p class="hint">${FALLBACK.conflict}</p>`;
      else if (html.startsWith(FALLBACK.unknown)) html += `<p class="hint">${conditionFallback(name)}</p>`;
    } else {
      html = CONDITION_BOUNDS.map(key => `${key}: ${boundMarkup(values[key], name)}`).join('<br>');
    }
  } else if (position.specialty && values && typeof values === 'object' && !isFlag) {
    html = `${blankMarkup()}<p class="hint">${FALLBACK.blankNote}</p>`;
  }
  return withSource ? fact(html, meta, scope(position)) : html;
}
export function conditionBadges(position) {
  if (!position.specialty) return '';
  const badges = [['면접실시여부', '면접'], ['연간모집여부', '연간모집']].map(([name, label]) => {
    const values = position.specialty.조건?.[name];
    return `<span class="badge neutral">${label} · ${flagMarkup(values, name)}</span>`;
  });
  return `<div class="condition-badges">${badges.join('')}</div>`;
}
export function evidenceSummary(rows, noSelection = false) {
  if (!rows?.length) return `<p class="hint">${noSelection ? '전공·자격을 선택하지 않아 해당 군의 군사특기 목록을 표시합니다.' : FALLBACK.links}</p>`;
  const unique = [...new Map(rows.map(row => [JSON.stringify([row.name, row.type, row.relation]), row])).values()];
  const rank = relation => relation === '직접' ? 2 : relation === '간접' ? 1 : 0;
  unique.sort((a, b) => rank(b.relation) - rank(a.relation));
  return `<ul class="match-summary">${unique.map(row => `<li>${escape(row.name)} · ${['직접', '간접'].includes(row.relation) ? `${row.relation} 관련` : raw(row.relation, '코드')}</li>`).join('')}</ul>`;
}
export function evidence(rows, meta, branch) {
  if (!rows?.length) return fact(FALLBACK.links, meta, `${branch} · 현재 선택 이름의 연결 근거 없음`) + official(URLS.requirements, '병무청 지원요건 검색');
  const grouped = new Map();
  for (const row of rows) {
    const key = JSON.stringify([row.name, row.type, row.relation, row.grade]);
    if (!grouped.has(key)) grouped.set(key, []);
    grouped.get(key).push(row);
  }
  return `<ul class="evidence">${[...grouped.values()].map(group => {
    const r = group[0];
    const relation = r.relation === '직접' || r.relation === '간접' ? `${r.relation} 관련` : raw(r.relation, '코드');
    return `<li>${escape(r.name)} (${escape(r.type)}) · ${relation} · 등급: ${raw(r.grade)}
      <details><summary>원문 지침 ${group.length}개</summary>${group.map(row => `<p>지침ID: ${raw(row.guidelineId, '코드')} · 지침명: ${row.guidelines.map(v => raw(v)).join(', ') || FALLBACK.unknown}</p>`).join('')}</details>
      ${source(meta, `${branch} · 지원가능 분야 연결, 적용 회차 미제공`)}</li>`;
  }).join('')}</ul>`;
}
export function rawConditions(position, meta, entries = Object.entries(position.specialty?.조건 ?? {}), withSource = true) {
  if (!entries.length) return withSource ? fact(FALLBACK.condition, meta, scope(position)) + official() : FALLBACK.condition;
  const fieldSource = withSource
    ? `<details class="field-source"><summary>출처·확인일</summary>${source(meta, scope(position))}</details>` : '';
  return `<p class="hint">항목명과 기준값은 자료 원문입니다. 여부 항목은 예·아니요와 원문을 함께 표시합니다. 코드 의미와 단위는 확인이 필요합니다. 값이 빈 칸은 ‘${FALLBACK.blank}’으로 표시하며, 기준이 없다는 뜻인지는 자료에 나와 있지 않습니다.</p>
    <dl class="raw-conditions">${entries.map(([name, values]) => `<div class="raw-condition"><dt>${escape(name)}</dt><dd>${name.endsWith('여부')
      ? `<div>${flagMarkup(values, name)}${fieldSource}</div>`
      : CONDITION_BOUNDS.map(key => `<div><span class="meta">${key}</span> ${boundMarkup(values?.[key], name)}${fieldSource}</div>`).join('')}</dd></div>`).join('')}</dl>`;
}

export function compareTable(selected, { meta, links, actions = () => '', title, cell = (position, label, html) => html }) {
  const fields = [
    ['모집구분', p => p.specialty ? raw(p.모집구분) : `${FALLBACK.unjoined}${official(URLS.requirements, '병무청 지원요건 검색')}`],
    ['접수기간 · 자료 내 최신', p => schedule(p, meta, '접수', true, false)],
    ['입영시기', p => schedule(p, meta, '입영', true, false)],
    ...['면접실시여부', '연간모집여부', '신체등급코드', '신장', '체중'].map(name => [name, p => condition(p, name, meta, false)]),
    ['전공·자격 연결', links],
  ];
  return `<p class="scroll-hint">← 표를 좌우로 넘겨 비교하세요. 키보드에서는 표에 초점을 맞추고 방향키를 사용하세요.</p>
    <div class="table-scroll compare-table" role="region" aria-label="군사특기 비교표 · 방향키로 좌우 스크롤" tabindex="0"><table><caption class="sr-only">공식 자료의 항목별 비교</caption><thead><tr><th scope="col">항목</th>${selected.map(p => `<th scope="col"><span class="meta">${escape(p.군)}</span>${title(p)}<p class="meta">특기코드 ${escape(p.특기코드)}</p>${actions(p)}</th>`).join('')}</tr></thead><tbody>${fields.map(([label, value]) => `<tr><th scope="row">${label}</th>${selected.map(p => `<td data-label="${escape(`${p.군} ${p.특기명}`)}">${cell(p, label, value(p))}</td>`).join('')}</tr>`).join('')}</tbody></table></div>`;
}

// 군사특기가 하는 일: 미미파는 업무 설명을 지어내거나 옮겨 적지 않고 병무청 공식 설명으로 연결한다(README의 서비스 원칙).
// 육군은 '군사특기임무 및 설명' 목록으로 바로, 나머지 군은 군별 모집안내(같은 이름의 탭이 있음)로 보낸다.
export const DUTY_LINKS = {
  육군: ['https://mma.go.kr/conscription/recruit_service/procedure/army/S_board_text.do?gun_gbcd=1&mojip_gbcd=1', '병무청 육군 군사특기임무 및 설명'],
  해군: ['https://mma.go.kr/contents.do?mc=mma0000537', '병무청 해군 모집안내'],
  해병: ['https://mma.go.kr/contents.do?mc=mma0000458', '병무청 해병대 모집안내'],
  공군: ['https://mma.go.kr/contents.do?mc=mma0000465', '병무청 공군 모집안내'],
};
// 육군은 모집구분마다 병무청 설명 목록이 따로 있다(dutyList.do의 mojip_gbcd, 2026-12-20 확인). 특기코드가 목록의 특기번호와 같아서
// 정확한 목록으로 보내고, 주소 끝 텍스트 조각(#:~:text=특기번호)으로 크롬·엣지에서는 그 줄로 바로 내려가 노랗게 표시된다.
// 동반입대병·연고지복무병·직계가족병은 병무청 설명 목록이 없어 위의 기본 링크를 쓴다. mc는 병무청 메뉴 자리(없으면 목록이 안 그려진 적 있음).
const ARMY_DUTY_LISTS = { 기술행정병: '1', 카투사: '3', 어학병: '4', 전문특기병: '5', 임기제부사관: '9', 취업맞춤특기병: 'C' };
export function dutyLink(position) {
  const list = position.군 === '육군' && ARMY_DUTY_LISTS[position.모집구분];
  const code = String(position.특기코드 ?? '').trim();
  if (!list || !code) return null;
  return {
    url: `https://mma.go.kr/conscription/recruit_service/procedure/army/S_board_text.do?mc=mma0000388&gun_gbcd=1&mojip_gbcd=${list}#:~:text=${encodeURIComponent(code)}`,
    label: `병무청 육군 ${position.모집구분} 군사특기 설명`,
    code,
  };
}
export function aboutDuty(position) {
  const exact = dutyLink(position);
  const [url, label] = exact ? [exact.url, exact.label] : DUTY_LINKS[position.군] ?? [URLS.mma, '병무청 누리집'];
  const where = exact ? `목록의 특기번호 <strong>${escape(exact.code)}</strong> 줄에서 특기명을 누르면`
    : position.군 === '육군' ? '목록에서 특기명을 누르면' : '‘군사특기임무 및 설명’ 탭에서 특기명을 누르면';
  return `<section class="panel detail-about" aria-labelledby="about-title"><h2 id="about-title">이 군사특기는 어떤 일을 하나요?</h2>
    <p>병무청 군사특기 설명에 <strong>${escape(position.특기명)}</strong>의 직무개요와 임무, 신체요건이 나와 있어요. ${where} 볼 수 있어요.</p>
    <a class="button primary" href="${escape(url)}" target="_blank" rel="noopener noreferrer">${escape(label)}에서 하는 일 보기${EXTERNAL_ICON}</a>
    <p class="hint">미미파는 업무 설명을 따로 만들지 않고 병무청 원문으로 연결해 드려요.${exact ? ' 크롬·엣지에서는 그 줄이 노랗게 표시돼요.' : ''}</p></section>`;
}

// 상세 화면 맨 위 '한눈에 보기'. 값은 아래 자세히 영역과 같은 원문이고, 항목별 출처는 아래에 그대로 둔다.
export function glance(position) {
  const latest = latestSchedules(position.specialty)[0];
  const period = latest ? `${dateMarkup(latest.접수시작)} ~ ${dateMarkup(latest.접수종료)}` : FALLBACK.unknown;
  const entry = latest ? [latest.입영시작월, latest.입영종료월].filter((v, i, a) => v?.trim() && a.indexOf(v) === i).map(monthMarkup).join(' ~ ') || FALLBACK.unknown : FALLBACK.unknown;
  const interview = position.specialty ? flagMarkup(position.specialty.조건?.면접실시여부, '면접실시여부') : FALLBACK.unknown;
  const tiles = [
    ['모집구분', position.specialty ? escape(position.모집구분 || FALLBACK.unknown) : FALLBACK.unjoined],
    [latest ? `접수기간 · ${escape(latest.년도)}년 ${escape(latest.회차)}회차` : '접수기간', period],
    ['입영 시기', entry],
    ['면접', interview],
  ];
  return `<section class="detail-glance" aria-label="한눈에 보기">${tiles.map(([label, value]) => `<div><span>${label}</span><strong>${value}</strong></div>`).join('')}
    <p class="meta">자료 내 최신 회차 기준이에요. 지금 접수 중이라는 뜻은 아니며, 항목별 출처는 아래에서 볼 수 있어요.</p></section>`;
}
