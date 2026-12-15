import { FALLBACK, matchPositions, recruitmentGroups } from './logic.js';
import {
  URLS, escape, link, dateMarkup, formatKoreanDate, formatYearMonth, source, official, scope, schedule, condition, rawConditions,
  hasConditionValue, compareTable,
} from './view.js';

export const pages = {
  plan: [URLS.plan, '병무청 이달의 모집계획'],
  search: [URLS.search, '병무청 지원가능분야 검색'],
  requirements: [URLS.requirements, '병무청 지원요건 검색 · 전체 목록'],
  guide: ['https://www.mma.go.kr/contents.do?mc=mma0000386', '병무청 모집안내·지원절차'],
  duties: ['https://mma.go.kr/conscription/recruit_service/procedure/army/S_board_text.do?gun_gbcd=1&mojip_gbcd=1', '병무청 군사특기임무 및 설명'],
  status: ['https://mwpt.mma.go.kr/caisBMHS/index_mwps.jsp?menuNo=22041', '병무청 군지원 메뉴'],
  statusGuide: ['https://www.mma.go.kr/contents.do?mc=mma0000536', '병무청 실시간 지원현황 조회 경로'],
  scoring: ['https://www.mma.go.kr/contents.do?mc=mma0000387', '병무청 평가요소 및 배점기준'],
  scores: ['https://www.mma.go.kr/board/boardList.do?gesipan_id=91&mc=mma0003717', '병무청 지난회차 합격점수'],
  physical: ['https://www.mma.go.kr/contents.do?mc=mma0001994', '병무청 신체등급 판정기준'],
};

const linkOnly = {
  P08: {
    reason: '지원율은 합격 확률을 뜻하지 않습니다.',
    instruction: '군사특기 상세 화면의 ‘최근 접수현황’에서 모집인원·접수인원·지원율을 병무청 자료 원문 그대로 볼 수 있습니다. 최신 값은 병무청 군지원 메뉴에서 해당 군과 회차를 선택해 확인해 주세요.',
    references: [pages.status, pages.statusGuide], checked: '2026-11-30',
  },
  P09: {
    reason: FALLBACK.work,
    instruction: '군별 모집안내에서 모집분야와 특기명을 골라 직무개요와 임무를 확인해 주세요.',
    references: [pages.duties], checked: '2026-11-30',
  },
  P10: {
    reason: '이 군사특기의 제출서류 목록을 확인하지 못했습니다. 서류가 필요 없다는 뜻은 아닙니다. 해당 회차 공고와 병무청 안내를 확인해 주세요.',
    instruction: '이 앱에는 제출서류 사본이 없습니다. 모집안내에서 군과 모집분야를 선택해 구비서류 항목을 확인해 주세요.',
    references: [pages.guide, pages.plan], checked: '2026-11-30',
  },
  P11: {
    reason: '점수로 합격 여부나 가능성을 안내하지 않습니다. 공식 배점기준과 지난회차 합격점수를 확인해 주세요.',
    instruction: '군사특기 상세 화면의 ‘선발 배점 · 지난 합격선’에서 병무청 배점표와 육군 기술행정병 지난 1차 합격선 원문 숫자를 볼 수 있습니다. 가산점과 최신 규칙은 해당 회차 공고가 기준입니다.',
    references: [pages.scoring, pages.scores], checked: '2026-11-30',
  },
  P12: {
    reason: '개인의 신체등급을 판단할 수 없습니다. 병무청의 공식 판정기준과 검사 절차를 확인해 주세요.',
    instruction: '이 앱에는 병역판정검사 평가기준 사본이 없습니다. 병무청 안내에서 기준과 연결된 규정을 확인할 수 있습니다.',
    references: [pages.physical], checked: '2026-11-30',
  },
};
export const isLinkAnswer = pattern => Object.hasOwn(linkOnly, pattern);

const fallbackByPattern = {
  P01: [FALLBACK.empty, [pages.search]],
  P02: [FALLBACK.links, [pages.requirements]],
  P03: [FALLBACK.condition, [pages.duties]],
  P04: [FALLBACK.compare, [pages.requirements, pages.plan]],
  P05: [FALLBACK.interview, [pages.guide, pages.plan]],
  P06: [FALLBACK.annual, [pages.plan]],
  P07: [FALLBACK.schedule, [pages.plan]],
};
const paragraph = text => `<p>${escape(text)}</p>`;
const officialLinks = refs => refs.map(page => official(...page)).join('');
const d2Scope = branch => `${branch || '군 확인 불가'} · 적용 회차 미제공`;
const title = (p, includeRecruitment = true) =>
  [p.군, p.특기명, includeRecruitment ? p.모집구분 : ''].filter(Boolean).join(' · ');
