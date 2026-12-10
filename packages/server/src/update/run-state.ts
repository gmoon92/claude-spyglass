/**
 * update/run-state.ts — [지금 업데이트] 실행 기록 `<home>/run/update.json`.
 *
 * 왜 파일인가: 업데이트는 서버를 다시 시작한다. 진행 단계·실패·완료를 메모리에 두면 다시 시작하는 순간 사라지고,
 *   brew 채널은 detached 실행기(별도 프로세스)가 단계를 진행한다. 둘이 같은 파일을 쓴다.
 *   사용자 설정이 아니다(내재화 원칙) — 실행 정보(run/server.json)와 같은 폴더의 상태 기록이다.
 *
 * 쓰는 쪽: routes/version.ts POST /api/update(git), update/brew-self-update.ts 실행기(brew).
 * 읽는 쪽: update/decide.ts(GET /api/version 의 update 묶음).
 */
import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { configHome } from '@spyglass/types';
import type { UpdateFailReason, UpdatePhase } from '@spyglass/types';
import type { UpdateChannel } from '../runtime/install-layout';

export interface UpdateRunRecord {
  /** 올리려는 버전(v 없음, '4.16.2'). */
  target: string;
  /** 시작할 때 실행 중이던 버전(v 없음). */
  from: string;
  channel: UpdateChannel;
  /** 진행 단계, 또는 끝(done)·실패(failed). */
  phase: UpdatePhase | 'done' | 'failed';
  startedAt: number;
  /** 마지막으로 단계가 바뀐 시각 — 다시 시작 90초 판정·멈춘 실행기 판정의 기준. */
  updatedAt: number;
  failure?: { reason: UpdateFailReason; log: string[] };
}

/** 실행 기록 경로 — 호출 때마다 SPYGLASS_HOME 을 다시 본다(테스트 격리). */
export function updateRunPath(): string {
  return join(configHome(), 'run', 'update.json');
}

/** 실행기 출력 로그 — 실패 "자세히" 의 출처. */
export function updateLogPath(): string {
  return join(configHome(), 'run', 'update.log');
}

/** 로그 끝 n줄. 없으면 []. */
export function readUpdateLogTail(path: string = updateLogPath(), n = 40): string[] {
  try {
    return tailLines(readFileSync(path, 'utf8'), n);
  } catch {
    return [];
  }
}

/** 기록을 읽는다. 없거나 깨졌으면 null. */
export function readUpdateRun(path: string = updateRunPath()): UpdateRunRecord | null {
  try {
    const v = JSON.parse(readFileSync(path, 'utf8')) as Partial<UpdateRunRecord>;
    if (typeof v.target !== 'string' || typeof v.from !== 'string' || typeof v.phase !== 'string') return null;
    if (typeof v.startedAt !== 'number' || typeof v.updatedAt !== 'number') return null;
    return v as UpdateRunRecord;
  } catch {
    return null;
  }
}

/** 기록을 원자적으로 쓴다(임시 파일 → rename). 실패해도 업데이트 자체는 막지 않는다. */
export function writeUpdateRun(rec: UpdateRunRecord, path: string = updateRunPath()): void {
  try {
    mkdirSync(dirname(path), { recursive: true });
    const tmp = `${path}.${process.pid}.tmp`;
    writeFileSync(tmp, JSON.stringify(rec, null, 2));
    renameSync(tmp, path);
  } catch (err) {
    console.warn('[update] failed to write run record:', (err as Error).message);
  }
}

/** 출력 끝 n줄 — 실패 "자세히" 에 쓴다. */
export function tailLines(text: string, n = 40): string[] {
  const trimmed = text.replace(/\s+$/, '');
  if (!trimmed) return [];
  const lines = trimmed.split('\n');
  return lines.slice(Math.max(0, lines.length - n));
}
