// 입대 안내: 군대에 대해 아무것도 모르는 사람(입영 통지서를 받은 사람, 가족·친구가 입대하는 사람)도
// 편하게 읽고 '무엇을 궁금해하면 되는지' 방향을 잡게 돕는다. 시작 화면 아래(guideIntro)와 입대 안내 탭(renderGuide)이 같이 쓴다.
// - 모든 설명 끝에 병무청 공식 안내 링크를 단다. 해마다 달라질 수 있는 숫자는 기준(예: 2026년 안내)을 밝히고 원문 확인을 권한다.
// - 목차는 주소(#/...)로 화면을 바꾸는 구조라 앵커 링크 대신 버튼(data-jump)으로 스크롤한다.
// - 합격 가능성 예측, 지원율 해석, 자격 판정은 넣지 않는다(README의 서비스 원칙).
import { escape, link, URLS } from './view.js';

export const GUIDE_LINKS = {
  checkup: ['https://www.mma.go.kr/gwangju/contents.do?mc=usr0000167', '병무청 병역판정검사 안내'],
  physical: ['https://www.mma.go.kr/contents.do?mc=mma0001994', '병무청 신체등급 판정기준'],
  period: ['https://mma.go.kr/contents.do?mc=usr0000041', '병무청 병역이행안내 · 복무기간'],
  postpone: ['https://www.mma.go.kr/contents.do?mc=mma0000729', '병무청 입영일자 연기 안내'],
  schedule: ['https://www.mma.go.kr/contents.do?mc=usr0000042', '병무청 병역이행일정 안내'],
  procedure: ['https://www.mma.go.kr/contents.do?mc=mma0000386', '병무청 모집안내·지원절차 (육군 기술행정병 예시)'],
  plan: [URLS.plan, '병무청 이달의 모집계획'],
  requirements: [URLS.requirements, '병무청 지원요건 검색'],
  duties: ['https://mma.go.kr/conscription/recruit_service/procedure/army/S_board_text.do?gun_gbcd=1&mojip_gbcd=1', '병무청 군사특기임무 및 설명'],
  scoring: ['https://www.mma.go.kr/contents.do?mc=mma0000387', '병무청 평가요소 및 배점기준'],
  apply: ['https://mwpt.mma.go.kr/caisBMHS/index_mwps.jsp?menuNo=22041', '병무청 군지원(지원서 접수)'],
};

const ref = key => `<p class="guide-ref">${link(...GUIDE_LINKS[key])}</p>`;

// 큰 그림: 군대에 가서 돌아오기까지 네 단계
const BIG_PICTURE = [
  ['검사', '몸 상태 확인', '보통 19세가 되는 해에 병역판정검사를 받아요. 결과로 신체등급이 정해지고, 현역으로 갈지 등이 나뉘어요.', 'checkup'],
  ['결정', '언제·어떻게 갈지', '병무청이 정한 날에 입영하거나, 원하는 분야(군사특기)를 골라 지원할 수 있어요.', 'procedure'],
  ['입영', '훈련소에서 기초 훈련', '입영하면 먼저 훈련소에서 기초 훈련을 받고, 그 뒤 부대에 배치돼요.', 'procedure'],
  ['복무', '부대 생활 후 전역', '병무청 안내(2026년 12월 확인) 기준 현역병은 육군·해병 18개월, 해군 20개월, 공군 21개월 복무해요.', 'period'],
];

// 가는 길 두 가지
const PATHS = [
  ['정해진 날에 입영하기', '병무청이 입영 날짜와 장소를 알려 주면 그날 입영해요. 입영 통지서를 받았다면 이 경우예요.', ['날짜는 통지서에 적혀 있어요', '부득이한 사정이 있으면 연기를 신청할 수 있어요'], 'postpone'],
  ['군사특기를 골라 지원하기 (모집병)', '군에서 맡을 업무 분야(군사특기)를 골라 지원하고, 선발되면 입영해요. 미미파는 이 길을 고민하는 분을 도와요.', ['전공·자격증과 이어지는 군사특기를 고를 수 있어요', '지원 기간과 선발 절차가 따로 있어요'], 'procedure'],
];

