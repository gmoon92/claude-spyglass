/**
 * cursor.ts — sync worker cursor 상태 영속화
 *
 * 책임:
 *   `~/.spyglass/graph/sync_state.json` 파일에 마지막으로 처리한 outbox id 를 기록한다.
 *   sync worker 가 부팅마다 본 cursor 부터 이어서 처리 — 중복/누락 모두 없다 (outbox
 *   PK 가 단조 증가 + MERGE idempotent).
 *
 * 의존성:
 *   - node:fs (readFile / writeFile)
 *   - runtime/paths (getSyncStatePath)
 *
 * 호출 흐름:
 *   1) worker.startGraphSyncWorker() 가 부팅 시 `getCursor().load()`.
 *   2) 매 tick 종료 시 `cursor.advance(lastId)` — JSON 파일에 flush.
 *   3) 그래프 폴더가 throw-away 된 경우 파일이 사라져 자연스럽게 0 부터 재시작 →
 *      MERGE idempotent 라서 전체 cold rebuild 정상 동작.
 *
 * 디자인 결정:
 *   - JSON 파일 1개 (Bun built-in `writeFileSync`) — DB 도입은 over-engineering.
 *   - 매 advance() 마다 write — 200ms tick × 작은 JSON 이라 부담 없음. crash 시 잃는
 *     건 1 tick 분량.
 *   - tmpfile + rename 패턴으로 원자 쓰기 — 부분 쓰기로 인한 corrupt 방지.
 */

import { existsSync, mkdirSync, readFileSync, writeFileSync, renameSync } from 'node:fs';
import { dirname } from 'node:path';
import { mainFileId, mainFileStamp, pendingWalBytes } from '../runtime/checkpoint-files';
import { getGraphDbPath, getSyncStatePath } from '../runtime/paths';

interface SyncStateFile {
  cursor: number;
  /** 마지막으로 성공한 CHECKPOINT. cursor 까지는 그래프 본 파일에 있다. file 은 그 직후의 본 파일(mainFileStamp) */
  checkpoint: { cursor: number; file: string } | null;
  /** 되살리는 중인 파일(failedCheckpointStamp). 되살린 기록을 본 파일에 합치면 null 로 돌린다. */
  recovering: string | null;
  /** cursor 를 적을 때 WAL 에 있던 양(pendingWalBytes). file 은 그때의 본 파일. 본 파일이 그대로인데 이보다 적으면 WAL 이 잘렸다. */
  written: { file: string; walBytes: number } | null;
  /** CHECKPOINT 를 시작한 본 파일(mainFileId). 끝나면 null. 이 값이 있으면 본 파일이 달라졌어도 checkpoint 까지는 들어 있다. */
  merging: number | null;
  /** 열 수 없던 그래프를 옮겨 두고 처음부터 다시 채우는 중. 다 채우면 null. */
  rebuild: GraphRebuild | null;
  updated_at: number;
  bootstrap_completed_at: number | null;
}

export interface GraphRebuild {
  /** 옛 파일을 옮겨 둔 폴더 이름(그래프 폴더 안) */
  movedTo: string;
  /** 다시 넣을 outbox 범위 — from 뒤부터 target 까지. 정리로 앞 번호가 지워졌을 수 있어 0 부터 세지 않는다. 워커가 첫 tick 에 적는다. */
  range: { from: number; target: number } | null;
}

const INITIAL_STATE: SyncStateFile = {
  cursor: 0,
  checkpoint: null,
  recovering: null,
  written: null,
  merging: null,
  rebuild: null,
  updated_at: 0,
  bootstrap_completed_at: null,
};

function parseRebuild(raw: Partial<GraphRebuild> | null | undefined): GraphRebuild | null {
  if (typeof raw?.movedTo !== 'string') return null;
  const { range } = raw;
  return { movedTo: raw.movedTo, range: typeof range?.from === 'number' && typeof range.target === 'number' ? range : null };
}

/**
 * 커서 + 부트스트랩 메타를 묶어 관리. worker 가 인스턴스 1개를 모든 tick 에서 재사용.
 */
export class SyncCursor {
  private state: SyncStateFile = { ...INITIAL_STATE };
  private path: string = '';
  private dbPath: string = '';
  private loaded = false;

