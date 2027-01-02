/**
 * lib/same-names.ts — 한 목록에서 앞 글이 같은 대화를 시작한 때로 가른다(순수)
 *
 * 좁은 줄에는 이름의 앞부분만 보여, 같은 말로 시작한 대화는 같은 줄로 읽힌다. 겹치는 줄에만 붙이고 나머지는 그대로 둔다.
 * 시각까지 같으면 프로젝트를 더하고, 그래도 같으면 초를 적는다.
 */
import { clockOrDateName } from './when';

/** 이름의 앞이 이만큼 같으면 같은 줄로 읽힌다. */
const HEAD = 20;

export interface NamedTalk {
  id: string;
  /** 화면에 보이는 이름. 가렸으면 가린 이름이다. */
  name: string;
  /** 화면에 보이는 프로젝트. 모르면 null. */
  project: string | null;
  /** 모르면 null. 옛 서버는 주지 않는다. */
  startedAt: number | null;
}

const headOf = (name: string): string => [...name.normalize('NFC').trim()].slice(0, HEAD).join('');

/** 둘 이상이 나눠 가진 것만. */
const shared = <V>(rows: V[], keyOf: (row: V) => string): V[][] => [...Map.groupBy(rows, keyOf).values()].filter((same) => same.length > 1);

/** 겹치는 대화의 id 와 이름 곁에 적을 글. say 는 때를 「… 시작」으로 만든다. */
export function apart(talks: NamedTalk[], now: number, lang: string, say: (when: string) => string): Map<string, string> {
  const out = new Map<string, string>();
  const write = (rows: NamedTalk[], withProject: boolean, seconds: boolean): void => {
    for (const { id, project, startedAt } of rows) {
      const parts = [startedAt === null ? null : say(clockOrDateName(startedAt, now, lang, seconds)), withProject || startedAt === null ? project : null].filter((x) => x);
      if (parts.length > 0) out.set(id, parts.join(' · '));
    }
  };
  const textOf = ({ id }: NamedTalk): string => out.get(id) ?? '';
  for (const same of shared(talks, ({ name }) => headOf(name))) {
    write(same, false, false);
    for (const tied of shared(same, textOf)) {
      write(tied, true, false);
      for (const still of shared(tied, textOf)) write(still, true, true);
    }
  }
  return out;
}
