/**
 * render/RequestRow.tsx — 요청 행 React 대응물 (P2-04)
 *
 * 원본: assets/js/render/rows.js#makeRequestRow (+ 내부 makeTargetCellWithBadges / buildSearchHaystack).
 *
 * 전략(D형 골든마스터 — makeRequestRow 9종 snapshot 동치):
 *  - 행 컬럼 구성·순서·뷰 변형(showSession)을 JSX 로 1:1 이식.
 *  - 셀은 SSoT 컴포넌트 재사용: ActionBadge(TypeBadge) / Target(targetInner) / ModelCell / CacheCell.
 *  - 라벨/포맷/판정은 원본 SSoT 재사용: fmtToken/formatDuration/fmtTimestamp/escHtml,
 *    trustOf/rowTrustClass(model.js), subTypeOf(request-types.js),
 *    contextPreview(extract.js), anomaly/bloated 배지 producer(badges.js) — 재구현 금지.
 *  - search-haystack 은 원본 private buildSearchHaystack 와 동일하게 exported SSoT(extract*)로 합성.
 *
 * @module render/RequestRow
 */
import { Fragment, memo, useEffect, useMemo, useRef, useState, type MouseEvent, type ReactElement, type ReactNode } from 'react';
import { useScreenEffect } from '../../lib/screen-visible';
import { useTranslation } from 'react-i18next';
import { onActivateKey, rowKeyProps } from '../../lib/keyboard-a11y';
import { copyTarget } from '../../lib/copy-target';
import { usePrivacyMask } from '../../lib/privacy-mask';
import {
  escHtml,
  fmtToken,
  formatDuration,
  fmtTimestamp,
  fmtClock,
} from '../../lib/formatters';
import { subTypeOf } from '../../features/dashboard/request-types';
import { trustOf, rowTrustClass } from './model-classify';
import {
  contextPreviewData,
  extractPromptText,
  extractAssistantText,
} from './extract';
import { ContextPreview } from './ContextPreview';
import { ActionBadge, CacheCell, targetInner } from './cells';
import { ModelCell } from './model';
import { AnomalyBadges, SlowBadge } from './badges';
import { BloatedSysBadge } from './anomaly-badges';
import { bloatedSysInfo } from '../../lib/anomaly-field';
import { PromptExpandRow } from './PromptExpandRow';
import { SessionCellLabel } from './SessionCellLabel';
import { useExpandStore } from '../../stores/expand-store';

/** feed 뷰 expand td colspan — 원본 expand.ts#RECENT_REQ_COLS(10: + Session). */
const FEED_EXPAND_COLS = 10;


interface RowLike {
  id?: string | null;
  type?: string | null;
  session_id?: string | null;
  project_name?: string | null;
  model?: string | null;
  // SSoT(RequestRow.timestamp)=number(epoch ms). 과거 ISO string wire 호환도 수용(fmtTs 는 둘 다 처리).
  timestamp?: string | number | null;
  tokens_input?: number;
  tokens_output?: number;
  duration_ms?: number;
  preview?: string | null;
  tool_name?: string | null;
  tool_detail?: string | null;
  bloated_sys?: { stage?: string; status?: string } | null;
  [k: string]: unknown;
}

interface RequestRowOpts {
  showSession?: boolean;
  anomalyFlags?: Set<string> | null;
  fmtTime?: (ts: string | number | null | undefined) => string;
  /**
   * data-chip-key 주입 (P3-05 TurnRows 전용). 빈/미지정이면 속성 미부여 —
   * 원본 turn-rows.js#injectChipKey 와 동일(키 없으면 속성 생략).
   * 원본은 `<tr `의 첫 속성 위치에 삽입하므로 JSX 도 className 보다 앞에 둔다(속성 순서 동치).
   */
  chipKey?: string;
  /**
   * 세션 이동 콜백 (기능 1) — Session 셀(`sess-id-link`) 클릭 시 호출.
   * 원본 feed-interactions.js#wireDefaultViewClicks 의 위임 핸들러를 props 콜백으로 승격.
   *   - 미주입이면 셀은 일반 텍스트처럼 동작(무동작) — 안전(원본 위임 미등록 상태와 동치).
   *   - lead 가 BrowseLayout 에서 주입(setSelectedProject + setSelectedSession + detail 전환).
   * @param sessionId   data-goto-session (r.session_id).
   * @param projectName data-goto-project (r.project_name) — 프로젝트 전환 판단은 호출 측 책임.
   */
  onGotoSession?: (sessionId: string, projectName: string) => void;
  /**
   * 펼침 행 colspan(기능 2) — 미지정이면 feed 뷰 기본 10(원본 RECENT_REQ_COLS).
   * 컬럼 수가 다른 변형(예: showSession=false flat 뷰 9컬럼)에서 상위가 조정 주입.
   */
  expandCols?: number;
}