// 처음 오는 사람이 궁금해할 질문. [질문, 답, 공식 링크, 시작 화면에도 보일지]
const FAQ = [
  ['얼마 동안 복무하나요?', '병무청 안내(2026년 12월 확인) 기준 현역병은 육군·해병 18개월, 해군 20개월, 공군 21개월이에요. 사회복무요원은 21개월이에요.', 'period', true],
  ['입영 통지서를 받았어요. 무엇부터 하면 되나요?', '통지서에서 입영 날짜와 장소를 먼저 확인해요. 질병 등 부득이한 사정으로 그날 갈 수 없다면 입영일 5일 전까지 연기를 신청할 수 있어요. 원하는 군사특기를 골라 가고 싶다면, 정해진 입영일 30일 전까지 모집병에 지원할 수 있어요(2026년 육군 기술행정병 안내 기준).', 'postpone', true],
  ['군사특기가 뭐예요? 왜 중요해요?', '군사특기는 군에서 맡는 업무 분야예요. 예를 들어 정보보호병, 조리병, 운전병처럼요. 복무하는 동안 매일 하는 일이 군사특기로 정해지고, 전공이나 자격증과 이어지는 군사특기를 고르면 배운 것을 살릴 수 있어요.', 'duties', true],
  ['원하는 때에 가려면 언제 준비해야 해요?', '모집병은 접수한 달로부터 몇 달 뒤에 입영해요(2026년 육군 기술행정병은 약 3개월 뒤). 원하는 입영 시기보다 몇 달 앞서 모집계획을 보는 게 좋아요.', 'plan', true],
  ['신체등급은 무엇인가요?', '병역판정검사로 정해지는 1~7급 등급이에요. 현역으로 입영하는지, 군사특기마다 정해진 신체 조건에 맞는지 볼 때 쓰여요.', 'physical', false],
  ['전역하면 다 끝나나요?', '전역한 뒤에도 일정 기간 예비군 훈련이 있어요. 연령별 일정은 병무청 병역이행일정 안내에서 볼 수 있어요.', 'schedule', false],
];

const STEPS = [
  ['모집계획 보기', '병무청이 달마다 군별 모집 일정과 군사특기를 공지해요. 군사특기마다 필요한 전공·자격, 신체 조건, 면접 여부가 달라요.', 'plan'],
  ['지원서 접수', '병무청 누리집에서 접수해요. 예를 들어 2026년 육군 기술행정병은 1~3지망까지 군사특기를 골라 지원했어요.', 'apply'],
  ['1차 발표 · 서류', '자격·전공 등 평가 기준으로 1차 선발을 하고, 필요하면 증빙 서류를 내요.', 'scoring'],
  ['면접 · 신체검사', '면접이나 신체검사가 있는 군사특기도 있어요. 병역판정검사를 아직 안 받았다면 이때 받아요.', 'procedure'],
  ['최종 발표 · 입영', '최종 선발되면 입영 통지를 받고, 정해진 날 입영해요.', 'procedure'],
];

const TERMS = [
  ['군사특기', '군에서 맡는 업무 분야예요. 줄여서 ‘특기’라고도 해요. 군사특기마다 하는 일과 지원 조건이 달라요.', 'duties'],
  ['모집병', '군사특기를 직접 골라 지원해서 선발되면 입영하는 방식이에요.', 'procedure'],
  ['모집구분', '모집병을 묶는 큰 분류예요. 예: 육군 기술행정병, 전문특기병, 어학병.', 'procedure'],
  ['회차', '같은 해 안에서 몇 번째 모집인지 나타내요. 회차마다 접수 기간과 입영 시기가 따로 있어요.', 'plan'],
  ['신체등급', '병역판정검사로 정해지는 1~7급 등급이에요.', 'physical'],
  ['지원요건 · 배점', '군사특기별로 필요한 전공·자격·면허와 평가 점수 기준이에요. 군사특기 상세에서 병무청 배점표와 내 칸을 볼 수 있어요. 미미파는 점수로 합격 가능성을 예측하지 않아요.', 'scoring'],
];

function bigPicture() {
  return `<ol class="guide-big">${BIG_PICTURE.map(([tag, title, text, key], i) => `<li><span class="guide-big-no" aria-hidden="true">${i + 1}</span><span class="guide-big-tag">${escape(tag)}</span><h3>${escape(title)}</h3><p>${escape(text)}</p>${ref(key)}</li>`).join('')}</ol>`;
}
function paths() {
  return `<div class="guide-paths">${PATHS.map(([title, text, points, key]) => `<article><h3>${escape(title)}</h3><p>${escape(text)}</p><ul>${points.map(p => `<li>${escape(p)}</li>`).join('')}</ul>${ref(key)}</article>`).join('')}</div>`;
}
function faq(items, openFirst = false) {
  return `<div class="guide-faq">${items.map(([q, a, key], i) => `<details${openFirst && i === 0 ? ' open' : ''}><summary>${escape(q)}</summary><div><p>${escape(a)}</p>${ref(key)}</div></details>`).join('')}</div>`;
}

