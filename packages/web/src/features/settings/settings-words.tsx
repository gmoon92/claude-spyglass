/**
 * features/settings/settings-words.tsx — 「설정」의 줄마다 이름, 까닭, 상세의 말
 *
 * 아직 읽지 못한 값은 말하지 않는다. 상세가 null 이면 읽는 중이다.
 * 호출 흐름: SettingsScreen → settingsWords(…)(줄) → PaneScreen 의 items · detail.
 */
import type { ReactNode } from 'react';
import { keyRows } from '../../app/keys';
import { Icon } from '../../components/kit/Icon';
import type { PaneAction, PaneDetail, PaneLink } from '../../components/pane/PaneScreen';
import { PaneRows } from '../../components/pane/PaneRows';
import { LANG_LABELS } from '../../components/LangSwitcher';
import type { PrivacyAlias } from '../../lib/privacy-alias';
import { findStatusItem, type StatusPayload } from '../../lib/status-api';
import type { Summon } from '../../lib/summon';
import { openRepo } from '../../lib/star';
import { THEME_NAME_KEYS } from '../../themes/ThemePicker';
import { alertText, KIND_KEYS, type AlertKind } from '../alerts/alert-text';
import type { FixResult } from './fix-actions';
import { UNDO_BUTTON_KEYS } from './InstallPreviewPanel';
import { LookSheet } from './LookSheet';
import type { DiagnosticBundle } from './install-sources';
import { problemsOf, type SettingsRowId } from './settings-rows';
import { conditionalLines, diagnosticLines, type SheetAction, type SheetLine } from './sheet-logic';
import { storageRows, type StorageRow } from './storage-logic';
import type { AlertList } from './use-alerts';
import type { Cleanup } from './use-cleanup';
import type { Asking, Install } from './use-install';

export interface SettingsWordsInput {
  t: (key: string, vars?: Record<string, unknown>) => string;
  lang: string;
  /** 고른 테마. 고를 것이 하나뿐이거나 읽기 전이면 null. */
  theme: string | null;
  privacy: PrivacyAlias;
  /** 「3분 전」. */
  ago: (at: number) => string;
  /** 알림의 시각. */
  clock: (at: number) => string;
  size: (bytes: number) => string;
  /** 읽기 전이면 undefined, 읽지 못했으면 null. */
  status: StatusPayload | null | undefined;
  /** 다시 읽지 못해 지난 값을 보이고 있으면 그 값을 읽은 때. 지금 값이면 null. */
  old: { status: number | null; storage: number | null };
  /** [다시 확인]을 눌러 확인했고 달라진 것이 없으면 그때. */
  checked: number | null;
  bundle: DiagnosticBundle | null;
  install: Pick<Install, 'busy' | 'result' | 'asking' | 'undo' | 'retired'>;
  cleanup: Pick<Cleanup, 'storage' | 'failed' | 'job' | 'done'>;
  alerts: AlertList | null | undefined;
  /** 어디서든 작은 창을 부르는 단축키. 앱 밖이면 null. */
  summon: Summon | null;
  /** 데스크톱 앱 안인가. */
  app: boolean;
  /** 「개발자 패널」이 켜져 있나. */
  dev: boolean;
  /** 복사할 글. 아직 다 읽지 못했으면 null. */
  share: string | null;
  copied: boolean;
  act: {
    recheck: () => void;
    retryStatus: () => void;
    retryStorage: () => void;
    fix: (action: SheetAction) => void;
    reinstall: () => void;
    update: () => void;
    ask: (what: Asking) => void;
    confirm: () => void;
    cancel: () => void;
    clean: () => void;
    lang: (lang: string) => void;
    /** 그만 볼 종류를 통째로 바꾼다. */
    mute: (kinds: readonly AlertKind[]) => void;
    retryAlerts: () => void;
    open: (path: string) => void;
    mask: (on: boolean) => void;
    dev: (on: boolean) => void;
    terms: () => void;
    copy: (text: string) => void;
  };
}
export interface SettingsWords { name: string; why: string; mark?: ReactNode; detail: PaneDetail | null }

const V = 'ui:settings-pane';
const S = 'ui:settings-view.sheet';
const KINDS = Object.keys(KIND_KEYS) as AlertKind[];
/** 「자세히」에서 여는 최근 알림의 수. */
const LATEST = 5;

