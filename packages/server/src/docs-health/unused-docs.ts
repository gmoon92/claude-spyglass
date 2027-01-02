/**
 * docs-health/unused-docs.ts — 다듬을 것 가운데 사용되지 않은 스킬, 에이전트, 명령(마른 가지)
 *
 * 기록으로 확실히 말할 수 있을 때만 후보다. 아래를 차례로 보고, 처음 걸린 까닭으로 뺀다.
 *  1. 최근 30일(오늘을 넣어 날짜로 30일, storage useWindowStart)에 사용되지 않았다(doc-uses.ts). 사용했는지 모르는 것은 여기서 빠진다
 *  2. 그 30일이 시작되기 전에 생겼다
 *  3. 대화를 시작할 때 실린다. 「/이름」으로만 부르는 문서는 실리지 않아 옮겨도 주는 것이 없다
 *  4. 그동안 이 문서가 걸리는 곳에서 대화한 날이 10일을 넘는다
 *  5. 다른 문서의 글에 이름이 나오지 않는다. 부르는 꼴인지는 가리지 않고 넓게 본다. 잘못 옮기는 것보다 덜 보이는 것이 낫다
 * 파일은 고치지 않는다.
 */
import type { Database } from 'bun:sqlite';
import { humanDaysByProject, metaDocCallAlias, useWindowStart } from '@spyglass/storage';
import { readDocTexts } from '../hit-rate/service';
import { canonicalProject } from './doc-effect';
import type { DocUse, DocUses } from './doc-uses';
import type { DocHealthRow, DocsOverview } from './overview';

/** 대화한 날이 이보다 많아야 한다. */
const MIN_TALK_DAYS = 10;

export interface UnusedDoc {
  doc: DocHealthRow;
  /** 그 30일보다 앞에서 마지막으로 사용된 날. 1년 안에 없으면 null. */
  last_used: string | null;
  /** 30일 동안 이 문서가 걸리는 곳에서 대화한 날 수. */
  talk_days: number;
}

export interface UnusedDocs {
  docs: UnusedDoc[];
  /** 사용되지 않았지만 후보로 내지 않은 까닭마다의 수. */
  left_out: { new: number; by_hand: number; few_talks: number; named: number };
  /** 읽지 못한 글이 있어 이름이 나오는지 모른다. 이때 docs 는 비어 있다. */
  texts_unread: boolean;
}

/** 이름이 낱말로 나오나. 「commit을」처럼 한글이 붙은 것도 나온 것이다. */
const wordOf = (name: string): RegExp => new RegExp(`(?<![A-Za-z0-9_-])${name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![A-Za-z0-9_-])`);

export function unusedDocs(db: Database, list: Pick<DocsOverview, 'docs'>, uses: DocUses, now: number = Date.now()): UnusedDocs {
  const from = useWindowStart(now);
  const talked = humanDaysByProject(db, { fromTs: from, toTs: now + 1 });
  const everyDay = new Set([...talked.values()].flatMap((days) => [...days]));
  const talkDays = ({ locations }: DocHealthRow): number => {
    const own = locations.filter((l) => !l.work_copy);
    if (own.some((l) => l.source !== 'projectSettings' || l.project === null)) return everyDay.size;
    return new Set(own.flatMap((l) => [...(talked.get(canonicalProject(db, l.project!)) ?? [])])).size;
  };

  const useOf = new Map(uses.docs.map((u) => [`${u.kind} ${u.name}`, u]));
  const left_out = { new: 0, by_hand: 0, few_talks: 0, named: 0 };
  const quiet: Array<{ doc: DocHealthRow; use: DocUse; talk_days: number }> = [];
  for (const doc of list.docs) {
    const use = useOf.get(`${doc.kind} ${doc.name}`);
    if (use?.state !== 'unused') continue;
    const talk_days = talkDays(doc);
    if (doc.first_seen_at === null || doc.first_seen_at >= from) left_out.new++;
    else if (!doc.auto_invocable) left_out.by_hand++;
    else if (talk_days <= MIN_TALK_DAYS) left_out.few_talks++;
    else quiet.push({ doc, use, talk_days });
  }
  if (quiet.length === 0) return { docs: [], left_out, texts_unread: false };

  const filesOf = (d: DocHealthRow): string[] => d.locations.flatMap((l) => (l.file_path === null ? [] : [l.file_path]));
  const { texts, unread } = readDocTexts(db, list.docs.flatMap((d) => d.locations.flatMap((l) => (l.work_copy || l.file_path === null ? [] : [l.file_path]))));
  if (unread || uses.rules_unread) return { docs: [], left_out, texts_unread: true };
  const docs = quiet.filter(({ doc }) => {
    const files = filesOf(doc);
    // 스킬은 그 폴더의 글까지 자기 것이다.
    const own = files.map((f) => (f.endsWith('/SKILL.md') ? f.slice(0, -'SKILL.md'.length) : f));
    const names = new Set([doc.name, ...files.map((f) => metaDocCallAlias(doc.kind as DocUse['kind'], f)).filter((n) => n !== null)]);
    const words = [...names].map((n) => ({ n, word: wordOf(n) }));
    const named = texts.some(({ path, text }) => !own.some((o) => path.startsWith(o)) && words.some(({ n, word }) => text.includes(n) && word.test(text)));
    if (named) left_out.named++;
    return !named;
  });
  return { docs: docs.map(({ doc, use, talk_days }) => ({ doc, last_used: use.days.at(-1) ?? null, talk_days })), left_out, texts_unread: false };
}
