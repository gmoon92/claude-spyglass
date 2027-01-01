/**
 * features/settings/settings-words.tsx — 「설정」의 줄마다 이름, 까닭, 상세의 말
 *
 * 아직 읽지 못한 값은 말하지 않는다. 상세가 null 이면 읽는 중이다.
 * 호출 흐름: SettingsScreen → settingsWords(…)(줄) → PaneScreen 의 items · detail.
 */
import type { PaneAction, PaneDetail, PaneLink } from '../../components/pane/PaneScreen';
import { PaneRows } from '../../components/pane/PaneRows';
import { LANG_LABELS } from '../../components/LangSwitcher';
import { SUPPORTED_LANGS } from '../../lib/i18n';
import type { PrivacyAlias } from '../../lib/privacy-alias';
import { findStatusItem, type StatusPayload } from '../../lib/status-api';
import { alertText, KIND_KEYS, type AlertKind } from '../alerts/alert-text';
import type { FixResult } from './fix-actions';
import { UNDO_BUTTON_KEYS } from './InstallPreviewPanel';
import type { DiagnosticBundle } from './install-sources';
import { problemsOf, type SettingsRowId } from './settings-rows';
import type { SheetAction, SheetLine } from './sheet-logic';
import type { AlertList } from './use-alerts';
import type { Cleanup } from './use-cleanup';
import type { Asking, Install } from './use-install';

export interface SettingsWordsInput {
  t: (key: string, vars?: Record<string, unknown>) => string;
  lang: string;
  privacy: PrivacyAlias;
  /** 「3분 전」. */
  ago: (at: number) => string;
  /** 알림의 시각. */
  clock: (at: number) => string;
  size: (bytes: number) => string;
  /** 읽기 전이면 undefined, 읽지 못했으면 null. */
  status: StatusPayload | null | undefined;
  bundle: DiagnosticBundle | null;
  install: Pick<Install, 'busy' | 'result' | 'asking' | 'undo' | 'retired'>;
  cleanup: Pick<Cleanup, 'storage' | 'job' | 'done'>;
  alerts: AlertList | null | undefined;
  /** 복사할 글. 아직 다 읽지 못했으면 null. */
  share: string | null;
  copied: boolean;
  act: {
    recheck: () => void;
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
    terms: () => void;
    copy: (text: string) => void;
  };
}
export interface SettingsWords { name: string; why: string; detail: PaneDetail | null }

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

/** 단축키 표. 키를 듣는 곳은 app/use-keyboard-shortcuts 다. */
export const KEY_ROWS = [
  { key: '↑ ↓', name: `${V}.keys.move` },
  { key: 'Enter', name: `${V}.keys.press` },
  { key: 'Esc', name: `${V}.keys.back` },
  { key: '⌘K', name: `${V}.keys.find` },
] as const;

