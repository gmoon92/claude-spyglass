/**
 * ran-commands — 기간 안에 실행한 명령의 글(Bash 도구와 훅)
 *
 * 문서의 폴더에 있는 파일을 명령으로 돌린 적이 있는지 보는 데 쓴다. 누가 몇 번 돌렸는지는 내지 않는다.
 * 호출: server docs-health/unused-docs.ts
 */
import type { Database } from 'bun:sqlite';
import { decodeText } from '../payload-codec';
import { getActiveKey } from '../runtime/encryption';
import { iterateRows } from '../runtime/iterate-rows';
import { localDay } from './find';
import { BASH_DETAIL_MAX, loadBashCommands } from './hit-rate/events';
import { TOOL_COMMAND_MAX } from './request/write';

function reader(): (text: string | null, algo: string | null) => string | null {
  const key = getActiveKey();
  return (text, algo) => {
    try { return decodeText(text, algo, key); } catch { return null; }
  };
}

/** Bash 로 돌린 명령. 잘려서 적힌 명령은 원문으로 낸다. 풀 수 없는 것은 건너뛴다. */
export function* ranCommands(db: Database, { from, to }: { from: number; to: number }): Generator<string> {
  const plain = reader();
  const ran = iterateRows<{ id: string; detail: string | null; command: string | null; algo: string | null }>(db, `SELECT id, tool_detail AS detail, tool_command AS command, tool_command_algo AS algo FROM requests
    WHERE tool_name = 'Bash' AND timestamp >= ? AND timestamp <= ?`, from, to);
  for (const r of ran) {
    const known = (r.command ? plain(r.command, r.algo) : null) ?? r.detail ?? '';
    const isCut = r.command ? known.length >= TOOL_COMMAND_MAX : known.length >= BASH_DETAIL_MAX;
    const whole = isCut ? loadBashCommands(db, [r.id]).get(r.id)?.command : null;
    yield whole ?? known;
  }
}

/** 기간 안에 돈 훅의 명령. */
export function* ranHooks(db: Database, { from, to }: { from: number; to: number }): Generator<string> {
  const plain = reader();
  const hooks = iterateRows<{ command: string; algo: string | null }>(db, 'SELECT command, command_algo AS algo FROM hook_names WHERE id IN (SELECT hook_id FROM hook_runs WHERE day >= ? AND day <= ?)', localDay(from), localDay(to));
  for (const h of hooks) yield plain(h.command, h.algo) ?? '';
}
