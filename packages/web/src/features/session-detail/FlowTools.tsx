/**
 * features/session-detail/FlowTools.tsx — 흐름 탭 목록 위 도구 줄과 「첫 입력 전 도구」 줄 (5.2 S21·S22)
 *
 * 시안: 허브 .claude/docs/design/spyglass-home-session/prototype.js flowTab —
 *   [사람 입력만] · 「첫 입력 전 도구 2 · 보기」 · 「34 턴 · 자동 12」 를 한 줄에. 첫 입력 전 도구를 아래 줄로 두면
 *   턴이 올 때 줄이 하나 생기며 목록이 밀린다. 줄 자체도 턴을 받기 전부터 그린다.
 *
 * 규칙:
 *  - 자동 턴 수는 서버 turn.origin 을 센다(턴을 전부 읽으므로 meta.auto_count 와 같다).
 *    최근 턴만 온 동안은 세지 않고 서버가 전체로 센 값(totals)을 쓴다.
 *    어느 턴에도 origin 이 없으면(옛 서버) 「자동 n」 과 [사람 입력만] 을 그리지 않는다 — 모르는 것을 0 으로 보이지 않는다.
 *  - 첫 입력 전 도구는 프롤로그(turn_id 없는 행) 중 도구 실행만 센다. 없으면 그리지 않는다.
 *    「보기」 는 요청 탭으로 간다(onShowRequests). 갈 길이 없으면 단추를 그리지 않는다.
 *
 * @module features/session-detail/FlowTools
 */
import { useMemo, type ReactElement, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { ChatUser, Chevron } from '../../components/design-system/icons';
import { Skeleton } from '../../components/Skeleton';
import { turnOriginOf } from './TurnList';
import type { TurnTotals } from './turns-fetcher';

interface TurnLike {
  turn_id: string;
  turn_index: number;
  [k: string]: unknown;
}

export function FlowTools({
  turns,
  totals,
  loading = false,
  humanOnly,
  onToggleHumanOnly,
  children,
}: {
  turns: TurnLike[];
  /** 최근 턴만 왔을 때 세션 전체의 수. */
  totals?: TurnTotals;
  /** 턴을 아직 받지 못함 — 줄은 그대로 두고 수 자리만 스켈레톤으로 둔다. */
  loading?: boolean;
  humanOnly: boolean;
  onToggleHumanOnly: () => void;
  /** 단추와 수 사이 — 첫 입력 전 도구, 지난 값의 시각. 있어도 없어도 줄 높이와 수의 자리는 같다. */
  children?: ReactNode;
}): ReactElement {
  const { t } = useTranslation();
  const { known, auto } = useMemo(() => {
    let k = false;
    let a = 0;
    for (const turn of turns) {
      const o = turnOriginOf(turn);
      if (o !== null) k = true;
      if (o === 'auto') a += 1;
    }
    return { known: k, auto: totals?.auto ?? a };
  }, [turns, totals]);
  return (
    <div className="flow-tools">
      {known ? (
        <button
          type="button"
          className="icon-btn human-only"
          aria-pressed={humanOnly}
          disabled={auto === 0 && !humanOnly}
          onClick={onToggleHumanOnly}
        >
          <ChatUser size={12} />
          {t('session:session-detail.turn-list.human-only')}
        </button>
      ) : null}
      {children}
      <span className="flow-tools-meta">
        {loading ? <Skeleton width={96} /> : <span>{t('session:session-detail.turn-views.meta-tool-count', { count: totals?.turns ?? turns.length })}</span>}
        {known ? (
          <>
            <span className="meta-sep">·</span>
            <span data-tip={t('session:session-detail.turn-list.auto-tip')}>
              {t('session:session-detail.turn-list.auto-count', { count: auto })}
            </span>
          </>
        ) : null}
      </span>
    </div>
  );
}

interface PrologueRow {
  type?: unknown;
  [k: string]: unknown;
}

export function PrologueLine({
  prologue,
  onShowRequests,
}: {
  prologue: PrologueRow[] | null | undefined;
  onShowRequests?: () => void;
}): ReactElement | null {
  const { t } = useTranslation();
  const tools = (prologue ?? []).filter((r) => r.type === 'tool_call').length;
  if (tools === 0) return null;
  return (
    <div className="prologue-line" data-tip={t('session:session-detail.turn-views.prologue-hint-title')}>
      <span>{t('session:session-detail.turn-list.prologue', { count: tools })}</span>
      {onShowRequests ? (
        <button type="button" className="icon-btn" onClick={onShowRequests}>
          {t('session:session-detail.turn-list.prologue-show')}
          <Chevron dir="right" />
        </button>
      ) : null}
    </div>
  );
}
