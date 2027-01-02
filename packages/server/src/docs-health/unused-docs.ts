/**
 * docs-health/unused-docs.ts — 다듬을 것 가운데 사용되지 않은 스킬, 에이전트, 명령(마른 가지)
 *
 * 기록으로 확실히 말할 수 있을 때만 후보다. 아래를 차례로 보고, 처음 걸린 까닭으로 뺀다.
 *  1. 최근 30일(오늘을 넣어 날짜로 30일, storage useWindowStart)에 사용되지 않았다(doc-uses.ts). 사용했는지 모르는 것은 여기서 빠진다
 *  2. 그 30일이 시작되기 전에 생겼다
 *  3. 대화를 시작할 때 실린다. 「/이름」으로만 부르는 문서는 실리지 않아 옮겨도 주는 것이 없다
 *  4. 그동안 이 문서가 걸리는 곳에서 대화한 날이 10일을 넘는다
 *  5. 다른 문서의 글에 이름이 나오지 않고, 그동안 옛 이름으로 부른 것도 없다. 부르는 꼴인지는 가리지 않고 넓게 본다. 잘못 옮기는 것보다 덜 보이는 것이 낫다
 *  6. 그동안 그 스킬 폴더의 파일을 명령이나 훅으로 돌리지 않았다. 옮기면 그 명령이 깨진다
 *  7. 「문서」가 고칠 것으로 올리지 않았다. 쓰라는 말과 빼라는 말이 함께 나오면 안 된다
 * 파일은 고치지 않는다.
 */
import type { Database } from 'bun:sqlite';
import { basename, dirname } from 'node:path';
import { docKey, humanDaysByProject, metaDocCallAlias, ranCommands, useWindowStart } from '@spyglass/storage';
import { readDocTexts } from '../hit-rate/service';
import { canonicalProject } from './doc-effect';
import type { DocUse, DocUses } from './doc-uses';
import { isToFix, type DocHealthRow, type DocsOverview } from './overview';

/** 대화한 날이 이보다 많아야 한다. */
const MIN_TALK_DAYS = 10;

export interface UnusedDoc {
  doc: DocHealthRow;
  /** 그 30일보다 앞에서 마지막으로 사용된 날. 1년 안에 없으면 null. */
  last_used: string | null;
  /** 그날 부른 이름이 지금과 다르면 그 이름. */
  old_name: string | null;
  /** 30일 동안 이 문서가 걸리는 곳에서 대화한 날 수. */
  talk_days: number;
}

export interface UnusedDocs {
  docs: UnusedDoc[];
  /** 사용되지 않았지만 후보로 내지 않은 까닭마다의 수. */
  left_out: { new: number; by_hand: number; few_talks: number; named: number; script_ran: number; to_fix: number };
  /** 읽지 못한 글이 있어 이름이 나오는지 모른다. 이때 docs 는 비어 있다. */
  texts_unread: boolean;
}

const escaped = (text: string): string => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
/** 이름이 낱말로 나오나. 「commit을」처럼 한글이 붙은 것도 나온 것이다. */
const wordOf = (name: string): RegExp => new RegExp(`(?<![A-Za-z0-9_-])${escaped(name)}(?![A-Za-z0-9_-])`);

const isSkillFile = (path: string): boolean => path.endsWith('/SKILL.md');
/** 스킬 폴더를 상대 경로로 적으면 어느 프로젝트의 것인지 모른다. 그래서 `skills/이름` 만 견주고, 이름이 같으면 모두 돌린 것으로 본다. */
const folderOf = (path: string): string => `${basename(dirname(dirname(path)))}/${basename(dirname(path))}`;
const ARG = '[^\\s"\'`;|&()<>]';
/** 그 폴더의 글(.md)이 아닌 파일이 적혔거나, 그 폴더로 들어가서 한 명령. 글을 읽거나 폴더를 본 것은 돌린 것이 아니다. */
const ranIn = (folder: string): RegExp => new RegExp(`(?<![A-Za-z0-9_-])${escaped(folder)}/(?!${ARG}*\\.md(?![\\w.]))${ARG}*[^\\s"'\`;|&()<>/]|\\bcd\\s[^;&|\\n]*(?<![A-Za-z0-9_-])${escaped(folder)}/?["']?\\s*(?:$|[;&|\\n])`);

