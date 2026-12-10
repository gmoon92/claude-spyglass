/**
 * 업데이트 확인 창·배지·띠 — update-flow-plan 4-3·5절.
 * 핵심: 중간 상태를 따로 말하지 않는다(설치됨도 같은 제목), 주 버튼 이름은 행동 이름, 세션 주의는 열 때 미리, 실패는 이유 + 다시 시도.
 * t 스텁은 키를 돌려준다 — 문구 대신 키로 단정한다.
 */
import { describe, expect, it, vi } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import type { UpdateInfo } from '@spyglass/types';
import { UpdateDialog, type UpdateDialogProps } from '../UpdateDialog';
import { UpdateBands } from '../UpdateBands';
import { UpdateBadge } from '../../dashboard/UpdateBadge';

const base: UpdateInfo = {
  state: 'available', version: 'v4.16.2', current: 'v4.16.1', action: 'install-restart', command: null, downloadUrl: null,
  pending: null, blocked: null, activeSessions: 0, phase: null, failure: null, done: null, releaseUrl: null,
};
const noop = (): void => {};
function dialog(info: Partial<UpdateInfo>, props: Partial<UpdateDialogProps> = {}): string {
  return renderToStaticMarkup(
    <UpdateDialog
      open info={{ ...base, ...info }} primary="update" inApp={false} auto={false} notes={null} copied={false}
      onPrimary={noop} onLater={noop} onCopyCommand={noop} {...props}
    />,
  );
}

describe('확인 창 — 확인 화면', () => {
  it('제목·버전 줄·주 버튼 [지금 업데이트]·[나중에], 다시 시작 안내', () => {
    const html = dialog({});
    expect(html).toContain('ui:update.dialog.title');
    expect(html).toContain('ui:update.dialog.versions');
    expect(html).toContain('ui:update.dialog.update-now');
    expect(html).toContain('ui:update.dialog.later');
    expect(html).toContain('ui:update.dialog.restart-note');
    expect(html).toContain('data-state="available"');
  });

  it('이미 설치돼 다시 시작만 남아도 같은 제목 — "설치됨·재시작 필요" 같은 중간 상태를 말하지 않는다', () => {
    const html = dialog({ action: 'restart', pending: 'installed' });
    expect(html).toContain('ui:update.dialog.title');
    expect(html).not.toMatch(/restart-required|version-check\.restart/);
  });

  it('바뀐 점 3줄 + 전체 보기 링크(새 탭)', () => {
    const html = dialog({}, { notes: { tag: 'v4.16.2', url: 'https://example.test/r/v4.16.2', items: ['가', '나', '다'] } });
    expect(html.match(/<li>/g)).toHaveLength(3);
    expect(html).toContain('href="https://example.test/r/v4.16.2"');
    expect(html).toContain('target="_blank"');
  });

  it('바뀐 점을 못 받으면 목록 없이 링크만(releaseUrl), 둘 다 없으면 칸이 없다', () => {
    expect(dialog({ releaseUrl: 'https://example.test/r' })).toContain('update-dialog-notes-link');
    expect(dialog({}, {})).not.toContain('update-dialog-notes');
  });

  it('활성 세션이 있으면 열 때 미리 주의 띠 — 주 버튼 이름은 그대로(확인은 한 번)', () => {
    const html = dialog({ activeSessions: 2 });
    expect(html).toContain('ui:update.dialog.active-sessions');
    expect(html).toContain('ui:update.dialog.update-now');
    expect(dialog({ activeSessions: 0 })).not.toContain('ui:update.dialog.active-sessions');
  });

  it('brew(브라우저): 주 버튼은 [명령 복사], 명령을 보인다 · 복사되면 [복사됨]', () => {
    const html = dialog({ action: 'command', command: 'brew upgrade spyglass' }, { primary: 'copy' });
    expect(html).toContain('brew upgrade spyglass');
    expect(html).toContain('ui:update.dialog.copy-command');
    expect(dialog({ action: 'command', command: 'x' }, { primary: 'copy', copied: true })).toContain('ui:update.dialog.copied');
  });

  it('앱 판(브라우저): [다운로드 페이지 열기]', () => {
    expect(dialog({ action: 'download', downloadUrl: 'https://example.test/d' }, { primary: 'download' }))
      .toContain('ui:update.dialog.download-page');
  });

  it('자동으로 열렸을 때만 [나중에] 아래 안내(배지에서 다시 열 수 있음)', () => {
    expect(dialog({}, { auto: true })).toContain('ui:update.dialog.later-hint');
    expect(dialog({}, { auto: false })).not.toContain('ui:update.dialog.later-hint');
  });

  it('닫혀 있거나 업데이트가 없으면 아무것도 그리지 않는다', () => {
    expect(dialog({}, { open: false })).toBe('');
    expect(dialog({ state: 'none' })).toBe('');
  });
});

