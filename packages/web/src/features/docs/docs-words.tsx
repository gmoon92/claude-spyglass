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
  retry: () => void;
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

const K = 'ui:docs-view';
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
  const n = (value: number): string => value.toLocaleString(lang);
  const copying = (id: string, label: string, text: string): Pick<PaneDetail, 'action'> =>
    ({ action: copied === id ? { label: t(`${K}.copied`), run: () => undefined, disabled: true } : { label, run: () => act.copy(id, text), disabled: masked } });
  const pathCode = (path: string | null): string | undefined => (path ? privacy.path(path) : undefined);
  const named = ({ doc, type }: { doc: string; type: DocKind | null }): string => (type ? t(`${K}.named.${type}`, { doc }) : doc);
  const drop = (key: string): PaneLink => ({ label: t(`${K}.drop`), run: () => act.drop(key) });

  const rule = (r: RuleRow): DocsWords => {
    const often = r.often ? 'often' : 'sometimes';
    const line = t(`${K}.rule.say`, { commands: r.commands.join(', '), doc: r.doc });
    const { last } = r;
    return {
      name: t(`${K}.rule.name`, { doc: r.doc }),
      why: t(`${K}.rule.${often}.why`),
      detail: {
        head: t(`${K}.rule.${often}.head`, { doc: r.doc }),
        todo: r.file && !masked ? t(`${K}.rule.todo`, { file: baseName(r.file) }) : t(`${K}.rule.todo-hidden`),
        middle: <PaneSay text={masked ? privacy.content(line) : line} />,
        ...copying(r.id, t(`${K}.rule.copy`), line),
        more: {
          lead: t(r.sentence ? `${K}.rule.lead-now` : `${K}.rule.lead`, { total: n(r.total), missed: n(r.missed) }),
          code: r.sentence ? privacy.content(r.sentence) : undefined,
          links: last ? [{ label: t(`${K}.rule.read`), run: () => act.read(last.sessionId, last.turnId) }] : undefined,
        },
      },
    };
  };

  const never = (r: NeverRow): DocsWords => {
    const many = r.paths.length > 1;
    const lead = r.lastCalledAt !== null ? t(`${K}.never.lead-called`, { date: dayText(r.lastCalledAt, lang) })
      : r.firstSeenAt !== null && now - r.firstSeenAt >= DAY ? t(`${K}.never.lead`, { n: n(Math.floor((now - r.firstSeenAt) / DAY)) }) : null;
    const todo = { blank: `${K}.never.todo-blank`, differs: many ? `${K}.never.todo-differs` : `${K}.never.todo`, unused: `${K}.never.todo` }[r.why];
    return {
      name: named(r),
      why: t(r.why === 'blank' ? `${K}.never.why-blank` : `${K}.never.why`),
      detail: {
        head: t(r.why === 'blank' ? `${K}.never.head-blank` : r.lastCalledAt === null ? `${K}.never.head` : `${K}.never.head-called`),
        todo: t(todo, { n: r.paths.length }),
        ...(r.paths.length > 0 ? copying(r.id, t(many ? `${K}.never.copy-many` : `${K}.copy-path`, { n: r.paths.length }), r.paths.join('\n')) : {}),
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
        why: t(waiting ? `${K}.after.wait.why` : `${K}.after.short.why`),
        detail: {
          head: t(waiting ? `${K}.after.wait.head` : `${K}.after.short.head`),
          todo: waiting && effect.days_left ? t(`${K}.after.wait.todo`, { n: effect.days_left }) : undefined,
          more: { lead: waiting ? t(`${K}.after.wait.lead`, { days }) : t(`${K}.after.short.lead`, { days, n: effect.min_turns }) },
        },
      };
    }
    const before = effect.before.miss ?? 0, since = effect.after.miss ?? 0;
    const state = since === 0 ? 'kept' : since < before ? 'less' : 'still';
    return {
      name: doc,
      why: t(`${K}.after.${state}.why`),
      detail: {
        head: t(`${K}.after.${state}.head`),
        todo: t(state === 'kept' ? `${K}.after.kept.todo` : `${K}.after.still.todo`),
        ...(state === 'still' && path ? copying(id, t(`${K}.copy-path`), path) : {}),
        more: { lead: t(before > 0 && since > 0 ? `${K}.after.lead` : before > 0 ? `${K}.after.lead-kept` : since > 0 ? `${K}.after.lead-new` : `${K}.after.lead-none`, { days, before: n(before), after: n(since) }) },
      },
    };
  };

  const tool = (r: ToolRow): DocsWords => {
    const count = r.failures > 0 ? t(`${K}.tool.lead`, { total: n(r.calls), failed: n(r.failures) }) : t(`${K}.tool.lead-none`, { total: n(r.calls) });
    return {
      name: r.name,
      why: t(`${K}.tool.${r.fails}.why`),
      detail: {
        head: t(`${K}.tool.${r.fails}.head`, { name: r.name }),
        todo: t(r.fails === 'rarely' ? `${K}.nothing` : `${K}.tool.todo`),
        action: r.fails === 'rarely' ? undefined : { label: t(`${K}.tool.open`), run: act.requests },
        more: { lead: r.usualMs ? `${count} ${t(`${K}.tool.usual`, { span: spanText(r.usualMs, lang) })}` : count, code: r.full ?? undefined },
      },
    };
  };

  return (row) => {
    switch (row.kind) {
      case 'rule': return rule(row);
      case 'never': return never(row);
      case 'after': return after(row);
      case 'tool': return tool(row);
      case 'unread': return { name: row.doc, why: t(`${K}.down.head`), detail: { head: t(`${K}.down.head`), action: { label: t(`${K}.down.button`), run: act.retry } } };
      case 'repeat': {
        const asks = row.asks.map(oneLine);
        return {
          name: privacy.input(asks[0]),
          why: t(`${K}.repeat.why`),
          detail: {
            head: t(`${K}.repeat.head`),
            todo: t(`${K}.repeat.todo`),
            middle: <PaneChoices items={masked ? [privacy.input(asks[0])] : asks} />,
            ...copying(row.id, t(`${K}.repeat.copy`), [t(`${K}.repeat.say`), ...asks.map((x) => `- ${x}`)].join('\n')),
            more: { lead: t(`${K}.repeat.lead`, { date: dayText(row.lastAt, lang) }), links: [drop(row.key)] },
          },
        };
      }
      case 'uncalled': {
        const ask = oneLine(row.ask);
        return {
          name: privacy.input(ask),
          why: t(`${K}.uncalled.why`),
          detail: {
            head: t(`${K}.uncalled.head`, { doc: row.doc }),
            todo: t(`${K}.uncalled.todo`, { doc: row.doc }),
            middle: <PaneSay text={privacy.input(ask)} />,
            ...copying(row.id, t(`${K}.uncalled.copy`), ask),
            more: { lead: t(row.sometimes ? `${K}.uncalled.lead-sometimes` : `${K}.uncalled.lead`), code: pathCode(row.path), links: [drop(row.key)] },
          },
        };
      }
      case 'good': {
        const well = row.calls >= WELL_CALLED;
        return {
          name: named(row),
          why: t(well ? `${K}.good.why` : `${K}.good.why-some`),
          detail: {
            head: t(well ? `${K}.good.head` : `${K}.good.head-some`),
            todo: t(`${K}.nothing`),
            more: { lead: topProject ? t(`${K}.good.lead-project`, { n: n(row.calls), project: topProject }) : t(`${K}.good.lead`, { n: n(row.calls) }), code: pathCode(row.path) },
          },
        };
      }
      case 'fresh': return {
        name: named(row),
        why: t(`${K}.fresh.why`),
        detail: { head: t(`${K}.fresh.head`), todo: t(`${K}.fresh.todo`), more: row.path ? { lead: t(`${K}.fresh.lead`), code: pathCode(row.path) } : undefined },
      };
      case 'copy': return { name: row.doc, why: t(`${K}.fold-why`), detail: { head: t(`${K}.fold-head`), todo: t(`${K}.fold-todo`) } };
      case 'load': return {
        name: privacy.path(row.name),
        why: t(`${K}.load.why`),
        detail: {
          head: t(`${K}.load.head`),
          todo: t(`${K}.load.todo`),
          more: { lead: t(`${K}.load.lead`, { date: dayText(row.since, lang), n: n(row.sessions) }), code: pathCode(row.path) },
        },
      };
    }
  };
}
