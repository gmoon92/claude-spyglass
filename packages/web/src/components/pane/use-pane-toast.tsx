/**
 * components/pane/use-pane-toast.tsx — 창 아래에 잠깐 뜨는 한 줄. 되돌릴 수 있는 일이면 단추가 붙는다
 *
 * 호출 흐름: 화면 → const [toast, notify] = usePaneToast() → <PaneScreen/>{toast}.
 */
import { useCallback, useEffect, useState, type ReactElement } from 'react';
import { useTranslation } from 'react-i18next';
import { useScreen } from '../../lib/screen-visible';
import { useTheme } from '../../themes/theme-store';
import { ScreenPortal } from '../ScreenPortal';

const SHOW_MS = 2200;
/** 되돌리기를 누를 틈. */
const UNDO_MS = 5000;

interface Line { text: string; undo?: () => void }

export function usePaneToast(): [ReactElement | null, (text: string, undo?: () => void) => void] {
  const { t } = useTranslation();
  const { visible } = useScreen();
  const { attributes } = useTheme();
  const [line, setLine] = useState<Line | null>(null);
  useEffect(() => {
    if (!line) return undefined;
    const timer = setTimeout(() => setLine(null), line.undo ? UNDO_MS : SHOW_MS);
    return () => clearTimeout(timer);
  }, [line]);
  const notify = useCallback((text: string, undo?: () => void) => setLine({ text, undo }), []);
  const undo = line?.undo;
  return [line && visible ? (
    <ScreenPortal>
      <div className="pane-toast" role="status" {...attributes}>
        {line.text}
        {undo ? <button type="button" onClick={() => { setLine(null); undo(); }}>{t('ui:pane.undo')}</button> : null}
      </div>
    </ScreenPortal>
  ) : null, notify];
}
