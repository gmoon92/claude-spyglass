/**
 * features/session-detail/FlowTools.tsx — 흐름 탭 목록 위 도구 줄과 「첫 입력 전 도구」 줄 (5.2 S21·S22)
 *
 * 시안: 허브 .claude/docs/design/spyglass-home-session/prototype.js flowTab —
 *   [사람 입력만] · 「34 턴 · 자동 12」, 그 아래 「첫 입력 전 도구 2 · 보기」.
 *
 * 규칙:
 *  - 자동 턴 수는 서버 turn.origin 을 센다(턴을 전부 읽으므로 meta.auto_count 와 같다).
 *    어느 턴에도 origin 이 없으면(옛 서버) 「자동 n」 과 [사람 입력만] 을 그리지 않는다 — 모르는 것을 0 으로 보이지 않는다.
 *  - 첫 입력 전 도구는 프롤로그(turn_id 없는 행) 중 도구 실행만 센다. 없으면 줄을 그리지 않는다.
 *    「보기」 는 요청 탭으로 간다(onShowRequests). 갈 길이 없으면 단추를 그리지 않는다.
 *
 * @module features/session-detail/FlowTools
 */
import { useMemo, type ReactElement } from 'react';
import { useTranslation } from 'react-i18next';
import { ChatUser, Chevron } from '../../components/design-system/icons';
import { turnOriginOf } from './TurnList';

interface TurnLike {
  turn_id: string;
  turn_index: number;
  [k: string]: unknown;
}

export function FlowTools({
  turns,
  humanOnly,
  onToggleHumanOnly,
}: {
  turns: TurnLike[];
  humanOnly: boolean;
  onToggleHumanOnly: () => void;
}): ReactElement | null {
  const { t } = useTranslation();
  const { known, auto } = useMemo(() => {
    let k = false;
    let a = 0;
    for (const turn of turns) {
      const o = turnOriginOf(turn);
      if (o !== null) k = true;
      if (o === 'auto') a += 1;
    }
    return { known: k, auto: a };
  }, [turns]);
  if (turns.length === 0) return null;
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
      <span className="flow-tools-meta">
        <span>{t('session:session-detail.turn-views.meta-tool-count', { count: turns.length })}</span>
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