/** 고칠 것 → [첫 문장, 할 일]. 없는 것은 서버의 말을 그대로 쓴다. */
const FOUND: Record<string, readonly [string, string]> = {
  'hooks.not-registered': [`${V}.link.not-registered`, `${V}.link.todo-fix`],
  'hooks.profile-incomplete': [`${V}.link.incomplete`, `${V}.link.todo-fix`],
  'hooks.script-missing': [`${V}.link.script-missing`, `${V}.link.todo-fix`],
  'hooks.dir-mismatch': [`${V}.link.other-folder`, `${V}.link.todo-fix`],
  'hooks.retired-hooks': [`${V}.link.retired`, `${V}.link.todo-fix`],
  'hooks.settings-broken': [`${V}.link.broken`, `${V}.link.todo-broken`],
  'hooks.not-receiving': [`${V}.link.silent`, `${V}.link.todo-restart`],
  'proxy.not-installed': [`${V}.link.usage-off`, `${V}.link.todo-fix`],
  'proxy.corrupted': [`${V}.link.usage-broken`, `${V}.link.todo-fix`],
  'proxy.bypassed': [`${V}.link.usage-missed`, `${V}.link.todo-terminal`],
  'config.parse-error': [`${V}.link.config`, `${V}.link.todo-config`],
  'claude.missing': [`${V}.link.no-claude`, `${V}.link.todo-claude`],
  'tools.missing': [`${V}.link.no-tool`, `${V}.link.todo-tool`],
  'graph.missing': [`${V}.link.no-graph`, `${V}.link.todo-graph`],
  'graph.missing-no-installer': [`${V}.link.no-graph`, `${V}.link.todo-installer`],
  'graph.stopped': [`${V}.link.graph-stopped`, `${V}.link.todo-graph-restart`],
};

/** 하나일 때의 글은 count 로만 골라진다. 서버는 그 수를 bypassedSessions 로 준다. */
const counted = (vars: SheetLine['messageVars']): SheetLine['messageVars'] => (typeof vars?.bypassedSessions === 'number' ? { ...vars, count: vars.bypassedSessions } : vars);

