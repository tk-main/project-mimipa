// 미미 대화형 답변의 도구들. 모두 브라우저 안에서 병무청 사본(D1·D2)과 /api/status(D3)로 실행한다.
// 숫자가 든 값에는 ID(v1, v2 …)를 붙여 등록하고, 모델은 답변에 {v1}처럼 자리만 적는다.
// 값은 원문을 읽기 쉬운 표기로만 바꾼다(날짜 풀어쓰기). 계산·해석·추정은 하지 않는다.
import { BRANCHES, FALLBACK, matchPositions } from './logic.js';
import { URLS, formatKoreanDate, formatYearMonth } from './view.js';
import { findBranches, findNamedSlots } from './advice.js';
import { pages } from './advice-answers.js';
import { buildProfileInsight, profileLabel, branchText } from './insight.js';
import { STATUS_SOURCE, STATUS_PAGE, formatStatusDate, formatStatusMonth, getStatusPhase, latestStatusRounds } from './status.js';
import { SCORING_PAGES, CUTLINE_NOTE, findScoring, findCutlines, groupScoring, qualificationScore, recentCutlineRounds } from './scoring.js';
import { BRANCH_GUIDE } from './scoring-view.js';

const norm = text => String(text ?? '').normalize('NFC').toLocaleLowerCase('ko').replace(/[\s·・‧ㆍ\-_()（）\[\]{}.,/]/g, '');
const hasDigit = text => /\p{N}/u.test(String(text));
const LIST_LIMIT = 12;
const STATUS_TIMEOUT = 12000;
const PHYSICAL = ['신장', '체중', '나안시력_좌', '나안시력_우', '교정시력_좌', '교정시력_우', '색각장애코드허용값', '신체등급코드'];
const PHYSICAL_FLAGS = /^(디스크관절이상|문신|수전증|수지강직|수지결손|심장질환|안경착용|언어장애|운동장애|인성검사이상|청력장애|치질|탈장|폐쇄공포증|흉터)여부$/;
const GUIDES = {
  업무설명: [pages.duties, FALLBACK.work],
  제출서류: [pages.guide, '이 앱에는 제출서류 사본이 없어요. 모집안내에서 군과 모집분야를 골라 구비서류를 확인해야 해요.'],
  '배점·합격점수': [pages.scoring, "군사특기별 공식 배점표와 육군 기술행정병 지난 1차 합격선은 get_specialty_details의 '배점·합격선' 주제로 가져올 수 있어요. 점수로 합격 가능성은 안내하지 않아요. 가산점·최신 규칙은 공식 배점기준과 지난회차 합격점수 게시판에서 확인해야 해요."],
  신체등급기준: [pages.physical, '이 앱은 개인의 신체등급을 판단하지 않아요. 병무청 신체등급 판정기준에서 확인해야 해요.'],
  모집계획: [pages.plan, '현재 접수 중인지와 이번 달 모집 일정은 병무청 이달의 모집계획에서 확인해야 해요.'],
  지원절차: [pages.guide, '지원 절차는 병무청 모집안내·지원절차에서 확인해야 해요.'],
  실시간접수현황: [pages.status, '실시간 접수현황은 병무청 군지원 메뉴에서 군과 회차를 골라 확인해야 해요. 지원율은 합격 가능성을 뜻하지 않아요.'],
};

function newestRound(specialty) {
  const valid = (specialty?.모집일정 ?? []).filter(s => /^\d{4}$/.test(s.년도) && /^\d+$/.test(s.회차));
  valid.sort((a, b) => Number(b.년도) - Number(a.년도) || Number(b.회차) - Number(a.회차));
  return valid.length ? valid.filter(s => s.년도 === valid[0].년도 && s.회차 === valid[0].회차) : [];
}
const HAS = { Y: '있음', N: '없음' };
const YES = { Y: '예', N: '아니요' };
const bound = value => typeof value === 'string' && value.trim() ? value.trim() : '';

// 접수 기간이 지금 기준으로 지났는지. 모델은 오늘 날짜를 모르므로 앱이 알려 준다(지난 회차를 앞으로 있을 일처럼 말하지 않게).
const PHASE_TEXT = { 마감: '마감(지난 회차)', '접수 중': '접수 중', 예정: '접수 전' };
export function roundPhase(start, end, now = Date.now()) {
  const [a, b] = [Date.parse(start), Date.parse(end)];
  if (!Number.isFinite(a) || !Number.isFinite(b) || a > b) return '';
  return now < a ? PHASE_TEXT.예정 : now > b ? PHASE_TEXT.마감 : PHASE_TEXT['접수 중'];
}
const seoulDay = now => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Seoul', year: 'numeric', month: '2-digit', day: '2-digit' })
  .format(new Date(now)).replaceAll('-', '');

