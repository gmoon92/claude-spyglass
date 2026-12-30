/**
 * hub-measure/human-prompts.ts — 프롬프트마다 "사람이 친 말인가, 무엇이 넣은 글인가" 를 가려 숫자로 준다(원문 없음).
 *
 * 저장된 출처(requests.prompt_origin, hook/prompt-origin)를 먼저 따르고, human 으로 저장된 것 가운데 다른 기록이나 글의 꼴로
 * 사람이 치지 않았다고 볼 수 있는 것을 더 가른다. 빼지 않고 종류(kind)로 나눈다. 원문이 필요해 Worker 에서만 부른다.
 *
 * DB 에 근거가 없어 typed 로 남는 것: 받아들인 추천 문구, `claude -p` 로 넣은 글, 스크립트가 넣은 말 가운데 아래 표에 없는 꼴.
 *   Claude Code 의 훅 payload 에는 누가 넣었는지가 없다(대화 기록의 origin·promptSource 에만 있다).
 *
 * 외부 노출: getHumanPromptStats, PROMPT_KINDS
 * 호출자: docs-health/compute-worker.ts, routes/hub-measure.ts(종류 이름 검사)
 */
import type { Database } from 'bun:sqlite';
import { ORCA_NUDGE_RE } from '@spyglass/types';
import { listInsertedTexts, MEASURE_MAX_EVENTS, type MeasureQuery, promptsArchived, scanPrompts } from '@spyglass/storage';
import { promptHead, promptInputOf } from '../hook/prompt-origin';

export const PROMPT_KINDS = [
  'typed',             // 사람이 친 글(붙여 넣은 덩어리가 섞여 있어도 친 부분이 있으면 여기)
  'pasted',            // 붙여 넣은 글·그림뿐이고 친 글이 없음
  'scheduled',         // CronCreate·ScheduleWakeup 이 등록한 글과 같음
  'other_session',     // 다른 세션이 보냄 — 메시지 태그, `[허브]` 머리, `terminal send` 명령의 글과 같음
  'hub_script',        // 허브 스크립트가 넣는 문장으로 시작 — 글의 꼴만 본 것이라 사람이 같은 말로 시작해도 여기로 온다
  'orca_notice',       // Orca 메일 알림·메일을 읽으라는 지시
  'hook_output',       // 훅 이름으로 시작하는 훅 출력
  'task_notification', // 백그라운드 작업 알림
  'local_command',     // 로컬 명령(`! …`) 안내문·출력
  'compact_summary',   // 압축 뒤 이어쓰기 요약
  'auto',              // 자동으로 저장됐지만 위 어느 것도 아님
  'unknown',           // 저장된 출처가 보류이거나 원문을 읽지 못함
] as const;
export type PromptKind = (typeof PROMPT_KINDS)[number];

export interface HumanPromptRow {
  at: number;
  session_id: string;
  /** 세션 안 턴 번호. 턴을 모르면 null. */
  turn: number | null;
  /** 세션 태그 그대로 — null 은 태그가 없다는 뜻이지 메인이라는 뜻이 아니다. */
  hub_role: string | null;
  kind: PromptKind;
  /** 전체 글자 수. 원문을 읽지 못하면 null. */
  chars: number | null;
  /** 사람이 친 글자 수 — typed 만 세고(붙여 넣은 덩어리·그림 표시·Orca 알림은 뺀다) 나머지 종류는 0. 원문을 읽지 못하면 null. */
  typed_chars: number | null;
}

export interface HumanPromptStats {
  /** 조건에 맞는 전체 수와 종류별 합 — kind 조건·행 상한과 상관없이 모두 센다. */
  prompts: number;
  sessions: number;
  by_kind: Partial<Record<PromptKind, { prompts: number; chars: number; typed_chars: number }>>;
  /** 오래된 순. */
  rows: HumanPromptRow[];
  /** true 면 rows 뒤가 잘렸다 — 기간을 나눠 다시 부른다. */
  truncated: boolean;
  archived_rows_skipped: boolean;
}

