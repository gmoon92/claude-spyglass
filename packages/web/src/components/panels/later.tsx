/**
 * components/panels/later.tsx — 켤 때 코드를 불러오는 패널
 *
 * 코드도 서버에서 온다. 서버가 멈춰 못 받은 것은 그리다 난 오류가 아니라 못 읽은 것이다(W06).
 * 못 받은 것은 창을 새로 읽어야 온다(lib/late-code). 서버가 돌아오면 저절로, [다시 시도]를 누르면 서버가 답할 때 읽는다.
 */
import { useEffect, useState, type ComponentType, type ReactElement } from 'react';
import { getCode } from '../../lib/late-code';
import { useReconnect } from '../../lib/reconnect';
import { LoadFailed } from '../LoadFailed';

export function later<P extends object>(load: () => Promise<ComponentType<P>>): ComponentType<P> {
  let ready: ComponentType<P> | null = null;
  return function Later(props: P): ReactElement | null {
    const [Got, setGot] = useState<ComponentType<P> | 'missed' | null>(() => ready);
    const { asking, ask } = useReconnect();
    useEffect(() => {
      if (ready) return undefined;
      let on = true;
      getCode(load).then((come) => { ready = come; if (on) setGot(() => come); }, () => { if (on) setGot('missed'); });
      return () => { on = false; };
    }, []);
    if (Got === 'missed') return <div className="panel-say"><LoadFailed onRetry={ask} asking={asking} /></div>;
    return Got && <Got {...props} />;
  };
}
