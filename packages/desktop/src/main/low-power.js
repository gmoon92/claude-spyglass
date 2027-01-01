/**
 * low-power.js — 맥의 저전력 모드가 켜져 있나. 켜지면 화면의 그림이 멈춘다(web components/picture/pace.ts).
 *
 * Electron 에는 저전력 모드를 묻는 길이 없어 pmset 이 적는 값을 읽는다. 맥에 따라 이름이 lowpowermode 이거나 powermode 이고 둘 다 1 이 저전력이다.
 * 바뀐 때는 맥의 알림으로 알고, 놓쳤을 때를 위해 전원을 꽂거나 뺄 때와 깨어날 때도 다시 읽는다. 시계를 켜 두고 묻지 않는다.
 *
 * 의존성: run, systemPreferences, powerMonitor 를 받는다. 호출 흐름: main.js → preload power.onLowPower → 화면
 */
const PMSET = '/usr/bin/pmset';
const CHANGED = 'NSProcessInfoPowerStateDidChangeNotification';

/** pmset -g 의 글에서. 적혀 있지 않은 맥(데스크톱)이면 false. */
export const isLowPower = (text) => /^\s*(?:low)?powermode\s+1\s*$/m.test(text);

export function createLowPower({ run, tell, systemPreferences, powerMonitor }) {
  let on = false;
  const read = async () => {
    const next = isLowPower(await run(PMSET, ['-g']));
    if (next !== on) { on = next; tell(on); }
    return on;
  };
  systemPreferences.subscribeLocalNotification(CHANGED, read);
  for (const moved of ['on-ac', 'on-battery', 'resume']) powerMonitor.on(moved, read);
  return { read };
}