/** 기간 안에 명령이나 훅이 파일을 돌린 스킬 폴더. */
function foldersRan(db: Database, folders: ReadonlySet<string>, range: { from: number; to: number }): Set<string> {
  const ran = new Set<string>();
  if (folders.size === 0) return ran;
  const left = new Map([...folders].map((f) => [f, ranIn(f)]));
  const any = new RegExp([...folders].map(escaped).join('|'));
  for (const command of ranCommands(db, range)) {
    if (!any.test(command)) continue;
    for (const [folder, isRan] of left) if (command.includes(folder) && isRan.test(command)) { ran.add(folder); left.delete(folder); }
    if (left.size === 0) break;
  }
  return ran;
}

/** @param list 놓친 수(rule)까지 붙은 목록(mergeDocsHealth). 붙지 않았으면 고칠 것을 가르지 못한다. */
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
  const left_out = { new: 0, by_hand: 0, few_talks: 0, named: 0, script_ran: 0, to_fix: 0 };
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
  const { texts, unread } = readDocTexts(db, list.docs.flatMap((d) => d.locations.flatMap((l) => (l.work_copy || l.file_path === null ? [] : [l.file_path]))), now);
  if (unread || uses.rules_unread) return { docs: [], left_out, texts_unread: true };
  const first = new Date(from).toLocaleDateString('en-CA');
  const unnamed = quiet.filter(({ doc, use }) => {
    const files = filesOf(doc);
    // 스킬은 그 폴더의 글까지 자기 것이다.
    const own = files.map((f) => (isSkillFile(f) ? f.slice(0, -'SKILL.md'.length) : f));
    const names = new Set([doc.name, ...files.map((f) => metaDocCallAlias(doc.kind as DocUse['kind'], f)).filter((n) => n !== null)]);
    const words = [...names].map((n) => ({ n, word: wordOf(n) }));
    const named = oldNamesOf(use, uses).some((old) => old.days.at(-1)! >= first) || texts.some(({ path, text }) => !own.some((o) => path.startsWith(o)) && words.some(({ n, word }) => text.includes(n) && word.test(text)));
    if (named) left_out.named++;
    return !named;
  });

  const foldersOf = (d: DocHealthRow): string[] => filesOf(d).filter(isSkillFile).map(folderOf);
  const ran = foldersRan(db, new Set(unnamed.flatMap(({ doc }) => foldersOf(doc))), { from, to: now });
  const docs: UnusedDoc[] = [];
  for (const { doc, use, talk_days } of unnamed) {
    if (foldersOf(doc).some((f) => ran.has(f))) left_out.script_ran++;
    else if (isToFix(doc)) left_out.to_fix++;
    else docs.push({ doc, ...lastUse(use, uses), talk_days });
  }
  return { docs, left_out, texts_unread: false };
}

const oldNamesOf = ({ kind, name }: DocUse, uses: DocUses) => uses.old_names.get(docKey(kind, name)) ?? [];

/** 마지막으로 사용된 날. 이름을 바꿨으면 옛 이름으로 사용된 날까지 본다. */
function lastUse(use: DocUse, uses: DocUses): Pick<UnusedDoc, 'last_used' | 'old_name'> {
  let last: Pick<UnusedDoc, 'last_used' | 'old_name'> = { last_used: use.days.at(-1) ?? null, old_name: null };
  for (const old of oldNamesOf(use, uses)) {
    const day = old.days.at(-1)!;
    if (day > (last.last_used ?? '')) last = { last_used: day, old_name: old.name };
  }
  return last;
}
