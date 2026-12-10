/**
 * types/system-reminder.ts — 세션 턴의 `<system-reminder>` 블록을 '그 턴에 처음 나온 것'만 남긴다 (순수, P3 5.0.1)
 *
 * 왜: Claude Code 는 같은 리마인더 묶음(규칙·파일 안내)을 매 요청에 다시 싣는다. GET /api/sessions/:id/turns 가 턴마다
 *   그 원문을 통째로 실어 큰 세션 응답의 70%(실측 26MB 중 18MB)가 같은 글의 반복이었다.
 * 계약: 서버는 ?reminders=new 일 때만 이 함수로 줄인다(기본 응답 불변). 화면 lib/system-reminder.ts
 *   computeNewRemindersByTurn 은 줄인 응답으로도 같은 Map 을 만든다(web 테스트 system-reminder-new-only 가 고정).
 * 규칙: 블록 본문을 trim 한 글자가 같으면 같은 리마인더. turn_index 오름차순으로 세션 처음부터 본 것을 뺀다. 한 턴 안 중복도 하나로.
 *   입력 배열·객체는 바꾸지 않고, 순서와 다른 필드를 그대로 둔 새 배열을 돌려준다. 남는 블록이 없으면 null.
 */
const REMINDER_RE = /<system-reminder>([\s\S]*?)<\/system-reminder>/g;

export function keepNewReminderBlocks<T extends { turn_index: number; system_reminder?: string | null }>(turns: readonly T[]): T[] {
  const seen = new Set<string>();
  const kept = new Map<T, string | null>();
  const asc = turns.slice().sort((a, b) => (a.turn_index ?? 0) - (b.turn_index ?? 0));
  for (const t of asc) {
    const raw = t.system_reminder;
    if (!raw || typeof raw !== 'string') continue;
    const fresh: string[] = [];
    REMINDER_RE.lastIndex = 0;
    let m: RegExpExecArray | null;
    while ((m = REMINDER_RE.exec(raw)) !== null) {
      const body = (m[1] ?? '').trim();
      if (body.length === 0 || seen.has(body)) continue;
      seen.add(body);
      fresh.push(body);
    }
    kept.set(t, fresh.length ? fresh.map((b) => `<system-reminder>\n${b}\n</system-reminder>`).join('\n') : null);
  }
  return turns.map((t) => (kept.has(t) ? { ...t, system_reminder: kept.get(t) ?? null } : t));
}
