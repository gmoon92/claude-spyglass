/**
 * features/docs/panels/ToolErrorsFold.tsx — 「대화」에서 누른 도구의 최근 30일 오류
 *
 * 한 줄을 펴면 「문서」의 실패한 요청과 같은 목록이다. 오류가 없으면 줄도 없다.
 * 수와 목록은 한 답에 함께 온다. 따로 물으면 그 사이에 난 오류만큼 어긋난다.
 * 호출 흐름: AppShell(PanelPlace.toolErrors) → ToolsPanel → <ToolErrorsFold/> → /api/tool-stats/errors.
 */
import type { ReactElement } from 'react';
import { useTranslation } from 'react-i18next';
import type { ToolErrors } from '@spyglass/types';
import { LoadFailed } from '../../../components/LoadFailed';
import { PanelFold } from '../../../components/panels/PanelFold';
import { useLiveRead } from '../../../lib/use-live-read';
import { TurnLinks } from './TurnLinks';

/** @param tool TalkTool.key */
export function ToolErrorsFold({ tool }: { tool: string }): ReactElement | null {
  const { t } = useTranslation();
  const { value, failed, again } = useLiveRead<ToolErrors>(`/api/tool-stats/errors?${new URLSearchParams({ tool })}`);
  if (failed) return <div><LoadFailed onRetry={again} /></div>;
  if (!value?.count) return null;
  const listed = value.turns.reduce((sum, turn) => sum + (turn.times ?? 1), 0);
  return <PanelFold name={t('ui:panels.tool-month-failed', { n: value.count.toLocaleString() })}><TurnLinks turns={value.turns} cut={listed < value.count} /></PanelFold>;
}
