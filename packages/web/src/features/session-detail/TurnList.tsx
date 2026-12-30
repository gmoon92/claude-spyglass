/**
 * features/session-detail/TurnList.tsx — 흐름 탭 세로 턴 목록 (5.2 S17·S18·S19)
 *
 * 시안: 허브 .claude/docs/design/spyglass-home-session/prototype.js turnRow·flowTab — 턴마다 한 행
 *   [T번호·시각] [입력 한 줄] [도구·문서 칩] [접힌 연속 실패]. 최신 턴이 위.
 *
 * 왜 세로 목록인가:
 *  - 모든 턴의 입력·칩을 한눈에 보인다(고른 턴만 펼치면 어느 턴에서 무엇을 했는지 하나씩 눌러야 한다).
 *  - 칩은 Chip/ChipFlow 를 그대로 쓴다(서브에이전트 사용량 S18 포함).
 *
 * 동작:
 *  - 고르기: T번호 단추·입력 줄을 누르면 onSelect(turn_id). 고른 턴의 요청은 아래 log-pane 이 보인다.
 *  - 칩: 고른 턴의 칩은 아래 요청 행으로 점프한다(FlowPane 의 installChipDelegation).
 *    고르지 않은 턴의 칩은 먼저 그 턴을 고른다 — 점프 대상(요청 행)이 아직 아래에 없기 때문이다.
 *    그 클릭은 data-turn-state="inactive" 로 칩 위임이 건너뛴다(chip-jump.ts).
 *  - 실패: useTurnFailures 가 준 연속 실패를 <details> 로 접어 단다. 실패가 없는 턴은 아무것도 없다.
 *  - 놓침(S20): useTurnMisses 가 준 놓침이 있는 턴만 「push 스킬 놓침 · 명령 조각」 단추를 단다. 누르면 그 문서 상세(/docs/:id).
 *    judged_to 뒤에 시작한 턴은 「판정 전」 꼬리표만 — 놓침 없음으로 보이지 않게. 놓침이 없는 판정된 턴은 아무것도 없다(가짜 0 금지 D8).
 *  - 출처(S21): 서버 turn.origin 이 'auto' 면 「자동」 꼬리표, 'human' 이면 사람 아이콘. 'unknown'·필드 없음은 아무것도 붙이지 않는다
 *    (사람으로 꾸미지 않는다). humanOnly 면 auto 턴만 숨긴다 — unknown 은 숨기지 않는다.
 *
 * @module features/session-detail/TurnList
 */
import { memo, useMemo, type KeyboardEvent, type MouseEvent, type ReactElement } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, useInRouterContext } from 'react-router-dom';
import { ChatUser, Chevron, ErrorIcon, Warn } from '../../components/design-system/icons';
import { PrivacyGuard } from '../../components/PrivacyGuard';
import { fmtClock } from '../../lib/formatters';
import { copyTarget } from '../../lib/copy-target';
import { usePrivacyAlias } from '../../lib/privacy-alias';
import type { TurnFailure, TurnFailures } from '../../lib/turn-failures-api';
import type { SessionMiss } from '../../lib/session-misses-api';
import { ROUTE_PATHS } from '../../app/app-mode-route';
import { ChipFlow } from './ChipFlow';
import { isPendingTurn, type TurnMisses } from './use-turn-misses';
import { laterHeight } from './use-filled-turns';

interface TurnLike {
  turn_id: string;
  turn_index: number;
  prompt?: { preview?: string | null } | null;
  [k: string]: unknown;
}

const len = (v: unknown): number => (Array.isArray(v) ? v.length : 0);

/** 칩으로 그릴 흐름이 있는가 — 서버 정규화(items) 또는 옛 모양(tool_calls·responses). */
function hasFlow(turn: TurnLike): boolean {
  return len(turn.items) > 0 || len(turn.tool_calls) > 0 || len(turn.responses) > 0;
}

/** 서버 turns 라우트가 정한 입력 출처(5.2 S21). 그 밖의 값·필드 없음은 null. */
export function turnOriginOf(turn: TurnLike): 'human' | 'auto' | 'unknown' | null {
  const o = turn.origin;
  return o === 'human' || o === 'auto' || o === 'unknown' ? o : null;
}

/** 턴 시작 시각(서버 started_at, ms) — 없으면 빈 문자열. */
function startedAt(turn: TurnLike): string {
  const v = turn.started_at;
  return typeof v === 'number' || (typeof v === 'string' && v) ? fmtClock(v) : '';
}

