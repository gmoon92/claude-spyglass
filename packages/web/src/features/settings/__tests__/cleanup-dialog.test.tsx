/**
 * cleanup-dialog.test.tsx — [오래된 기록 정리…] 창(5.1 B1). 시안 review-v4.js cleanupDialog()(기획 검토 1회 반영본).
 *
 * 지키는 것:
 *   - 처음 기간 = 지울 것이 있는 가장 긴 선택지, 단추 이름은 결과("대화 n개 지우기"), 0개면 단추 끔 + 자동 정리 시각.
 *   - 미리보기를 셀 수 없으면 지우기를 막고 [다시 세기](D1). 디스크 부족이면 경고 + "백업 없이 n개 지우기".
 *   - [지우기] 는 미리보기 기준선(cutoff)과 백업 없이 여부를 보낸다.
 *   - 진행 화면 단계 셋, 1·2단계 실패 "지운 기록은 없습니다." + [다시 시도], 3단계 실패 "기록은 지웠습니다." + [공간 되찾기 다시].
 *   - 끝나면 한 번만 알리고 닫는다. 백업 위치 툴팁은 가리기를 켜면 "경로 가림".
 *   - 문구 키는 4개 언어에 모두 있고 '히트' 같은 옛 용어가 없다.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { ensureDom } from '../../../test-support/ensure-dom';
import { LANGS, loadLocale, msg } from '../../../test-support/locales';
import { i18next } from '../../../lib/i18n';
import { setPrivacyMask } from '../../../lib/privacy-mask';
import { CleanupDialog, type CleanupDialogProps } from '../CleanupDialog';
import type { CleanupJob, CleanupPreview } from '../cleanup-api';

ensureDom();
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

/** ko 문구로 바꾼다(변수 채움) — 화면에 보이는 글로 단언한다. */
const t = (key: string, vars: Record<string, unknown> = {}): string => {
  const raw = msg('ko', key.replace(/^ui:/, '')) ?? key;
  return raw.replace(/\{\{(\w+)\}\}/g, (_, k: string) => String(vars[k] ?? ''));
};

const preview = (over: Partial<CleanupPreview> = {}): CleanupPreview => ({
  generated_at: 1,
  total_bytes: 1000,
  periods: [
    { days: 7, cutoff: 7007, sessions: 41, kept_sessions: 2, oldest_at: 1, estimated_bytes: 212, after_bytes: 788 },
    { days: 30, cutoff: 3003, sessions: 3, kept_sessions: 1, oldest_at: 1, estimated_bytes: 20, after_bytes: 980 },
    { days: 90, cutoff: 9009, sessions: 0, kept_sessions: 0, oldest_at: null, estimated_bytes: 0, after_bytes: 1000 },
  ],
  backup: { possible: true, needed_bytes: 900, free_bytes: 10_000, path: '~/.spyglass/backups/' },
  auto: { retention_days: 30, last_cleanup: null, next_after: new Date(2026, 0, 2, 9, 0).getTime() },
  job: null,
  ...over,
});
const job = (over: Partial<CleanupJob> = {}): CleanupJob => ({
  id: 9, days: 30, cutoff: 3003, state: 'running', step: 2, failed_step: null, error: null, started_at: 1, finished_at: null,
  expected_sessions: 3, deleted_sessions: null, backup: null, backup_skipped: false, freed_bytes: null, unreclaimed_bytes: null,
  reclaim: null, reclaim_only: false, ...over,
});

let host: HTMLDivElement;
let root: Root;
beforeEach(() => {
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  setPrivacyMask(false);
});

