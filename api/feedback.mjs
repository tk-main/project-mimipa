// Vercel 서버리스 함수: /api/feedback — 지인 피드백을 비공개 GitHub 저장소(기본 tk-main/mimipa-feedback)에 이슈로 넘긴다(relay/feedback.mjs).
// 토큰은 Vercel 환경 변수 FEEDBACK_GITHUB_TOKEN에만 둔다. 코드·브라우저에는 노출되지 않는다.
import { createFeedback } from '../relay/feedback.mjs';

const handle = createFeedback();

function feedback(request) {
  const self = new URL(request.url).origin;
  return handle(request, {
    FEEDBACK_GITHUB_TOKEN: process.env.FEEDBACK_GITHUB_TOKEN,
    FEEDBACK_GITHUB_REPO: process.env.FEEDBACK_GITHUB_REPO,
    // 어떤 배포에서 받은 피드백인지 함께 적기 위한 Vercel 시스템 변수(비밀 아님).
    VERCEL_GIT_COMMIT_SHA: process.env.VERCEL_GIT_COMMIT_SHA,
    VERCEL_GIT_COMMIT_REF: process.env.VERCEL_GIT_COMMIT_REF,
    VERCEL_GIT_REPO_OWNER: process.env.VERCEL_GIT_REPO_OWNER,
    VERCEL_GIT_REPO_SLUG: process.env.VERCEL_GIT_REPO_SLUG,
    VERCEL_ENV: process.env.VERCEL_ENV,
    ALLOWED_ORIGINS: [self, process.env.ALLOWED_ORIGINS].filter(Boolean).join(','),
    CLIENT_IP: request.headers.get('x-real-ip') || request.headers.get('x-forwarded-for')?.split(',')[0].trim() || 'unknown',
  });
}

export const GET = feedback;
export const POST = feedback;
