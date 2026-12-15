// Vercel 예약 함수(하루 1번, vercel.json crons): GET /api/data-watchdog
// 자료 자동 갱신(GitHub Actions, .github/workflows/data-refresh.yml)이 조용히 멈췄는지 바깥에서 확인한다.
// GitHub 예약 작업은 실패 없이 아예 안 돌 수 있다(60일 비활동 자동 꺼짐, 혼잡 시 건너뜀). 그러면 실패 알림도 오지 않으므로 여기서 잡는다.
// - 문제(예약이 비활동으로 꺼짐, 30시간 넘게 성공한 실행 없음)가 있으면 의견함 저장소(FEEDBACK_GITHUB_REPO, 기본 tk2026mainq/mimipa-feedback)에
//   '[자료 갱신 감시]' 이슈를 연다(FEEDBACK_GITHUB_TOKEN, 이미 있는 Issues 쓰기 토큰). 다시 정상이 되면 그 이슈를 닫는다.
// - CRON_SECRET 환경 변수가 있으면 Vercel이 보내는 Authorization 헤더가 맞을 때만 실행한다.
// - 워크플로가 아직 main에 없으면(병합 전) 아무것도 하지 않는다.
export const WATCH_TITLE = '[자료 갱신 감시] 병무청 자료 자동 갱신이 멈췄습니다';
export const MAX_SILENCE_MS = 30 * 3_600_000;
const DEFAULT_REPO = 'tk2026mainq/project-mimipa', DEFAULT_FEEDBACK_REPO = 'tk2026mainq/mimipa-feedback', WORKFLOW = 'data-refresh.yml';
const kst = ms => new Date(ms + 9 * 3_600_000).toISOString().slice(0, 16).replace('T', ' ');

