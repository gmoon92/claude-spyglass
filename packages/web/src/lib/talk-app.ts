/**
 * lib/talk-app.ts — 기다리는 대화가 도는 터미널 앱의 이름과, 그 앱을 앞으로 가져오는 일. 데스크톱 앱에만 있다.
 *
 * 먼저 null 을 주고, 찾으면 이름으로 바뀐다. 모르면 계속 null 이다 — 화면은 그동안 [대화 보기]를 보인다.
 * 물음 하나에 한 번만 찾는다. 앱을 앞으로 가져오기만 하고, 창을 고르거나 글자를 치지 않는다.
 *
 * 호출 흐름: 기다리는 물음의 단추 → useTalkApp → electronAPI.talkApp → 데스크톱 talk-app.js
 */
import type { NowWaiting } from '@spyglass/types';
import { useCallback, useEffect, useState } from 'react';

/** 대화 번호로 찾고, 서버가 그 대화의 프로세스를 모르면 폴더로 찾는다. */
interface Talk { id: string; folder: string | null }
interface TalkAppBridge {
  find: (talk: Talk) => Promise<string | null>;
  open: (talk: Talk) => Promise<boolean>;
}

const bridge = (): TalkAppBridge | undefined => (window as unknown as { electronAPI?: { talkApp?: TalkAppBridge } }).electronAPI?.talkApp;

/** 대화의 물음마다 마지막으로 찾은 것. 다음 물음이 서면 바뀐다. */
const looked = new Map<string, { at: number; name: Promise<string | null> }>();

function lookUp(key: string, at: number, talk: Talk): Promise<string | null> {
  const before = looked.get(key);
  if (before?.at === at) return before.name;
  const name = bridge()?.find(talk).catch(() => null) ?? Promise.resolve(null);
  looked.set(key, { at, name });
  return name;
}

/** @param ask 기다리는 줄. 기다리는 줄이 아니면 null. */
export function useTalkApp(ask: Pick<NowWaiting, 'key' | 'at' | 'sessionId' | 'folder'> | null): { name: string | null; open: () => void } {
  const { key = null, at = 0, sessionId: id = '', folder = null } = ask ?? {};
  const [found, setFound] = useState<{ key: string; at: number; name: string } | null>(null);
  useEffect(() => {
    if (key === null) return undefined;
    let current = true;
    void lookUp(key, at, { id, folder }).then((name) => { if (current) setFound(name === null ? null : { key, at, name }); });
    return () => { current = false; };
  }, [key, at, id, folder]);
  const open = useCallback(() => {
    if (key === null) return;
    // 그사이 창을 닫았으면 열 앱이 없다 — 단추를 [대화 보기]로 되돌린다.
    const gone = (): void => {
      looked.set(key, { at, name: Promise.resolve(null) });
      setFound(null);
    };
    bridge()?.open({ id, folder }).then((opened) => { if (!opened) gone(); }, gone);
  }, [key, at, id, folder]);
  return { name: found !== null && found.key === key && found.at === at ? found.name : null, open };
}
