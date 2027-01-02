/**
 * features/docs/panels/ToolErrorsList.tsx — 「대화」에서 누른 도구가 최근 30일에 실패한 요청들
 *
 * 「문서」의 실패한 요청과 같은 목록이다. 수와 목록은 한 답에 함께 온다. 그 수를 위의 줄에 알려 둘을 맞춘다.
 * 호출 흐름: AppShell(PanelPlace.toolErrors) → ToolErrorsLine(폈을 때) → <ToolErrorsList/> → /api/tool-stats/errors.
 */
import { useEffect, type ReactElement } from 'react';
import type { ToolErrors } from '@spyglass/types';
import { LoadFailed } from '../../../components/LoadFailed';
import { useLiveRead } from '../../../lib/use-live-read';
import { TurnLinks } from './TurnLinks';

/** @param tool TalkTool.key @param onCount 목록과 함께 온 수 */
export function ToolErrorsList({ tool, onCount }: { tool: string; onCount: (count: number) => void }): ReactElement | null {
  const { value, failed, again } = useLiveRead<ToolErrors>(`/api/tool-stats/errors?${new URLSearchParams({ tool })}`);
  useEffect(() => { if (value) onCount(value.count); }, [value, onCount]);
  if (failed) return <LoadFailed onRetry={again} />;
  if (!value) return null;
  const listed = value.turns.reduce((sum, turn) => sum + (turn.times ?? 1), 0);
  return <TurnLinks turns={value.turns} cut={listed < value.count} />;
}
