/**
 * miss-judgments — 놓침 후보 판정 저장 (5.1 HR3a, Migration 083)
 *
 * 책임:
 *  - upsertDocVerdict: 사람 턴 묶음 × 문서 하나에 판정(yes·no·unknown)을 남기거나 바꾼다(K4). 처음 판정 때 원문에서
 *    세션·프로젝트·턴 시각·근거 발췌를 옮겨 둔다 — 원문(30일)·세션이 정리돼도 판정과 근거가 365일 남게.
 *  - deleteDocVerdict: 판정 되돌리기(화면 5초 띠).
 *  - listDocVerdicts: 한 문서의 판정 기록(판정 시각 최근순) — 서버 GET /api/docs-health/docs/:docId/cases 의 judged·suggest 원천.
 *  - countJudgedMisses: 기간·프로젝트 안 문서별 판정 "맞음" 수 — 히트율 분모의 판정 놓침(K1, docs-health overview).
 *  - verdictExcerpt: 근거 발췌 규칙(도구 알림 걷기, 공백 하나로, 경로 {path}, 80자).
 *
 * 판정은 캐시하지 않는다 — 매 요청 읽으므로 저장 뒤 다시 읽으면 바로 반영된다.
 * 정리: queries/session/retention.ts SUMMARY_TABLES(365일, hour_ts).
 * 호출자: server routes/docs-health-verdicts.ts, docs-health/overview.ts, (매칭) GET cases.
 * 의존성: payload-codec encodeText·decodeText, runtime/encryption(미리보기와 같은 암호화 규칙).
 */
import type { Database } from 'bun:sqlite';
import { hideSecrets, stripToolNotices } from '@spyglass/types';
import { decodeText, encodeText } from '../../payload-codec';
import { getActiveKey, shouldEncrypt } from '../../runtime/encryption';

export type MissVerdict = 'yes' | 'no' | 'unknown';
export const MISS_VERDICTS: readonly MissVerdict[] = ['yes', 'no', 'unknown'];

export interface DocVerdictKey {
  turn_id: string;
  kind: string;
  name: string;
}

export interface DocVerdictRow {
  turn_id: string;
  session_id: string;
  turn_at: number;
  verdict: MissVerdict;
  judged_at: number;
  /** 판정할 때 남긴 근거 발췌(풀어서 준다). 프롬프트가 없었거나 풀 수 없으면 null. */
  excerpt: string | null;
}

/** 근거 발췌 최대 글자 수(기획 5·9절 — 히트 요약의 80자 발췌). */
export const VERDICT_EXCERPT_MAX = 80;