export function createWatchdog({ fetchImpl = fetch, now = Date.now } = {}) {
  async function github(path, token, init = {}) {
    const headers = { Accept: 'application/vnd.github+json', 'X-GitHub-Api-Version': '2022-11-28', 'User-Agent': 'mimipa-data-watchdog', 'Content-Type': 'application/json' };
    const send = auth => fetchImpl(`https://api.github.com${path}`, { ...init, headers: { ...headers, ...(auth ? { Authorization: `Bearer ${auth}` } : {}) }, signal: AbortSignal.timeout(10_000) });
    let response = await send(token);
    // 의견함 토큰이 공개 저장소 읽기를 못 하면 토큰 없이 다시 읽는다(공개 저장소라 읽기는 열려 있음).
    if (token && !init.method && (response.status === 401 || response.status === 403)) response = await send('');
    return response;
  }

  async function check(env) {
    const repo = env.DATA_REFRESH_REPO || DEFAULT_REPO;
    const token = typeof env.FEEDBACK_GITHUB_TOKEN === 'string' ? env.FEEDBACK_GITHUB_TOKEN.trim() : '';
    const workflow = await github(`/repos/${repo}/actions/workflows/${WORKFLOW}`, token);
    if (workflow.status === 404) return { installed: false, problems: [] };
    if (!workflow.ok) throw new Error(`워크플로 조회 실패 ${workflow.status}`);
    const { state } = await workflow.json();
    const runs = await github(`/repos/${repo}/actions/workflows/${WORKFLOW}/runs?branch=main&status=success&per_page=1&exclude_pull_requests=true`, token);
    if (!runs.ok) throw new Error(`실행 기록 조회 실패 ${runs.status}`);
    const lastSuccess = (await runs.json()).workflow_runs?.[0];
    const lastSuccessAt = lastSuccess ? Date.parse(lastSuccess.updated_at) : null;
    const problems = [];
    if (state === 'disabled_inactivity') problems.push('저장소에 60일 동안 활동이 없어 GitHub가 예약 작업을 껐습니다. Actions 탭에서 "자료 자동 갱신"을 열고 Enable workflow를 누르세요.');
    else if (state !== 'active' && state !== 'disabled_manually') problems.push(`예약 작업 상태가 '${state}'입니다.`);
    if (state !== 'disabled_manually') {
      if (lastSuccessAt === null) problems.push('성공한 갱신 실행이 아직 한 번도 없습니다.');
      else if (now() - lastSuccessAt > MAX_SILENCE_MS) problems.push(`마지막 성공이 ${kst(lastSuccessAt)}(한국시간)로 30시간이 넘었습니다.`);
    }
    return { installed: true, repo, state, lastSuccessAt: lastSuccessAt && new Date(lastSuccessAt).toISOString(), lastRunUrl: lastSuccess?.html_url ?? null, problems };
  }

  async function report(env, result) {
    const token = typeof env.FEEDBACK_GITHUB_TOKEN === 'string' ? env.FEEDBACK_GITHUB_TOKEN.trim() : '';
    if (!token) return 'no-token';
    const repo = (typeof env.FEEDBACK_GITHUB_REPO === 'string' && env.FEEDBACK_GITHUB_REPO.trim()) || DEFAULT_FEEDBACK_REPO;
    const listed = await github(`/repos/${repo}/issues?state=open&per_page=100`, token);
    if (!listed.ok) throw new Error(`이슈 목록 실패 ${listed.status}`);
    const open = (await listed.json()).find(issue => !issue.pull_request && issue.title === WATCH_TITLE);
    const post = (path, body, method = 'POST') => github(`/repos/${repo}${path}`, token, { method, body: JSON.stringify(body) });
    if (result.problems.length) {
      if (open) return 'already-open'; // 같은 알림을 매일 반복하지 않는다.
      const actions = `https://github.com/${result.repo}/actions/workflows/${WORKFLOW}`;
      const body = [`${kst(now())}(한국시간) 확인 결과 병무청 자료 자동 갱신이 멈춘 것 같습니다. 사이트는 마지막 사본을 그대로 보여 줍니다.`, '',
        ...result.problems.map(p => `- ${p}`), '', `- 실행 기록: ${actions}`, result.lastRunUrl ? `- 마지막 성공 실행: ${result.lastRunUrl}` : null,
        '', '다시 성공하면 이 이슈는 다음 확인 때 자동으로 닫힙니다. 대처법: 저장소 docs/05_데이터수집.md의 \'자동 갱신\'.'].filter(line => line !== null).join('\n');
      const created = await post('/issues', { title: WATCH_TITLE, body });
      if (!created.ok) throw new Error(`이슈 만들기 실패 ${created.status}`);
      return 'opened';
    }
    if (!open) return 'none';
    await post(`/issues/${open.number}/comments`, { body: `${kst(now())}(한국시간) 다시 정상입니다. 마지막 성공: ${result.lastSuccessAt ? kst(Date.parse(result.lastSuccessAt)) : '-'}` });
    const closed = await post(`/issues/${open.number}`, { state: 'closed', state_reason: 'completed' }, 'PATCH');
    if (!closed.ok) throw new Error(`이슈 닫기 실패 ${closed.status}`);
    return 'closed';
  }

  return async function handler(request, env = process.env) {
    const headers = { 'Cache-Control': 'no-store' };
    const secret = typeof env.CRON_SECRET === 'string' ? env.CRON_SECRET.trim() : '';
    if (secret && request.headers.get('authorization') !== `Bearer ${secret}`) return Response.json({ ok: false, reason: 'unauthorized' }, { status: 401, headers });
    try {
      const result = await check(env);
      const alert = result.installed ? await report(env, result) : 'not-installed';
      return Response.json({ ok: true, healthy: result.problems.length === 0, ...result, alert }, { headers });
    } catch (error) {
      console.error(`data-watchdog: ${error.message}`);
      return Response.json({ ok: false, reason: 'check-failed' }, { status: 502, headers });
    }
  };
}

const handler = createWatchdog();
export const GET = request => handler(request);