/** 접힌 연속 실패 하나 — 요약 「Bash 4번 연속 실패」, 펼치면 마지막 오류(가리기 대상). */
function FailFold({ failure, onShowRequests }: { failure: TurnFailure; onShowRequests?: () => void }): ReactElement {
  const { t } = useTranslation();
  return (
    <details className="turn-fail">
      <summary>
        <ErrorIcon size={12} />
        <b>{t('session:session-detail.friction.repeat', { tool: failure.tool, count: failure.streak })}</b>
        <Chevron dir="down" />
      </summary>
      <dl className="turn-fail-kv">
        <dt>{t('session:session-detail.turn-list.fail-last-error')}</dt>
        <dd>
          {failure.lastError ? (
            <PrivacyGuard kind="content">{failure.lastError}</PrivacyGuard>
          ) : (
            <span className="faint">—</span>
          )}
        </dd>
      </dl>
      {onShowRequests ? (
        <p>
          <button type="button" className="icon-btn" onClick={onShowRequests}>
            {t('session:session-detail.turn-list.fail-requests')}
            <Chevron dir="right" />
          </button>
        </p>
      ) : null}
    </details>
  );
}

/** 놓친 문서의 종류 이름 — 문서 건강과 같은 문구(docs-health.kind.*). */
function useKindLabel(): (kind: string) => string {
  const { t } = useTranslation();
  return (kind) =>
    kind === 'skill' ? t('ui:docs-health.kind.skill')
      : kind === 'agent' ? t('ui:docs-health.kind.agent')
        : kind === 'command' ? t('ui:docs-health.kind.command')
          : t('ui:docs-health.kind.other');
}

/**
 * 규칙 놓침 한 건 — 「push 스킬 놓침」 + 맞은 명령 조각(가리기 대상). 누르면 그 문서의 상세(못 고르면 문서 건강 목록).
 * 라우터 밖(단독 렌더 테스트)에서는 Link 를 못 쓰니 같은 주소의 <a> 로 그린다(HomePulse 와 같은 처리).
 */
function MissFlag({ miss }: { miss: SessionMiss }): ReactElement {
  const { t } = useTranslation();
  const kindLabel = useKindLabel();
  const inRouter = useInRouterContext();
  const head = t('session:session-detail.turn-list.miss', { doc: miss.doc, kind: kindLabel(miss.kind) });
  const body = (
    <>
      <Warn size={12} />
      <span>{head}</span>
      {miss.excerpt ? (
        <small>
          <PrivacyGuard kind="content">{miss.excerpt}</PrivacyGuard>
        </small>
      ) : null}
      <Chevron dir="right" />
    </>
  );
  const to = miss.doc_id === null ? ROUTE_PATHS.metadocs : `${ROUTE_PATHS.metadocs}/${miss.doc_id}`;
  const props = { className: 'miss-flag', 'data-tip': t('session:session-detail.turn-list.miss-tip', { doc: miss.doc }) };
  return inRouter ? <Link to={to} {...props}>{body}</Link> : <a href={to} {...props}>{body}</a>;
}

interface TurnRowProps {
  turn: TurnLike;
  isActive: boolean;
  failures?: TurnFailure[];
  /** 이 턴의 놓침(놓침 있는 턴만). */
  misses?: SessionMiss[];
  /** judged_to 뒤에 시작한 턴 — 「판정 전」. */
  missPending?: boolean;
  /** 속을 아직 그리지 않는다 — 빈 줄로 자리만 둔다(use-filled-turns). */
  later?: boolean;
  /** 가리는 중 — 복사 속성을 붙이지 않는다. */
  masked: boolean;
  onSelect?: (turnId: string) => void;
  onShowRequests?: () => void;
}

/** 턴 한 행. 속을 나중에 그리는 빈 줄이 수천 개일 수 있어 여기서는 훅을 부르지 않는다. */
const TurnRow = memo(function TurnRow({ later = false, ...row }: TurnRowProps): ReactElement {
  const { turn, isActive, masked, onSelect } = row;
  const select = onSelect ? () => onSelect(turn.turn_id) : undefined;
  if (later) return <li className="turn-later" data-turn={turn.turn_id} data-turn-state="inactive" aria-busy="true" style={{ height: laterHeight(turn) }} />;
  return (
    <li
      className={`turn${turnOriginOf(turn) === 'auto' ? ' turn--auto' : ''}${isActive ? ' is-selected' : ''}`}
      data-turn={turn.turn_id}
      {...copyTarget({ id: turn.turn_id }, masked)}
      data-turn-state={isActive ? 'active' : 'inactive'}
    >
      <TurnNo turn={turn} isActive={isActive} select={select} />
      <TurnBody {...row} select={select} />
    </li>
  );
});

/** 턴의 번호와 시각 — 누르면 고른다. */
function TurnNo({ turn, isActive, select }: { turn: TurnLike; isActive: boolean; select?: () => void }): ReactElement {
  const { t } = useTranslation();
  const time = startedAt(turn);
  return (
    <button type="button" className="turn-no" aria-pressed={isActive} onClick={select} data-tip={t('ui:detail-view.turn-marker-tip', { n: turn.turn_index })}>
      T{turn.turn_index}
      {time ? <small>{time}</small> : null}
    </button>
  );
}

