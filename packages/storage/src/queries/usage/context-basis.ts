/**
 * queries/usage/context-basis.ts — 대화의 호출마다 컨텍스트를 무엇으로 나눌지. 찬 몫을 내는 곳은 모두 이것으로 나눈다.
 *
 * 기준을 넘기고도 압축되지 않은 대화(이어 연 것, 예약 작업)는 다음 압축까지 모델의 한도로 나눈다. 그사이에 토큰이 조금
 * 줄어도 기준으로 돌아가지 않는다 — 몫은 압축에서만 내려가야 한다.
 * 호출자: queries/picture-talk.ts, compaction.ts, metrics anomaly.ts와 router.ts, server routes/sessions.ts
 */
import type { Database } from 'bun:sqlite';
import type { ContextBasis } from '@spyglass/types';
import { basisOf, claudeVersion } from '../../domain/context-basis';
import { getModelMaxTokens, getModelOwnLimit } from '../../domain/model-limits';
import { compactRules } from '../../runtime/compact-rules';
import { getCompactionCuts } from '../event';
import { talkVersionReader } from '../talk-versions';
import { mainCallReader } from './talk-calls';

export interface BasisCall {
  at: number;
  model: string | null;
  beta: string | null;
  /** 그때의 Claude Code 버전. 사용량 수집의 이름표 그대로여도 된다. 모르면 대화 기록 파일에서 적어 둔 것을 쓴다. */
  version: string | null;
  tokens: number;
}

export interface TalkBasis {
  of: (call: BasisCall) => ContextBasis;
  /** 그때가 몇 번째 압축 뒤인지. */
  partOf: (at: number) => number;
}

/** 대화 하나의 기준. 여러 호출을 물으면 한 번 만들어 쓴다. */
export function talkBasis(db: Database, sessionId: string): TalkBasis {
  let rules: ReturnType<typeof compactRules> | undefined;
  const over = new Map<number, number[]>();
  let cuts: number[] | undefined;
  let versionAt: ReturnType<typeof talkVersionReader> | undefined;

  /** 이 기준을 넘긴 본체 호출의 때. 좁은 표에서 이 대화의 행만 읽고, 넘긴 것만 본체인지 묻는다. */
  const passedAt = (max: number): number[] => {
    let found = over.get(max);
    if (!found) {
      const isMain = mainCallReader(db);
      const rows = db.query(`SELECT call_key, ts, agent_id FROM api_calls
        WHERE session_id = ? AND agent_id = '' AND tokens_input + cache_creation_tokens + cache_read_tokens > ?`).all(sessionId, max) as Array<{ call_key: string; ts: number; agent_id: string }>;
      over.set(max, found = rows.filter((c) => isMain(c) !== null).map((c) => c.ts));
    }
    return found;
  };
  const partOf = (at: number): number => (cuts ??= getCompactionCuts(db, sessionId)).filter((cut) => cut < at).length;
  const hasPassed = (at: number, max: number): boolean => {
    const passed = passedAt(max);
    return passed.length > 0 && passed.some((ts) => partOf(ts) === partOf(at));
  };

  const of = ({ at, model, beta, version, tokens }: BasisCall): ContextBasis => {
    const full = Math.max(getModelMaxTokens(db, model, beta), tokens);
    const basis = basisOf(
      { model: model ?? '', version: claudeVersion(version) ?? (versionAt ??= talkVersionReader(db, sessionId))(at) },
      { own: getModelOwnLimit(db, model ?? '', beta), full },
      rules ??= rulesOf(db, sessionId),
    );
    // 모델의 한도보다 작은 기준만 넘길 수 있다.
    return basis.max < full && (tokens > basis.max || hasPassed(at, basis.max)) ? { max: full, why: basis.why === 'unknown' ? 'unknown' : 'model' } : basis;
  };
  return { of, partOf };
}

/** 첫 기록의 폴더가 대화를 연 폴더다. 그 뒤의 cwd 는 명령을 따라 옮겨 다닌다. */
function rulesOf(db: Database, sessionId: string): ReturnType<typeof compactRules> {
  const first = db.query(`SELECT cwd, transcript_path AS path FROM claude_events
    WHERE session_id = ? AND cwd IS NOT NULL ORDER BY timestamp LIMIT 1`).get(sessionId) as { cwd: string; path: string | null } | null;
  return compactRules(first?.cwd ?? null, claudeHomeOf(first?.path ?? null));
}

/** 대화 글의 자리(<설정 폴더>/projects/<폴더>/<대화>.jsonl)에서 안다. */
export const claudeHomeOf = (transcript: string | null): string | null => /^(\/.+)\/projects\/[^/]+\/[^/]+\.jsonl$/.exec(transcript ?? '')?.[1] ?? null;
