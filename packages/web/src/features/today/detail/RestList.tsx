/**
 * features/today/detail/RestList.tsx — 그림 위에 이름이 서지 못한 것들의 목록: 머리와 줄
 *
 * 호출자: RestTalks(많이 쓴 대화 밖의 것), AskLead 의 AskRest(수로만 적은 물음).
 */
import type { ReactElement, ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import './detail.css';

interface RestListProps {
  title: string;
  /** 제목 밑의 수. */
  facts?: ReactNode;
  onAll?: () => void;
  onShut: () => void;
  children: ReactNode;
}

export function RestList({ title, facts, onAll, onShut, children }: RestListProps): ReactElement {
  const { t } = useTranslation();
  return (
    <section className="detail">
      <header>
        <div><h1>{title}</h1>{facts}</div>
        <div>
          {onAll && <button type="button" className="detail-plain" onClick={onAll}>{t('ui:today.see-all')}</button>}
          <button type="button" className="detail-text" onClick={onShut}>{t('ui:today.to-picture')}</button>
        </div>
      </header>
      {children}
    </section>
  );
}

export function RestRow({ tint, name, under, end, onOpen }: { tint: string; name: string; under: string; end: string; onOpen: () => void }): ReactElement {
  return (
    <div className="detail-ask">
      <button type="button" onClick={onOpen}>
        <i style={{ background: tint }} />
        <span><b>{name}</b><small>{under}</small></span>
        <em>{end}</em>
      </button>
    </div>
  );
}
