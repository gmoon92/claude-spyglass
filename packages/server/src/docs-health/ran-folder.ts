/**
 * docs-health/ran-folder.ts — 명령 하나가 그 스킬 폴더의 파일을 돌렸나
 *
 * 돌리는 꼴은 셀 수 없이 많다(변수에 담기, env -C, 파이썬의 sys.path). 그래서 반대로 가른다: 폴더가 적혔으면 돌린 것이고,
 * 글(.md)만 가리키거나 그 토막이 보기만 하는 명령일 때만 아니다. 모르면 돌린 것으로 본다.
 * 호출: unused-docs.ts, hit-rate/service computeDocsHealth(판정하며 읽은 명령으로 미리 봐 둔다).
 */
import { basename, dirname } from 'node:path';
import type { DocHealthRow } from './overview';

const escaped = (text: string): string => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

const SEEN_ONLY = /^\s*(?:#|(?:ls|cat|head|tail|wc|find|grep|rg|sed|stat|file|du|tree|diff|echo|printf|sort|uniq|cut|tr|nl|jq)(?!\S)|git(?:\s+-[Cc]\s+\S+|\s+--\S+)*\s+(?:log|diff|show|status|blame|ls-files|grep|add|commit)(?!\S))/;
/** 보는 명령이라도 그 안에서 돌리거나, 다른 파일로 옮겨 돌릴 수 있는 꼴. */
const MAY_RUN = /\$\(|`|<\(|\s-(?:exec|ok)(?:dir)?\s|>(?!&|\s*\/dev\/null)/;

/** 따옴표 안의 기호는 명령을 나누지 않는다. 줄을 넘는 따옴표는 짝이 어긋난 것일 수 있어 그대로 두고, 큰따옴표 안의 $( ) 는 돈다. */
const unquoted = (command: string): string => command.replace(/\\[\s\S]|'[^'\n]*'|"(?:[^"\\\n]|\\.)*"/g, (q) => (q[0] === '"' && /\$\(|`/.test(q) ? q : q.replace(/[;|&()<>\n]/g, ' ')));

/**
 * @param folder `skills/이름`. 상대 경로로 적으면 어느 프로젝트의 것인지 몰라서, 이름이 같으면 모두 돌린 것으로 본다.
 */
export function ranIn(folder: string): (command: string) => boolean {
  const [above, own] = folder.split('/') as [string, string];
  const [parent, name] = [escaped(above), escaped(own)];
  // 뒤가 글의 경로면 아니다.
  const rest = '(?![\\w-]|\\.\\w)(?!/[^\\s"\'`;|&()<>]*\\.md(?![\\w.,}/*?-]))';
  const whole = new RegExp(`(?<![\\w-])${parent}/${name}${rest}`);
  // 윗 폴더로 들어가거나 변수에 담고서 이름만 적은 것.
  const inParent = new RegExp(`(?:^|[\\s"'=(]|\\./|\\$\\{?\\w+\\}?["']?/)${name}(?=/)${rest}`);
  const hasParent = new RegExp(`(?<![\\w-])${parent}/?["']?(?=[\\s;&|)]|$)`);
  return (command) => {
    if (!command.includes(above) || !command.includes(own)) return false;
    const text = unquoted(command);
    const nameToo = hasParent.test(text);
    return text.split(/&&|\|\||[;\n]|(?<![>&])&(?![>&])/).some((part) =>
      (whole.test(part) || (nameToo && inParent.test(part))) && (MAY_RUN.test(part) || !part.split('|').every((p) => SEEN_ONLY.test(p))));
  };
}

export const isSkillFile = (path: string): boolean => path.endsWith('/SKILL.md');

/** 그 문서의 스킬 폴더(`skills/이름`). 스킬이 아니면 없다. */
export const skillFolders = (doc: Pick<DocHealthRow, 'locations'>): string[] =>
  doc.locations.flatMap(({ file_path }) => (file_path !== null && isSkillFile(file_path) ? [`${basename(dirname(dirname(file_path)))}/${basename(dirname(file_path))}`] : []));

/** 명령이 파일을 돌린 폴더. */
export function foldersRan(commands: Iterable<string>, folders: Iterable<string>): Set<string> {
  const ran = new Set<string>();
  const left = new Map([...folders].map((f) => [f, ranIn(f)]));
  if (left.size === 0) return ran;
  const any = new RegExp([...left.keys()].map((f) => escaped(basename(f))).join('|'));
  for (const command of commands) {
    if (!any.test(command)) continue;
    for (const [folder, isRan] of left) if (isRan(command)) { ran.add(folder); left.delete(folder); }
    if (left.size === 0) break;
  }
  return ran;
}
