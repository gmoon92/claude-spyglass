/**
 * features/browse/SessionListRow.tsx — 세션 화면 왼쪽 목록 한 행 (5.2 4c-1 · 시안 `sessionList` 행)
 *
 * 세 칸(목록 열 이름 「첫 입력」·「컨텍스트」·「사용량」 과 같은 순서, B5):
 *  1) 첫 입력(제목, S4) — 진행 중이면 앞에 활동 점(S5). 아래에 한 일(파일·명령·웹 수, F08), 그 아래 프로젝트 · 마지막 활동(S5).
 *  2) 컨텍스트 % — 서버 단계(70/85, detectContextSaturation)로 진행 중 세션만 칠한다(D5·S6). 압축 임박은 빨간 % 로만(S7 승인).
 *  3) 사용량 — 서버가 준 세션 비용 무게(usage_weight, 홈 「비싼 세션」 과 같은 값 · D3 원 토큰은 「자세히」 에만). 막힘(같은 도구 연속 실패)이 있으면 그 아래 배지(S7).
 *
 * 가리기(E5): 제목은 「세션 n」, 프로젝트는 「프로젝트 n」. 툴팁에도 원문을 두지 않는다. 세션 ID 는 그대로(툴팁).
 * 의존성: components/render(session-context·anomaly-badges), session-detail/session-title, lib(formatters·privacy-alias).
 * 호출 흐름: BrowseSidebar → sessionListView → <SessionListRow/>
 */
import { memo, type ReactElement } from 'react';
import { useTranslation } from 'react-i18next';
import { fmtToken } from '../../lib/formatters';
import { usePrivacyAlias } from '../../lib/privacy-alias';
import { copyTarget } from '../../lib/copy-target';
import { rowKeyProps } from '../../lib/keyboard-a11y';
import type { FrictionRepeat } from '../../lib/friction-api';
import { sessionContextChip, type SessionContextLike } from '../../components/render/session-context';
import type { SessionActivityLike } from '../../components/render/SessionRow';
import { BloatedSysBadge } from '../../components/render/anomaly-badges';
import { StatusActive, StatusStale } from '../../components/design-system/icons';
import { useAnomalyStore } from '../../stores/anomaly-store';
import { sessionAliasOf, sessionTitleOf } from '../session-detail/session-title';
import type { SessionLike } from './Sidebar';

const ACTIVITY_CELLS = [
  { field: 'files_edited', key: 'session:rows.activity.files' },
  { field: 'commands', key: 'session:rows.activity.commands' },
  { field: 'web', key: 'session:rows.activity.web' },
] as const;

export interface SessionListRowProps {
  s: SessionLike;
  selected: boolean;
  ctx: SessionContextLike | null;
  /** 한 일 요약 — null 이면 아직 못 받음(빈 줄로 자리만). */
  activity: SessionActivityLike | null;
  friction: FrictionRepeat | null;
  /** 마지막 활동 「3분 전」 — 목록이 계산해 준다. 내용이 그대로인 행은 다시 그리지 않아 여기서 계산하면 멈춰 있는다. */
  when: string;
  onSelect: (id: string) => void;
}

function liveStateOf(s: SessionLike): string {
  return s.live_state || (s.ended_at ? 'ended' : 'live');
}

export const SessionListRow = memo(function SessionListRow({ s, selected, ctx, activity, friction, when, onSelect }: SessionListRowProps): ReactElement {
  const { t: tBase } = useTranslation();
  const t = tBase as unknown as (key: string, vars?: Record<string, unknown>) => string;
  const pa = usePrivacyAlias();
  const live = liveStateOf(s);
  const alias = sessionAliasOf(s);
  const title = sessionTitleOf(s);
  const autoOnly = title.state === 'none';
  const rawTitle = title.state === 'text' ? title.text : '';
  // 제목 — 가리면 「세션 n」, 사람 입력이 없으면 「자동 입력만 있는 세션」, 모르면(옛 서버) ID 앞부분.
  const shownTitle = pa.masked
    ? pa.session(alias.session, rawTitle)
    : rawTitle || (autoOnly ? t('ui:detail-view.auto-only-title') : `${s.id.slice(0, 8)}…`);
  const project = s.project_name ? pa.project(alias.project, s.project_name) : '';
  const chip = sessionContextChip(ctx, live, t);
  const activityCells = ACTIVITY_CELLS.filter((c) => (activity?.[c.field] ?? 0) > 0);
  const known = useAnomalyStore((a) => a.bloatedBySession[s.id] ?? null);
  const bloated = s.bloated_sys || known;
  const select = (): void => onSelect(s.id);

  return (
    <tr
      className={`clickable session-list-row${selected ? ' row-selected' : ''}`}
      data-session-id={s.id}
      {...copyTarget({ id: s.id }, pa.masked)}
      data-live={live}
      onClick={select}
      {...rowKeyProps<HTMLTableRowElement>(select)}
      aria-selected={selected}
    >
      <td className="session-list-main">
        <div className={`session-list-title${autoOnly && !pa.masked ? ' is-auto' : ''}`} data-tip={pa.masked ? s.id : rawTitle || s.id}>
          {live === 'live' ? (
            <span className="session-list-dot ds-dot" data-tone="active" data-size="md" data-tip={t('session:rows.status.live')}>
              <StatusActive size={10} />
            </span>
          ) : live === 'stale' ? (
            <span className="session-list-dot ds-dot" data-tone="stale" data-size="md" data-tip={t('session:rows.status.stale')}>
              <StatusStale size={10} />
            </span>
          ) : null}
          <b>{shownTitle}</b>
        </div>
        <div className="session-list-work" data-tip={activityCells.length ? t('session:rows.activity.tip') : undefined}>
          {activityCells.map((c) => (
            <span key={c.field}>{t(c.key, { count: activity![c.field] })}</span>
          ))}
        </div>
        <div className="session-list-meta">
          {project ? <span className="session-list-project" data-tip={project}>{project}</span> : null}
          <span className="session-list-time">{when}</span>
          <BloatedSysBadge bloatedSys={bloated} variant="dot" t={t} />
        </div>
      </td>
      <td className="session-list-ctx num">
        {chip ? (
          <span className="sess-row-ctx" data-tone={chip.tone} data-tip={chip.tip}>{chip.label}</span>
        ) : (
          <span className="session-list-none">—</span>
        )}
      </td>
      <td className="session-list-usage num">
        {typeof s.usage_weight === 'number' ? (
          <span className="session-list-weight" data-tip={t('session:rows.usage-tip')}>{fmtToken(s.usage_weight)}</span>
        ) : (
          <span className="session-list-none">—</span>
        )}
        {friction ? (
          <span
            className="session-list-blocked ds-badge"
            data-tone="warn"
            data-tip={t('ui:sessions-list.blocked-tip', { tool: friction.tool, count: friction.streak })}
            aria-label={t('session:session-detail.friction.repeat', { tool: friction.tool, count: friction.streak })}
          >
            {friction.streak}
          </span>
        ) : null}
      </td>
    </tr>
  );
});
