/**
 * render/RequestTableHead.tsx — 요청 표 머리줄 (대시보드 최근 요청·세션 상세 로그 공통)
 *
 * 책임:
 *  - 두 요청 표가 같은 열 이름을 쓰도록 머리줄을 한 곳에서 그린다.
 *  - 열 이름은 언어리소스 `ui:html.requests-panel.col-*` 에서 읽는다(영문 하드코딩 금지).
 *
 * 세션 열은 여러 세션이 섞이는 대시보드 표에만 있다(showSession).
 * th 의 data-cell 은 행 td 와 같은 값 — 좁은 화면에서 CSS 가 열(머리·셀)을 함께 숨기는 기준이다(D7).
 *
 * @module render/RequestTableHead
 */
import type { ReactElement } from 'react';
import { useTranslation } from 'react-i18next';

const RIGHT = { textAlign: 'right' } as const;

export function RequestTableHead({ showSession = false }: { showSession?: boolean }): ReactElement {
  const { t } = useTranslation();
  return (
    <thead>
      <tr>
        <th data-cell="time">{t('ui:html.requests-panel.col-time')}</th>
        <th data-cell="action">{t('ui:html.requests-panel.col-action')}</th>
        <th data-cell="target">{t('ui:html.requests-panel.col-target')}</th>
        <th data-cell="model">{t('ui:html.requests-panel.col-model')}</th>
        <th data-cell="msg">{t('ui:html.requests-panel.col-message')}</th>
        <th data-cell="in" style={RIGHT} data-tip={t('ui:html.requests-panel.col-in-tip')}>{t('ui:html.requests-panel.col-in')}</th>
        <th data-cell="out" style={RIGHT} data-tip={t('ui:html.requests-panel.col-out-tip')}>{t('ui:html.requests-panel.col-out')}</th>
        <th data-cell="cache" style={RIGHT} data-tip={t('ui:html.requests-panel.col-cache-tip')}>{t('ui:html.requests-panel.col-cache')}</th>
        <th data-cell="duration" style={RIGHT}>{t('ui:html.requests-panel.col-duration')}</th>
        {showSession ? <th data-cell="sess">{t('ui:html.requests-panel.col-session')}</th> : null}
      </tr>
    </thead>
  );
}
