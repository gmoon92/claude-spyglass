/**
 * features/docs/docs-words.tsx — 「문서」의 줄을 화면의 말로 바꾼다
 *
 * 기록이 말하지 않는 것은 쓰지 않는다. 묶음은 어림이라 되풀이한 수를 말하지 않고, 지나친 수는 몇 번 가운데인지 알 때만 함께 말한다.
 * 가리기가 켜지면 부탁·규칙 문장·경로·프로젝트를 가리고, 원문을 주는 복사 단추를 끈다. 문서 이름은 가리지 않는다.
 *
 * 호출 흐름: DocsScreen → docsWords(…)(줄) → PaneScreen 의 items · detail.
 */
import type { PaneDetail, PaneLink } from '../../components/pane/PaneScreen';
import { PaneChoices, PaneSay } from '../../components/pane/PaneMiddle';
import type { PrivacyAlias } from '../../lib/privacy-alias';
import type { AfterRow, DocKind, DocsRow, NeverRow, RuleRow, ToolRow } from './docs-rows';

export interface DocsActions {
  /** 그 부탁을 펼친 기록으로 간다. */
  read: (sessionId: string, turnId: string) => void;
  copy: (id: string, text: string) => void;
  drop: (key: string) => void;
  requests: () => void;
}
export interface DocsWordsInput {
  t: (key: string, vars?: Record<string, unknown>) => string;
  lang: string;
  privacy: PrivacyAlias;
  now: number;
  /** 방금 복사한 줄. 단추를 잠시 쉰다. */
  copied: string | null;
  /** 고른 문서를 가장 많이 부른 프로젝트(이미 가린 이름). 부른 프로젝트가 하나뿐이거나 모르면 null. */
  topProject: string | null;
  act: DocsActions;
}
export interface DocsWords { name: string; why: string; detail: PaneDetail }

const DAY = 24 * 60 * 60_000;
/** 이보다 적게 불린 문서는 「잘 불린다」고 하지 않는다. */
const WELL_CALLED = 5;

export function dayText(at: number, lang: string): string {
  return new Intl.DateTimeFormat(lang, { month: 'long', day: 'numeric' }).format(at);
}

/** 「0.2초」 「3분」. 문장에 들어가므로 단위를 줄이지 않는다. */
export function spanText(ms: number, lang: string): string {
  const s = ms / 1000;
  const [value, unit] = s < 60 ? [s, 'second'] : [s / 60, 'minute'];
  const text = new Intl.NumberFormat(lang, { style: 'unit', unit, unitDisplay: 'long', maximumFractionDigits: value < 10 && unit === 'second' ? 1 : 0 }).format(value);
  return lang === 'ja' ? text.replace(/\s/g, '') : text;
}

const baseName = (path: string): string => path.split('/').at(-1) ?? path;
/** 목록과 상자에는 한 줄로 넣는다. */
const oneLine = (text: string): string => text.trim().replace(/\s+/g, ' ');

