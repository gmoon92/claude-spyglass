/** features/docs/again/doc-places.ts — 이름이 같은 문서를 가르는 말. 어느 프로젝트의 것인지, 그것도 같으면 경로(순수) */
import type { AgainDoc } from '@spyglass/types';
import { shortenPath } from '../../../lib/shorten-path';

/** 문서가 든 프로젝트. 모든 프로젝트가 함께 쓰는 문서면 그 폴더 「~/.claude」. */
function projectOf(path: string): string {
  const short = shortenPath(path);
  const inside = short.lastIndexOf('/.claude/');
  const folder = short.slice(0, inside < 0 ? short.lastIndexOf('/') : inside);
  return folder === '~' && inside >= 0 ? '~/.claude' : folder.split('/').at(-1)!;
}

const isAlone = (all: readonly string[], x: string): boolean => all.indexOf(x) === all.lastIndexOf(x);

/** 문서마다 이름 곁에 적을 말. 이름이 하나뿐이면 null. */
export function docPlaces(docs: readonly AgainDoc[]): (string | null)[] {
  const names = docs.map((d) => d.name);
  const projects = docs.map((d) => `${d.name}\n${projectOf(d.path)}`);
  return docs.map((d, i) => (isAlone(names, d.name) ? null : isAlone(projects, projects[i]!) ? projectOf(d.path) : shortenPath(d.path)));
}
