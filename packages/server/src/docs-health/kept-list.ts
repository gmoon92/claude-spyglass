/**
 * docs-health/kept-list.ts — 「문서」의 목록에 쓰는 값만 마지막 셈에서 남긴다
 *
 * 켠 직후의 셈은 기록이 크면 몇 초 걸린다. 그동안 지난 목록을 먼저 보이게 한다.
 * 남기는 것은 이름, 번호, 어느 쪽, 마지막 날, 부른 수와 안 불린 수다. 요청의 글과 파일의 경로는 남기지 않는다.
 * 자리: metadata 표의 한 줄. 앱의 판이 올라도 읽고, 값의 모양이 바뀌면 FORM 을 올려 옛것을 버린다.
 *
 * 호출 흐름: hit-rate/service kick(셈이 끝나면 keepList) · routes/docs-health(세는 중이면 readKeptList)
 */
import type { Database } from 'bun:sqlite';
import { getMetadata, setMetadata } from '@spyglass/storage';
import type { DocsHealthResult, DocUseNow } from '../hit-rate/service';

const KEY = 'docs_health.list';
const FORM = 1;

/** /api/docs-health 의 같은 이름의 칸에서 목록이 쓰는 것만. */
export interface KeptList {
  uses: DocUseNow[];
  docs: Array<{ id: number; kind: string; name: string; auto_invocable: boolean; rule: { called_turns: number; manual_turns: number; broad: boolean } | null }>;
  rule_hits: Array<{ kind: string; doc: string; called_turns: number; manual_turns: number; missed_days: Array<{ date: string; n: number }> }>;
}

/** 기간이나 프로젝트를 고른 값(uses 가 null)과 규칙을 다 읽지 못한 값은 남기지 않는다. */
export function keepList(db: Database, { uses, docs, rule_hits, rules_unread }: DocsHealthResult): void {
  if (!uses || rules_unread) return;
  const listed = new Set(uses.map((u) => `${u.kind}:${u.name}`));
  const list: KeptList = {
    uses: uses.map(({ kind, name, state, last_used, renamed_to }) => ({ kind, name, state, last_used, renamed_to })),
    docs: docs.filter((d) => listed.has(`${d.kind}:${d.name}`)).map(({ id, kind, name, auto_invocable, rule }) => ({
      id, kind, name, auto_invocable, rule: rule && { called_turns: rule.called_turns, manual_turns: rule.manual_turns, broad: rule.broad },
    })),
    rule_hits: rule_hits.filter((h) => h.missed_days.length > 0).map(({ kind, doc, called_turns, manual_turns, missed_days }) => ({ kind, doc, called_turns, manual_turns, missed_days })),
  };
  const text = JSON.stringify({ form: FORM, list });
  if (text !== getMetadata(db, KEY)) setMetadata(db, KEY, text);
}

/** 남긴 것이 없거나 읽을 수 없으면 null. */
export function readKeptList(db: Database): KeptList | null {
  try {
    const kept = JSON.parse(getMetadata(db, KEY) ?? 'null') as { form: number; list: KeptList } | null;
    return kept?.form === FORM ? kept.list : null;
  } catch {
    return null;
  }
}