async function mount(over: Partial<CleanupDialogProps> = {}): Promise<CleanupDialogProps> {
  const props: CleanupDialogProps = {
    t, job: null, fmtSize: (n) => `${n}B`,
    onStarted: vi.fn(), onDone: vi.fn(), onClose: vi.fn(), onCopy: vi.fn(),
    previewFetcher: () => Promise.resolve(preview()),
    starter: vi.fn(() => Promise.resolve({ ok: true as const, job: job({ id: 10 }) })),
    reclaimer: vi.fn(() => Promise.resolve({ ok: true as const, job: job({ id: 11, step: 3, reclaim_only: true }) })),
    ...over,
  };
  await act(async () => { root.render(createElement(CleanupDialog, props)); });
  await act(async () => { await Promise.resolve(); });
  return props;
}
const $ = (sel: string) => document.querySelector(sel) as HTMLElement | null;
const text = (sel: string) => $(sel)?.textContent ?? '';

describe('고르기 화면', () => {
  it('처음 기간은 지울 것이 있는 가장 긴 선택지(30일), 단추는 "대화 3개 지우기", 선택지 옆에 수', async () => {
    await mount();
    expect($('[data-cleanup-days="30"]')?.getAttribute('aria-pressed')).toBe('true');
    expect(text('[data-cleanup-days="7"]')).toContain('41개');
    expect(text('[data-cleanup-run]')).toBe('대화 3개 지우기');
    expect(text('[data-cleanup-row="size"]')).toContain('약 20B');
    expect(document.body.textContent).toContain('문서 사용 기록은 남습니다.');
    expect(document.body.textContent).toContain('지우기 전에 백업을 하나 남깁니다.');
  });

  it('미리보기가 오기 전에는 "기록을 세는 중입니다." 와 꺼진 단추', async () => {
    await mount({ previewFetcher: () => new Promise(() => {}) });
    expect($('[data-cleanup-counting]')?.textContent).toContain('기록을 세는 중입니다.');
    expect(($('[data-cleanup-run]') as HTMLButtonElement).disabled).toBe(true);
  });

  it('기간을 바꾸면 미리보기와 단추가 따라간다', async () => {
    await mount();
    await act(async () => { $('[data-cleanup-days="7"]')!.click(); });
    expect(text('[data-cleanup-run]')).toBe('대화 41개 지우기');
    expect(text('[data-cleanup-row="sessions"]')).toContain('7일보다 오래된 원본');
  });

  it('0개면 단추를 끄고 자동 정리 시각을 서버 값으로', async () => {
    const was = vi.spyOn(i18next, 'language', 'get').mockReturnValue('ko');
    await mount();
    await act(async () => { $('[data-cleanup-days="90"]')!.click(); });
    expect(($('[data-cleanup-run]') as HTMLButtonElement).disabled).toBe(true);
    expect(text('[data-cleanup-run]')).toBe('지우기');
    expect(document.body.textContent).toContain('지울 기록이 없습니다.');
    expect(document.body.textContent).toContain('매일 09:00에 정리됩니다.');
    was.mockRestore();
  });

  it('모두 0이면 90일 + 꺼짐', async () => {
    const p = preview();
    p.periods = p.periods.map((x) => ({ ...x, sessions: 0 }));
    await mount({ previewFetcher: () => Promise.resolve(p) });
    expect($('[data-cleanup-days="90"]')?.getAttribute('aria-pressed')).toBe('true');
    expect(($('[data-cleanup-run]') as HTMLButtonElement).disabled).toBe(true);
  });

  it('셀 수 없으면 지우기 대신 [다시 세기](D1)', async () => {
    const fetcher = vi.fn(() => Promise.reject(new Error('locked')));
    await mount({ previewFetcher: fetcher });
    expect($('[data-cleanup-run]')).toBeNull();
    expect(document.body.textContent).toContain('기록 크기를 읽지 못했습니다.');
    expect(text('[data-cleanup-row="sessions"]')).toContain('계산할 수 없음');
    await act(async () => { $('[data-cleanup-recalc]')!.click(); });
    expect(fetcher).toHaveBeenCalledTimes(2);
  });

  it('디스크 부족이면 경고 두 줄 + "백업 없이 3개 지우기", 보낼 때 confirmNoBackup', async () => {
    const props = await mount({ previewFetcher: () => Promise.resolve(preview({ backup: { possible: false, needed_bytes: 900, free_bytes: 500, path: '~/.spyglass/backups/' } })) });
    expect($('[data-cleanup-no-backup]')?.textContent).toContain('디스크 여유가 500B라 백업 없이 지웁니다.');
    expect(text('[data-cleanup-run]')).toBe('백업 없이 3개 지우기');
    await act(async () => { $('[data-cleanup-run]')!.click(); });
    expect(props.starter).toHaveBeenCalledWith({ days: 30, cutoff: 3003, confirmNoBackup: true });
  });

  it('[지우기] 는 미리보기 기준선을 보내고, 시작되면 호출처에 알린다', async () => {
    const props = await mount();
    await act(async () => { $('[data-cleanup-run]')!.click(); });
    expect(props.starter).toHaveBeenCalledWith({ days: 30, cutoff: 3003, confirmNoBackup: false });
    expect(props.onStarted).toHaveBeenCalledWith(expect.objectContaining({ id: 10 }));
  });

  it('도는 다른 정리가 있으면(409 busy) 창 안에 한 줄', async () => {
    await mount({ starter: () => Promise.resolve({ ok: false as const, error: 'busy' as const }) });
    await act(async () => { $('[data-cleanup-run]')!.click(); });
    expect(text('[data-cleanup-start-error]')).toContain('다른 정리가 돌고 있습니다.');
  });

  it('백업 위치 툴팁은 서버 값, 가리기를 켜면 경로 가림', async () => {
    await mount();
    expect($('[data-cleanup-backup] [data-tip]')?.getAttribute('data-tip')).toContain('~/.spyglass/backups/');
    act(() => { root.unmount(); });
    root = createRoot(host);
    setPrivacyMask(true);
    await mount();
    const tip = $('[data-cleanup-backup] [data-tip]')?.getAttribute('data-tip') ?? '';
    expect(tip).toContain('경로 가림');
    expect(tip).not.toContain('.spyglass');
  });
});