const SESSION_TAG = /^(<(cross-session|teammate|agent)-message\b|\[Cross-session |\[허브\])/;
const HOOK_OUTPUT = /^(<user-prompt-submit-hook>|(PreToolUse|PostToolUse|UserPromptSubmit|SessionStart|SubagentStop|Stop)(:\S+)? hook\b)/;
/** 허브의 실측 추출 기준(기계가 넣은 말)과 같은 목록이다. */
const HUB_SCRIPT = /^(메인이 보내는 dispatch|감독 tick:|메인이다[.,]|\S{1,6}팀장이다\. 메일함|너는 (Orca )?(메인|main)|새 Orca 메일|새 메일 확인|직전 턴이 끊겼|메일함에 새 메일)/;
const PASTED = /<pasted_content\b[^>]*>[\s\S]*?<\/pasted_content\b[^>]*>|\[Image[^\]]*\]/g;
/** 보낸 명령과 받은 글을 맞춰 볼 시간 차이. */
const SENT_WITHIN_MS = 10 * 60 * 1000;
/** 이보다 짧은 글은 우연히 같을 수 있어 맞추지 않는다. */
const SENT_MIN_CHARS = 8;

const squash = (text: string): string => text.replace(/\s+/g, '');
/** 명령 안의 글은 따옴표 처리로 뒤가 달라질 수 있어 앞 40자만 맞춘다. */
const sentKey = (text: string): string => squash(text).slice(0, 40);
/** 글자 수(코드 포인트) — 이모지를 둘로 세지 않는다. */
const countChars = (text: string): number => {
  let n = 0;
  for (const _ of text) n++;
  return n;
};

function autoKind(head: string): PromptKind {
  if (head.startsWith('<task-notification') || head.startsWith('[SYSTEM NOTIFICATION')) return 'task_notification';
  if (head.startsWith('<local-command')) return 'local_command';
  if (head.startsWith('This session is being continued')) return 'compact_summary';
  return /\borca\s+orchestration\s+check\b/.test(head) ? 'orca_notice' : 'auto';
}

export function getHumanPromptStats(db: Database, q: MeasureQuery): HumanPromptStats {
  const inserted = listInsertedTexts(db, q);
  /** 글 → 가장 이른 등록 시각. */
  const scheduled = new Map<string, number>();
  for (const s of inserted.scheduled) {
    const key = squash(s.text);
    scheduled.set(key, Math.min(s.at, scheduled.get(key) ?? Infinity));
  }
  const sent = new Map<string, Array<{ at: number; session_id: string }>>();
  for (const s of inserted.sent) {
    const key = sentKey(s.text);
    if (key.length < SENT_MIN_CHARS) continue;
    const list = sent.get(key);
    if (list) list.push(s);
    else sent.set(key, [s]);
  }

  const kindOf = (p: { at: number; session_id: string; stored_origin: string | null; stored_instruction: string | null }, text: string, typed: string): PromptKind => {
    const head = promptHead(text);
    if ((scheduled.get(squash(text)) ?? Infinity) < p.at) return 'scheduled';
    const { origin, instruction } = promptInputOf(p, text);
    if (instruction) return instruction === 'peer' ? 'other_session' : 'scheduled';
    if (origin === 'auto') return autoKind(head);
    if (origin !== 'human') return 'unknown';
    if (SESSION_TAG.test(head)) return 'other_session';
    if (sent.get(sentKey(text))?.some((s) => s.session_id !== p.session_id && Math.abs(s.at - p.at) <= SENT_WITHIN_MS)) return 'other_session';
    if (HUB_SCRIPT.test(head)) return 'hub_script';
    if (HOOK_OUTPUT.test(head)) return 'hook_output';
    return typed === '' ? 'pasted' : 'typed';
  };

  const wanted = q.kinds ? new Set(q.kinds) : null;
  const sessions = new Set<string>();
  const byKind: HumanPromptStats['by_kind'] = {};
  const rows: HumanPromptRow[] = [];
  let prompts = 0;
  let truncated = false;
  for (const { text, stored_origin, stored_instruction, ...p } of scanPrompts(db, q)) {
    const typed = text?.replace(PASTED, '').replace(ORCA_NUDGE_RE, '').trim() ?? '';
    const kind = text === null ? 'unknown' : kindOf({ ...p, stored_origin, stored_instruction }, text, typed);
    const chars = text === null ? null : countChars(text);
    const typedChars = text === null ? null : kind === 'typed' ? countChars(typed) : 0;
    prompts++;
    sessions.add(p.session_id);
    const sum = (byKind[kind] ??= { prompts: 0, chars: 0, typed_chars: 0 });
    sum.prompts++;
    sum.chars += chars ?? 0;
    sum.typed_chars += typedChars ?? 0;
    if (wanted && !wanted.has(kind)) continue;
    if (rows.length === MEASURE_MAX_EVENTS) truncated = true;
    else rows.push({ ...p, kind, chars, typed_chars: typedChars });
  }
  return { prompts, sessions: sessions.size, by_kind: byKind, rows, truncated, archived_rows_skipped: promptsArchived(db, q) };
}