export function settingsWords(input: SettingsWordsInput): (row: SettingsRowId) => SettingsWords {
  const { t, lang, theme, privacy, ago, clock, size, status, old, checked, bundle, install, cleanup, alerts, summon, app, dev, share, copied, act } = input;
  const terms: PaneLink = { label: t(`${V}.keys.terms`), run: act.terms };
  const recheck: PaneLink = { label: t(`${S}.action.recheck`), run: act.recheck };
  const down = { head: t(`${V}.down`), action: recheck };
  const working: PaneAction = { label: t(`${S}.action.working`), run: () => undefined, disabled: true };
  const told = ({ key, vars, noteKey }: FixResult): string => [t(key, vars), noteKey ? t(noteKey) : ''].filter(Boolean).join(' ');

  /** 지난 값을 보일 때, 언제 값인지와 다시 읽는 단추. */
  const stale = (at: number | null, run: () => void): Pick<PaneDetail, 'note' | 'links'> | null =>
    (at === null ? null : { note: t(`${V}.stale`, { when: ago(at) }), links: [{ label: t(`${V}.retry`), run }] });

  const problem = (line: SheetLine): { head: string; todo?: string; action: PaneAction } => {
    const reason = line.messageKey.split('.').at(-1) ?? '';
    const words = FOUND[`${line.id}.${reason}`];
    const { action, messageVars } = line;
    const vars = counted(messageVars);
    return {
      head: words ? t(words[0], vars) : t(line.messageKey, vars),
      todo: words && t(words[1]),
      action: install.busy ? working : action ? { label: t(action.labelKey), run: () => act.fix(action) } : recheck,
    };
  };

  /** 한 번 더 묻는 칸. */
  const asked = (what: Asking): PaneDetail => {
    const { hooks, proxy } = install.undo;
    const cancel: PaneLink[] = install.busy ? [] : [{ label: t(`${S}.preview.cancel`), run: act.cancel }];
    if (what === 'restart-graph') {
      return { head: t(`${V}.link.graph-stopped`), todo: t(`${S}.graph.restart-confirm`), action: install.busy ? working : { label: t(`${S}.action.restart`), run: act.confirm }, links: cancel };
    }
    const todo = what === 'undo-proxy' ? t(`${S}.proxy-undo.confirm`, { when: proxy ? ago(proxy.createdAt) : '' })
      : install.retired ? [t(`${S}.retired-undo.confirm`, { when: hooks ? ago(hooks.createdAt) : '' }), t(`${S}.retired-undo.confirm-after`), t(`${S}.retired-undo.confirm-backup`)].join(' ')
        : t(`${S}.undo.confirm`, { when: hooks ? ago(hooks.createdAt) : '' });
    return {
      head: t(what === 'undo-proxy' ? UNDO_BUTTON_KEYS.proxy : install.retired ? UNDO_BUTTON_KEYS.retired : UNDO_BUTTON_KEYS.hooks),
      todo,
      action: install.busy ? working : { label: t(`${S}.undo.apply`), run: act.confirm },
      links: cancel,
    };
  };

  const link = (): SettingsWords => {
    const name = t(`${V}.link.name`);
    if (!status) return { name, why: '', detail: status === null ? down : null };
    const problems = problemsOf(status, bundle);
    const first = problems[0] ? problem(problems[0]) : null;
    const hooks = findStatusItem(status, 'hooks');
    const version = findStatusItem(status, 'version');
    const newer = version?.reason === 'update-available';
    const at = hooks?.detail.lastEventAt;
    const receiving = hooks?.reason === 'receiving';
    const update: PaneLink = { label: t(`${S}.action.update`), run: act.update };
    const rebuild = bundle?.diag?.graph.sync?.rebuild;
    const config = findStatusItem(status, 'config')?.detail;
    const code = config?.error ? privacy.content(`${config.error} (${config.path ?? ''})`) : undefined;
    const past = stale(old.status, act.retryStatus);
    const usedAt = findStatusItem(status, 'proxy')?.detail.lastRequestAt;
    const checkedAt = version?.detail.lastCheckedAt;
    const again = checked === null ? undefined : t(`${V}.link.checked`, { when: clock(checked) });
    const rechecks = first?.action.run === act.recheck;
    const note = install.result ? told(install.result) : past ? past.note
      : newer ? (version.detail.updateVersion ? t(`${V}.link.newer`, { version: version.detail.updateVersion }) : t(`${V}.link.newer-unnamed`))
        : rebuild ? t(`${S}.graph.rebuilding`, { percent: rebuild.percent }) : rechecks ? again : undefined;

    const detail: PaneDetail = install.asking ? asked(install.asking) : {
      ...(first ?? {
        head: t(past ? 'ui:now.down.head' : receiving ? `${V}.link.head` : `${V}.link.head-ready`),
        todo: at ? t(`${V}.link.last`, { when: ago(at) }) : t(status.recordsUnread ? 'ui:unread.head' : `${V}.link.todo-first`),
        action: install.busy ? working : newer ? update : undefined,
      }),
      middle: problems.length > 1 ? (
        <PaneRows rows={problems.slice(1).map((line) => { const { head, action } = problem(line); return { id: line.id, name: head, why: action.label, run: action.disabled ? undefined : action.run }; })} />
      ) : undefined,
      note,
      links: past?.links,
      more: {
        lead: [version?.detail.runningVersion ? t({ 'up-to-date': `${V}.link.version`, 'update-available': `${V}.link.version-old`, checking: `${V}.link.version-checking` }[version.reason] ?? `${V}.link.version-unknown`, { version: version.detail.runningVersion }) : '',
          checkedAt && version.reason !== 'checking' ? t(`${V}.link.version-checked`, { when: ago(checkedAt) }) : '',
          usedAt ? t(`${V}.link.usage-last`, { when: ago(usedAt) }) : ''].filter(Boolean).join(' '),
        code,
        links: [
          ...(first && newer ? [update] : []),
          ...(rechecks ? [] : [recheck]),
          ...(install.busy ? [] : [
            { label: t(`${V}.link.reinstall`), run: act.reinstall },
            ...(install.undo.hooks ? [{ label: t(install.retired ? UNDO_BUTTON_KEYS.retired : UNDO_BUTTON_KEYS.hooks), run: () => act.ask('undo-hooks') }] : []),
            ...(install.undo.proxy ? [{ label: t(UNDO_BUTTON_KEYS.proxy), run: () => act.ask('undo-proxy') }] : []),
          ]),
        ],
        note: rechecks ? undefined : again,
      },
    };
    return { name, why: t(first ? `${V}.link.why-fix` : past ? 'ui:now.down.head' : newer ? `${V}.link.why-newer` : receiving ? `${V}.link.why` : `${V}.link.why-ready`), detail };
  };

  const disk = (): SettingsWords => {
    const name = t(`${V}.disk.name`);
    if (!status) return { name, why: '', detail: status === null ? down : null };
    const item = findStatusItem(status, 'disk');
    const { storage, job, done } = cleanup;
    const stuck = status.diagnostics?.find((d) => d.id === 'cleanup');
    const short = item !== null && item.level !== 'ok';
    const unknown = item === null || item.reason === 'unknown';
    const running = job?.state === 'running';
    const last = storage?.last_cleanup ?? null;
    // 직접 한 정리의 일수는 그때 고른 기간이라 두는 기간이 아니다.
    const days = (last && !last.manual ? last.retention_days : null) ?? bundle?.diag?.retention?.days ?? null;
    const keep = days === null ? t(`${V}.disk.keep-summary`) : t(`${V}.disk.keep`, { days });
    const clean: PaneLink | null = storage && 'cleanup_job' in storage && !running ? { label: t(`${V}.disk.clean`), run: act.clean } : null;
    const left = last?.reclaim_pending === true;
    const urgent = short || stuck !== undefined || left;
    const backups = storage?.kept_backups;
    const ended = done && [
      done.freed_bytes ? t(`${S}.storage.cleanup.done-announce-size`, { count: done.deleted_sessions ?? 0, size: size(done.freed_bytes) }) : t(`${S}.storage.cleanup.done-announce`, { count: done.deleted_sessions ?? 0 }),
      done.kept_backups ? t(`${S}.storage.cleanup.done-backups`, { count: done.kept_backups.count, size: size(done.kept_backups.bytes) }) : '',
    ].filter(Boolean).join(' ');
    const free = item?.detail.freeBytes;
    const past = stale(old.storage, act.retryStorage) ?? stale(old.status, act.retryStatus)
      ?? (!storage && cleanup.failed ? { note: t(`${S}.storage.failed`), links: [{ label: t(`${V}.retry`), run: act.retryStorage }] } : null);
    const rows = storage && storageRows(storage, { diskLevel: item?.level ?? 'ok', retentionDays: days, fmtSize: size, fmtTime: clock });
    const shown = rows && [...rows.main.filter((r) => r.id === 'used'), ...rows.detail, ...rows.main.filter((r) => r.id === 'disk-free')];
    const value = (r: StorageRow): string => r.value ?? (r.valueKey ? t(r.valueKey.key, r.valueKey.vars) : '');
    return {
      name,
      why: t(short ? `${V}.disk.why-low` : stuck ? `${V}.link.why-fix` : unknown ? `${V}.disk.why-unknown` : `${V}.disk.why`),
      detail: {
        head: t(short ? (item.reason === 'critical' ? `${V}.disk.head-full` : `${V}.disk.head-low`) : stuck ? `${V}.disk.head-stuck` : unknown ? `${V}.disk.head-unknown` : `${V}.disk.head`),
        todo: short && free != null ? t(`${V}.disk.todo-low`, { free: size(free) }) : stuck && !short ? t(`${V}.disk.todo-stuck`, { count: Number(stuck.detail.count) || 1 }) : keep,
        middle: shown ? <PaneRows rows={shown.map((r) => ({ id: r.id, name: t(r.labelKey), why: value(r) }))} /> : undefined,
        action: urgent && clean ? clean : undefined,
        note: running ? t(`${V}.disk.running`, { step: job.step }) : ended ?? past?.note ?? (left ? t(`${V}.disk.left`) : undefined),
        links: past?.links,
        more: storage ? {
          lead: [
            last ? t(`${V}.disk.cleaned`, { when: ago(last.at) }) : t(`${V}.disk.not-cleaned`),
            last ? t(`${V}.disk.cleaned-older`, { days: last.retention_days, count: last.deleted_sessions }) : '',
            backups ? t(`${S}.storage.cleanup.done-backups`, { count: backups.count, size: size(backups.bytes) }) : '',
          ].filter(Boolean).join(' '),
          code: stuck?.detail.error ? privacy.content(String(stuck.detail.error)) : undefined,
          links: clean && !urgent ? [clean] : undefined,
        } : undefined,
      },
    };
  };

  const bell = (): SettingsWords => {
    const name = t(`${V}.bell.name`);
    if (!alerts) return { name, why: '', detail: alerts === null ? { head: t(`${V}.bell.down`), action: { label: t(`${V}.retry`), run: act.retryAlerts } } : null };
    const { muted } = alerts;
    const off = KINDS.every((k) => muted.includes(k));
    const some = !off && muted.length > 0;
    const latest = alerts.alerts.slice(0, LATEST);
    return {
      name,
      why: t(off ? `${V}.off` : some ? `${V}.bell.why-some` : `${V}.on`),
      detail: {
        head: t(off ? `${V}.bell.head-off` : some ? `${V}.bell.head-some` : `${V}.bell.head`),
        todo: t(`${V}.bell.todo`),
        middle: <PaneRows rows={KINDS.map((k) => {
          const quiet = muted.includes(k);
          return { id: k, name: t(KIND_KEYS[k]), why: t(quiet ? `${V}.off` : `${V}.on`), run: () => act.mute(quiet ? muted.filter((x) => x !== k) : [...muted, k]) };
        })} />,
        action: { label: t(off ? `${V}.bell.turn-on` : `${V}.bell.turn-off`), run: () => act.mute(off ? [] : KINDS) },
        more: latest.length > 0 ? {
          lead: t(`${V}.bell.latest`),
          links: latest.map((a) => { const { title, path } = alertText(a, { t, locale: lang, privacy }); return { label: `${title} (${clock(a.at)})`, run: () => act.open(path) }; }),
        } : undefined,
      },
    };
  };

  /** 수집이 스스로 본 것. 자동 정리는 「저장 공간」이 말한다. */
  const collecting = (): SheetLine[] => [
    ...conditionalLines(bundle?.diag ?? null, bundle?.ladybug ?? null, true).filter((x) => x.id === 'graph'),
    ...diagnosticLines(status?.diagnostics ?? []).filter((x) => x.id !== 'cleanup'),
  ];
  const seen = (x: SheetLine): string => [t(x.messageKey, counted(x.messageVars)), x.level !== 'ok' && x.hintKey ? t(x.hintKey, x.hintVars) : ''].filter(Boolean).join(', ');

  return (row) => {
    switch (row) {
      case 'link': return link();
      case 'disk': return disk();
      case 'bell': return bell();
      case 'look': return {
        name: t(`${V}.look.name`),
        mark: <Icon name="globe" tone="brand" />,
        why: [LANG_LABELS[lang] ?? lang, theme && (THEME_NAME_KEYS[theme] ? t(THEME_NAME_KEYS[theme]) : theme)].filter(Boolean).join(' · '),
        detail: { head: t(`${V}.look.name`), whole: <LookSheet t={t} lang={lang} onLang={act.lang} /> },
      };
      case 'mask': return {
        name: t(`${V}.mask.name`),
        why: t(privacy.masked ? `${V}.on` : `${V}.off`),
        detail: {
          head: t(`${V}.mask.head`),
          todo: t(`${V}.mask.todo`),
          action: { label: t(privacy.masked ? `${V}.mask.turn-off` : `${V}.mask.turn-on`), run: () => act.mask(!privacy.masked) },
        },
      };
      case 'dev': return {
        name: t(`${V}.dev.name`),
        why: t(dev ? `${V}.on` : `${V}.off`),
        detail: {
          head: t(`${V}.dev.name`),
          todo: t(`${V}.dev.about`),
          action: { label: t(dev ? `${V}.dev.turn-off` : `${V}.dev.turn-on`), run: () => act.dev(!dev) },
        },
      };
      case 'keys': return {
        name: t(`${V}.keys.name`),
        why: t(`${V}.keys.why`),
        detail: {
          head: t(`${V}.keys.head`),
          todo: summon?.why,
          middle: <PaneRows rows={[
            ...(summon ? [{ id: 'summon', name: summon.name, why: summon.value, run: summon.change.run }] : []),
            ...keyRows().map(({ key, name }) => ({ id: key, name: t(name), why: key })),
          ]} />,
          action: summon?.change,
          links: summon?.on ? [{ label: t(`${V}.keys.turn-off`), run: summon.turnOff }] : app ? undefined : [terms],
          // ⌘ 과 숫자는 앱의 메뉴가 듣는다. 브라우저에서는 탭을 바꾼다.
          more: app ? { lead: t(`${V}.keys.lead`), links: [terms] } : undefined,
        },
      };
      case 'help': return {
        name: t(`${V}.help.name`),
        why: t(`${V}.help.why`),
        detail: {
          head: t(`${V}.help.head`),
          todo: t(`${V}.help.todo`),
          middle: collecting().length > 0 ? <PaneRows rows={collecting().map((x) => ({ id: x.id, name: t(x.labelKey), why: seen(x) }))} /> : undefined,
          action: { label: t(copied ? `${V}.copied` : `${V}.help.copy`), run: () => share && act.copy(share), disabled: copied || share === null },
          more: share === null ? undefined : { lead: t(`${V}.help.lead`), code: share },
        },
      };
      case 'github': return {
        name: 'GitHub',
        why: t('ui:star.on-github'),
        detail: { head: t('ui:star.source'), action: { label: t('ui:star.on-github'), run: openRepo } },
      };
    }
  };
}