describe('한 번에 지우기 한도(409 too_large)', () => {
  const tooLarge = (over: Partial<Record<number, boolean>>) => {
    const p = preview();
    p.periods = p.periods.map((x) => ({ ...x, too_large: over[x.days] ?? false }));
    p.too_large = Object.values(over).some(Boolean);
    return p;
  };

  it('고른 기간이 넘으면 단추 끔 + "너무 많습니다." / 더 긴 선택지가 들면 "더 긴 기간을 골라 먼저", 넘는 선택지 옆 수는 그대로 + 툴팁', async () => {
    await mount({ previewFetcher: () => Promise.resolve(tooLarge({ 7: true })) });
    await act(async () => { $('[data-cleanup-days="7"]')!.click(); });
    expect(($('[data-cleanup-run]') as HTMLButtonElement).disabled).toBe(true);
    expect($('[data-cleanup-too-large]')?.getAttribute('data-cleanup-too-large')).toBe('longer');
    expect(text('[data-cleanup-too-large]')).toContain('한 번에 지우기에는 기록이 너무 많습니다.');
    expect(text('[data-cleanup-too-large]')).toContain('더 긴 기간을 골라 먼저 지운 뒤 다시 하세요.');
    expect(text('[data-cleanup-days="7"]')).toContain('41개');
    expect($('[data-cleanup-days="7"]')?.getAttribute('data-tip')).toBe('한 번에 지우기에는 많습니다.');
    expect($('[data-cleanup-backup]')).toBeNull(); // 지울 수 없으니 백업 안내도 없다
    expect($('[data-cleanup-copy]')).toBeNull();
  });

  it('한도 안에 드는 더 긴 선택지가 없으면 "나눠 지울 수 없습니다." + [진단 복사]', async () => {
    const props = await mount({ previewFetcher: () => Promise.resolve(tooLarge({ 7: true, 30: true })) });
    await act(async () => { $('[data-cleanup-days="30"]')!.click(); });
    expect($('[data-cleanup-too-large]')?.getAttribute('data-cleanup-too-large')).toBe('no-split');
    expect(text('[data-cleanup-too-large]')).toContain('지금은 이 화면에서 나눠 지울 수 없습니다.');
    await act(async () => { $('[data-cleanup-copy]')!.click(); });
    expect(props.onCopy).toHaveBeenCalledWith(expect.stringContaining('too large'));
  });

  it('미리보기 뒤 늘어나 누른 뒤 409 가 오면 지우기 단계 실패 창 + [다시 세기]', async () => {
    const fetcher = vi.fn(() => Promise.resolve(preview()));
    await mount({ previewFetcher: fetcher, starter: () => Promise.resolve({ ok: false as const, error: 'too_large' as const }) });
    await act(async () => { $('[data-cleanup-run]')!.click(); });
    expect($('[data-cleanup-failed="too-large"]')?.textContent).toContain('지운 기록은 없습니다.');
    expect($('[data-cleanup-failed="too-large"]')?.textContent).toContain('한 번에 지우기에는 기록이 너무 많습니다.');
    expect(document.body.textContent).toContain('정리하지 못했습니다');
    await act(async () => { $('[data-cleanup-recalc]')!.click(); });
    expect(fetcher).toHaveBeenCalledTimes(2);
    expect($('[data-cleanup-run]')).not.toBeNull();
  });
});

