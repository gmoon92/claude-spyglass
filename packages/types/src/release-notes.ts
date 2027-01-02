/**
 * release-notes.ts — 「바뀐 내용 보기」가 여는 주소.
 *
 * 5.9.0 부터 배포 노트 파일 하나에 네 언어의 절이 있다(scripts/check-release-notes.mjs 가 태그를 만들기 전에 확인한다).
 *   배포 페이지(releases/tag)는 제목에 주소를 만들지 않아, 태그에 든 파일의 절을 연다.
 *   그 전의 판에는 네 절이 없어 배포 페이지를 연다.
 */
import type { Lang } from './i18n';

export const REPO_URL = 'https://github.com/gmoon92/claude-spyglass';

/** 배포 노트의 `## ` 제목에 GitHub 가 붙이는 자리 이름(영어는 소문자). 제목을 바꾸면 이미 나간 앱의 링크가 끊긴다. */
const PLACE: Readonly<Record<Lang, string>> = { en: 'english', ko: '한국어', ja: '日本語', zh: '简体中文' };
const FIRST_WITH_SECTIONS = [5, 9, 0];

/** 버전이 아니면 null. 모르는 언어면 영어 절을 연다. */
export function releaseNotesUrl(version: string | null | undefined, lang: string): string | null {
  const parts = /^v?(\d+)\.(\d+)\.(\d+)$/.exec(version?.trim() ?? '')?.slice(1).map(Number);
  if (!parts) return null;
  const tag = `v${parts.join('.')}`;
  const newer = parts.map((n, i) => n - FIRST_WITH_SECTIONS[i]).find((d) => d !== 0) ?? 0;
  if (newer < 0) return `${REPO_URL}/releases/tag/${tag}`;
  const place = PLACE[lang as Lang] ?? PLACE.en;
  return `${REPO_URL}/blob/${tag}/docs/releases/${tag}.md#${encodeURIComponent(place)}`;
}
