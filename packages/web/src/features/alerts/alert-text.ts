/**
 * features/alerts/alert-text.ts — 알림 한 건의 제목·설명·갈 곳(순수). 무엇을 알릴지와 묶음은 서버(server alerts/)가 정한다.
 * 데스크톱 앱의 시스템 알림도 같은 말을 쓴다(desktop alert-notifier.js·desktop-text.js).
 */
import type { ContextBasis } from '@spyglass/types';
import { ROUTE_PATHS } from '../../app/app-mode-route';
import { TODAY_PANELS, todayPanelPath } from '../../app/today-route';
import { sessionPath } from '../../app/browse-route';
import { autoLine, contextText } from '../../components/picture/context-words';
import type { PrivacyAlias } from '../../lib/privacy-alias';
import { resetLabel } from '../topbar/quota-view';

export type AlertKind = 'context' | 'failures' | 'limit' | 'silence' | 'usage' | 'waiting';

/** 종류 이름 키 — 그만 보기 단추와 아래 목록이 쓴다. */
export const KIND_KEYS: Record<AlertKind, string> = {
  context: 'ui:alerts.kind.context', failures: 'ui:alerts.kind.failures', limit: 'ui:alerts.kind.limit',
  silence: 'ui:alerts.kind.silence', usage: 'ui:alerts.kind.usage', waiting: 'ui:alerts.kind.waiting',
};

export interface AlertItem {
  id: number;
  at: number;
  kind: AlertKind;
  /** 묶은 세션 수. 묶지 않았으면 1. */
  count: number;
  session: { id: string; project_name: string | null; alias_no: number | null } | null;
  pct?: number;
  basis?: ContextBasis | null;
  tool?: string;
  streak?: number;
  window?: 'five_hour' | 'seven_day';
  status?: string;
  resets_at?: number;
  full_at?: number | null;
}

type T = (key: string, vars?: Record<string, unknown>) => string;

export function alertText(a: AlertItem, ctx: { t: T; locale: string; privacy: PrivacyAlias }): { title: string; detail: string; path: string } {
  const { t, locale, privacy } = ctx;
  const about = (value: string): string => (a.session
    ? `${privacy.session(a.session.alias_no, a.session.project_name ?? a.session.id.slice(0, 8))} · ${value}`
    : t('ui:alerts.sessions', { count: a.count }));
  const path = a.session ? sessionPath(a.session.id) : '/sessions';
  switch (a.kind) {
    // 제목이 컨텍스트라고 말하니, 자동 압축 기준으로 나눈 것은 수만 적는다.
    case 'context': return { title: t('ui:alerts.context'), detail: about(`${!a.basis || autoLine(t, a.basis) ? `${a.pct}%` : contextText(t, a.pct!, a.basis)} · ${t('ui:alerts.context-do')}`), path };
    case 'failures': return { title: t('ui:alerts.failures'), detail: about(t('ui:alerts.failures-detail', { tool: a.tool, count: a.streak })), path };
    case 'limit': {
      // 지난 알림의 시각이라, 알린 때를 기준으로 「내일」·요일을 붙인다.
      const reset = t('ui:quota.reset-tip', { at: resetLabel(a.resets_at!, a.at, locale, t) });
      const path = todayPanelPath(TODAY_PANELS.limit);
      const five = a.window === 'five_hour';
      return a.status === 'rejected'
        ? { title: t(five ? 'ui:alerts.limit-five-rejected' : 'ui:alerts.limit-week-rejected'), detail: reset, path }
        : { title: t(five ? 'ui:alerts.limit-five-warning' : 'ui:alerts.limit-week-warning'), detail: `${a.pct}% · ${reset}`, path };
    }
    case 'silence': return { title: t('ui:alerts.silence'), detail: t('ui:alerts.silence-detail'), path: '/settings#hooks' };
    case 'waiting': return { title: t('ui:alerts.waiting'), detail: a.session ? privacy.session(a.session.alias_no, a.session.project_name ?? a.session.id.slice(0, 8)) : '', path };
    case 'usage': return { title: t('ui:alerts.usage'), detail: t('ui:alerts.usage-detail'), path: ROUTE_PATHS.browse };
  }
}
