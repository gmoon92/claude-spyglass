/**
 * render/SessionRow.tsx — 세션 행 React 대응물 (P2-04)
 *
 * 원본: assets/js/render/rows.js#makeSessionRow.
 *
 * 전략(D형 골든마스터 — makeSessionRow 6종 snapshot 동치):
 *  - 사이드바 세션 행 구조(헤더 4요소 + preview)를 JSX 로 1:1 이식.
 *  - live_state 분기(ended/stale/live)·라벨·tone 은 원본 SSoT 그대로. 상태 글리프는
 *    동치 검증된 TSX StatusActive/Stale/Ended 재사용.
 *  - preview 추출(extractFirstPrompt)·토큰 포맷(fmtToken)·상대시간(fmtRelative)·escHtml 은
 *    원본 SSoT 재사용. bloated dot 은 SSoT producer(bloatedSysBadgeDotHtml + getBloatedSysFor) 호출.
 *
 * A-2(CustomEvent 제거): getBloatedSysFor SSoT 는 stores/anomaly-store 로 이전됐다. SessionRow 는 plain
 *  함수/JSX 양쪽으로 호출되므로 hook 대신 store 의 비반응형 getState 읽기(getBloatedSysFor)를 쓴다.
 *  bloated dot 의 라이브 재렌더는 호출처(SessionList)가 anomaly-store 를 구독해 subtree 를 재렌더하게 한다.
 *
 * @module render/SessionRow
 */
import type { ReactElement } from 'react';
import { i18next } from '../../lib/i18n';
import { fmtToken, fmtRelative } from '../../lib/formatters';
import { extractFirstPrompt } from './extract';
import { sessionAliasOf, sessionTitleOf } from '../../features/session-detail/session-title';
import { usePrivacyAlias } from '../../lib/privacy-alias';
import { BloatedSysBadge } from './anomaly-badges';
import { getBloatedSysFor } from '../../stores/anomaly-store';
import { StatusActive, StatusStale, StatusEnded } from '../design-system/icons';
import { sessionContextChip, type SessionContextLike } from './session-context';

/** /api/sessions/activity 의 세션 한 건(server routes/sessions-activity.ts, storage SessionActivity). */
export interface SessionActivityLike {
  files_edited: number;
  commands: number;
  web: number;
  duration_ms: number;
}

/** 한 일 요약 칸 — 값이 0 이면 그리지 않는다. 순서는 파일·명령·웹(F08). */
const ACTIVITY_CELLS = [
  { field: 'files_edited', key: 'session:rows.activity.files' },
  { field: 'commands', key: 'session:rows.activity.commands' },
  { field: 'web', key: 'session:rows.activity.web' },
] as const;

/** i18n 번역 함수 시그니처 — SessionRow 는 SessionList 가 함수로 호출(JSX 아님)하므로 useTranslation 훅
 *  대신 t 를 prop 으로 주입받는다(rules-of-hooks 회피). */
type TFn = (key: string, vars?: Record<string, unknown>) => string;

interface SessionLike {
  id: string;
  started_at?: string | number | null;
  ended_at?: string | number | null;
  live_state?: string | null;
  first_prompt_payload?: string | null;
  /** 첫 사람 입력(4.17 F31). 없으면 null(자동 입력만), 필드 자체가 없으면 옛 서버. */
  first_human_prompt?: { text: string } | null;
  total_tokens?: number;
  bloated_sys?: unknown;
}

/**
 * 세션 행 — 원본 rows.js#makeSessionRow.
 * @param s 세션 데이터
 * @param isSelected 선택 강조 여부('row-selected')
 * @param t i18n 번역 함수(호출처 SessionList 가 useTranslation 으로 주입). 미주입 시 react-i18next
 *   인스턴스(i18next.t) 폴백 — SessionRow 는 함수/JSX 양쪽으로 호출되고, 골든 동치 테스트는 t 미주입으로
 *   렌더하므로 안전 폴백(키 미해석 시 i18next 가 key 자체를 반환).
 */