export function docsWords({ t, lang, privacy, now, copied, topProject, act }: DocsWordsInput): (row: DocsRow) => DocsWords {
  const { masked } = privacy;
  const say = (key: string, vars?: Record<string, unknown>): string => t(`ui:docsView.${key}`, vars);
  const n = (value: number): string => value.toLocaleString(lang);
  const copying = (id: string, label: string, text: string): Pick<PaneDetail, 'action'> =>
    ({ action: copied === id ? { label: say('copied'), run: () => undefined, disabled: true } : { label, run: () => act.copy(id, text), disabled: masked } });
  const pathCode = (path: string | null): string | undefined => (path ? privacy.path(path) : undefined);
  const named = ({ doc, type }: { doc: string; type: DocKind | null }): string => (type ? say(`named.${type}`, { doc }) : doc);
  const drop = (key: string): PaneLink => ({ label: say('drop'), run: () => act.drop(key) });

  const rule = (r: RuleRow): DocsWords => {
    const often = r.often ? 'often' : 'sometimes';
    const line = say('rule.say', { commands: r.commands.join(', '), doc: r.doc });
    const { last } = r;
    return {
      name: say('rule.name', { doc: r.doc }),
      why: say(`rule.${often}.why`),
      detail: {
        head: say(`rule.${often}.head`, { doc: r.doc }),
        todo: r.file && !masked ? say('rule.todo', { file: baseName(r.file) }) : say('rule.todo-hidden'),
        middle: <PaneSay text={masked ? privacy.content(line) : line} />,
        ...copying(r.id, say('rule.copy'), line),
        more: {
          lead: say(r.sentence ? 'rule.lead-now' : 'rule.lead', { total: n(r.total), missed: n(r.missed) }),
          code: r.sentence ? privacy.content(r.sentence) : undefined,
          links: last ? [{ label: say('rule.read'), run: () => act.read(last.sessionId, last.turnId) }] : undefined,
        },
      },
    };
  };

  const never = (r: NeverRow): DocsWords => {
    const many = r.paths.length > 1;
    const lead = r.lastCalledAt !== null ? say('never.lead-called', { date: dayText(r.lastCalledAt, lang) })
      : r.firstSeenAt !== null && now - r.firstSeenAt >= DAY ? say('never.lead', { n: n(Math.floor((now - r.firstSeenAt) / DAY)) }) : null;
    const todo = { blank: 'never.todo-blank', differs: many ? 'never.todo-differs' : 'never.todo', unused: 'never.todo' }[r.why];
    return {
      name: named(r),
      why: say(r.why === 'blank' ? 'never.why-blank' : 'never.why'),
      detail: {
        head: say(r.why === 'blank' ? 'never.head-blank' : r.lastCalledAt === null ? 'never.head' : 'never.head-called'),
        todo: say(todo, { n: r.paths.length }),
        ...(r.paths.length > 0 ? copying(r.id, say(many ? 'never.copy-many' : 'copy-path', { n: r.paths.length }), r.paths.join('\n')) : {}),
        more: lead ? { lead, code: r.paths.length > 0 ? (masked ? privacy.path(r.paths[0]) : r.paths.join('\n')) : undefined } : undefined,
      },
    };
  };

  const after = ({ id, doc, path, effect }: AfterRow): DocsWords => {
    const days = effect.window_days;
    if (effect.status !== 'ready') {
      const waiting = effect.status === 'waiting';
      return {
        name: doc,
        why: say(waiting ? 'after.wait.why' : 'after.short.why'),
        detail: {
          head: say(waiting ? 'after.wait.head' : 'after.short.head'),
          todo: waiting && effect.days_left ? say('after.wait.todo', { n: effect.days_left }) : undefined,
          more: { lead: waiting ? say('after.wait.lead', { days }) : say('after.short.lead', { days, n: effect.min_turns }) },
        },
      };
    }
    const before = effect.before.miss ?? 0, since = effect.after.miss ?? 0;
    const state = since === 0 ? 'kept' : since < before ? 'less' : 'still';
    return {
      name: doc,
      why: say(`after.${state}.why`),
      detail: {
        head: say(`after.${state}.head`),
        todo: say(state === 'kept' ? 'after.kept.todo' : 'after.still.todo'),
        ...(state === 'still' && path ? copying(id, say('copy-path'), path) : {}),
        more: { lead: say(before > 0 && since > 0 ? 'after.lead' : before > 0 ? 'after.lead-kept' : since > 0 ? 'after.lead-new' : 'after.lead-none', { days, before: n(before), after: n(since) }) },
      },
    };
  };

  const tool = (r: ToolRow): DocsWords => {
    const count = r.failures > 0 ? say('tool.lead', { total: n(r.calls), failed: n(r.failures) }) : say('tool.lead-none', { total: n(r.calls) });
    return {
      name: r.name,
      why: say(`tool.${r.fails}.why`),
      detail: {
        head: say(`tool.${r.fails}.head`, { name: r.name }),
        todo: say(r.fails === 'rarely' ? 'nothing' : 'tool.todo'),
        action: r.fails === 'rarely' ? undefined : { label: say('tool.open'), run: act.requests },
        more: { lead: r.usualMs ? `${count} ${say('tool.usual', { span: spanText(r.usualMs, lang) })}` : count, code: r.full ?? undefined },
      },
    };
  };

  return (row) => {
    switch (row.kind) {
      case 'rule': return rule(row);
      case 'never': return never(row);
      case 'after': return after(row);
      case 'tool': return tool(row);
      case 'repeat': {
        const asks = row.asks.map(oneLine);
        return {
          name: privacy.input(asks[0]),
          why: say('repeat.why'),
          detail: {
            head: say('repeat.head'),
            todo: say('repeat.todo'),
            middle: <PaneChoices items={masked ? [privacy.input(asks[0])] : asks} />,
            ...copying(row.id, say('repeat.copy'), [say('repeat.say'), ...asks.map((x) => `- ${x}`)].join('\n')),
            more: { lead: say('repeat.lead', { date: dayText(row.lastAt, lang) }), links: [drop(row.key)] },
          },
        };
      }
      case 'uncalled': {
        const ask = oneLine(row.ask);
        return {
          name: privacy.input(ask),
          why: say('uncalled.why'),
          detail: {
            head: say('uncalled.head', { doc: row.doc }),
            todo: say('uncalled.todo', { doc: row.doc }),
            middle: <PaneSay text={privacy.input(ask)} />,
            ...copying(row.id, say('uncalled.copy'), ask),
            more: { lead: say(row.sometimes ? 'uncalled.lead-sometimes' : 'uncalled.lead'), code: pathCode(row.path), links: [drop(row.key)] },
          },
        };
      }
      case 'good': {
        const well = row.calls >= WELL_CALLED;
        return {
          name: named(row),
          why: say(well ? 'good.why' : 'good.why-some'),
          detail: {
            head: say(well ? 'good.head' : 'good.head-some'),
            todo: say('nothing'),
            more: { lead: topProject ? say('good.lead-project', { n: n(row.calls), project: topProject }) : say('good.lead', { n: n(row.calls) }), code: pathCode(row.path) },
          },
        };
      }
      case 'fresh': return {
        name: named(row),
        why: say('fresh.why'),
        detail: { head: say('fresh.head'), todo: say('fresh.todo'), more: row.path ? { lead: say('fresh.lead'), code: pathCode(row.path) } : undefined },
      };
      case 'copy': return { name: row.doc, why: say('fold-why'), detail: { head: say('fold-head'), todo: say('fold-todo') } };
      case 'load': return {
        name: privacy.path(row.name),
        why: say('load.why'),
        detail: {
          head: say('load.head'),
          todo: say('load.todo'),
          more: { lead: say('load.lead', { date: dayText(row.since, lang), n: n(row.sessions) }), code: pathCode(row.path) },
        },
      };
    }
  };
}