/**
 * 검색 haystack — 원본 rows.js#buildSearchHaystack 의 합성 로직 1:1.
 * 하위 추출은 exported SSoT(extractPromptText/extractAssistantText) 재사용(재구현 아님).
 * BrowseLayout 피드 검색 필터도 동일 haystack 을 SSoT 로 소비(분기 중복 방지) → export.
 */
export function buildSearchHaystack(r: RowLike): string {
  const parts: string[] = [];
  if (r.tool_name) parts.push(r.tool_name);
  if (r.tool_detail) parts.push(r.tool_detail);
  if (r.model) parts.push(r.model);
  if (r.type) parts.push(r.type);
  const body = r.type === 'response' ? extractAssistantText(r) : extractPromptText(r);
  if (body) parts.push(body);
  if (r.preview && body !== r.preview) parts.push(r.preview);
  return parts.join(' ').toLowerCase().slice(0, 8000);
}

/** Target 셀 + 추가 배지(spike/loop + bloated mini) — 원본 makeTargetCellWithBadges 와 동치. */
function TargetCellWithBadges({ r, extra }: { r: RowLike; extra: ReactNode }): ReactElement {
  const { node, empty } = targetInner(r);
  // 원본: 추가 배지가 있으면 항상 '<td class="cell-target">...badges</td>' (empty 분기는 배지 없을 때만 의미).
  // makeTargetCellWithBadges 는 extraBadges 가 truthy 일 때 base(=makeTargetCell)의 </td> 직전에 삽입.
  // base 가 cell-empty('—') 여도 그대로 치환되므로 동일 분기 보존.
  const cls = empty ? 'cell-target cell-empty' : 'cell-target';
  return (
    <td className={cls} data-cell="target">
      {node}
      {extra}
    </td>
  );
}

/**
 * 단일 요청 행 — 원본 rows.js#makeRequestRow.
 * 전체 피드 + 세션 flat 뷰 공용. 모든 td 에 data-cell 부여.
 * memo: feed 200행이 SSE 이벤트마다 재렌더되는 비용을 props 안정 시 생략.
 */