function withTimeout(promise, ms) {
  let timer;
  return Promise.race([promise, new Promise(resolve => { timer = setTimeout(() => resolve(null), ms); })]).finally(() => clearTimeout(timer));
}

// catalog: adviceCatalog(d1, positions). context: { d1, manifest, store, positions, profile, loadStatus }.
export function createAgentTools(context, catalog) {
  const { d1, manifest, store, positions } = context;
  const values = new Map();   // v1 → { id, label, value, meta, scope }
  const refs = new Map();     // s1 → 특기
  const refOf = new Map();    // 특기.id → s1
  const names = new Set();    // 모델에 알려 준 공식 이름(숫자가 들어간 특기명 등은 문장 검사에서 숫자로 보지 않는다)
  const links = new Map();    // url → label
  const detailIds = new Set(positions.map(p => p.id));
  const d1Meta = d1.meta, d2Meta = manifest.meta;
  const now = context.now ?? Date.now;

  function value(label, text, meta, scope = '') {
    const shown = String(text ?? '').trim();
    if (!shown) return undefined;
    if (!hasDigit(shown)) return shown;
    const id = `v${values.size + 1}`;
    values.set(id, { id, label, value: shown, meta, scope });
    return { id, 값: shown };
  }
  function name(text) { if (text) names.add(String(text)); return text; }
  function ref(p) {
    if (!refOf.has(p.id)) {
      // ref는 도구 호출용 ID다. 모델이 답변에 적어도 앱이 지운다.
      const id = `s${refs.size + 1}`;
      refs.set(id, p); refOf.set(p.id, id);
      name(p.특기명); name(p.모집구분);
    }
    return refOf.get(p.id);
  }
  const title = p => `${p.군} ${p.특기명}`;
  function brief(p) {
    return { ref: ref(p), 군: p.군, 특기명: p.특기명, 모집구분: p.specialty ? p.모집구분 : '없음(최근 모집 조건 자료에 없는 군사특기)' };
  }

  function schedule(p) {
    const rounds = newestRound(p.specialty);
    if (!rounds.length) return { 일정: '자료에 없음' };
    const t = title(p);
    const rows = rounds.slice(0, 6).map(round => {
      const row = {};
      const start = formatKoreanDate(round.접수시작, true), end = formatKoreanDate(round.접수종료, true);
      if (start !== FALLBACK.unknown) row['접수 시작'] = value(`${t} · 접수 시작`, start, d1Meta);
      if (end !== FALLBACK.unknown) row['접수 마감'] = value(`${t} · 접수 마감`, end, d1Meta);
      const phase = roundPhase(round.접수시작, round.접수종료, now());
      if (phase) row['접수 상태'] = phase;
      const enlistStart = formatYearMonth(round.입영시작월) ?? bound(round.입영시작월);
      const enlistEnd = formatYearMonth(round.입영종료월) ?? bound(round.입영종료월);
      if (enlistStart && enlistStart === enlistEnd) row['입영 월'] = value(`${t} · 입영 월`, enlistStart, d1Meta);
      else {
        if (enlistStart) row['입영 시작 월'] = value(`${t} · 입영 시작 월`, enlistStart, d1Meta);
        if (enlistEnd) row['입영 종료 월'] = value(`${t} · 입영 종료 월`, enlistEnd, d1Meta);
      }
      return Object.keys(row).length ? row : { 일정: '자료에 없음' };
    });
    return {
      '자료 내 최신 회차': value(`${t} · 자료 내 최신 회차`, `${rounds[0].년도}년 ${rounds[0].회차}회차`, d1Meta),
      일정: rows.length === 1 ? rows[0] : rows,
      주의: '자료에 있는 가장 최근 회차 일정이에요. 접수 상태가 마감이면 지난 일정이니, 다음 회차는 병무청 모집 공고에서 확인하라고 안내하세요.',
    };
  }

  function selection(p) {
    const c = p.specialty?.조건;
    if (!c) return { 선발조건: '자료에 없음' };
    const t = title(p);
    const out = {};
    for (const [field, label, words] of [['면접실시여부', '면접', HAS], ['연간모집여부', '연간 모집', YES], ['1차선발여부', '1차 선발', HAS], ['직업계고모집여부', '직업계고 모집', YES]]) {
      const codes = [...new Set(Object.values(c[field] ?? {}).filter(v => v?.trim()))];
      out[label] = codes.length === 1 && words[codes[0]] ? words[codes[0]] : '자료에 없음';
    }
    const [low, high] = [bound(c.연령?.최저), bound(c.연령?.최고)];
    out.연령 = low || high ? value(`${t} · 연령`, `${low ? `${low}세 이상` : ''}${low && high ? ' ' : ''}${high ? `${high}세 이하` : ''}`, d1Meta) : '자료에 없음';
    for (const [field, label] of [['전공선발기준학력코드', '학력(전공 선발 기준)'], ['신분선발기준학력코드', '학력(신분 선발 기준)']]) {
      const text = bound(c[field]?.최저);
      out[label] = text ? value(`${t} · ${label}`, text, d1Meta) : '자료에 없음';
    }
    return out;
  }

  function physical(p) {
    const c = p.specialty?.조건;
    if (!c) return { 신체조건: '자료에 없음' };
    const t = title(p);
    const out = {};
    for (const field of PHYSICAL) {
      const [low, high] = [bound(c[field]?.최저), bound(c[field]?.최고)];
      const label = field.replace('_', ' ').replace('색각장애코드허용값', '허용 색각').replace('신체등급코드', '신체등급코드(원문, 뜻 설명 없음)');
      if (!low && !high) { out[label] = '자료에 없음'; continue; }
      const text = [low && `최저 ${low}`, high && `최고 ${high}`].filter(Boolean).join(' · ');
      out[label] = value(`${t} · ${label}`, text, d1Meta);
    }
    const flags = Object.entries(c).filter(([field]) => PHYSICAL_FLAGS.test(field))
      .map(([field, v]) => `${field} ${bound(v.최저) || '없음'}`);
    if (flags.length) out['여부 항목 원문(Y/N의 뜻은 자료에 설명 없음)'] = flags.join(', ');
    out.주의 = '신장·체중 단위와 코드의 뜻은 자료에 적혀 있지 않아요.';
    return out;
  }

  async function qualifications(p) {
    if (p.eligibility === false) return { 전공자격: '지원가능 분야 자료에 없는 군사특기' };
    const list = await store.specialtyNames(manifest, p);
    if (!list.length) return { 전공자격: '자료에 없음' };
    const groups = new Map();
    for (const { type, name: n } of list) {
      if (!groups.has(type)) groups.set(type, new Set());
      groups.get(type).add(n);
    }
    const t = title(p);
    return Object.fromEntries([...groups].map(([type, set]) => {
      const examples = [...set].sort((a, b) => a.localeCompare(b, 'ko')).slice(0, 6);
      examples.forEach(name);
      return [type, { '연결된 수': value(`${t} · 연결된 ${type} 수`, `${set.size}개`, d2Meta), '예시(이름순)': examples }];
    }));
  }

  async function status(p) {
    if (!context.loadStatus) return { 접수현황: '이 화면에서는 불러올 수 없음' };
    const data = await withTimeout(context.loadStatus(p), STATUS_TIMEOUT);
    if (!data) { links.set(STATUS_PAGE, '병무청 군지원 메뉴'); return { 접수현황: '지금 불러오지 못했어요. 군사특기 상세 화면의 최근 접수현황이나 병무청 군지원 메뉴에서 확인해야 해요.' }; }
    const rows = latestStatusRounds(data.rows ?? []);
    if (!rows.length) return { 접수현황: '이 군사특기와 정확히 일치하는 접수현황 자료가 없어요(취업맞춤 특기병이거나 이름·코드가 다를 수 있어요).' };
    const meta = { source: STATUS_SOURCE, fetchedAt: data.fetchedAt };
    const t = title(p);
    links.set(STATUS_PAGE, '병무청 군지원 메뉴');
    return {
      회차별: rows.slice(0, 6).map(row => {
        const round = `${row.년도}년 ${row.회차}회차`;
        const entry = { 회차: value(`${t} · 회차`, round, meta) };
        if (row.모집분야) entry.모집분야 = name(row.모집분야);
        if (row.입영월) entry['입영 월'] = value(`${t} · ${round} 입영 월`, formatStatusMonth(row.입영월), meta);
        if (row.접수시작 && row.접수종료) entry['접수 기간'] = value(`${t} · ${round} 접수 기간`, `${formatStatusDate(row.접수시작)} ~ ${formatStatusDate(row.접수종료)}`, meta);
        const phase = PHASE_TEXT[getStatusPhase(row, seoulDay(now()))];
        if (phase) entry['접수 상태'] = phase;
        for (const field of ['모집인원', '접수인원', '지원율']) {
          entry[field] = row[field] ? value(`${t} · ${round} ${field}`, field === '지원율' ? row[field] : `${row[field]}명`, meta) : '자료에 없음';
        }
        return entry;
      }),
      주의: '병무청 원문 값이에요. 지원율은 접수인원을 모집인원으로 나눈 값으로, 합격 가능성을 뜻하지 않아요. 해석하지 말고 값만 전하세요.',
      '조회 시각(한국시간)': value('접수현황 조회 시각', formatKoreanDate(data.fetchedAt, true), meta),
    };
  }

  // 내 프로필(전공·자격·면허)과 이 군사특기의 공식 연결. 프로필이 비었으면 빈 배열.
  async function profileLinks(p) {
    const selected = (context.profile?.()?.selected ?? []).filter(s => s.type === '자격' || s.type === '면허');
    if (!selected.length || p.eligibility === false) return [];
    const rows = (await Promise.all(selected.map(item => store.lookup(manifest, p.군, item).catch(() => [])))).flat();
    return matchPositions(positions, { branch: p.군, selected }, rows).find(r => r.position.id === p.id)?.links ?? [];
  }

  // 배점(D6)·육군 합격선(F1) 사본에서 원문 숫자만 꺼낸다. 비교·판정은 하지 않는다.
  async function scoring(p) {
    const [scoringData, cutlineData] = await Promise.all([store.get(`scoring/${p.군}.json`).catch(() => null), store.get('cutlines.json').catch(() => null)]);
    const t = title(p);
    const out = {};
    const rule = findScoring(scoringData, p);
    const [guideUrl, guideLabel] = BRANCH_GUIDE[p.군] ?? [pages.scoring[0], pages.scoring[1]];
    links.set(guideUrl, guideLabel);
    if (rule) {
      const meta = scoringData.meta;
      const groups = groupScoring(rule);
      out['배점 기준'] = {
        '자료 내 회차': value(`${t} · 배점 기준 회차`, `${rule.년도}년 ${rule.회차}회차`, meta),
        항목별: groups.filter(g => g.main && !g.retired).map(g => ({ 구분: name(g.구분), 칸: g.rows.slice(0, 30).map(r => {
          const cell = { 항목: name(r.상세) };
          if (r.등급) cell.등급 = name(r.등급);
          if (r.직접 === r.간접 || !r.간접) cell.점수 = value(`${t} · ${g.구분} ${r.상세} ${r.등급} 점수`.replace(/\s+/g, ' '), `${r.직접}점`, meta);
          else {
            cell['직접 관련 점수'] = value(`${t} · ${g.구분} ${r.상세} ${r.등급} 직접 관련`.replace(/\s+/g, ' '), `${r.직접}점`, meta);
            cell['간접 관련 점수'] = value(`${t} · ${g.구분} ${r.상세} ${r.등급} 간접 관련`.replace(/\s+/g, ' '), `${r.간접}점`, meta);
          }
          return cell;
        }) })),
      };
      const folded = groups.filter(g => !g.main && !g.retired).map(g => g.구분);
      if (folded.length) out['배점 기준']['따로 쓰이는 표(내용 생략)'] = folded.map(name);
      const retired = groups.filter(g => g.retired);
      if (retired.length) out['배점 기준']['지금은 쓰지 않는 항목'] = retired.map(g => `${g.구분}: ${g.retired}`);
      const best = qualificationScore(rule, await profileLinks(p));
      if (best) {
        name(best.name);
        out['내 프로필로 찾은 자격 칸'] = { 이름: best.name, 관련: `${best.relation} 관련`, 등급: best.grade,
          점수: value(`${t} · 내 프로필 ${best.name} ${best.구분} 배점`, `${best.score}점`, meta),
          설명: '공식 배점표에서 내 자격의 연결·등급 칸을 읽은 값이에요. 여러 자격은 합산하지 않고 가장 높은 하나만 세요. 전공·가산점은 들어 있지 않아요.' };
      }
      if (groups.some(g => g.구분 === '전공')) out['전공 점수 안내'] = '전공 점수는 학교·학년에 따라 달라요. 군사특기 상세 화면의 선발 배점 칸에서 학교·학년을 고르면 내 칸을 볼 수 있다고 안내하세요.';
    } else out['배점 기준'] = '이 군사특기의 공식 배점표 사본은 아직 없어요. 병무청 안내에서 확인해야 해요.';
    const cut = findCutlines(cutlineData, p);
    if (cut) {
      const meta = cutlineData.meta;
      links.set(SCORING_PAGES.cutlines, '병무청 지난회차 합격점수');
      out['지난 1차 합격선(육군 기술행정병)'] = recentCutlineRounds(cut, 3).map(r => ({
        회차: value(`${t} · 합격선 회차`, `${r.년도}년 ${r.회차}회차`, meta),
        입영부대별: r.rows.slice(0, 6).map(x => ({ 입영부대: name(x.입영부대), 합격선: value(`${t} · ${r.년도}년 ${r.회차}회차 ${x.입영부대} 1차 합격선`, `${x.점수}점`, meta) })),
      }));
      out['합격선 주의'] = CUTLINE_NOTE;
    } else if (p.군 === '육군') out['지난 1차 합격선'] = '이 군사특기와 이름·코드가 정확히 같은 합격선 자료가 없어요.';
    out.주의 = '공식 숫자만 전하세요. 내 점수와 합격선을 견줘 합격·불합격, 높다·낮다, 가능성을 말하지 마세요. 가산점과 최신 규칙은 해당 회차 병무청 공고에서 확인하라고 하세요.';
    return out;
  }

  function summary(p) {
    if (!p.specialty) return { 안내: FALLBACK.unjoinedNote };
    const s = schedule(p), sel = selection(p);
    return { '자료 내 최신 회차': s['자료 내 최신 회차'], 일정: s.일정, 면접: sel.면접, '연간 모집': sel['연간 모집'] };
  }

  function search({ query = '', branch } = {}) {
    const branches = BRANCHES.includes(branch) ? [branch] : findBranches(String(query));
    const pool = catalog.filter(p => !branches.length || branches.includes(p.군));
    const q = norm(String(query).replace(/육군|해군|공군|해병대?|군사특기|특기|보직|병과/g, ''));
    if (!q) {
      if (!branches.length) return { 안내: '군이나 군사특기 이름 일부를 알려 주면 찾을 수 있어요.' };
      const listed = pool.filter(p => p.specialty).slice(0, 25);
      return { 군: branches.join('·'), '모집 조건 자료가 있는 군사특기 수': value(`${branches.join('·')} · 모집 조건 자료가 있는 군사특기 수`, `${pool.filter(p => p.specialty).length}개`, d1Meta),
        '일부 목록': listed.map(brief), 안내: '전체 목록은 앱의 군사특기 찾기 화면에서 볼 수 있어요.' };
    }
    const grams = text => new Set([...Array(Math.max(text.length - 1, 0)).keys()].map(i => text.slice(i, i + 2)));
    const qGrams = grams(q);
    const scored = pool.map(p => {
      const n = norm(p.특기명);
      let score = n === q ? 4 : n.includes(q) ? 3 : q.length >= 2 && q.includes(n) && n.length >= 2 ? 2 : 0;
      if (!score && qGrams.size) {
        const g = grams(n); let hit = 0;
        for (const x of qGrams) if (g.has(x)) hit++;
        if (hit / qGrams.size >= 0.6) score = hit / qGrams.size;
      }
      return { p, score: score + (p.specialty ? 0.1 : 0) };
    }).filter(r => r.score >= 0.5).sort((a, b) => b.score - a.score);
    if (!scored.length) return { 결과: '이름이 비슷한 군사특기를 찾지 못했어요.', 안내: '다른 낱말로 다시 찾거나, 전공·자격 이름이라면 find_specialties_by_qualification을 쓰세요.' };
    const top = scored.slice(0, 8).map(r => r.p);
    return { 찾은수: top.length, 결과: top.map((p, i) => i < 3 ? { ...brief(p), 요약: summary(p) } : brief(p)) };
  }

  async function details({ refs: ids = [], topics = [] } = {}) {
    const wanted = (Array.isArray(topics) && topics.length ? topics : ['일정', '선발조건']).slice(0, 6);
    const list = (Array.isArray(ids) ? ids : [ids]).slice(0, 4);
    const out = [];
    for (const id of list) {
      const p = refs.get(String(id));
      if (!p) { out.push({ ref: id, 오류: '모르는 ref예요. search_specialties로 먼저 찾으세요.' }); continue; }
      const entry = brief(p);
      if (!p.specialty && wanted.some(t => !['전공자격', '접수현황', '배점·합격선'].includes(t))) entry.안내 = FALLBACK.unjoinedNote;
      for (const topic of wanted) {
        if (topic === '일정') entry.일정 = schedule(p);
        else if (topic === '선발조건') entry.선발조건 = selection(p);
        else if (topic === '신체조건') entry.신체조건 = physical(p);
        else if (topic === '전공자격') entry.전공자격 = await qualifications(p).catch(() => '지금 불러오지 못했어요');
        else if (topic === '접수현황') entry.접수현황 = await status(p).catch(() => '지금 불러오지 못했어요');
        else if (topic === '배점·합격선') entry['배점·합격선'] = await scoring(p).catch(() => '지금 불러오지 못했어요');
      }
      out.push(entry);
    }
    return { 특기: out };
  }

  let allNames;
  async function officialNames(branches) {
    allNames ??= new Map();
    const result = [];
    for (const branch of branches) {
      if (!allNames.has(branch)) {
        const types = Object.keys(manifest.branches[branch]?.nameFiles ?? {});
        allNames.set(branch, Promise.all(types.map(async type => (await store.names(manifest, branch, type)).map(n => ({ type, name: n })))).then(x => x.flat()));
      }
      result.push(...(await allNames.get(branch)).map(item => ({ ...item, branch })));
    }
    return result;
  }

  async function byQualification({ name: query = '', branch } = {}) {
    const q = norm(query);
    if (q.length < 2) return { 안내: '전공·자격·면허 이름을 두 글자 이상 알려 주세요.' };
    const branches = BRANCHES.includes(branch) ? [branch] : BRANCHES;
    const all = await officialNames(branches);
    const key = item => `${item.type}|${item.name}`;
    let matches = all.filter(item => norm(item.name) === q);
    if (!matches.length) matches = all.filter(item => norm(item.name).includes(q));
    if (!matches.length) matches = all.filter(item => norm(item.name).length >= 2 && q.includes(norm(item.name)));
    const distinct = [...new Map(matches.map(item => [key(item), item])).values()];
    if (!distinct.length) return { 결과: '그 이름의 공식 전공·자격·면허를 찾지 못했어요.', 안내: '공식 이름의 일부(예: "컴퓨터", "정보처리")로 다시 찾아 보세요.' };
    if (distinct.length > 1) {
      const exactNames = new Set(distinct.filter(item => norm(item.name) === q).map(key));
      if (exactNames.size !== 1) {
        const shown = distinct.sort((a, b) => a.name.length - b.name.length).slice(0, 10);
        shown.forEach(item => name(item.name));
        return { 결과: '공식 이름 후보가 여러 개예요. 사용자에게 어느 것인지 묻거나, 가장 가까운 이름으로 다시 부르세요.',
          후보: shown.map(item => ({ 이름: item.name, 구분: item.type })), '후보 총수': value(`'${query}' 공식 이름 후보 수`, `${distinct.length}개`, d2Meta) };
      }
    }
    const chosen = distinct.find(item => norm(item.name) === q) ?? distinct[0];
    name(chosen.name);
    const selected = { type: chosen.type, name: chosen.name };
    const perBranch = [];
    for (const b of branches) {
      if (!all.some(item => item.branch === b && key(item) === key(chosen))) continue;
      const rows = await store.lookup(manifest, b, selected);
      const results = matchPositions(positions, { branch: b, selected: [selected] }, rows);
      if (!results.length) continue;
      const unique = [...new Map(results.map(r => [`${r.position.특기코드}|${r.position.특기명}`, r])).values()];
      const direct = unique.filter(r => r.links.some(l => l.relation === '직접'));
      perBranch.push({
        군: b,
        '연결된 군사특기 수': value(`${b} · ${chosen.name}(${chosen.type}) 연결 군사특기 수`, `${unique.length}개`, d2Meta),
        '직접 관련 군사특기 수': value(`${b} · ${chosen.name}(${chosen.type}) 직접 관련 군사특기 수`, `${direct.length}개`, d2Meta),
        특기: unique.slice(0, LIST_LIMIT).map(r => ({ ...brief(r.position), 관련: [...new Set(r.links.map(l => l.relation).filter(Boolean))].join('·') || '구분 없음' })),
      });
    }
    return { 공식이름: chosen.name, 구분: chosen.type, 군별: perBranch.length ? perBranch : '연결된 군사특기를 찾지 못했어요. 지원 불가라는 뜻은 아니에요.',
      주의: '공식 연결 목록일 뿐 개인의 지원 자격 판정은 아니에요. 해당 회차 공고를 확인해야 해요.' };
  }

  async function myProfile() {
    const profile = context.profile?.();
    if (!profile?.selected?.length) return { 프로필: '비어 있음', 안내: '내 프로필 화면에서 전공·자격·면허를 담으면 맞춤으로 찾아 줄 수 있어요.' };
    const insight = await buildProfileInsight(profile, context);
    if (!insight) return { 프로필: '비어 있음' };
    profile.selected.forEach(s => name(s.name));
    const out = { '관심 군': branchText(profile.branch), '담은 항목': profileLabel(profile) };
    for (const f of insight.facts.slice(1)) {
      if (f.label.startsWith('추천 후보 · ')) continue;
      out[f.label] = value(`내 프로필 · ${f.label}`, f.value, f.source === URLS.d1 ? d1Meta : d2Meta);
    }
    out['먼저 볼 직접 관련 후보'] = (insight.ids?.pickIds ?? []).map(([p]) => ({ ...brief(p), 요약: summary(p) }));
    out.주의 = '공식 연결 집계일 뿐 지원 자격 판정이 아니에요.';
    return out;
  }

  function guide({ topic } = {}) {
    const entry = GUIDES[topic];
    if (!entry) return { 안내: '알 수 없는 주제예요.' };
    const [[url, label], text] = entry;
    links.set(url, label);
    return { 안내: text, 공식안내: label };
  }

  const handlers = {
    search_specialties: search,
    get_specialty_details: details,
    find_specialties_by_qualification: byQualification,
    my_profile: myProfile,
    official_guide: guide,
  };

  // 질문에 특기 이름이 그대로 들어 있으면 첫 호출 전에 미리 찾아 준다(도구 왕복을 줄인다).
  function preload(question, focus = []) {
    const branches = findBranches(question);
    const pool = catalog.filter(p => !branches.length || branches.includes(p.군));
    const named = findNamedSlots(question, pool, p => p.특기명).slice(0, 4);
    const out = {};
    if (named.length) out['질문에 나온 특기'] = named.map(p => ({ ...brief(p), 요약: summary(p) }));
    const earlier = focus.filter(p => !named.includes(p)).slice(0, 3);
    if (earlier.length) out['앞 대화에서 다룬 특기'] = earlier.map(brief);
    return out;
  }

  return {
    values, refs, names, links,
    async run(toolName, args) {
      const handler = handlers[toolName];
      if (!handler) return { 오류: '없는 도구예요.' };
      try { return await handler(args && typeof args === 'object' ? args : {}); }
      catch { return { 오류: '자료를 불러오지 못했어요.' }; }
    },
    preload,
    // 답변에 이름이 나온 특기 중 상세 화면이 있는 것. 답변에 군 이름이 있으면 그 군의 특기만 남긴다.
    // '공군 정보보호병'처럼 군과 함께 적힌 특기를 먼저 고르고, 이름만 적힌 특기는 같은 이름이 없을 때만 더한다.
    mentioned(text) {
      const all = [...new Map([...refs.values()].filter(p => detailIds.has(p.id) && text.includes(p.특기명))
        .map(p => [`${p.군}|${p.특기명}`, p])).values()];
      const strong = all.filter(p => new RegExp(`${p.군}(?:대)?\\s*${p.특기명.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`).test(text));
      const strongNames = new Set(strong.map(p => p.특기명));
      const branches = findBranches(text);
      let weak = all.filter(p => !strongNames.has(p.특기명) && !strong.includes(p));
      const inBranch = weak.filter(p => branches.includes(p.군));
      if (inBranch.length) weak = inBranch;
      return [...strong, ...weak];
    },
  };
}
