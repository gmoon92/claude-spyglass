/**
 * components/panels/hook-tools/Filling.tsx — 아직 모으는 중이라는 한 줄. 서 있는 동안 다시 읽게 한다.
 *
 * 서버는 이 값을 처음 물은 때부터 지난 기록을 모은다. 다 모이면 이 줄이 사라지고 다시 읽기도 멎는다.
 */
import { useEffect, type ReactElement } from 'react';
import { useTranslation } from 'react-i18next';

/** 읽기 하나의 제한 시간(lib/use-live-read)보다 짧으면 느린 답을 받기 전에 끊는다. */
export const REREAD_MS = 10_000;

export function Filling({ says, onTick, className }: { says: string; onTick: () => void; className: string }): ReactElement {
  const { t } = useTranslation();
  useEffect(() => {
    const timer = setInterval(onTick, REREAD_MS);
    return () => clearInterval(timer);
  }, [onTick]);
  return <p className={className} role="status">{t(says)}</p>;
}
