/**
 * again/door.ts — 「또」의 금: 복사한 것이 정말 문서에 들어갔는지 파일에서 찾고, 사람이 고른 것을 적는다.
 *
 * 넣을 줄은 글자로 찾아 저절로 긋는다. 부탁할 글은 무엇이 들어갈지 모르므로, 복사한 때의 지문과 달라진 문서를 하나씩 묻고 맞다고 해야 긋는다.
 * 호출자: routes/again-door.ts, again/watch.ts
 */
import type { Database } from 'bun:sqlite';
import { againFolders, docName, dropMark, isDoor, marksOf, saveMark, waitingMarks, type Mark } from '@spyglass/storage';
import { hideSecrets, type AgainDocChoice } from '@spyglass/types';
import { docPaths, forgetDocs, readDocs, type DocFile } from './docs';
import { WALL_LINES } from './wall-lines';

/** 지난번에 본 때. 들어간 날을 그 사이로 좁힌다. */
const lookedAt = new Map<string, number>();
const markId = (key: string, { copiedAt }: Mark): string => `${key} ${copiedAt}`;

/** 줄바꿈과 빈칸이 달라도 같은 글이다. */
const squeeze = (text: string): string => text.replace(/\s+/g, ' ').trim();
const sameDay = (a: number, b: number): boolean => new Date(a).toDateString() === new Date(b).toDateString();

const docsFor = (db: Database, id: string): string[] | null => {
  const folders = againFolders(db, id);
  return folders && docPaths(db, folders);
};
/** 그 「또」의 문서 목록에 있는 것만. 아무 파일이나 읽게 하지 않는다. */
const isItsDoc = (db: Database, id: string, doc: string): boolean => docsFor(db, id)?.includes(doc) ?? false;

/** 고를 문서, 요즘 바뀐 것부터. 없는 번호면 null. */
export async function docChoices(db: Database, id: string): Promise<AgainDocChoice[] | null> {
  const paths = docsFor(db, id);
  return paths && (await readDocs(paths)).map(({ path, changed }) => ({ name: docName(path), path, changed })).sort((a, b) => b.changed - a.changed);
}

/** 복사한 것을 적는다. line 이 null 이면 부탁할 글이고, 나중에 견줄 지금의 지문을 함께 적는다. 없는 번호면 false. */
export async function copied(db: Database, id: string, line: string | null, now: number): Promise<boolean> {
  const paths = docsFor(db, id);
  if (!paths) return false;
  const door = marksOf(db, id).get(id)?.findLast(isDoor);
  const docs = line === null || door ? await readDocs(paths) : [];
  if (line === null) {
    saveMark(db, id, { copiedAt: now, how: 'asked', line: null, prints: Object.fromEntries(docs.map((f) => [f.path, f.print])), docPath: null, foundAt: null, exact: false });
    return true;
  }
  const safe = hideSecrets(line);
  // 문구가 아직 문서에 있으면 금은 처음 들어간 날에 그대로 둔다. 지웠다가 다시 넣은 것은 look 이 새로 찾는다.
  const still = door && (withLine(docs.filter((f) => f.path === door.docPath), id, safe) ?? withLine(docs, id, safe));
  saveMark(db, id, { copiedAt: now, how: 'copied', line: safe, prints: {}, docPath: still?.path ?? null, foundAt: still ? door!.foundAt : null, exact: still ? door!.exact : false });
  return true;
}

/** 「이 문서에 넣었음」과 「맞음」. at 은 고른 날의 때. 목록에 없는 문서면 false. */
export function pickDoc(db: Database, id: string, doc: string, at: number, now: number): boolean {
  if (!isItsDoc(db, id, doc)) return false;
  const last = marksOf(db, id).get(id)?.at(-1);
  const answer = last?.how === 'asked' && last.docPath === doc;
  saveMark(db, id, answer ? { ...last, how: 'confirmed', foundAt: at } : { copiedAt: now, how: 'picked', line: null, prints: {}, docPath: doc, foundAt: at, exact: true });
  return true;
}