export function settingsWords(input: SettingsWordsInput): (row: SettingsRowId) => SettingsWords {
  const { t, lang, privacy, ago, clock, size, status, bundle, install, cleanup, alerts, share, copied, act } = input;
  const recheck: PaneLink = { label: t(`${S}.action.recheck`), run: act.recheck };
  const down = { head: t(`${V}.down`), action: recheck };
  const working: PaneAction = { label: t(`${S}.action.working`), run: () => undefined, disabled: true };
  const told = ({ key, vars, noteKey }: FixResult): string => [t(key, vars), noteKey ? t(noteKey) : ''].filter(Boolean).join(' ');

  const problem = (line: SheetLine): { head: string; todo?: string; action: PaneAction } => {
    const reason = line.messageKey.split('.').at(-1) ?? '';
    const words = FOUND[`${line.id}.${reason}`];
    const { action } = line;
    return {
      head: words ? t(words[0], line.messageVars) : t(line.messageKey, line.messageVars),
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
    const note = install.result ? told(install.result)
      : newer ? t(`${V}.link.newer`, { version: version.detail.updateVersion ?? '' })
        : rebuild ? t(`${S}.graph.rebuilding`, { percent: rebuild.percent }) : undefined;

    const detail: PaneDetail = install.asking ? asked(install.asking) : {
      ...(first ?? {
        head: t(receiving ? `${V}.link.head` : `${V}.link.head-ready`),
        todo: at ? t(`${V}.link.last`, { when: ago(at) }) : t(`${V}.link.todo-first`),
        action: install.busy ? working : newer ? update : undefined,
      }),
      middle: problems.length > 1 ? (
        <PaneRows rows={problems.slice(1).map((line) => { const { head, action } = problem(line); return { id: line.id, name: head, why: action.label, run: action.disabled ? undefined : action.run }; })} />
      ) : undefined,
      note,
      more: {
        lead: version ? t({ 'up-to-date': `${V}.link.version`, 'update-available': `${V}.link.version-old`, checking: `${V}.link.version-checking` }[version.reason] ?? `${V}.link.version-unknown`, { version: version.detail.runningVersion ?? '' }) : '',
        code,
        links: [
          ...(first && newer ? [update] : []),
          ...(first?.action.run === act.recheck ? [] : [recheck]),
          ...(install.busy ? [] : [
            { label: t(`${V}.link.reinstall`), run: act.reinstall },
            ...(install.undo.hooks ? [{ label: t(install.retired ? UNDO_BUTTON_KEYS.retired : UNDO_BUTTON_KEYS.hooks), run: () => act.ask('undo-hooks') }] : []),
            ...(install.undo.proxy ? [{ label: t(UNDO_BUTTON_KEYS.proxy), run: () => act.ask('undo-proxy') }] : []),
          ]),
        ],
      },
    };
    return { name, why: t(first ? `${V}.link.why-fix` : newer ? `${V}.link.why-newer` : receiving ? `${V}.link.why` : `${V}.link.why-ready`), detail };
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
    return {
      name,
      why: t(short ? `${V}.disk.why-low` : stuck ? `${V}.link.why-fix` : unknown ? `${V}.disk.why-unknown` : `${V}.disk.why`),
      detail: {
        head: t(short ? (item.reason === 'critical' ? `${V}.disk.head-full` : `${V}.disk.head-low`) : stuck ? `${V}.disk.head-stuck` : unknown ? `${V}.disk.head-unknown` : `${V}.disk.head`),
        todo: short && free != null ? t(`${V}.disk.todo-low`, { free: size(free) }) : stuck && !short ? t(`${V}.disk.todo-stuck`, { count: Number(stuck.detail.count) || 1 }) : keep,
        action: urgent && clean ? clean : undefined,
        note: running ? t(`${V}.disk.running`, { step: job.step }) : ended ?? (left ? t(`${V}.disk.left`) : undefined),
        more: storage ? {
          lead: [
            t(`${V}.disk.used`, { size: size(storage.total_bytes) }),
            last ? t(`${V}.disk.cleaned`, { when: ago(last.at) }) : '',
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

  return (row) => {
    switch (row) {
      case 'link': return link();
      case 'disk': return disk();
      case 'bell': return bell();
      case 'lang': return {
        name: t(`${V}.lang.name`),
        why: LANG_LABELS[lang] ?? lang,
        detail: {
          head: t(`${V}.lang.head`),
          todo: t(`${V}.lang.todo`),
          middle: <PaneRows rows={SUPPORTED_LANGS.map((x) => ({ id: x, name: LANG_LABELS[x] ?? x, why: x === lang ? t(`${V}.lang.now`) : '', run: () => act.lang(x) }))} />,
        },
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
      case 'keys': return {
        name: t(`${V}.keys.name`),
        why: t(`${V}.keys.why`),
        detail: {
          head: t(`${V}.keys.head`),
          middle: <PaneRows rows={KEY_ROWS.map(({ key, name }) => ({ id: key, name: t(name), why: key }))} />,
          more: { lead: t(`${V}.keys.lead`), links: [{ label: t(`${V}.keys.terms`), run: act.terms }] },
        },
      };
      case 'help': return {
        name: t(`${V}.help.name`),
        why: t(`${V}.help.why`),
        detail: {
          head: t(`${V}.help.head`),
          todo: t(`${V}.help.todo`),
          action: { label: t(copied ? `${V}.copied` : `${V}.help.copy`), run: () => share && act.copy(share), disabled: copied || share === null },
          more: share === null ? undefined : { lead: t(`${V}.help.lead`), code: share },
        },
      };
    }
  };
}