describe('백업에 없는 원본 요청', () => {
  it('함께 지워질 보관 파일이 있는 기간에서만 되돌릴 수 없다고 알린다', async () => {
    const p = preview();
    p.periods[0].archive_files = 12;
    await mount({ previewFetcher: () => Promise.resolve(p) });
    expect(text('[data-cleanup-backup]')).not.toContain('원본 요청'); // 처음 기간 30일 — 지울 보관 파일이 없다
    await act(async () => { $('[data-cleanup-days="7"]')!.click(); });
    expect(text('[data-cleanup-backup]')).toContain('7일이 지난 원본 요청은 백업에 들어가지 않아 되돌릴 수 없습니다.');
  });
});

describe('일부만 지우고 멈춘 정리의 백업', () => {
  const stopped = (possible: boolean) => preview({
    backup: { possible, needed_bytes: 900, required_bytes: 990, unfinished: true, free_bytes: possible ? 10_000 : 100, path: '~/.spyglass/backups/' },
  });

  it('자리가 있으면 앞의 백업도 함께 둔다고 알린다', async () => {
    await mount({ previewFetcher: () => Promise.resolve(stopped(true)) });
    expect(text('[data-cleanup-backup]')).toContain('멈춘 정리의 백업도 함께 남겨 둡니다.');
    expect(text('[data-cleanup-backup]')).not.toContain('바뀝니다');
    expect(($('[data-cleanup-run]') as HTMLButtonElement).disabled).toBe(false);
  });

  it('자리가 없으면 까닭과 필요한 크기를 보이고 지우기를 막는다 — 백업 없이 지우기로 바뀌지 않는다', async () => {
    await mount({ previewFetcher: () => Promise.resolve(stopped(false)) });
    expect(text('[data-cleanup-no-room]')).toContain('지금은 지울 수 없습니다.');
    expect(text('[data-cleanup-no-room]')).toContain('여유가 990');
    expect(text('[data-cleanup-no-room]')).toContain('다른 파일을 지워 자리를 만든 뒤 이 창을 다시 여세요.');
    expect($('[data-cleanup-no-backup]')).toBeNull();
    expect(($('[data-cleanup-run]') as HTMLButtonElement).disabled).toBe(true);
    expect(text('[data-cleanup-run]')).not.toContain('백업 없이');
  });

  it('누른 뒤 자리가 모자라다는 답이 오면 까닭을 보이고 다시 센다', async () => {
    const fetcher = vi.fn(() => Promise.resolve(preview()));
    await mount({ previewFetcher: fetcher, starter: () => Promise.resolve({ ok: false as const, error: 'backup_no_room' as const }) });
    await act(async () => { $('[data-cleanup-run]')!.click(); });
    expect(text('[data-cleanup-start-error]')).toContain('디스크 여유가 모자라 정리를 시작하지 않았습니다.');
    expect(fetcher).toHaveBeenCalledTimes(2);
  });
});