  /** 디스크에서 상태 로드. 파일이 없으면 INITIAL_STATE. */
  load(): void {
    if (this.loaded) return;
    this.path = getSyncStatePath();
    this.dbPath = getGraphDbPath();
    if (existsSync(this.path)) {
      try {
        const raw = readFileSync(this.path, 'utf8');
        const parsed = JSON.parse(raw) as Partial<SyncStateFile>;
        this.state = {
          cursor: typeof parsed.cursor === 'number' ? parsed.cursor : 0,
          checkpoint: typeof parsed.checkpoint?.cursor === 'number' && typeof parsed.checkpoint.file === 'string' ? parsed.checkpoint : null,
          recovering: typeof parsed.recovering === 'string' ? parsed.recovering : null,
          written: typeof parsed.written?.walBytes === 'number' && typeof parsed.written.file === 'string' ? parsed.written : null,
          merging: typeof parsed.merging === 'number' ? parsed.merging : null,
          rebuild: parseRebuild(parsed.rebuild),
          updated_at: typeof parsed.updated_at === 'number' ? parsed.updated_at : 0,
          bootstrap_completed_at:
            typeof parsed.bootstrap_completed_at === 'number' ? parsed.bootstrap_completed_at : null,
        };
      } catch (err) {
        // corrupt JSON 은 무시하고 처음부터 — outbox idempotent 라 안전.
        console.warn(`[graph-cursor] failed to parse sync_state.json — restarting from 0: ${err}`);
        this.state = { ...INITIAL_STATE };
      }
    }
    this.loaded = true;
  }

  /** 현재 cursor (마지막으로 처리한 outbox id). 미처리 행은 id > cursor. */
  get current(): number {
    if (!this.loaded) this.load();
    return this.state.cursor;
  }

  /**
   * 커서 전진 + 디스크 flush. lastId 가 현재보다 작거나 같으면 no-op (중복 호출 방어).
   */
  advance(lastId: number): void {
    if (!this.loaded) this.load();
    if (lastId <= this.state.cursor) return;
    this.state.cursor = lastId;
    this.state.updated_at = Date.now();
    const file = mainFileStamp(this.dbPath);
    this.state.written = file ? { file, walBytes: pendingWalBytes(this.dbPath) } : null;
    this.flush();
  }

  /**
   * cursor 까지 반영한 기록의 일부가 WAL 에서 없어졌는지. WAL 이 기록 하나의 끝에서 딱 잘리면 라이브러리는 오류 없이 연다.
   * 본 파일이 바뀌었으면 그 사이 합친 것이라 WAL 이 줄어도 잃은 것이 없다.
   */
  lostWalTail(): boolean {
    if (!this.loaded) this.load();
    const { written } = this.state;
    return written !== null && written.file === mainFileStamp(this.dbPath) && pendingWalBytes(this.dbPath) < written.walBytes;
  }

  /**
   * CHECKPOINT 를 시작하기 직전에 적는다. 도중에 죽으면 본 파일이 checkpoint 때와 달라지지만, 라이브러리는 합치기 전이나 뒤의 상태로만
   *   열므로 checkpoint 까지는 믿을 수 있다. checkpoint 가 지금 본 파일의 것이 아니면 적지 않는다.
   */
  markMerging(): void {
    if (!this.loaded) this.load();
    const { checkpoint, merging } = this.state;
    const id = mainFileId(this.dbPath);
    if (merging === id || checkpoint === null || checkpoint.file !== mainFileStamp(this.dbPath)) return;
    this.state.merging = id;
    this.flush();
  }

  /** CHECKPOINT 가 성공했다. cursor 는 CHECKPOINT 를 시작할 때의 위치. */
  markCheckpointed(cursor: number, file: string): void {
    if (!this.loaded) this.load();
    if (cursor === 0 && this.state.recovering === null) return;
    if (cursor > 0) this.state.checkpoint = { cursor, file };
    this.state.recovering = null;
    this.state.merging = null;
    this.flush();
  }

  /**
   * 남은 파일(leftFile)로 되살리기 직전에 적는다. 라이브러리는 여는 순간 그 파일을 지우므로, 합치기 전에 죽으면 기록이
   *   어디에도 없는데 다음 열기는 오류 없이 된다. 이 표시로 알아챈다(lostRecovery).
   * @returns 적었는지. 적지 못했으면 열면 안 된다.
   */
  markRecovering(leftFile: string | null): boolean {
    if (!this.loaded) this.load();
    const before = this.state.recovering;
    if (before === leftFile) return true;
    this.state.recovering = leftFile;
    if (this.flush()) return true;
    this.state.recovering = before; // 디스크와 어긋나면 다음 열기가 이미 적은 줄 안다
    return false;
  }

  /** 되살리던 기록을 합치지 못하고 잃었는지. 그 파일이 그대로 남아 있으면 잃은 것이 없다. */
  lostRecovery(leftFile: string | null): boolean {
    if (!this.loaded) this.load();
    return this.state.recovering !== null && this.state.recovering !== leftFile;
  }

