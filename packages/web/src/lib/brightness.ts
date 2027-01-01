/**
 * lib/brightness.ts — 밝게, 어둡게, 맥의 설정에 맞춤. 데스크톱 앱에만 있다.
 *
 * 앱이 창의 밝기를 바꾸면 prefers-color-scheme 이 바뀌고, 테마는 지금처럼 그것을 따라간다(themes/theme-store.ts). 그래서 화면에는 남기지 않는다.
 * 호출 흐름: 설정의 줄 → useBrightness → electronAPI.brightness → 데스크톱 brightness.js
 */
import { useEffect, useState } from 'react';

export type BrightnessMode = 'system' | 'light' | 'dark';
interface BrightnessBridge {
  getState: () => Promise<BrightnessMode | null>;
  set: (mode: BrightnessMode) => Promise<BrightnessMode | null>;
}

const bridge = (): BrightnessBridge | undefined => (window as unknown as { electronAPI?: { brightness?: BrightnessBridge } }).electronAPI?.brightness;

/** mode 가 null 이면 앱 밖이거나 아직 읽지 못했다. 그때는 고르는 자리를 그리지 않는다. */
export function useBrightness(): { mode: BrightnessMode | null; set: (mode: BrightnessMode) => void } {
  const [mode, setMode] = useState<BrightnessMode | null>(null);
  useEffect(() => { void bridge()?.getState().then(setMode, () => {}); }, []);
  return { mode, set: (next) => { void bridge()?.set(next).then((now) => { if (now) setMode(now); }, () => {}); } };
}
