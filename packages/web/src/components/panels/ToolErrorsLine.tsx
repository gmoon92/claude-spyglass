/**
 * components/panels/ToolErrorsLine.tsx — 누른 도구의 「최근 30일 오류 n회」. 펴면 그 요청들이 나온다.
 *
 * 누른 순간에 아는 수로 선다. 그 뒤에 온 수로 줄을 세우면 아래 줄이 저절로 밀린다.
 * 오류가 없거나 아직 모르면 줄도 없다. 편 뒤에는 목록과 함께 온 수를 적는다.
 * 호출 흐름: ToolsPanel(누른 줄) → <ToolErrorsLine/> → PanelPlace.toolErrors(목록).
 */
import { useState, type ReactElement } from 'react';
import { useTranslation } from 'react-i18next';
import { LoadFailed } from '../LoadFailed';
import { PanelFold } from './PanelFold';
import type { PanelPlace } from './types';

interface Props {
  /** TalkTool.key */
  tool: string;
  /** 못 읽었으면 null, 아직 모르면 0. */
  count: number | null;
  onRetry: () => void;
  listOf: NonNullable<PanelPlace['toolErrors']>;
}

export function ToolErrorsLine({ tool, count, onRetry, listOf }: Props): ReactElement | null {
  const { t } = useTranslation();
  const [atPress] = useState(count);
  const [listed, setListed] = useState<number | null>(null);
  // 못 읽었던 것은 [다시 시도]로 온 수를 쓴다.
  const n = listed ?? atPress ?? count;
  if (n === null) return <div><LoadFailed onRetry={onRetry} /></div>;
  if (n === 0 && listed === null) return null;
  return <PanelFold name={t('ui:panels.tool-month-failed', { n: n.toLocaleString() })}>{listOf(tool, setListed)}</PanelFold>;
}
