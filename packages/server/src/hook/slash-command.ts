/**
 * hook 모듈 — UserPromptSubmit prompt에서 슬래시 커맨드 이름 추출
 *
 * 책임:
 *  - 사용자가 문서(스킬·명령)를 `/이름` 으로 직접 불렀는지 가려 `requests.slash_command`(024)에 남길 이름을 정한다.
 *  - 훅 prompt 에는 사용자가 친 글자가 그대로 온다(`/commit 메시지`). transcript 의 `<command-name>` 태그는
 *    훅에 오지 않아, 태그만 찾던 예전 규칙은 0건이었다(4.17 DF4, ADR-008 결정 4).
 *
 * 규칙(M1 — 오탐 0 이 히트율의 전제):
 *  - 후보: 첫 줄이 `/이름 인자` 꼴(앞 공백 허용). 이름 뒤는 공백이나 줄 끝 — `/Users/x` 처럼 `/` 가 다시 오면 경로라 아니다.
 *    `<command-name>` 태그가 있으면 그것도 후보(transcript 를 거친 입력과 호환).
 *  - 저장: 그 이름이 카탈로그(meta_documents, 스킬·명령, 지워지지 않음)에 있을 때만. 폴더 이름으로 불렀으면 그 문서의 이름을 남긴다. `/login`·`/clear` 같은
 *    내장 명령은 문서가 아니라 히트율 대상이 아니다.
 *
 * 외부 노출:
 *  - extractSlashCommand(prompt): 후보 이름(카탈로그 확인 전, 순수 함수) 또는 null
 *  - resolveSlashCommand(db, prompt): 카탈로그에 있는 이름 또는 null
 *  - catalogDocName(db, called): 부른 이름(문서 이름이나 폴더 이름)의 문서 이름 또는 null
 *
 * 대체 수단: UserPromptExpansion 이 오면 그 이름이 먼저다(prompt-expansion.ts — 있으면 쓰고 없으면 이 정규식).
 *
 * 호출자:
 *  - handlers/user-prompt-submit.handler.ts(새 행), slash-command-backfill.ts(이전 행), prompt-expansion.ts(카탈로그 확인)
 *
 * 의존성: bun:sqlite(카탈로그 조회)
 */

import type { Database } from 'bun:sqlite';
import { slashAliases } from '@spyglass/storage';

const COMMAND_NAME_RE = /<command-name>\s*\/?([^<\s]+)\s*<\/command-name>/;
/** 첫 줄 `/이름` — 이름 글자는 스킬 이름 규칙(영숫자·`:`·`_`·`-`), 뒤는 공백이나 끝(`/` 가 오면 경로). */
const FIRST_LINE_RE = /^\/([A-Za-z0-9][A-Za-z0-9:_-]*)(?=\s|$)/;

/**
 * prompt 에서 직접 호출 후보 이름(선행 `/` 없음). 카탈로그는 보지 않는다 — 저장할 값은 resolveSlashCommand.
 *  - 첫 줄 `/이름 인자`(앞 공백 허용, 경로 제외)
 *  - 없으면 `<command-name>/이름</command-name>` 태그(첫 번째)
 */
export function extractSlashCommand(prompt: string | undefined | null): string | null {
  if (!prompt) return null;
  const firstLine = prompt.split('\n', 1)[0].trimStart();
  const direct = FIRST_LINE_RE.exec(firstLine);
  if (direct) return direct[1];
  const m = prompt.match(COMMAND_NAME_RE);
  if (!m) return null;
  const name = m[1].trim();
  return name.length > 0 ? name : null;
}

const SQL_IN_CATALOG = `
  SELECT 1 FROM meta_documents
  WHERE name = ? AND type IN ('skill', 'command') AND deleted_at IS NULL
  LIMIT 1
`;

/**
 * 부른 이름의 문서 이름. 카탈로그(스킬·명령, 지워지지 않음)에 그 이름이 있으면 그대로, 폴더 이름이면 그 문서의 이름, 아니면 null.
 * 같은 폴더 이름의 문서가 둘이면 어느 것인지 몰라 null 이다.
 * prompt-expansion.ts 도 쓴다.
 */
export function catalogDocName(db: Database, called: string): string | null {
  if (db.query(SQL_IN_CATALOG).get(called) !== null) return called;
  const alias = slashAliases(db).get(called);
  return alias?.sure ? alias.docs[0]!.name : null;
}

/** 저장할 slash_command — 후보가 카탈로그(스킬·명령)에 있을 때만 그 문서의 이름, 아니면 null. */
export function resolveSlashCommand(db: Database, prompt: string | undefined | null): string | null {
  const name = extractSlashCommand(prompt);
  return name ? catalogDocName(db, name) : null;
}