export function SessionRow({
  s,
  isSelected,
  t: tProp,
  ctx = null,
  activity,
}: {
  s: SessionLike;
  isSelected: boolean;
  t?: TFn;
  /** 현재 컨텍스트 %(/api/sessions/context 한 건). 없으면 칩을 그리지 않는다(ux-clarity F1). */
  ctx?: SessionContextLike | null;
  /**
   * 한 일 요약(/api/sessions/activity 한 건, 4.17 F08). undefined 면 줄 자체가 없다(기존 마크업).
   * null(아직 못 받음)·모두 0(도구 없는 세션)이면 빈 줄로 자리만 남긴다 — 값이 들어올 때 행 높이가 흔들리지 않게.
   */
  activity?: SessionActivityLike | null;
}): ReactElement {
  // t 해석 — prop 우선, 없으면 react-i18next 인스턴스(i18next.t) 폴백.
  const t: TFn = tProp ?? ((k, vars) => i18next.t(k, vars));
  // live_state 단일 분기 — 클라 자체 stale 판정 금지(서버 권위). 구버전 폴백: ended_at 기준.
  const liveState = s.live_state || (s.ended_at ? 'ended' : 'live');
  let statusGlyph: ReactElement;
  let statusCls: string;
  let statusTitle: string;
  let statusTone: string;
  if (liveState === 'ended') {
    statusGlyph = <StatusEnded size={12} />;
    statusCls = '';
    statusTitle = t('session:rows.status.ended');
    statusTone = 'ended';
  } else if (liveState === 'stale') {
    statusGlyph = <StatusStale size={12} />;
    statusCls = ' stale';
    statusTitle = t('session:rows.status.stale');
    statusTone = 'stale';
  } else {
    statusGlyph = <StatusActive size={12} />;
    statusCls = ' active';
    statusTitle = t('session:rows.status.live');
    statusTone = 'active';
  }
  const shortId = s.id.slice(0, 8);
  // 미리보기 = 첫 사람 입력(4.17 F31, 상세 머리와 같은 글). 옛 서버(필드 없음)면 예전처럼 첫 프롬프트.
  const title = sessionTitleOf(s);
  const preview = title.state === 'text' ? title.text : title.state === 'unknown' ? extractFirstPrompt(s.first_prompt_payload) : '';
  const rel = fmtRelative(s.started_at);
  // bloated dot 소스 — 단건 fetch(s.bloated_sys) 우선, 없으면 anomaly-store 비반응형 읽기(원본 동치).
  const bloatedSrc = s.bloated_sys || getBloatedSysFor(s.id);
  // 현재 컨텍스트 % 칩 — 진행 중 세션이 70%·85% 를 넘으면 경고·압축 임박 톤(ux-clarity F1).
  const ctxChip = sessionContextChip(ctx, liveState, t);
  const activityCells = ACTIVITY_CELLS.filter((c) => (activity?.[c.field] ?? 0) > 0);

  return (
    <tr className={`clickable${isSelected ? ' row-selected' : ''}`} data-session-id={s.id}>
      <td colSpan={4} className="sess-row-cell" style={{ padding: '5px 10px' }}>
        <div className="sess-row-header">
          <span className="sess-id" data-tip={t('ui:html.left-panel.session-id-tip', { id: s.id })}>
            {shortId}
          </span>
          <span className="sess-row-time">{rel}</span>
          {/* 세션 전체 토큰 — 대시보드 '토큰' 과 같은 정의(캐시 포함, 같은 응답 한 번). 서버 이주 076 이 계산(D-23). */}
          <span className="sess-row-tokens" data-tip={t('session:rows.tokens-tip')}>{fmtToken(s.total_tokens)}</span>
          {ctxChip ? (
            <span className="sess-row-ctx" data-tone={ctxChip.tone} data-tip={ctxChip.tip}>
              {ctxChip.label}
            </span>
          ) : null}
          <span
            className={`sess-row-status${statusCls} ds-dot`}
            data-tone={statusTone}
            data-size="md"
            data-tip={statusTitle}
          >
            {statusGlyph}
          </span>
          <BloatedSysBadge bloatedSys={bloatedSrc} variant="dot" t={t} />
        </div>
        <SessionRowPreview preview={preview} autoOnly={title.state === 'none'} aliasNo={sessionAliasOf(s).session} autoLabel={t('ui:detail-view.auto-only-title')} />
        {activity !== undefined ? (
          // 제목(첫 사람 입력) 바로 아래 — 시안 foundation 세션 목록의 '제목 → 한 일' 순서(4.17 F31 뒤). 한 칸 한 정보 — 가운데점으로 잇지 않고 칸으로 나눈다. 수만 보인다(경로 원문 없음, CON-024).
          <div className="sess-row-activity" data-tip={activityCells.length ? t('session:rows.activity.tip') : undefined}>
            {activityCells.map((c) => (
              <span key={c.field} className="sess-row-activity-cell">
                {t(c.key, { count: activity![c.field] })}
              </span>
            ))}
          </div>
        ) : null}
      </td>
    </tr>
  );
}

/**
 * 행 미리보기 한 칸 — 첫 사람 입력(4.17 F31). 가리기가 켜져 있으면 '세션 n'(서버 고정 번호, 4.17 E5)이고
 * 툴팁에도 원문을 두지 않는다. SessionRow 는 함수로 직접 불리기도 해서(테스트) 훅은 이 칸 안에서만 쓴다.
 */
function SessionRowPreview({ preview, autoOnly, aliasNo, autoLabel }: { preview: string; autoOnly: boolean; aliasNo: number | null; autoLabel: string }) {
  const pa = usePrivacyAlias();
  if (pa.masked && (preview || autoOnly)) return <div className="sess-row-preview">{pa.session(aliasNo, '')}</div>;
  if (preview) return <div className="sess-row-preview" data-tip={preview}>{preview}</div>;
  if (autoOnly) return <div className="sess-row-preview is-auto">{autoLabel}</div>;
  return null;
}
