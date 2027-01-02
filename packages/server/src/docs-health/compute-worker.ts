/**
 * docs-health/compute-worker.ts — 문서 건강 계산 Worker (메인 스레드 밖, 5.0.0)
 *
 * 왜 있나: 문서 건강 계산(규칙 놓침 + 개요)은 30일이면 수 초가 걸리고 bun:sqlite 는 동기라, 메인 스레드에서 돌면
 *   그동안 서버의 모든 요청(/api/status 등)이 멈췄다(운영 DB 사본 실측 5.9초). 계산만 이 Worker 에서 돌리고 결과를 넘긴다.
 *
 * 규약(docs-health/worker-runner.ts 와 짝):
 *   다 불러오면 보냄 { ready: true } — 실행기는 이것을 받은 뒤에 계산을 맡긴다
 *   받음 { id, op, dbPath, range, now } → 보냄 { id, ok: true, value } | { id, ok: false, error }
 *   계산하는 동안 보냄 { progress: true } — 조회를 시작하거나 파일을 열 때마다, 1초에 한 번까지. 실행기가 멈춘 계산과 오래 걸리는 계산을 가른다
 *   op: 'docs-health'(기본 — 문서 건강 응답) | 'turn-hits'(5.1 E4 턴 단위 히트 요약 행 — 저장은 메인 스레드가 한다)
 *       hub-measure/service 의 MeasureOp(허브 실측용 집계 — range 자리에 MeasureQuery 가 온다)
 *   받음 { type: 'close' } → DB 를 닫고 스스로 끝난다(실행기 stop — terminate 를 쓰지 않는 이유는 worker-runner.ts).
 *   DB 는 읽기 전용 핸들 하나를 열어 두고 다시 쓴다 — 푼 Bash 명령 메모(hit-rate/service, DB 별 WeakMap)가 Worker 안에 남는다.
 *
 * 의존성: hit-rate/service computeDocsHealth(규칙 놓침 + 개요 + 설명 매칭 놓침 후보)·computeTurnHits(턴 단위 히트 요약, E4),
 *   hit-rate/session-misses buildSessionMisses(op 'session-misses' — range.session 하나의 턴별 놓침),
 *   ./doc-projects buildDocProjects(op 'doc-projects' — range.docId 문서 하나의 프로젝트 비교),
 *   ../trim/docs trimDocs(op 'trim' — 「다듬기」의 문서 쪽. range 는 이미 셈한 문서 목록)·trimFates(op 'trim-fates' — 후보였던 파일의 지금).
 */
import { Database } from 'bun:sqlite';
import {
  getHookBlockStats,
  getInstructionLoadStats,
  getToolResultStats,
  type MeasureQuery,
} from '@spyglass/storage';
import { computeDocsHealth, computeTurnHits, type DocsHealthRange } from '../hit-rate/service';
import { getHumanPromptStats } from '../hub-measure/human-prompts';
import type { MeasureOp } from '../hub-measure/service';
import { buildSessionMisses } from '../hit-rate/session-misses';
import { resolveDoc } from './doc-copies';
import { buildDocProjects, type DocProjectsData, type ProjectMisses } from './doc-projects';
import { trimDocs, trimFates, type TrimDocsInput, type TrimFatesInput } from '../trim/docs';

declare const self: Worker;

let db: Database | null = null;
let openedPath = '';

const PROGRESS_EVERY_MS = 1_000;
let progressAt = -Infinity;
function reportProgress(): void {
  const now = performance.now();
  if (now - progressAt < PROGRESS_EVERY_MS) return;
  progressAt = now;
  self.postMessage({ progress: true });
}

function dbFor(path: string): Database {
  if (!db || openedPath !== path) {
    db?.close();
    db = new Database(path, { readonly: true });
    // 메인 스레드가 쓰는 중이면 잠깐 기다린다(읽기 전용이라 잠금을 오래 잡지 않는다).
    db.run('PRAGMA busy_timeout = 5000');
    const query = db.query.bind(db);
    db.query = ((sql: string) => { reportProgress(); return query(sql); }) as typeof db.query;
    openedPath = path;
  }
  return db;
}

type ComputeMessage = { id: number; dbPath: string; now: number } & (
  | { op: 'session-misses'; range: DocsHealthRange & { session: string } }
  | { op: 'doc-projects'; range: DocsHealthRange & { docId: number; misses: ProjectMisses } }
  | { op: 'trim'; range: TrimDocsInput }
  | { op: 'trim-fates'; range: TrimFatesInput }
  | { op?: 'docs-health' | 'turn-hits'; range: DocsHealthRange }
  | { op: MeasureOp; range: MeasureQuery }
);

function docProjects(conn: Database, range: DocsHealthRange & { docId: number; misses: ProjectMisses }): DocProjectsData {
  const doc = resolveDoc(conn, range.docId, range.project);
  if (!doc) throw new Error('doc not found');
  return buildDocProjects(conn, doc, range, range.misses);
}

function compute(conn: Database, m: ComputeMessage): unknown {
  switch (m.op) {
    case 'tool-results': return getToolResultStats(conn, m.range);
    case 'instruction-loads': return getInstructionLoadStats(conn, m.range);
    case 'human-prompts': return getHumanPromptStats(conn, m.range);
    case 'hook-blocks': return getHookBlockStats(conn, m.range);
    case 'turn-hits': return computeTurnHits(conn, m.range, m.now);
    case 'session-misses': return buildSessionMisses(conn, m.range.session, { now: m.now });
    case 'doc-projects': return docProjects(conn, m.range);
    case 'trim': return trimDocs(conn, m.range, m.now, reportProgress);
    case 'trim-fates': return trimFates(conn, m.range, m.now);
    default: return computeDocsHealth(conn, m.range, m.now);
  }
}

async function answer(message: ComputeMessage | { type: 'close' }): Promise<void> {
  if ('type' in message) {
    db?.close();
    db = null;
    process.exit(0); // Worker 안의 process.exit 는 이 Worker 만 끝낸다
  }
  const { id, dbPath } = message;
  try {
    self.postMessage({ id, ok: true, value: await compute(dbFor(dbPath), message) });
  } catch (err) {
    self.postMessage({ id, ok: false, error: err instanceof Error ? err.message : String(err) });
  }
}

// 파일을 여는 동안 기다리는 계산이 있어도 맡긴 순서대로 하나씩 한다 — 실행기가 그 순서로 제한 시간을 잰다.
let last = Promise.resolve();
self.onmessage = (event: MessageEvent<ComputeMessage | { type: 'close' }>) => {
  last = last.then(() => answer(event.data));
};

self.postMessage({ ready: true });