export const RequestRow = memo(function RequestRow({ r, opts = {} }: { r: RowLike; opts?: RequestRowOpts }): ReactElement {
  const { t } = useTranslation();
  const fmtTs = opts.fmtTime || fmtClock;
  const flags = opts.anomalyFlags || null;
  const rid = r.id ?? '';

  // 기능 2 — 프롬프트/메시지 펼침 상태(행 단위 로컬). 원본 togglePromptExpand 의
  //   container.dataset.expanded 를 React state 로 대체. 같은 preview 재클릭 시 닫힘(토글) 보존.
  const [expanded, setExpanded] = useState(false);

  // 행 클릭 → 펼침 토글. 예전엔 MESSAGE 셀의 미리보기([data-expand-id])만 받았는데, 1024px 화면에선 그 열이
  //   좁아 대부분의 클릭이 다른 셀에 떨어져 "눌러도 변화가 없다" 로 보였다(X8). 미리보기가 있는 행이면 어느 셀을
  //   눌러도 토글하되, 자기 동작이 있는 요소(세션 링크·버튼·링크)와 글자를 끌어 고른 경우는 건드리지 않는다.
  const rowRef = useRef<HTMLTableRowElement | null>(null);
  const userExpandRef = useRef(false);
  // 키보드 펼치기(ops #29) — Enter·Space 가 행 클릭과 같은 토글. 클릭 경로의 '선택 중이면 무시' 가드는
  //   마우스 드래그 선택용이라 키보드에는 걸지 않는다.
  const toggleByKey = (): void => {
    userExpandRef.current = true;
    setExpanded((v) => !v);
  };

  const onRowClick = (e: MouseEvent<HTMLTableRowElement>): void => {
    if (!rid) return;
    const target = e.target as HTMLElement;
    if (target.closest('a, button, input, select, textarea, [data-goto-session]')) return;
    if (!target.closest('[data-expand-id]') && (window.getSelection?.()?.toString() ?? '') !== '') return;
    userExpandRef.current = true;
    setExpanded((v) => !v);
  };

  // 펼친 행이 스크롤 영역 밖(목록 아래쪽)에 생기면 보이지 않았다(X8) — 사용자가 펼쳤을 때만 가장 가까운 위치로
  //   끌어온다. ESC·칩 점프 같은 다른 경로는 각자 스크롤을 다루므로 건드리지 않는다.
  useEffect(() => {
    if (!expanded || !userExpandRef.current) return;
    userExpandRef.current = false;
    const next = rowRef.current?.nextElementSibling as HTMLElement | null;
    if (next?.classList.contains('prompt-expand-row')) next.scrollIntoView?.({ block: 'nearest' });
  }, [expanded]);

  // ESC 우회 제거 — 펼쳐진 동안 expand-store 에 자신의 collapse 콜백을 등록한다.
  //   use-keyboard-shortcuts 의 ESC 가 DOM .click() 대신 collapseTopExpanded() 로 이 콜백을 호출해
  //   행 로컬 useState 를 닫는다(펼침 SSoT 는 그대로 이 useState). 공개 props 시그니처 불변.
  useScreenEffect(() => {
    if (!expanded || !rid) return;
    useExpandStore.getState().register(rid, () => setExpanded(false));
    return () => useExpandStore.getState().unregister(rid);
  }, [expanded, rid]);

  // chip-jump 합성 click 제거 — 접힌 동안에도 expand 진입점을 상시 등록한다.
  //   chip-jump(FlowPane subtree)이 expandByRid(rid) 로 이 콜백을 호출해 행 로컬 useState 를 펼친다
  //   (별 subtree 라 props 로 못 건드리는 단절을 expand-store 가 잇는다 — collapse 의 거울상).
  //   setExpanded(true) 라 idempotent: 이미 펼쳐진 행에 다시 점프해도 닫히지 않는다(토글 아님).
  //   dep=[rid] 이라 행 마운트당 1회만 등록 — 펼침 토글마다 재실행되지 않아 memo 행 부하가 없다.
  useEffect(() => {
    if (!rid) return;
    useExpandStore.getState().registerExpander(rid, () => setExpanded(true));
    return () => useExpandStore.getState().unregisterExpander(rid);
  }, [rid]);

  // 기능 1 — Session 셀 클릭 → onGotoSession. 미주입이면 핸들러 자체를 달지 않아 무동작(안전).
  const gotoSession = opts.onGotoSession;
  const onSessClick = gotoSession
    ? (e: MouseEvent<HTMLSpanElement>): void => {
        e.stopPropagation();
        gotoSession(r.session_id || '', r.project_name || '');
      }
    : undefined;

  // 미리보기 데이터 한 번 계산(SSoT + _promptCache write 1회). null 이면 빈 셀(cell-msg-empty).
  //   원본 makeRequestRow 는 prompt-preview span 을 td 에 래퍼 없이 직접 삽입했다 — ContextPreview 도
  //   래퍼 없이 .prompt-preview 를 직접 렌더(이중 span 회귀 방지).
  const previewData = contextPreviewData(r);

  const spikeLoopFlags = flags ? new Set([...flags].filter((f) => f !== 'slow')) : null;
  const hasSlow = !!(flags && flags.has('slow'));

  // bloated mini 노출 여부 SSoT — anomaly-field 판정(warn/critical 이면 info 객체).
  const bloatedInfo = bloatedSysInfo(r.bloated_sys);
  let bloatedRowCls = '';
  if (bloatedInfo?.stage === 'warn') bloatedRowCls = ' row-bloated-warn';
  else if (bloatedInfo?.stage === 'critical') bloatedRowCls = ' row-bloated-critical';

  const trustCls = rowTrustClass(r);
  const [masked] = usePrivacyMask();
  // r 객체 참조가 바뀌어도 실제 검색 관련 필드가 변하지 않으면 재연산 생략.
  const haystack = useMemo(
    () => buildSearchHaystack(r),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [r.id, r.type, r.model, r.tool_name, r.tool_detail, r.preview],
  );
  const rowCls = (trustCls + bloatedRowCls).trim();

  // 원본은 spikeLoopBadges(HTML) + bloatedMini(HTML) 를 Target 셀 </td> 직전에 합류.
  const targetExtra: ReactNode = (
    <>
      <AnomalyBadges flags={spikeLoopFlags} />
      <BloatedSysBadge bloatedSys={r.bloated_sys} variant="mini" />
    </>
  );
  const hasExtra = (spikeLoopFlags && spikeLoopFlags.size > 0) || !!bloatedInfo;

  // data-chip-key 는 원본 injectChipKey 와 동일하게 `<tr ` 첫 속성 위치(className 앞)에 둔다.
  // 빈 문자열/미지정이면 undefined → React 가 속성을 출력하지 않음(원본 "키 없으면 속성 생략"과 동치).
  const chipKeyAttr = opts.chipKey ? opts.chipKey : undefined;

  return (
    <Fragment>
    <tr
      ref={rowRef}
      data-chip-key={chipKeyAttr}
      className={rowCls}
      onClick={previewData && rid ? onRowClick : undefined}
      {...(previewData && rid ? { ...rowKeyProps<HTMLTableRowElement>(toggleByKey), 'aria-expanded': expanded } : {})}
      data-type={r.type ?? ''}
      data-sub-type={subTypeOf(r)}
      data-trust={trustOf(r)}
      data-request-id={r.id ?? ''}
      {...copyTarget({ id: r.id }, masked)}
      data-search-haystack={haystack}
    >
      {/* 열에는 시각만 — '00:12 · 35분 전' 을 다 넣으면 1024px 화면에서 상대 시각이 '00:12 · 3…' 로 잘렸다.
          상대 시각까지 붙인 전체 표기는 툴팁으로 본다(nondev #13). */}
      <td className="cell-time num" data-cell="time" data-tip={r.timestamp ? fmtTimestamp(r.timestamp) : undefined}>
        {fmtTs(r.timestamp)}
      </td>
      <td className="cell-action" data-cell="action">
        <ActionBadge type={r.type} />
      </td>
      {hasExtra ? (
        <TargetCellWithBadges r={r} extra={targetExtra} />
      ) : (
        <TargetCellWithBadges r={r} extra={null} />
      )}
      <ModelCell r={r} />
      {previewData ? (
        <td className="cell-msg" data-cell="msg">
          <ContextPreview data={previewData} />
        </td>
      ) : (
        <td className="cell-msg" data-cell="msg">
          <span className="cell-msg-empty" aria-label={t('session:rows.empty-message')} />
        </td>
      )}
      {/* prompt 행 usage 는 직전 턴 마지막 API 호출 값(UserPromptSubmit 시점 transcript) — 이 프롬프트의 토큰이
          아니고 직전 response 행과 같은 값이라 비우고 툴팁으로 이유를 알린다(ux-clarity A6). */}
      {r.type === 'prompt' ? (
        <>
          <td className="cell-token num cell-empty" data-cell="in" data-tip={t('session:rows.prompt-tokens-tip')}>—</td>
          <td className="cell-token num cell-empty" data-cell="out" data-tip={t('session:rows.prompt-tokens-tip')}>—</td>
          <td className="cell-token num cell-empty" data-cell="cache" data-tip={t('session:rows.prompt-tokens-tip')}>—</td>
        </>
      ) : (
        <>
          <td className="cell-token num" data-cell="in">
            {(r.tokens_input ?? 0) > 0 ? fmtToken(r.tokens_input) : '—'}
          </td>
          <td className="cell-token num" data-cell="out">
            {(r.tokens_output ?? 0) > 0 ? fmtToken(r.tokens_output) : '—'}
          </td>
          <CacheCell r={r} />
        </>
      )}
      <td className="cell-token num" data-cell="duration">
        {/* 0·누락은 측정하지 않은 값(prompt·response 행) — '0ms' 대신 '—'(ux-clarity A7). */}
        {(r.duration_ms ?? 0) > 0 ? formatDuration(r.duration_ms) : '—'}
        {hasSlow ? <SlowBadge /> : null}
      </td>
      {opts.showSession ? (
        <td className="cell-sess" data-cell="sess">
          <span
            className="sess-id sess-id-link"
            data-goto-session={r.session_id || ''}
            data-goto-project={r.project_name || ''}
            data-tip={r.session_id || ''}
            {...copyTarget({ id: r.session_id }, masked)}
            onClick={onSessClick}
            {...(gotoSession
              ? {
                  role: 'button',
                  tabIndex: 0,
                  onKeyDown: onActivateKey<HTMLSpanElement>(() => gotoSession(r.session_id || '', r.project_name || '')),
                }
              : {})}
          >
            {/* 세션 제목(첫 입력) — 결정 8 변경: 어느 세션 요청인지 바로 읽힌다. 가리면 「세션 n」(S27). */}
            {r.session_id ? <SessionCellLabel id={r.session_id} /> : '—'}
          </span>
        </td>
      ) : null}
    </tr>
    {expanded && rid ? <PromptExpandRow rid={rid} cols={opts.expandCols ?? FEED_EXPAND_COLS} /> : null}
    </Fragment>
  );
});

// escHtml 은 SSoT 재사용 명시(원본 행 속성 이스케이프와 동일 의미; React 자동 이스케이프로 동치).
export { escHtml };