/** 턴의 속 — 입력·칩 흐름·놓침·연속 실패. */
function TurnBody({ turn, isActive, failures, misses, missPending = false, select, onShowRequests }: TurnRowProps & { select?: () => void }): ReactElement {
  const { t } = useTranslation();
  // 고르지 않은 턴의 칩 — 칩 위임(버블, 네이티브)보다 먼저 도는 캡처 단계에서 턴부터 고른다.
  const selectFromChip = !isActive && select ? (e: MouseEvent | KeyboardEvent) => {
    if ('key' in e && e.key !== 'Enter' && e.key !== ' ') return;
    if (!(e.target as HTMLElement).closest('[data-chip-key]')) return;
    select();
  } : undefined;
  const preview = turn.prompt?.preview || '';
  const origin = turnOriginOf(turn);

  return (
    <div className="turn-body">
      <p className="turn-input" onClick={select}>
        {origin === 'auto' ? (
          <span className="src-tag" data-tip={t('session:session-detail.turn-list.auto-tip')}>
            {t('session:session-detail.turn-list.auto')}
          </span>
        ) : origin === 'human' ? (
          <ChatUser size={13} className="src-human" />
        ) : null}
        <span>
          {preview ? (
            <PrivacyGuard kind="input">{preview}</PrivacyGuard>
          ) : (
            <span className="faint">{t('session:session-detail.turn-list.no-input')}</span>
          )}
        </span>
        {missPending ? (
          <span className="miss-pending" data-tip={t('session:session-detail.turn-list.miss-pending-tip')}>
            {t('session:session-detail.turn-list.miss-pending')}
          </span>
        ) : null}
      </p>
      {hasFlow(turn) ? (
        <div className="chip-row" onClickCapture={selectFromChip} onKeyDownCapture={selectFromChip}>
          <ChipFlow turn={turn as Record<string, unknown>} />
        </div>
      ) : null}
      {misses?.map((m) => <MissFlag key={`${m.kind}\u0000${m.doc}`} miss={m} />)}
      {failures?.map((f) => <FailFold key={f.tool} failure={f} onShowRequests={onShowRequests} />)}
    </div>
  );
}

/** 목록에 놓이는 턴 — 최신이 위, [사람 입력만] 이면 자동 턴을 뺀다. */
export function listedTurns<T extends TurnLike>(turns: readonly T[] | null | undefined, humanOnly: boolean): T[] {
  return (turns ?? [])
    .filter((t) => !humanOnly || turnOriginOf(t) !== 'auto')
    .sort((a, b) => b.turn_index - a.turn_index);
}

/**
 * 모든 턴을 최신이 위로 세로 목록으로 그린다. 턴이 없으면 null.
 * data-turn 은 li 에 둔다 — 고른 턴이 보이게 스크롤하는 useKeepActiveTurnVisible 이 이 속성으로 찾는다.
 * 세션 화면은 새 기록이 올 때마다 다시 그린다. 턴이 그대로면 수천 줄을 다시 훑지 않게 memo 로 둔다.
 */
export const TurnList = memo(function TurnList({
  turns,
  activeTurnId,
  failures = null,
  misses = null,
  humanOnly = false,
  filled,
  onSelect,
  onShowRequests,
}: {
  turns: TurnLike[] | null | undefined;
  activeTurnId: string | null;
  /** turn_id 별 연속 실패(useTurnFailures). 아직 모르거나 못 읽으면 null — 실패 접힘만 빠진다. */
  failures?: TurnFailures | null;
  /** 턴별 놓침과 판정 범위(useTurnMisses). 아직 모르거나 못 읽으면 null — 놓침도 「판정 전」도 그리지 않는다. */
  misses?: TurnMisses | null;
  /** [사람 입력만] — origin 'auto' 턴을 숨긴다. */
  humanOnly?: boolean;
  /** 속까지 그릴 턴(useFilledTurns). 없으면 모두 그린다. */
  filled?: ReadonlySet<string>;
  onSelect?: (turnId: string) => void;
  /** 「오류 요청」 — 요청 탭으로 간다. 없으면 단추를 그리지 않는다. */
  onShowRequests?: () => void;
}): ReactElement | null {
  const { masked } = usePrivacyAlias();
  const sorted = useMemo(() => listedTurns(turns, humanOnly), [turns, humanOnly]);
  if (sorted.length === 0) return null;
  return (
    <>
      {sorted.map((turn) => {
        const turnMisses = misses?.byTurn.get(turn.turn_id);
        // 놓침이 실려 왔으면 판정된 턴이다(서버 turn_at 과 화면 started_at 이 조금 달라도 놓침을 숨기지 않는다).
        const pending = !!misses && !turnMisses && isPendingTurn(misses, turn.started_at);
        const later = !!filled && !filled.has(turn.turn_id);
        return (
          <TurnRow
            key={turn.turn_id}
            turn={turn}
            isActive={turn.turn_id === activeTurnId}
            failures={failures?.get(turn.turn_id)}
            misses={turnMisses}
            missPending={pending}
            later={later}
            masked={masked}
            onSelect={onSelect}
            onShowRequests={onShowRequests}
          />
        );
      })}
    </>
  );
});
