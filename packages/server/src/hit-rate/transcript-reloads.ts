/**
 * hit-rate/transcript-reloads.ts — 대화 기록 파일에서 압축 뒤 다시 실린 스킬을 찾는다
 *
 * 프록시를 거치지 않은 대화는 요청의 본문이 없다. Claude Code 는 다시 실은 스킬을 대화 기록 파일에도 한 줄(invoked_skills)로 적는다.
 * 그 줄의 시각은 압축이 끝났다는 표시보다 앞설 수 있다.
 *
 * 호출자: hit-rate/service.ts(문서 건강 Worker 안).
 */
import { readFileSync, statSync } from 'node:fs';
import type { Database } from 'bun:sqlite';
import { getTranscriptPath, type CompactionSpan } from '@spyglass/storage';

/** 이보다 큰 파일은 읽지 않는다. 그 대화는 모르는 것으로 둔다. */
const SIZE_MAX = 256 * 1024 * 1024;
const MARK = '"type":"invoked_skills"';

interface Reload { at: number; names: ReadonlySet<string> }

/** 파일이 그대로면 다시 읽지 않는다. */
const memo = new Map<string, { stamp: string; reloads: Reload[] }>();

/** @returns 그 압축이 다시 실은 스킬의 이름. 파일이 없거나 적힌 줄이 없으면 null. */
export function reloadedInTranscript(db: Database, sessionId: string, compaction: CompactionSpan, before: number): ReadonlySet<string> | null {
  const path = getTranscriptPath(db, sessionId);
  return path ? reloadsOf(path).findLast((r) => r.at >= compaction.from && r.at <= before)?.names ?? null : null;
}

function reloadsOf(path: string): Reload[] {
  try {
    const { size, mtimeMs } = statSync(path);
    const stamp = `${size} ${mtimeMs}`;
    const known = memo.get(path);
    if (known?.stamp === stamp) return known.reloads;
    const reloads = size > SIZE_MAX ? [] : readReloads(readFileSync(path));
    memo.set(path, { stamp, reloads });
    return reloads;
  } catch {
    return []; // 오래된 대화의 파일은 Claude Code 가 지운다
  }
}

function readReloads(file: Buffer): Reload[] {
  const out: Reload[] = [];
  for (let i = file.indexOf(MARK); i >= 0; i = file.indexOf(MARK, i + MARK.length)) {
    const end = file.indexOf(10, i);
    const line = file.toString('utf8', file.lastIndexOf(10, i) + 1, end < 0 ? file.length : end);
    try {
      const o = JSON.parse(line) as { type?: string; isSidechain?: boolean; timestamp?: string; attachment?: { type?: string; skills?: Array<{ name?: string }> } };
      if (o.type !== 'attachment' || o.attachment?.type !== 'invoked_skills' || o.isSidechain || !o.timestamp) continue;
      out.push({ at: Date.parse(o.timestamp), names: new Set((o.attachment.skills ?? []).flatMap((s) => s.name ?? [])) });
    } catch {
      // 쓰는 중이라 덜 적힌 줄
    }
  }
  return out;
}