// 시작 화면 아래에 붙는 짧은 안내. 처음 온 사람이 스크롤만 해도 큰 그림을 잡도록 한다.
export function guideIntro() {
  return `<section class="landing-guide" aria-labelledby="landing-guide-title">
    <div class="landing-guide-head"><span class="eyebrow">입대 준비 안내</span><h2 id="landing-guide-title" tabindex="-1">3분이면 큰 그림이 잡혀요</h2>
      <p>입영 통지서를 막 받은 분도, 가족이나 친구가 군대에 가는 분도 편하게 읽을 수 있게 정리했어요.</p></div>
    <h3 class="landing-guide-sub">군대에 가서 돌아오기까지</h3>${bigPicture()}
    <h3 class="landing-guide-sub">가는 길은 크게 두 가지예요</h3>${paths()}
    <h3 class="landing-guide-sub">이런 게 궁금하지 않으세요?</h3>${faq(FAQ.filter(item => item[3]))}
    <div class="landing-guide-actions"><a class="button secondary" href="#/guide">입대 안내 전체 보기</a><button type="button" class="button primary" data-start="guided">미미와 군사특기 찾아보기</button></div>
  </section>`;
}

export function renderGuide() {
  const toc = [['guide-big', '큰 그림'], ['guide-paths', '가는 길 두 가지'], ['guide-faq', '자주 묻는 질문'], ['guide-steps', '모집병 지원 과정'], ['guide-terms', '용어 풀이'], ['guide-mimipa', '미미파로 하는 법']];
  return `<section class="page-heading guide-hero"><span class="eyebrow">입대 안내</span><h1>입대, 무엇부터 알면 될까요?</h1>
    <p>군대에 가는 과정과 자주 나오는 말을 쉬운 말로 정리했어요. 세부 기준은 해마다 달라질 수 있으니, 각 설명 아래 병무청 공식 안내에서 꼭 다시 확인해 주세요.</p>
    <ul class="guide-for" aria-label="이런 분께 도움이 돼요"><li>입영 통지서를 받았는데 뭐가 뭔지 모르겠는 분</li><li>가족·친구가 곧 군대에 가는 분</li><li>내 전공을 살려 군대에 가고 싶은 분</li></ul></section>
    <nav class="guide-toc" aria-label="이 페이지 목차">${toc.map(([id, label]) => `<button type="button" class="chip" data-jump="${id}">${label}</button>`).join('')}</nav>
    <section class="guide-section"><h2 id="guide-big" tabindex="-1">군대에 가서 돌아오기까지</h2>${bigPicture()}</section>
    <section class="guide-section"><h2 id="guide-paths" tabindex="-1">가는 길은 크게 두 가지예요</h2>${paths()}</section>
    <section class="guide-section"><h2 id="guide-faq" tabindex="-1">자주 묻는 질문</h2>${faq(FAQ, true)}</section>
    <section class="guide-section"><h2 id="guide-steps" tabindex="-1">모집병으로 지원하면 이렇게 진행돼요</h2>
      <ol class="guide-steps">${STEPS.map(([title, text, key]) => `<li><h3>${escape(title)}</h3><p>${escape(text)}</p>${ref(key)}</li>`).join('')}</ol></section>
    <section class="guide-section"><h2 id="guide-terms" tabindex="-1">자주 나오는 말</h2>
      <dl class="guide-terms">${TERMS.map(([term, text, key]) => `<div><dt>${escape(term)}</dt><dd><p>${escape(text)}</p>${ref(key)}</dd></div>`).join('')}</dl></section>
    <section class="guide-section panel guide-mimipa"><h2 id="guide-mimipa" tabindex="-1">미미파로 군사특기 고르기</h2>
      <ol><li><a href="#/profile">내 프로필</a>에 전공·자격증·면허를 담아요.</li><li><a href="#/search">군사특기 찾기</a>에서 관심 있는 군을 고르고 연결된 군사특기를 찾아요.</li><li><a href="#/candidates">후보 목록</a>에서 모집 조건과 일정을 보고 비교함에 담아요.</li><li><a href="#/compare">비교함</a>에서 나란히 본 뒤, 병무청에서 지원해요.</li></ol>
      <p class="hint">미미파는 병무청 공공데이터를 보여 줄 뿐, 지원 자격을 판정하거나 합격 가능성·지원율을 해석하지 않아요. 지원 전에는 반드시 병무청 모집 공고를 확인해 주세요.</p></section>`;
}
