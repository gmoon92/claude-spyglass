/**
 * ran-commands — 기간 안에 실행한 명령의 글(Bash 도구와 훅)
 *
 * 문서의 폴더에 있는 파일을 명령으로 돌린 적이 있는지 보는 데 쓴다. 누가 몇 번 돌렸는지는 내지 않는다.
 * 호출: server docs-health/unused-docs.ts
 */
import type { Database } from 'bun:sqlite';
import { decodeText } from '../payload-codec';
import { getActiveKey } from '../runtime/encryption';
import { localDay } from './find';
import { BASH_DETAIL_MAX, loadBashCommands } from './hit-rate/events';
import { TOOL_COMMAND_MAX } from './request/write';

/** 잘려서 적힌 명령은 원문까지 낸다. 풀 수 없는 것은 건너뛴다. */
export function* ranCommands(db: Database, { from, to }: { from: number; to: number }): Generator<string> {
  const key = getActiveKey();
  const plain = (text: string | null, algo: string | null): string | null => {
    try { return decodeText(text, algo, key); } catch { return null; }
  };
  const ran = db.query(`SELECT id, tool_detail AS detail, tool_command AS command, tool_command_algo AS algo FROM requests
    WHERE tool_name = 'Bash' AND timestamp >= ? AND timestamp <= ?`);
  for (const r of ran.iterate(from, to) as Iterable<{ id: string; detail: string | null; command: string | null; algo: string | null }>) {
    const known = (r.command ? plain(r.command, r.algo) : null) ?? r.detail ?? '';
    yield known;
    const isCut = r.command ? known.length >= TOOL_COMMAND_MAX : known.length >= BASH_DETAIL_MAX;
    const whole = isCut ? loadBashCommands(db, [r.id]).get(r.id)?.command : null;
    if (whole) yield whole;
  }
  const hooks = db.query('SELECT command, command_algo AS algo FROM hook_names WHERE id IN (SELECT hook_id FROM hook_runs WHERE day >= ? AND day <= ?)');
  for (const h of hooks.iterate(localDay(from), localDay(to)) as Iterable<{ command: string; algo: string | null }>) yield plain(h.command, h.algo) ?? '';
}
