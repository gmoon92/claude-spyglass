/**
 * trim/records.ts — 「다듬기」의 기록 쪽: 사용되지 않은 도구의 서버, 시간을 초과한 훅, 길어진 대화, 반복되는 문제.
 *
 * 기준은 이미 있는 셈의 것이다: 훅과 도구는 storage getHookTools, 문제는 getAgain.
 * 조회 Worker 에서 돈다(routes/trim-records.ts). DB 에 쓰지 않는다.
 */
import type { Database } from 'bun:sqlite';
import { getAgain, getHookTools, listTrimSeen, recordedSince, serverGoneSince, serverUseDays, talksWithServer, useWindowStart, wantedAgain } from '@spyglass/storage';
import type { ContextBasis, LongTalksResponse } from '@spyglass/types';
import { QUIET_DAYS, type Fate } from './seen';

const DAY_MS = 86_400_000;
const LOADED_MS = 7 * DAY_MS;
const RAW_MS = 29 * DAY_MS;
/** 한 대화에서만 빠진 것은 연결이 잠깐 안 된 것일 수 있다. */
const GONE_TALKS = 2;
const CELLS = 30;

export interface TrimServer {
  name: string;
  days: number;
  days_30: number;
  last: string | null;
  /** 30일 동안 지켜보았고 그동안 사용되지 않은 서버만. tokens 는 이 서버가 실린 대화에서 요청마다의 것. */
  unused: { talks: number; tokens: number | null } | null;
}
export interface TrimRecords {
  since: string;
  /** 훅과 도구를 아직 모으는 중. */
  filling: boolean;
  servers: TrimServer[];
  hooks: Array<{ id: string; name: string; times: number; wait_ms: number | null }>;
  long: Array<{ id: string; name: string; full: number; basis: ContextBasis }>;
  problems: Array<{ id: string; name: string; days: number; clear: number; stopped: boolean }>;
  /** trim_seen 의 key → 지금. */
  fates: Record<string, Fate>;
}

/** @param long 길어진 대화. 기준은 「오늘 사용량」의 것이라 그쪽이 읽어 준다(routes/usage-today readLongTalks). */
export function trimRecords(db: Database, long: LongTalksResponse['rows'], now: number): TrimRecords {
  const tools = getHookTools(db, now);
  const first = new Date(useWindowStart(now)).toLocaleDateString('en-CA');
  // 끈 서버도 전에 실린 기록은 30일 남는다.
  const offSince = new Map(tools.servers.flatMap((s) => { const at = s.name === null ? null : serverGoneSince(db, s.name, GONE_TALKS); return at === null ? [] : [[s.name!, at] as const]; }));
  const servers = tools.servers.flatMap((s): TrimServer[] => {
    if (s.name === null || offSince.has(s.name)) return [];
    const days = serverUseDays(db, s.name);
    const talks = talksWithServer(db, s.name).filter((t) => t.at >= now - LOADED_MS).length;
    // s.tokens 는 모든 대화의 평균이다. 실린 대화에서의 것으로 되돌린다.
    const tokens = s.tokens === null || s.left_out > 0 || talks === 0 ? null : Math.round((s.tokens * tools.talks) / talks);
    return [{ name: s.name, days: days.length, days_30: days.filter((d) => d >= first).length, last: days.at(-1) ?? null, unused: s.uses === 0 && s.since === null && talks > 0 ? { talks, tokens } : null }];
  });
  const loaded = new Set(servers.map((s) => s.name));
  return {
    since: recordedSince(db, now), filling: tools.filling, servers,
    hooks: tools.hooks.filter((h) => h.late > 0).map((h) => {
      const late = h.slow.filter((s) => s.late);
      // 오래 걸린 것 몇 개만 온다. 초과한 것이 모두 그 안에 있을 때만 더한다.
      return { id: h.id, name: h.name, times: h.late, wait_ms: late.length === h.late ? late.reduce((a, s) => a + s.ms, 0) : null };
    }),
    long: long.filter((t) => t.stage !== null).map((t) => ({ id: t.sessionId, name: t.name, full: t.share, basis: t.basis })),
    problems: getAgain(db, now).rows.flatMap((r) => {
      const name = r.name ?? r.door_at?.line ?? r.door_at?.doc.name ?? null;
      return name === null ? [] : [{ id: r.id, name, days: r.days, clear: Math.min(CELLS, r.clear), stopped: r.stopped }];
    }),
    fates: Object.fromEntries(listTrimSeen(db).filter((r) => r.kind === 'unused-tool').map((r): [string, Fate] => {
      const at = offSince.get(r.name) ?? null;
      // 실렸던 기록이 30일 뒤 지워지면 더는 견줄 수 없다. 이미 적은 것을 그대로 둔다.
      if (at === null) return [r.key, { now: loaded.has(r.name) ? 'here' : 'unknown' }];
      const gone = r.gone_at ?? at;
      return [r.key, { now: 'gone', at: gone, to: null, wanted: now - gone > RAW_MS ? null : wantedAgain(db, gone, QUIET_DAYS, { server: r.name }) }];
    })),
  };
}