describe('확인 창 — 진행 화면', () => {
  it('내려받기·설치·다시 시작 세 단계, 지금 단계 표시 · 닫아도 계속된다는 안내', () => {
    const html = dialog({ state: 'installing', phase: 'install' });
    expect(html).toContain('ui:update.progress.title');
    expect(html.match(/update-dialog-step"/g)).toHaveLength(3);
    expect(html).toMatch(/data-state="done"[^>]*>.*ui:update\.progress\.download/);
    expect(html).toMatch(/data-state="current" aria-current="step"[^>]*>.*ui:update\.progress\.install/);
    expect(html).toContain('ui:update.progress.close-hint');
  });

  it('이미 설치된 경우는 다시 시작 한 단계만', () => {
    const html = dialog({ state: 'installing', phase: 'restart', pending: 'installed' });
    expect(html.match(/update-dialog-step"/g)).toHaveLength(1);
    expect(html).not.toContain('ui:update.progress.download');
  });
});

describe('확인 창 — 실패 화면', () => {
  it('지금 버전은 그대로 · 이유 한 줄 · [다시 시도] · 접힌 자세히(로그)', () => {
    const html = dialog({ state: 'failed', failure: { reason: 'local-changes', log: ['error: x'] } });
    expect(html).toContain('ui:update.failed.title');
    expect(html).toContain('ui:update.failed.body');
    expect(html).toContain('ui:update.failed.reason.local-changes');
    expect(html).toContain('ui:update.failed.retry');
    expect(html).toContain('<details');
    expect(html).toContain('error: x');
  });

  it('명령이 있으면 [명령 복사] 도 · 로그가 없으면 자세히 없음', () => {
    const html = dialog({ state: 'failed', command: 'brew upgrade spyglass', failure: { reason: 'brew-failed', log: [] } });
    expect(html).toContain('ui:update.dialog.copy-command');
    expect(html).not.toContain('<details');
  });
});

describe('배지 — 업데이트 상태는 둘', () => {
  const badge = (kind: Parameters<typeof UpdateBadge>[0]['kind'], extra = {}) =>
    renderToStaticMarkup(<UpdateBadge kind={kind} tag="v4.16.2" running="4.16.1" onOpen={noop} {...extra} />);

  it('update → "업데이트 있음" 라벨, 창을 연다(aria-haspopup)', () => {
    const html = badge('update');
    expect(html).toContain('update-badge--update');
    expect(html).toContain('ui:update.badge');
    expect(html).toContain('aria-haspopup="dialog"');
  });

  it('updating → "업데이트 중…", 눌러도 진행 창', () => {
    const html = badge('updating');
    expect(html).toContain('ui:update.badge-updating');
    expect(html).toContain('aria-haspopup="dialog"');
  });

  it('확인 실패는 경고 없이 실행 중 버전만 + 툴팁', () => {
    const html = badge('check-failed', { lastCheckedAt: null });
    expect(html).toContain('update-badge--check-failed');
    expect(html).toContain('<span class="update-badge-text">v4.16.1</span>');
    expect(html).toContain('data-tip="ui:version-check.check-failed-title-never"');
    expect(html).not.toContain('aria-haspopup');
  });

  it('latest·loading 은 누를 수 없다', () => {
    expect(badge('latest')).not.toContain('aria-haspopup');
    expect(badge('loading')).not.toContain('aria-haspopup');
  });
});

describe('띠', () => {
  it('다시 시작하는 중 띠는 닫기 버튼이 없다(저절로 사라진다)', () => {
    const html = renderToStaticMarkup(<UpdateBands restarting done={null} doneUrl={null} onCloseDone={noop} />);
    expect(html).toContain('data-band="restarting"');
    expect(html).toContain('ui:update.progress.restart');
    expect(html).not.toContain('<button');
  });

  it('완료 띠: 새 버전 + 바뀐 점 링크 + 닫기', () => {
    const onClose = vi.fn();
    const html = renderToStaticMarkup(
      <UpdateBands restarting={false} done={{ from: 'v4.16.1', to: 'v4.16.2', at: 1 }} doneUrl="https://example.test/r" onCloseDone={onClose} />,
    );
    expect(html).toContain('data-band="done"');
    expect(html).toContain('ui:update.done.title');
    expect(html).toContain('href="https://example.test/r"');
    expect(html).toContain('<button');
  });

  it('보일 것이 없으면 그리지 않는다', () => {
    expect(renderToStaticMarkup(<UpdateBands restarting={false} done={null} doneUrl={null} onCloseDone={noop} />)).toBe('');
  });
});
