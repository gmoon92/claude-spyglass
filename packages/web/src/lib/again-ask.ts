/**
 * lib/again-ask.ts — 「Claude 에게 부탁할 글」의 본문을 짠다. 보이는 글과 복사하는 글이 같다.
 *
 * 글은 `ui:again.ask.…` 에, 채울 것은 서버의 AgainAsk 에 있다. 기록에서 온 글은 번역에 끼우지 않고 뒤에 잇는다 — 그 안의 `{{ }}` 가 자리표로 읽히지 않게.
 * 이름 가리기가 켜져 있으면 부르는 쪽이 cases 와 worked 의 글을 먼저 가려서 준다.
 */
import type { AgainAsk, AgainRow } from '../../../types/src/again';

type T = (key: string, vars?: Record<string, unknown>) => string;

export function againAskText(t: T, row: Pick<AgainRow, 'tool' | 'days' | 'talks' | 'times'>, ask: AgainAsk): string {
  const { cases, worked, fence } = ask;
  // 오래된 원문이 지워지면 셋보다 적게 온다. 하나뿐이면 가리킬 번호도 없다.
  const left = Math.min(cases.length, 3);
  const box = (head: string, items: Array<{ n: number; text: string }>): string => {
    const text = items.map((i) => (left === 1 ? i.text.trimStart() : `${i.n})${i.text}`)).join('\n');
    return `${head}\n${fence}\n${text}\n${fence}`;
  };
  const ran = cases.flatMap((c, i) => (c.did === '' ? [] : [{ n: i + 1, text: `\n${c.did}` }]));
  return [
    t('ui:again.ask.opener'),
    t('ui:again.ask.about', { tool: row.tool, days: row.days, talks: row.talks, times: row.times, fence, count: row.days, recent: t(`ui:again.ask.recent-${left}`) }),
    box(t('ui:again.ask.case'), cases.map((c, i) => ({ n: i + 1, text: ` ${c.day}\n${c.line}` }))),
    ...(ran.length > 0 ? [box(t('ui:again.ask.ran'), ran)] : []),
    ...(worked.length > 0 ? [box(t('ui:again.ask.worked'), worked.map((w) => ({ n: w.n, text: `\n${w.did}` })))] : []),
    t('ui:again.ask.todo', { cause: t(`ui:again.ask.cause-${left}`) }),
    t('ui:again.ask.answer', { prevents: t(`ui:again.ask.prevents-${left}`) }),
  ].join('\n\n');
}