  /**
   * WAL 에 있던 기록이 빠졌을 때 되돌린다 — 그 뒤의 outbox 행을 모두 다시 반영한다(반영은 여러 번 해도 같다).
   *
   * 적어 둔 CHECKPOINT 뒤로 본 파일이 그대로이거나, 우리가 시작한 CHECKPOINT 가 끊겨 달라진 것(markMerging)일 때만 그 위치를 믿는다.
   *   옛 버전이 그 사이 돌았거나 파일을 바꿔 놓았으면 어디까지 저장됐는지 알 수 없어 처음부터 다시 넣는다.
   *   오래 걸려도(27만 행에 2~3시간) 빠진 채로 두지 않는다.
   * @returns 되돌린 위치. 파일에 적지 못했으면 null — 그대로 열면 빠진 줄 모르게 되므로 열면 안 된다.
   */
  rewindToCheckpoint(file: string | null): number | null {
    if (!this.loaded) this.load();
    const { checkpoint, merging } = this.state;
    const interrupted = merging !== null && merging === mainFileId(this.dbPath);
    const savedUpTo = checkpoint !== null && (checkpoint.file === file || interrupted) ? checkpoint.cursor : 0;
    this.state.cursor = Math.min(this.state.cursor, savedUpTo);
    return this.flush() ? this.state.cursor : null;
  }

  /**
   * 옛 파일을 옮겨 둔 뒤 처음부터 다시 채우기 시작한다.
   * @returns 적었는지. 적지 못했으면 빈 그래프를 열면 안 된다 — 다음에 켤 때 옛 위치부터 이어 가 앞쪽이 빠진다.
   */
  startRebuild(movedTo: string): boolean {
    if (!this.loaded) this.load();
    this.state = { ...INITIAL_STATE, rebuild: { movedTo, range: null }, updated_at: Date.now() };
    return this.flush();
  }

  /** 다시 채우는 중이면 그 정보. */
  get rebuild(): GraphRebuild | null {
    if (!this.loaded) this.load();
    return this.state.rebuild;
  }

  setRebuildRange(range: { from: number; target: number }): void {
    if (!this.rebuild) return;
    this.state.rebuild = { ...this.rebuild, range };
    this.flush();
  }

  finishRebuild(): void {
    if (!this.rebuild) return;
    this.state.rebuild = null;
    this.flush();
  }

  /** cold rebuild 완료 시 1회 호출 — UI 가 graph-ready 토글에 사용. */
  markBootstrapComplete(): void {
    if (!this.loaded) this.load();
    if (this.state.bootstrap_completed_at !== null) return;
    this.state.bootstrap_completed_at = Date.now();
    this.flush();
  }

  /** bootstrap 완료 여부 — API 라우터가 응답에 ready hint 를 실으려면 본 값 참조. */
  isBootstrapComplete(): boolean {
    if (!this.loaded) this.load();
    return this.state.bootstrap_completed_at !== null;
  }

  /** 다음에 쓸 때 파일을 다시 읽는다 — 다른 프로세스가 그 사이 적었을 때. */
  reload(): void {
    this.state = { ...INITIAL_STATE };
    this.loaded = false;
  }

  // ---------------------------------------------------------------------------
  // private
  // ---------------------------------------------------------------------------

  /**
   * tmpfile + rename 으로 원자 쓰기. 실패는 console.warn 하고 false — worker 는 계속 동작.
   *
   * graph 디렉토리 wipe 회복 (2026-05-26 사용자 보고):
   *   사용자가 cold rebuild 를 위해 `rm -rf ~/.spyglass/graph` 한 직후 ladybug 가
   *   디렉토리를 다시 만들기 전 worker 의 첫 advance() 호출이 발생하면
   *   `ENOENT: ...sync_state.json.tmp` 에러가 stdout 에 흘러나왔다. 본 함수가
   *   직접 디렉토리 존재 보장 — mkdirSync recursive 는 idempotent (이미 있으면 no-op).
   */
  private flush(): boolean {
    try {
      const dir = dirname(this.path);
      mkdirSync(dir, { recursive: true });
      const tmp = `${this.path}.tmp`;
      writeFileSync(tmp, JSON.stringify(this.state, null, 2), 'utf8');
      renameSync(tmp, this.path);
      return true;
    } catch (err) {
      console.warn(`[graph-cursor] failed to flush sync_state.json: ${err}`);
      return false;
    }
  }
}

// =============================================================================
// 글로벌 싱글톤 — worker 만 사용
// =============================================================================

let globalCursor: SyncCursor | null = null;

export function getSyncCursor(): SyncCursor {
  if (!globalCursor) globalCursor = new SyncCursor();
  return globalCursor;
}

export function resetSyncCursor(): void {
  globalCursor = null;
}
