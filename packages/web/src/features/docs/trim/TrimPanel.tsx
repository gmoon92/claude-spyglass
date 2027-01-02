/** features/docs/trim/TrimPanel.tsx — 「다듬기」의 패널 둘. 호출 흐름: components/panels/list → 여기 → useTrim. */
import type { ReactElement } from 'react';
import { useTranslation } from 'react-i18next';
import { LoadFailed } from '../../../components/LoadFailed';
import { useLate } from '../../../lib/use-late';
import { DoneList } from './DoneList';
import { TodoList, type Go } from './TodoList';
import { useTrim } from './use-trim';
import './trim.css';

export function TrimPanel({ of, go }: { of: 'todo' | 'done'; go: Go }): ReactElement {
  const { t } = useTranslation();
  const { value, waiting, again } = useTrim();
  const late = useLate(waiting ? 'trim' : null);
  if (value) return of === 'todo' ? <TodoList trim={value} go={go} /> : <DoneList trim={value} />;
  return waiting ? <p className="panel-say" role="status">{late ? t('ui:panels.reading') : null}</p> : <div className="panel-say"><LoadFailed onRetry={again} /></div>;
}
