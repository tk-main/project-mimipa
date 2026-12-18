// 자료 자동 갱신(.github/workflows/data-refresh.yml)의 알림. GitHub 이슈로 남긴다(실패하면 GitHub가 메일도 보냄).
//   node scripts/refresh-notify.mjs failure --step=단계이름     '자료 자동 갱신 실패' 이슈를 열거나, 열려 있으면 댓글을 단다.
//   node scripts/refresh-notify.mjs success                    갱신이 성공하면 열린 실패 이슈를 댓글과 함께 닫는다.
//   node scripts/refresh-notify.mjs review --result=파일 --branch=브랜치
//                                                             큰 변화라 main에 넣지 않은 브랜치를 '자료 변경 검토 필요' 이슈로 알린다.
// 환경 변수: GITHUB_TOKEN, GITHUB_REPOSITORY, GITHUB_SERVER_URL, GITHUB_RUN_ID (Actions가 넣어 줌).
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { resolve } from 'node:path';

export const FAILURE_TITLE = '자료 자동 갱신 실패';
export const REVIEW_TITLE = '자료 변경 검토 필요';
const FOOTER = '\n\n---\n_자료 자동 갱신 작업이 남긴 글입니다. 구조·대처법: docs/05_데이터수집.md의 \'자동 갱신\'_';

export function createGitHub({ token, repo, fetchImpl = fetch }) {
  async function call(method, path, body) {
    const response = await fetchImpl(`https://api.github.com/repos/${repo}${path}`, {
      method,
      headers: { Authorization: `Bearer ${token}`, Accept: 'application/vnd.github+json', 'X-GitHub-Api-Version': '2022-11-28', 'User-Agent': 'mimipa-data-refresh' },
      body: body ? JSON.stringify(body) : undefined,
    });
    if (!response.ok) throw new Error(`GitHub ${method} ${path.split('?')[0]} → ${response.status}`);
    return response.status === 204 ? null : response.json();
  }
  return {
    call,
    async findOpen(title) {
      const issues = await call('GET', '/issues?state=open&per_page=100');
      return issues.find(issue => !issue.pull_request && issue.title === title) ?? null;
    },
    async openOrComment(title, body) {
      const existing = await this.findOpen(title);
      if (existing) { await call('POST', `/issues/${existing.number}/comments`, { body: body + FOOTER }); return { action: 'commented', number: existing.number }; }
      const created = await call('POST', '/issues', { title, body: body + FOOTER });
      return { action: 'opened', number: created.number };
    },
    async closeIfOpen(title, body) {
      const existing = await this.findOpen(title);
      if (!existing) return { action: 'none' };
      await call('POST', `/issues/${existing.number}/comments`, { body: body + FOOTER });
      await call('PATCH', `/issues/${existing.number}`, { state: 'closed', state_reason: 'completed' });
      return { action: 'closed', number: existing.number };
    },
  };
}

const kstNow = now => new Date(now + 9 * 3_600_000).toISOString().slice(0, 16).replace('T', ' ');

export function failureBody({ runUrl, step, now = Date.now() }) {
  return [
    `**${kstNow(now)} (한국시간)** 자료 자동 갱신이 실패했습니다. 사이트는 마지막으로 성공한 사본을 그대로 보여 줍니다.`,
    '',
    `- 멈춘 단계: ${step || '알 수 없음'}`,
    `- 실행 기록: ${runUrl}`,
    '',
    '먼저 실행 기록의 빨간 단계를 열어 보세요. 자주 있는 원인:',
    '- `공공데이터포털에 닿지 못함`·`fetch failed`·시간 초과: 포털 장애나 지연(몇 분 동안 다시 시도한 뒤에도 안 된 경우). 보통 다음 실행(6시간 뒤)에 저절로 풀립니다.',
    '- `SERVICE_KEY_IS_NOT_REGISTERED_ERROR`·`키로 정상 응답을 받지 못함`: 저장소 Secrets의 `DATA_GO_KR_KEY`나 활용신청 상태(기간 만료 포함)를 확인하세요.',
    '- `LIMITED_NUMBER_OF_SERVICE_REQUESTS_EXCEEDS_ERROR`: 하루 호출 한도 초과. 다음 날 풀립니다.',
    '- `npm test` 실패나 XML 형식 오류: 병무청 응답 형식이 바뀌었을 수 있습니다. 사람이 확인해야 합니다.',
    '',
    '다음 실행이 성공하면 이 이슈는 자동으로 닫힙니다.',
  ].join('\n');
}

export function reviewBody({ result, branch, compareUrl, pullUrl, runUrl }) {
  return [
    `병무청 자료가 크게 바뀌어 사이트(main)에 바로 넣지 않고 브랜치 \`${branch}\`에 따로 올려 두었습니다.`,
    '',
    result.summary,
    '',
    pullUrl ? `- 검토할 PR: ${pullUrl}` : `- 바뀐 내용 보기·PR 만들기: ${compareUrl}`,
    `- 실행 기록: ${runUrl}`,
    '',
    '병무청 누리집에서 실제로 바뀐 게 맞는지 확인한 뒤 병합하면 사이트에 반영됩니다. 잘못 받은 자료면 브랜치를 지우고 이 이슈를 닫으세요.',
  ].join('\n');
}

export async function main(args = process.argv.slice(2), env = process.env, fetchImpl = fetch) {
  const [command] = args;
  const option = name => args.find(a => a.startsWith(`--${name}=`))?.slice(name.length + 3);
  const repo = env.GITHUB_REPOSITORY, token = env.GITHUB_TOKEN;
  if (!repo || !token) throw new Error('GITHUB_REPOSITORY·GITHUB_TOKEN이 필요합니다');
  const server = env.GITHUB_SERVER_URL || 'https://github.com';
  const runUrl = `${server}/${repo}/actions/runs/${env.GITHUB_RUN_ID ?? ''}`;
  const github = createGitHub({ token, repo, fetchImpl });
  let outcome;
  if (command === 'failure') {
    outcome = await github.openOrComment(FAILURE_TITLE, failureBody({ runUrl, step: option('step') }));
  } else if (command === 'success') {
    outcome = await github.closeIfOpen(FAILURE_TITLE, `${kstNow(Date.now())} (한국시간) 갱신이 다시 성공했습니다. ${runUrl}`);
  } else if (command === 'review') {
    const result = JSON.parse(await readFile(option('result'), 'utf8'));
    const branch = option('branch');
    let pullUrl;
    try { // 저장소 설정에서 Actions의 PR 만들기를 허용했을 때만 된다. 안 되면 비교 링크로 대신한다.
      const pull = await github.call('POST', '/pulls', { title: `자료 변경 검토: ${branch}`, head: branch, base: 'main', body: result.summary + FOOTER });
      pullUrl = pull.html_url;
    } catch (e) { console.log(`PR 자동 생성 생략(${e.message}). 이슈에 비교 링크를 남깁니다.`); }
    outcome = await github.openOrComment(REVIEW_TITLE, reviewBody({ result, branch, compareUrl: `${server}/${repo}/compare/main...${branch}?expand=1`, pullUrl, runUrl }));
  } else throw new Error('failure | success | review 중 하나를 주세요');
  console.log(JSON.stringify(outcome));
  return outcome;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch(e => { console.error(e.message); process.exitCode = 1; });
}