// 경로로 보는 것: ~/…, ./…, ../…, 두 마디 이상 절대 경로(/a/b), Windows 드라이브 경로. 앞이 공백·따옴표·괄호·줄 처음일 때만 —
// '/commit'(한 마디 슬래시 명령)·'1/2' 는 경로가 아니다.
const PATH_RE = /(^|[\s"'(`])((?:~|\.{1,2})\/\S+|\/[^\s/]+(?:\/[^\s/]+)+\/?|[A-Za-z]:\\\S+)/g;

export function verdictExcerpt(text: string | null | undefined): string | null {
  if (text == null) return null;
  // 사람 글에 붙은 도구 알림(Orca 메일 알림)은 사람이 친 말이 아니다 — 걷어 낸 뒤 자른다(@spyglass/types, 출처 분류와 같은 규칙).
  const flat = stripToolNotices(text).replace(/\s+/g, ' ').trim().replace(PATH_RE, '$1{path}');
  if (flat === '') return null;
  const chars = Array.from(flat);
  return chars.length > VERDICT_EXCERPT_MAX ? `${chars.slice(0, VERDICT_EXCERPT_MAX).join('')}…` : flat;
}

/**
 * 판정을 남기거나 바꾼다. 원문에도 기존 판정에도 없는 턴이면 null(저장하지 않음 — 서버가 404).
 * @throws verdict 가 yes·no·unknown 밖이면
 */
export function upsertDocVerdict(
  db: Database,
  input: DocVerdictKey & { verdict: MissVerdict; judged_at: number },
): DocVerdictRow | null {
  if (!MISS_VERDICTS.includes(input.verdict)) throw new Error(`invalid verdict: ${String(input.verdict)}`);
  const updated = db.run(
    'UPDATE miss_judgments SET verdict = ?, judged_at = ? WHERE turn_id = ? AND kind = ? AND doc = ?',
    [input.verdict, input.judged_at, input.turn_id, input.kind, input.name],
  );
  if (Number(updated.changes ?? 0) === 0) {
    const turn = readTurn(db, input.turn_id);
    if (!turn) return null;
    const enc = turn.excerpt == null ? { value: null, algo: null } : encodeText(turn.excerpt, shouldEncrypt() ? getActiveKey() : null);
    db.run(
      `INSERT INTO miss_judgments (turn_id, kind, doc, session_id, project, turn_at, hour_ts, verdict, excerpt, excerpt_algo, judged_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [input.turn_id, input.kind, input.name, turn.session_id, turn.project, turn.turn_at,
        Math.floor(turn.turn_at / 3_600_000) * 3600, input.verdict, enc.value, enc.algo ?? null, input.judged_at],
    );
  }
  const row = db.query(`${SELECT_ROW} WHERE turn_id = ? AND kind = ? AND doc = ?`).get(input.turn_id, input.kind, input.name) as RawRow | null;
  return row ? toRow(row) : null;
}

/** 판정을 지운다. 지운 행이 있었으면 true. */
export function deleteDocVerdict(db: Database, key: DocVerdictKey): boolean {
  const r = db.run('DELETE FROM miss_judgments WHERE turn_id = ? AND kind = ? AND doc = ?', [key.turn_id, key.kind, key.name]);
  return Number(r.changes ?? 0) > 0;
}

/** 한 문서의 판정 기록 — 판정 시각 최근순. fromTs/toTs(ms)는 턴 시각 기준. */
export function listDocVerdicts(
  db: Database,
  args: { kind: string; name: string; fromTs?: number; toTs?: number },
): DocVerdictRow[] {
  const rows = db.query(
    `${SELECT_ROW} WHERE kind = ? AND doc = ? AND turn_at >= ? AND turn_at <= ? ORDER BY judged_at DESC, turn_id`,
  ).all(args.kind, args.name, args.fromTs ?? 0, args.toTs ?? Number.MAX_SAFE_INTEGER) as RawRow[];
  return rows.map(toRow);
}

/** 기간(턴 시각)·프로젝트 안 문서별 판정 "맞음" 수. 키는 `${kind}:${name}`. */
export function countJudgedMisses(
  db: Database,
  args: { fromTs: number; toTs: number; project?: string | null },
): Map<string, number> {
  const params: Array<string | number> = [args.fromTs, args.toTs];
  let where = "verdict = 'yes' AND turn_at >= ? AND turn_at <= ?";
  if (args.project) {
    where += ' AND project = ?';
    params.push(args.project);
  } else if (args.project === null) where += " AND COALESCE(project, '') = ''";
  const rows = db.query(`SELECT kind, doc, COUNT(*) AS n FROM miss_judgments WHERE ${where} GROUP BY kind, doc`).all(...params) as Array<{ kind: string; doc: string; n: number }>;
  return new Map(rows.map((r) => [`${r.kind}:${r.doc}`, r.n]));
}

// -----------------------------------------------------------------------------

const SELECT_ROW = 'SELECT turn_id, session_id, turn_at, verdict, judged_at, excerpt, excerpt_algo FROM miss_judgments';

type RawRow = Omit<DocVerdictRow, 'excerpt'> & { excerpt: string | null; excerpt_algo: string | null };

function toRow(r: RawRow): DocVerdictRow {
  let excerpt: string | null = null;
  try {
    // 받는 쪽이 낱말로 쪼갠다. 쪼갠 키는 알아볼 수 없다.
    const saved = decodeText(r.excerpt, r.excerpt_algo, getActiveKey());
    excerpt = saved && hideSecrets(saved);
  } catch {
    excerpt = null; // 키가 바뀌었거나 없음 — 판정은 남기고 발췌만 비운다
  }
  return { turn_id: r.turn_id, session_id: r.session_id, turn_at: r.turn_at, verdict: r.verdict, judged_at: r.judged_at, excerpt };
}

/** 원문에서 묶음의 세션·프로젝트·첫 시각·사람 프롬프트 발췌를 읽는다. 원문이 없으면 null. */
function readTurn(db: Database, turnId: string): { session_id: string; project: string | null; turn_at: number; excerpt: string | null } | null {
  const head = db.query(
    `SELECT r.session_id, MIN(r.timestamp) AS turn_at, s.project_name AS project
       FROM requests r LEFT JOIN sessions s ON s.id = r.session_id
      WHERE r.turn_id = ? GROUP BY r.session_id ORDER BY turn_at LIMIT 1`,
  ).get(turnId) as { session_id: string; turn_at: number; project: string | null } | null;
  if (!head) return null;
  const p = db.query(
    "SELECT preview, preview_algo FROM requests WHERE turn_id = ? AND type = 'prompt' ORDER BY timestamp, id LIMIT 1",
  ).get(turnId) as { preview: string | null; preview_algo: string | null } | null;
  let text: string | null = null;
  try {
    text = p ? decodeText(p.preview, p.preview_algo, getActiveKey()) : null;
  } catch {
    text = null;
  }
  return { ...head, excerpt: verdictExcerpt(text) };
}