describe('진행·실패·끝', () => {
  it('도는 작업으로 열면 진행 단계 셋, 백업을 건너뛰면 1단계가 건너뜀', async () => {
    await mount({ job: job({ backup_skipped: true }) });
    const items = [...document.querySelectorAll('[data-cleanup-steps] li')].map((li) => li.getAttribute('data-step-state'));
    expect(items).toEqual(['skipped', 'now', 'wait']);
    expect(document.body.textContent).toContain('정리하는 동안에도 새 기록은 계속 받습니다.');
  });

  it('2단계 실패 → "지운 기록은 없습니다." + [다시 시도]', async () => {
    const props = await mount();
    await act(async () => { $('[data-cleanup-run]')!.click(); });
    await act(async () => { root.render(createElement(CleanupDialog, { ...props, job: job({ id: 10, state: 'failed', failed_step: 2, error: 'boom' }) })); });
    expect($('[data-cleanup-failed]')?.textContent).toContain('지운 기록은 없습니다.');
    expect($('[data-cleanup-again="retry"]')).not.toBeNull();
  });

  it('나눠 지우다 멈춘 2단계 실패 → 지운 수와 "남은 기록부터", 세지 못했으면 "일부"', async () => {
    const props = await mount();
    await act(async () => { $('[data-cleanup-run]')!.click(); });
    const show = (removed_rows: number | null) => act(async () => {
      root.render(createElement(CleanupDialog, { ...props, job: job({ id: 10, state: 'failed', failed_step: 2, error: 'boom', removed_rows }) }));
    });
    await show(1_200);
    expect(text('[data-cleanup-failed]')).toContain('기록 1200개를 지웠습니다.');
    expect(text('[data-cleanup-failed]')).toContain('다시 시도하면 남은 기록부터 지웁니다.');
    expect(text('[data-cleanup-failed]')).not.toContain('지운 기록은 없습니다.');
    await show(null);
    expect(text('[data-cleanup-failed]')).toContain('일부 기록은 지웠습니다.');
  });

  it('3단계 실패로 열면 "기록은 지웠습니다.(대화 n개)" + [공간 되찾기 다시] → 3단계만 다시', async () => {
    const props = await mount({ job: job({ state: 'failed', step: 3, failed_step: 3, deleted_sessions: 41 }) });
    expect($('[data-cleanup-failed]')?.textContent).toContain('기록은 지웠습니다.');
    expect($('[data-cleanup-failed]')?.textContent).toContain('대화 41개');
    await act(async () => { $('[data-cleanup-again="reclaim"]')!.click(); });
    expect(props.reclaimer).toHaveBeenCalledTimes(1);
    expect(props.onStarted).toHaveBeenCalledWith(expect.objectContaining({ id: 11 }));
  });

  it('지켜보던 작업이 끝나면 한 번만 알리고 닫는다', async () => {
    const props = await mount({ job: job() });
    const done = job({ state: 'done', step: 3, deleted_sessions: 3 });
    await act(async () => { root.render(createElement(CleanupDialog, { ...props, job: done })); });
    await act(async () => { root.render(createElement(CleanupDialog, { ...props, job: { ...done } })); });
    expect(props.onDone).toHaveBeenCalledTimes(1);
    expect(props.onClose).toHaveBeenCalled();
  });

  it('Esc 로 닫는다(정리는 계속된다)', async () => {
    const props = await mount({ job: job() });
    await act(async () => { document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' })); });
    expect(props.onClose).toHaveBeenCalled();
  });
});

describe('5.1.0 2차 — 초점·Tab·두 번 누름·빈 값·글꼴', () => {
  const tab = (shift = false) => act(() => {
    (document.activeElement ?? document.body).dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', shiftKey: shift, bubbles: true, cancelable: true }));
  });

  it('B1-2 누른 뒤 409 실패 창으로 바뀌면 초점이 [다시 세기], 누르면 고르기 화면 첫 단추로', async () => {
    await mount({ starter: () => Promise.resolve({ ok: false as const, error: 'too_large' as const }) });
    await act(async () => { $('[data-cleanup-run]')!.click(); });
    expect(document.activeElement).toBe($('[data-cleanup-recalc]'));
    await act(async () => { $('[data-cleanup-recalc]')!.click(); });
    await act(async () => { await Promise.resolve(); });
    expect(document.activeElement).toBe($('[data-cleanup-cancel]'));
  });

  it('B1-3 Tab 은 창 안에서만 돈다 — 마지막에서 Tab 은 첫 단추로, 첫 단추에서 Shift+Tab 은 마지막으로', async () => {
    await mount();
    const items = [...document.querySelectorAll<HTMLElement>('[data-cleanup-dialog] button:not([disabled])')];
    const first = items[0];
    const last = items[items.length - 1];
    last.focus();
    tab();
    expect(document.activeElement).toBe(first);
    tab(true);
    expect(document.activeElement).toBe(last);
  });

  it('열린 직후 바깥 누름(여는 단추 두 번 누름)은 무시하고, 그 뒤 바깥 누름은 닫는다', async () => {
    const now = vi.spyOn(performance, 'now');
    now.mockReturnValue(1_000);
    const props = await mount();
    const overlay = $('[data-fix-overlay]')!;
    now.mockReturnValue(1_100);
    act(() => { overlay.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true })); });
    expect(props.onClose).not.toHaveBeenCalled();
    now.mockReturnValue(1_600);
    act(() => { overlay.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true })); });
    expect(props.onClose).toHaveBeenCalledTimes(1);
    now.mockRestore();
  });

  it('0개 기간의 줄어들 용량과 셀 수 없을 때 선택지 옆 수는 "—"(시안)', async () => {
    await mount();
    await act(async () => { $('[data-cleanup-days="90"]')!.click(); });
    expect($('[data-cleanup-row="size"] dd')?.textContent).toBe('\u2014');
    act(() => { root.unmount(); });
    root = createRoot(host);
    await mount({ previewFetcher: () => Promise.reject(new Error('x')) });
    expect($('[data-cleanup-days="7"] .data-num')?.textContent).toBe('\u2014');
  });

  it('글자 값(최근 n일 원본·약 n MB)은 본문 글꼴, 세션 수는 숫자 글꼴', async () => {
    await mount();
    expect($('[data-cleanup-row="left"] dd')?.className).toContain('cleanup-kv-text');
    expect($('[data-cleanup-row="size"] dd')?.className).toContain('cleanup-kv-text');
    expect($('[data-cleanup-row="sessions"] dd')?.className).toContain('data-num');
  });
});

describe('문구', () => {
  it('정리 창 키는 4개 언어에 모두 있고, 화면 문구에 가운데점·줄표·옛 용어(히트)가 없다', () => {
    const ko = loadLocale('ko');
    const keys = Object.keys(ko).filter((k) => k.startsWith('settings-view.sheet.storage.cleanup.') || k === 'settings-view.sheet.storage.cleaned-older');
    expect(keys.length).toBeGreaterThan(60);
    for (const lang of LANGS) {
      const loc = loadLocale(lang);
      for (const k of keys) {
        expect(loc[k], `${lang} ${k}`).toBeTruthy();
        expect(loc[k]).not.toMatch(/[·—]/);
      }
    }
    for (const k of keys) expect(ko[k]).not.toContain('히트');
  });
});