const endSources = (...lines) => `<footer class="advice-sources">${lines.join('')}</footer>`;
const withDate = (meta, url) => ({ source: url, fetchedAt: meta?.fetchedAt });

function fallbackResult(pattern, { branch, targets = [] }, { d1, manifest }) {
  const [message, refs] = fallbackByPattern[pattern];
  const branchOrTarget = branch || targets[0]?.군;
  const d1Source = source(withDate(d1.meta, URLS.d1), targets[0] ? scope(targets[0]) : '확인 불가');
  const d2Source = source(withDate(manifest.meta, URLS.d2), d2Scope(branchOrTarget));
  // 특기는 골랐지만 최근 모집 조건 자료에 없는 경우, 왜 답을 못 하는지 먼저 알려 준다.
  const missing = targets[0] && !targets[0].specialty ? paragraph(`${targets[0].특기명}: ${FALLBACK.unjoined}예요. ${FALLBACK.unjoinedNote}`) : '';
  return { body: missing + paragraph(message) + officialLinks(refs), facts: [], allowedLinks: [], footer: endSources(
    ...(['P01', 'P02'].includes(pattern) ? [d2Source] : pattern === 'P04' ? [d1Source, d2Source] : [d1Source])
  ) };
}

export function adviceFallback(pattern, slots, context) {
  if (pattern === 'P13') {
    return paragraph('프로필에 담은 전공·자격·면허와 연결된 군사특기를 집계하지 못했습니다.') +
      officialLinks([pages.search]) + endSources(
        source(context.manifest.meta, '4개 군 · 프로필 연결 집계'),
        source(context.d1.meta, '모집구분·접수 일정 · 자료 내 최신 회차')
      );
  }
  const { body, footer } = fallbackResult(pattern, slots, context);
  return body + footer;
}

const TOP_NAMES = 3;
function groupedNames(names) {
  const groups = new Map();
  for (const { type, name } of names) {
    if (!name.trim() || !type.trim()) continue;
    if (!groups.has(type)) groups.set(type, new Set());
    groups.get(type).add(name);
  }
  return [...groups].sort(([left], [right]) => left.localeCompare(right, 'ko'));
}
function listSummary(groups) {
  return `<ul class="advice-facts">${groups.map(([type, names]) => {
    const top = [...names].sort((a, b) => a.localeCompare(b, 'ko')).slice(0, TOP_NAMES);
    return `<li><strong>${escape(type)} ${names.size}개</strong> · ${top.map(escape).join(', ')}</li>`;
  }).join('')}</ul>`;
}

const PHYSICAL_FIELDS = /^(신장|체중|신체등급코드|색각장애코드허용값|(?:나안|교정)시력_(?:좌|우)|(?:디스크관절이상|문신|수전증|수지강직|수지결손|심장질환|안경착용|언어장애|운동장애|인성검사이상|청력장애|치질|탈장|폐쇄공포증|흉터)여부)$/;
function newestRound(specialty) {
  const valid = (specialty?.모집일정 ?? []).filter(s => /^\d{4}$/.test(s.년도) && /^\d+$/.test(s.회차));
  valid.sort((a, b) => Number(b.년도) - Number(a.년도) || Number(b.회차) - Number(a.회차));
  return valid.length ? valid.filter(s => Number(s.년도) === Number(valid[0].년도) && Number(s.회차) === Number(valid[0].회차)) : [];
}