/** 금을 모두 지운다. 지울 것이 없으면 false. */
export async function undoDoor(db: Database, id: string): Promise<boolean> {
  const doors = (marksOf(db, id).get(id) ?? []).filter(isDoor);
  for (const m of doors) {
    if (m.how === 'picked') dropMark(db, id, m);
    else if (m.how === 'copied') saveMark(db, id, { ...m, how: 'dropped' });
    else await askOther(db, id, m);
  }
  return doors.length > 0;
}

/** 「아님」. 묻고 있던 문서가 아니면 false. */
export async function notDoc(db: Database, id: string, doc: string): Promise<boolean> {
  const last = marksOf(db, id).get(id)?.at(-1);
  if (last?.how !== 'asked' || last.docPath !== doc) return false;
  await askOther(db, id, last);
  return true;
}

/** 그 문서는 지금 모습을 본 것으로 적어, 또 바뀌기 전에는 묻지 않는다. */
async function askOther(db: Database, id: string, mark: Mark): Promise<void> {
  const [file] = await readDocs([mark.docPath!]);
  saveMark(db, id, { ...mark, how: 'asked', docPath: null, foundAt: null, prints: { ...mark.prints, [mark.docPath!]: file?.print ?? '' } });
}

let running: Promise<unknown> = Promise.resolve();
/** 기다리는 것을 모두 본다. 금이나 물을 것이 바뀌었으면 true. 겹쳐 부르면 차례로 한다. */
export function look(db: Database, now = Date.now()): Promise<boolean> {
  const turn = running.then(() => lookOnce(db, now));
  running = turn.catch(() => {});
  return turn;
}

async function lookOnce(db: Database, now: number): Promise<boolean> {
  const waiting = waitingMarks(db);
  if (waiting.length === 0) {
    forgetDocs();
    lookedAt.clear();
    return false;
  }
  const docs = new Map<string, DocFile[]>();
  let changed = false;
  for (const { key, mark } of waiting) {
    if (!docs.has(key)) docs.set(key, await readDocs(docsFor(db, key) ?? []));
    const file = mark.how === 'copied' ? withLine(docs.get(key)!, key, mark.line) : docs.get(key)!.find((f) => isChanged(f, mark));
    const since = lookedAt.get(markId(key, mark)) ?? mark.copiedAt;
    lookedAt.set(markId(key, mark), now);
    // 읽는 동안 사람이 답했으면 그대로 둔다.
    const still = marksOf(db, key).get(key)?.find((m) => m.copiedAt === mark.copiedAt);
    if (!file || still?.how !== mark.how || still.foundAt !== null || still.docPath !== mark.docPath) continue;
    const at = Math.min(Math.max(file.changed, mark.copiedAt), now);
    // 복사하기 전부터 있던 줄이면 언제 들어갔는지 모른다.
    saveMark(db, key, { ...mark, docPath: file.path, foundAt: at, exact: file.changed >= mark.copiedAt && sameDay(since, at) });
    changed = true;
  }
  return changed;
}

/** 까닭을 아는 막힘은 다른 말로 적힌 것도 찾는다. */
function withLine(files: DocFile[], key: string, line: string | null): DocFile | undefined {
  const lines = [...new Set([line, ...WALL_LINES[key.replace(/^w\./, '')] ?? []])].filter((l) => l !== null).map(squeeze).filter((l) => l !== '');
  return files.find((f) => {
    const text = squeeze(f.text);
    return lines.some((l) => text.includes(l));
  });
}

/** 지문이 없던 문서는 복사한 뒤에 생긴 것만. 목록에 늦게 오른 옛 문서도 있다. */
const isChanged = (f: DocFile, { prints, copiedAt }: Mark): boolean => (prints[f.path] === undefined ? f.changed >= copiedAt : prints[f.path] !== f.print);
