/**
 * render/RequestTableHead.tsx — 요청 표 머리줄 (대시보드 최근 요청·세션 상세 로그 공통)
 *
 * 책임:
 *  - 두 요청 표가 같은 열 이름을 쓰도록 머리줄을 한 곳에서 그린다.
 *  - 열 이름은 언어리소스 `ui:html.requests-panel.col-*` 에서 읽는다(영문 하드코딩 금지).
 *
 * 세션 열은 여러 세션이 섞이는 대시보드 표에만 있다(showSession).
 * th 의 data-cell 은 행 td 와 같은 값 — 좁은 화면에서 CSS 가 열(머리·셀)을 함께 숨기는 기준이다(D7).
 * 열 정렬(AS-13, 세션 상세만): onSort 를 주면 출력·응답 시간 머리가 정렬 단추가 되고 th 에 aria-sort 가 붙는다.
 *   주지 않으면(대시보드 피드 표) 지금과 같다 — 단추·aria-sort 없음.
 *
 * @module render/RequestTableHead
 */
import type { ReactElement } from 'react';
import { useTranslation } from 'react-i18next';
import { Chevron } from '../design-system/icons';

const RIGHT = { textAlign: 'right' } as const;

/** 정렬할 수 있는 열 — 출력 토큰·응답 시간. */
export type RequestSortKey = 'out' | 'duration';
export interface RequestSort {
  key: RequestSortKey;
  dir: 'desc' | 'asc';
}

interface RequestTableHeadProps {
  showSession?: boolean;
  /** 지금 정렬(없으면 원래 순서). onSort 와 함께 줄 때만 의미가 있다. */
  sort?: RequestSort | null;
  /** 정렬 머리를 눌렀을 때 — 다음 상태는 부르는 쪽이 정한다(SessionLog nextSort). */
  onSort?: (key: RequestSortKey) => void;
}

export function RequestTableHead({ showSession = false, sort = null, onSort }: RequestTableHeadProps): ReactElement {
  const { t } = useTranslation();
  /** 정렬 머리 — onSort 가 없으면 글자만(지금과 같은 마크업). */
  const sortable = (key: RequestSortKey, label: string) => {
    if (!onSort) return { label, aria: {} };
    const ariaSort = sort?.key === key ? (sort.dir === 'desc' ? 'descending' : 'ascending') : 'none';
    return {
      label: (
        <button type="button" className="th-sort" data-sort-key={key} onClick={() => onSort(key)}>
          {label}
          {/* 정렬 방향 — 공용 Chevron 12px(5.0.0 S5, 예전 CSS ::after 글자 화살표 대신). 꺼진 열에는 없다. */}
          {ariaSort === 'none' ? null : <Chevron size={12} dir={ariaSort === 'descending' ? 'down' : 'up'} />}
        </button>
      ),
      aria: { 'aria-sort': ariaSort } as const,
    };
  };
  const out = sortable('out', t('ui:html.requests-panel.col-out'));
  const duration = sortable('duration', t('ui:html.requests-panel.col-duration'));
  return (
    <thead>
      <tr>
        <th data-cell="time">{t('ui:html.requests-panel.col-time')}</th>
        <th data-cell="action">{t('ui:html.requests-panel.col-action')}</th>
        <th data-cell="target">{t('ui:html.requests-panel.col-target')}</th>
        <th data-cell="model">{t('ui:html.requests-panel.col-model')}</th>
        <th data-cell="msg">{t('ui:html.requests-panel.col-message')}</th>
        <th data-cell="in" style={RIGHT} data-tip={t('ui:html.requests-panel.col-in-tip')}>{t('ui:html.requests-panel.col-in')}</th>
        <th data-cell="out" style={RIGHT} data-tip={t('ui:html.requests-panel.col-out-tip')} {...out.aria}>{out.label}</th>
        <th data-cell="cache" style={RIGHT} data-tip={t('ui:html.requests-panel.col-cache-tip')}>{t('ui:html.requests-panel.col-cache')}</th>
        <th data-cell="duration" style={RIGHT} {...duration.aria}>{duration.label}</th>
        {showSession ? <th data-cell="sess">{t('ui:html.requests-panel.col-session')}</th> : null}
      </tr>
    </thead>
  );
}
