/**
 * features/settings/HooksPanelView.tsx — 이벤트 수집(Hook) 프레젠테이션 뷰
 *
 * Claude Code 라이프사이클 이벤트 훅 등록 설정. 비개발자 친화 단순화:
 *   - 프로필 선택(full/minimal) 제거 → *항상 full* 프로필 원클릭 자동 설치.
 *   - 큰 헬스 배지 제거 → 컴팩트 인라인 상태 + [자동 설치] 버튼 한 줄.
 *   - 상세 진단(경로/SPYGLASS_DIR/이벤트 목록)은 <details> 아코디언으로 접어 영역 축소
 *     (아래 Proxy 섹션을 놓치지 않도록).
 *
 * 멱등성: 백엔드 mergeSettings 가 이벤트를 키 단위 완전 치환 → 재설치해도 동일 결과(중복 0).
 * 데이터 페칭과 분리된 *순수 뷰* — 설치 핸들러/result 슬롯은 컨테이너(IntegrationPanel) 주입.
 *
 * @module features/settings/HooksPanelView
 */
import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { SettingsRow } from '../../components/settings/SettingsRow';
import { hookEventCounts, hookFilesMissing, hookHealthState } from './logic';
import type { HookData } from './types';

export interface HooksPanelViewProps {
  hooks: HookData;
  /** 원클릭 자동 설치(항상 full 프로필 적용). */
  onInstall?: () => void;
  /** 설치 진행 중 — 버튼 비활성. */
  installing?: boolean;
  /** 미리보기 모드 등에서 액션 비활성. */
  disabled?: boolean;
  /** 설치 result 슬롯(diff/에러, §5.2). */
  result?: ReactNode;
}

export function HooksPanelView({ hooks, onInstall, installing, disabled, result }: HooksPanelViewProps) {
  const { t: tBase } = useTranslation();
  // react-i18next t → (key, vars)=>string 시그니처 래핑(보간 타입 회피, UpdateBadge 선례).
  const t = (key: string, vars?: Record<string, unknown>): string => tBase(key, vars) as unknown as string;
  const state = hookHealthState(hooks);
  const installed = state === 'ok';
  // N/M 은 상세 목록과 같은 기준(full 프로필 전체) — 핵심 셋 10/10 과 상세 27개가 어긋나던 문제(A8).
  const counts = hookEventCounts(hooks);
  // 훅 파일이 없으면 설치가 서버에서 실패한다 — "미설치" 대신 원인을 보여 주고 버튼을 막는다.
  const missingFiles = hookFilesMissing(hooks);
  const filesMissing = missingFiles.length > 0;
  const statusText = filesMissing
    ? t('ui:settings-view.hooks.files-missing')
    : installed
      ? t('ui:settings-view.hooks.status-ok', { n: counts.n, total: counts.total })
      : t('ui:settings-view.hooks.status-off');

  return (
    <>
      <h3 className="settings-section-title">{t('ui:settings-view.hooks.title')}</h3>

      <div className="settings-card">
        <div className="settings-card-sub">{t('ui:settings-view.hooks.subtitle')}</div>

        {/* 컴팩트 상태 (+ onInstall 제공 시에만 설치 버튼 — 통합 설치 모드에선 상태만). */}
        <div className="settings-install-row">
          <span className={`settings-inline-status is-${installed && !filesMissing ? 'ok' : 'warn'}`}>
            <span className="settings-inline-status-icon" aria-hidden="true">
              {filesMissing ? '✕' : installed ? '✓' : '⚠'}
            </span>
            {statusText}
          </span>
          {onInstall && (
            <button
              type="button"
              className="settings-action-btn settings-action-primary"
              id="hookApplyBtn"
              onClick={onInstall}
              disabled={installing || disabled || filesMissing}
            >
              {installed ? t('ui:settings-view.hooks.reinstall') : t('ui:settings-view.hooks.apply')}
            </button>
          )}
        </div>

        {filesMissing && (
          <div className="settings-meta" id="hookFilesMissing">
            {missingFiles.map((p) => (
              <div key={p}><code>{p}</code></div>
            ))}
          </div>
        )}

        {result && <div className="settings-result" id="hookResult">{result}</div>}

        {/* 상세 진단 — 접기(아코디언). 기본 닫힘으로 영역 축소. */}
        <details className="settings-engineering">
          <summary>{t('ui:settings-view.hooks.detail-summary')}</summary>
          <div className="settings-meta" style={{ margin: '6px 0' }}>
            <code>{hooks.path}</code>
          </div>
          <SettingsRow
            label="SPYGLASS_DIR"
            status={hooks.spyglassDir ? 'ok' : 'warn'}
            value={hooks.spyglassDir ? '✓' : t('ui:settings-view.hooks.unregistered')}
            tail={
              hooks.spyglassDir ? (
                <code className="settings-meta">{hooks.spyglassDir}</code>
              ) : (
                <span className="settings-meta">{t('ui:settings-view.hooks.spyglass-dir-missing')}</span>
              )
            }
          />
          {hooks.events.map((ev) => (
            <SettingsRow
              key={ev.event}
              label={ev.event}
              status={ev.count > 0 ? 'ok' : 'warn'}
              value={ev.count > 0 ? t('ui:settings-view.hooks.registered') : t('ui:settings-view.hooks.unregistered')}
            />
          ))}
        </details>
      </div>
    </>
  );
}
