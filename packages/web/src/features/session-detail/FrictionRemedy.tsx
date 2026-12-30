/**
 * features/session-detail/FrictionRemedy.tsx — 막힘 카드 안의 처방 한 묶음: 무슨 일 / 흔한 원인 / 할 일 + [메시지 복사]
 *
 * 까닭은 서버가 고른다(/api/friction 의 cause). 여기서는 까닭마다 정해 둔 문구만 고른다.
 * 복사하는 글은 Claude 에게 그대로 붙여 넣을 부탁이다. 가리기가 켜져 있으면 오류 원문을 화면과 복사 모두에서 뺀다.
 */
import { useEffect, useState, type ReactElement } from 'react';
import { useTranslation } from 'react-i18next';
import type { FrictionCause } from '../../lib/friction-api';

const K = 'session:session-detail.friction.remedy';
/** 복사 결과를 보이는 시간(ms). */
const RESULT_MS = 1500;

export interface FrictionRemedyProps {
  cause: FrictionCause;
  streak: number;
  masked: boolean;
}

export function FrictionRemedy({ cause, streak, masked }: FrictionRemedyProps): ReactElement {
  const { t } = useTranslation();
  const [result, setResult] = useState<'copied' | 'failed' | null>(null);
  useEffect(() => {
    if (!result) return;
    const id = setTimeout(() => setResult(null), RESULT_MS);
    return () => clearTimeout(id);
  }, [result]);

  const text = (part: 'what' | 'why' | 'todo' | 'ask'): string => t(`${K}.${cause.kind}.${part}`, { streak, count: cause.count });
  const errorLine = masked ? null : t(`${K}.error`, { error: cause.line });
  const copy = async (): Promise<void> => {
    try {
      await navigator.clipboard.writeText(errorLine ? `${text('ask')}\n\n${errorLine}` : text('ask'));
      setResult('copied');
    } catch {
      setResult('failed');
    }
  };

  return (
    <div className="detail-friction-remedy" data-cause={cause.kind}>
      <dl>
        <dt>{t(`${K}.what`)}</dt>
        <dd>{text('what')}</dd>
        <dt>{t(`${K}.why`)}</dt>
        <dd>{text('why')}</dd>
        <dt>{t(`${K}.todo`)}</dt>
        <dd>{text('todo')}</dd>
      </dl>
      {errorLine ? <span className="detail-friction-error">{errorLine}</span> : null}
      <span className="detail-friction-copy">
        <button type="button" className="detail-friction-go" onClick={() => void copy()}>{t(`${K}.copy`)}</button>
        <span role="status">{result === 'copied' ? t(`${K}.copied`) : result === 'failed' ? t(`${K}.copy-failed`) : ''}</span>
      </span>
    </div>
  );
}