export async function buildAdviceResult(pattern, slots, context) {
  const fallback = () => fallbackResult(pattern, slots, context);
  const { d1, manifest, store, positions } = context;
  const { branch, selection, targets = [] } = slots;
  const p = targets[0];

  const facts = [];
  function add(label, value, ...metas) {
    const id = `f${facts.length + 1}`;
    const dates = metas.map(meta => formatKoreanDate(meta.fetchedAt));
    facts.push({ id, label, value, source: metas.map(meta => meta.source).join(' '),
      checkedAt: [...new Set(dates)].join(' / ') });
    return id;
  }
  function finish(body, footer, refs, chart, canGenerate = true, note = '') {
    return { body, footer, facts, chart, canGenerate, note,
      allowedLinks: [...new Set([...refs.map(([url]) => url), ...facts.flatMap(f => f.source.split(' '))])] };
  }

  if (isLinkAnswer(pattern)) {
    const { reason, instruction, references, checked } = linkOnly[pattern];
    return finish(paragraph(reason) + paragraph(instruction), endSources(
      `<small class="provenance">출처: ${references.map(page => link(...page)).join(' · ')} · 자료 확인일: ${dateMarkup(checked)} (공식 링크) · 내용의 최신성은 해당 안내에서 확인</small>`
    ), references);
  }

  if (pattern === 'P01') {
    if (!branch || !selection) return fallback();
    const rows = await store.lookup(manifest, branch, selection);
    const results = matchPositions(positions, { branch, selected: [selection] }, rows);
    if (!results.length) return fallback();
    const candidates = new Map();
    for (const { position, links } of results) {
      const key = JSON.stringify([position.특기코드, position.특기명]);
      const relations = [...new Set(links.map(row => row.relation).filter(relation => relation?.trim()))];
      candidates.set(key, `<li>${escape(position.특기명)} <small class="meta">특기코드 ${escape(position.특기코드)} · 관련 구분 ${escape(relations.join(', ') || FALLBACK.unknown)}</small></li>`);
    }
    const list = `<ul class="advice-facts">${[...candidates.values()].join('')}</ul>`;
    add('연결된 군사특기', `${branch} · ${selection.name}(${selection.type}) · 고유 군사특기 ${candidates.size}개`, manifest.meta);
    add('연결 군사특기 예시', [...new Set(results.map(({ position }) => position.특기명))].slice(0, 5).join(', '), manifest.meta);
    const factIds = recruitmentGroups(results).map(([label, count]) => add(label, `${count}개`, manifest.meta, d1.meta));
    const chart = { type: 'bar', title: '모집 조건이 연결된 군사특기 수 · 모집구분별', factIds };
    return finish(paragraph(`${selection.name}(${selection.type})와 연결된 ${branch} 군사특기 후보 ${candidates.size}개입니다. 해당 회차의 지원 요건은 공식 공고에서 확인해 주세요.`) +
      (candidates.size > 10 ? `<details><summary>군사특기 후보 ${candidates.size}개 펼치기</summary>${list}</details>` : list) +
      officialLinks([pages.search]), endSources(source(manifest.meta, d2Scope(branch)),
        factIds.length ? source(d1.meta, `${branch} · 모집구분별 연결 집계`) : ''), [pages.search], chart, true, '해당 회차의 지원 요건은 공식 공고에서 확인해 주세요.');
  }

  if (pattern === 'P02') {
    if (!p?.eligibility) return fallback();
    const groups = groupedNames(await store.specialtyNames(manifest, p));
    if (!groups.length) return fallback();
    for (const [type, names] of groups) {
      const examples = [...names].sort((a, b) => a.localeCompare(b, 'ko')).slice(0, TOP_NAMES);
      add(`${title(p, false)} · ${type}`, `${names.size}개 · ${examples.join(', ')}`, manifest.meta);
    }
    return finish(paragraph(`${title(p, false)}에 연결된 공식 이름을 구분별로 집계했습니다. 각 구분에서 이름순으로 최대 ${TOP_NAMES}개를 표시합니다.`) +
      listSummary(groups) + officialLinks([pages.requirements]), endSources(source(manifest.meta, d2Scope(p.군))), [pages.requirements]);
  }

  if (pattern === 'P04') {
    if (targets.length !== 2 || targets[0].id === targets[1].id) return fallback();
    const names = await Promise.allSettled(targets.map(target => target.eligibility ? store.specialtyNames(manifest, target) : []));
    const lists = new Map(targets.map((target, index) => [target.id, groupedNames(names[index].value ?? [])]));
    const rounds = targets.map(target => newestRound(target.specialty)[0]);
    const partial = targets.some(target => !target.specialty || !lists.get(target.id).length) ||
      rounds.some(round => !round) || rounds[0].년도 !== rounds[1].년도 || rounds[0].회차 !== rounds[1].회차 ||
      targets[0].군 !== targets[1].군 || targets[0].모집구분 !== targets[1].모집구분;
    const factIds = [];
    for (const target of targets) {
      if (target.specialty && target.모집구분) factIds.push(add(title(target, false), target.모집구분, d1.meta));
      for (const [type, names] of lists.get(target.id)) add(`${title(target)} · 연결 ${type}`, `${names.size}개`, manifest.meta);
    }
    const chart = { type: 'list', title: '두 군사특기의 모집구분', factIds };
    return finish(paragraph(`${title(targets[0])}와 ${title(targets[1])}를 비교했습니다.`) +
      (partial ? paragraph(FALLBACK.compare) : '') +
      (names.some(result => result.status === 'rejected') ? paragraph('일부 연결 자료를 불러오지 못했습니다. 질문 유형을 다시 선택하면 재시도할 수 있습니다.') : '') +
      compareTable(targets, {
        meta: d1.meta,
        title: target => `<strong class="table-title">${escape(target.특기명)}</strong>`,
        links: target => lists.get(target.id).length ? listSummary(lists.get(target.id)) : paragraph(FALLBACK.links),
        cell: (target, label, html) => html + (label === '전공·자격 연결'
          ? source(manifest.meta, d2Scope(target.군)) : source(d1.meta, scope(target))),
      }) + officialLinks([pages.requirements, pages.plan]),
      endSources(...targets.map(target => source(d1.meta, scope(target))),
        source(manifest.meta, d2Scope([...new Set(targets.map(t => t.군))].join('·')))),
      [pages.requirements, pages.plan], chart, factIds.length === 2 && names.every(n => n.status === 'fulfilled'), partial ? FALLBACK.compare : '');
  }

  const rounds = newestRound(p?.specialty);
  if (!rounds.length) return fallback();
  const roundPosition = { ...p, specialty: { ...p.specialty, 모집일정: rounds } };
  const end = endSources(source(d1.meta, scope(roundPosition)));
  const intro = paragraph(`${title(p)}의 자료 내 최신 회차는 ${rounds[0].년도}년 ${rounds[0].회차}회차입니다.`);

  if (pattern === 'P03') {
    const entries = Object.entries(p.specialty.조건 ?? {}).filter(([name]) => PHYSICAL_FIELDS.test(name));
    if (!entries.some(([, values]) => hasConditionValue(values))) return fallback();
    add('자료 내 최신 회차', `${title(p)} · ${rounds[0].년도}년 ${rounds[0].회차}회차`, d1.meta);
    const factIds = [];
    for (const [field, bounds] of entries.filter(([, values]) => hasConditionValue(values))) {
      const value = ['최저', '최고'].filter(key => bounds[key]?.trim()).map(key => `${key} ${bounds[key]}`).join(' · ');
      const id = add(field, value, d1.meta);
      if (['신장', '체중'].includes(field) && bounds.최저?.trim() && bounds.최고?.trim()) factIds.push(id);
    }
    return finish(intro + rawConditions(p, d1.meta, entries, false) + officialLinks([pages.duties]), end, [pages.duties],
      { type: 'range', title: '신장·체중 범위 · 단위 확인 필요', factIds }, true, '코드 의미와 단위는 확인이 필요합니다.');
  }
  if (pattern === 'P05' || pattern === 'P06') {
    const field = pattern === 'P05' ? '면접실시여부' : '연간모집여부';
    const note = pattern === 'P05' ? '실제 선발 절차는 해당 회차 공고에서 확인해 주세요.'
      : '실제 접수 가능 시기는 해당 회차의 접수기간을 확인해 주세요.';
    const codes = [...new Set(Object.values(p.specialty.조건?.[field] ?? {}).filter(v => v?.trim()))];
    if (codes.length === 1 && ['Y', 'N'].includes(codes[0])) {
      add(`${title(p)} · ${field}`, `${codes[0] === 'Y' ? '예' : '아니요'} (원문 ${codes[0]})`, d1.meta);
      add('자료 내 최신 회차', `${rounds[0].년도}년 ${rounds[0].회차}회차`, d1.meta);
    }
    return finish(intro + `<div class="advice-facts"><strong>${field}</strong> · ${condition(roundPosition, field, d1.meta, false)}</div>` +
      paragraph(note) + officialLinks(fallbackByPattern[pattern][1]), end, fallbackByPattern[pattern][1], undefined, true, note);
  }
  if (pattern === 'P07') {
    if (!rounds.some(s => [s.접수시작, s.접수종료].some(value => formatKoreanDate(value, true) !== FALLBACK.unknown))) return fallback();
    add('자료 내 최신 회차', `${title(p)} · ${rounds[0].년도}년 ${rounds[0].회차}회차`, d1.meta);
    const factIds = [];
    for (const [i, round] of rounds.entries()) {
      const prefix = rounds.length > 1 ? `일정 ${i + 1} · ` : '';
      for (const field of ['접수시작', '접수종료', '입영시작월', '입영종료월']) {
        const value = field.startsWith('접수') ? formatKoreanDate(round[field], true) : formatYearMonth(round[field]) ?? round[field];
        if (value?.trim() && value !== FALLBACK.unknown) factIds.push(add(prefix + field, value, d1.meta));
      }
    }
    return finish(intro + paragraph('아래는 수집한 자료의 일정입니다. 현재 접수 여부는 병무청 모집계획에서 확인해 주세요.') +
      schedule(roundPosition, d1.meta, '접수', false, false) + '<h4>입영시기 · 월 단위</h4>' +
      schedule(roundPosition, d1.meta, '입영', false, false) + officialLinks([pages.plan]), end, [pages.plan],
      { type: 'timeline', title: '접수부터 입영까지 · 자료 내 최신 회차', factIds }, true, '현재 접수 여부는 병무청 모집계획에서 확인해 주세요.');
  }
  return fallback();
}

export async function buildAdviceAnswer(...args) {
  const { body, footer } = await buildAdviceResult(...args);
  return body + footer;
}
