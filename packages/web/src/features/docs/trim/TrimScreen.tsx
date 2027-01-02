/**
 * features/docs/trim/TrimScreen.tsx — 「문서」의 보기 「다듬기」(/docs?view=trim). 그림은 창 전체에 깔린다.
 *
 * 속(TrimBody)은 그림과 글이 커서 첫 화면에 싣지 않고 따로 받는다. 첫 화면이 선 뒤에 미리 받아 두고(app/App), 아직이면 값을 기다릴 때와 같은 모습이다.
 * 값은 코드를 기다리지 않고 함께 읽는다.
 * 호출 흐름: DocsScreen → <TrimScreen/> → useTrimRead → /api/trim, <TrimBody/>. 패널은 TrimPanel.
 */
import { useEffect, useState, type CSSProperties, type ReactElement } from 'react';
import { useTranslation } from 'react-i18next';
import { useFrame } from '../../../components/frame/use-frame';
import { seasonHere } from '../../../components/picture/alive';
import { preloadable } from '../../../components/preloadable';
import { useLate } from '../../../lib/use-late';
import { useLocalDay } from '../../../lib/use-local-day';
import { useTheme } from '../../../themes/theme-store';
import type { Go } from './TodoList';
import { useTrim, useTrimRead } from './use-trim';
import './trim.css';

export const TrimBody = preloadable(() => import('./TrimBody').then((m) => m.TrimBody));

/** 속을 받았나. 못 받은 것도 끝난 것이다: 그리면 TrimBody 가 던지고 KeepScreens 가 못 읽었다고 말한다. */
function useBodyCame(): boolean {
  const [came, setCame] = useState(TrimBody.came);
  useEffect(() => {
    if (came) return undefined;
    let on = true;
    void TrimBody.preload().catch(() => undefined).then(() => { if (on) setCame(true); });
    return () => { on = false; };
  }, [came]);
  return came;
}

export function TrimScreen({ go }: { go: Go }): ReactElement {
  const { t } = useTranslation();
  const { attributes } = useTheme();
  const { inset } = useFrame('trim', true);
  useTrimRead();
  const { value, waiting, again } = useTrim();
  const came = useBodyCame();
  // 다시 읽는 동안에도 하늘과 땅은 남는다.
  const [asked, setAsked] = useState(false);
  const late = useLate(waiting || !came ? 'trim' : null);
  const day = useLocalDay();
  const season = seasonHere(day);
  const sides = { '--trim-left': `${inset.left}px`, '--trim-right': `${inset.right}px`, '--trim-top': `${inset.top}px` } as CSSProperties;
  const reading = <p role="status">{late ? t('ui:panels.reading') : null}</p>;
  return (
    <div className="trim kit kit-num" data-season={season} style={sides} {...attributes}>
      {came && (!waiting || asked)
        ? <TrimBody trim={value} reading={waiting ? reading : null} now={day} season={season} go={go} again={() => { setAsked(true); again(); }} />
        : <div className="trim-stage"><header className="trim-lead">{reading}</header></div>}
    </div>
  );
}
