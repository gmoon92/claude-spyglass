/**
 * update-offer.js — 앱이 화면에 보내는 업데이트 상태 하나(순수, electron 무관). 계약: packages/types/src/update.ts UpdateInfo.
 *
 * 사용자 요구(2026-12-10): 새 버전이 있으면 "업데이트가 있습니다" 확인 창 하나. [나중에] = 배지 "업데이트 있음" 유지,
 *   [지금 업데이트] = 설치하고 자동으로 다시 시작. "설치됨 · 재시작 필요" 같은 중간 상태는 보이지 않는다.
 *   기획: 허브 .claude/docs/spyglass/ux-clarity/update-flow-plan.md 3·5절.
 *
 * 책임:
 *   - 입력 두 가지를 제안 하나로 합친다(plan):
 *       app    — 앱 새 버전. kind 'install'(brew cask) | 'restart'(디스크 번들이 이미 새 버전, M4) | 'download'(DMG 직접 설치)
 *       server — 앱이 붙은 brew services 서버 버전. 목표 버전(앱 새 버전, 없으면 지금 앱 버전)보다 옛 버전이면 함께 올린다(M5).
 *     예전에는 앱 업데이트와 "서버를 앱과 같은 버전으로 맞추기" 를 알림·메뉴로 따로 제안했다.
 *   - rendererState: 화면에 보낼 UpdateInfo(모든 필드 항상 있음, 버전은 태그 모양 'v4.17.0') + 옛 화면용 available·installing.
 *   - 진행 단계(phase)·실패(failure: 이유 + 출력 끝 40줄)·tap 미반영(blocked)·활성 세션 수를 싣는다.
 *   - 같은 버전의 macOS 알림은 한 번만(shouldNotify). 상태가 바뀌면 구독자(메뉴·화면 IPC update:state)에 알린다.
 *
 * 의존성: desktop-text.js(메뉴 문구), update-retry.js(compareSemver), update-source.js(releasePageUrl), brew-upgrade 이름 상수.
 * 호출 흐름: auto-updater.js(set·setServer·setPhase·setFailure·setBlocked) → main.js(subscribe → 메뉴·webContents.send)
 */

import { desktopText } from './desktop-text.js';
import { compareSemver } from './update-retry.js';
import { releasePageUrl } from './update-source.js';

// brew-upgrade.js 의 CASK_FULL_NAME·FORMULA_FULL_NAME 과 같다 — 그 모듈은 child_process 를 불러 순수 모듈에서 들이지 않는다.
const CASK_CMD = 'brew upgrade --cask gmoon92/spyglass/spyglass-app';
const SERVER_CMD = 'brew upgrade gmoon92/spyglass/spyglass && brew services restart spyglass';
/** 실패 "자세히" 에 싣는 출력 끝 줄 수(계약 failure.log). */
const FAILURE_LOG_LINES = 40;

/** @typedef {{ version: string, html_url: string, kind: 'install' | 'restart' | 'download' }} AppOffer */
/**
 * [지금 업데이트] 가 할 일. version 은 업데이트하면 실행될 버전('v' 없음).
 * @typedef {{ version: string, cask: boolean, formula: boolean, relaunch: boolean, download: string | null }} UpdatePlan
 */

const tag = (v) => `v${v}`;

/**
 * @param {{ runningVersion?: () => string }} [opts] runningVersion: 지금 실행 중인 앱 버전(app.getVersion)
 */
export function createUpdateOffer(opts = {}) {
  const runningVersion = opts.runningVersion ?? (() => '0.0.0');
  /** @type {AppOffer | null} */
  let app = null;
  /** @type {{ version: string } | null} */
  let server = null;
  /** @type {'tap-not-ready' | null} */
  let blocked = null;
  /** @type {'download' | 'install' | 'restart' | null} */
  let phase = null;
  /** @type {{ reason: string, log: string[] } | null} */
  let failure = null;
  let activeSessions = 0;
  const notified = new Set();
  const listeners = new Set();

  /** @returns {UpdatePlan | null} */
  function plan() {
    const running = runningVersion();
    if (app?.kind === 'download') {
      return { version: app.version, cask: false, formula: false, relaunch: false, download: app.html_url };
    }
    const target = app?.version ?? running;
    const formula = server !== null && compareSemver(server.version, target) === -1;
    if (!app && !formula) return null;
    return { version: target, cask: app?.kind === 'install', formula, relaunch: app !== null, download: null };
  }

  function rendererState() {
    const p = plan();
    const running = runningVersion();
    const base = {
      state: 'none', version: null, current: tag(running), action: null, command: null, downloadUrl: null,
      pending: null, blocked, activeSessions, phase: null, failure: null,
      // 완료 띠(done)는 서버가 기록한다(다시 시작 뒤 새 서버가 안다) — 앱 다리는 싣지 않는다.
      done: null, releaseUrl: null,
      available: false, installing: false,
    };
    if (!p) return base;
    const commands = [p.cask ? CASK_CMD : null, p.formula ? SERVER_CMD : null].filter(Boolean);
    return {
      ...base,
      state: phase ? 'installing' : failure ? 'failed' : 'available',
      version: tag(p.version),
      // 서버만 맞추는 경우 지금 버전은 그 서버 버전이다(앱은 이미 새 버전).
      current: tag(app ? running : server.version),
      action: p.download ? 'download' : 'app',
      command: commands.length > 0 ? commands.join(' && ') : null,
      downloadUrl: p.download,
      pending: app?.kind === 'restart' && !p.formula ? 'installed' : null,
      blocked: null,
      phase,
      failure,
      releaseUrl: app?.html_url || releasePageUrl(p.version),
      available: !p.download,
      installing: phase !== null,
    };
  }

  const emit = () => { const s = rendererState(); for (const f of listeners) f(s); };

  return {
    /** @returns {AppOffer | null} 앱 쪽 제안 */
    get: () => app,
    plan,
    rendererState,
    /**
     * 앱 쪽 제안 기록(null 이면 지움). 같은 버전·종류면 아무것도 하지 않고 false.
     * @param {AppOffer | null} next
     */
    set(next) {
      if (app && next && app.version === next.version && app.kind === next.kind) return false;
      if (!app && !next) return false;
      app = next;
      if (next) blocked = null;
      emit();
      return true;
    },
    /** 앱이 붙은 brew services 서버 버전(없으면 null). */
    setServer(next) {
      if (server?.version === next?.version) return;
      server = next ? { version: next.version } : null;
      emit();
    },
    /** tap 미반영 등 — 제안이 없을 때만 화면에 실린다(state none). */
    setBlocked(reason) {
      if (blocked === reason) return;
      blocked = reason;
      emit();
    },
    setPhase(next) {
      if (phase === next) return;
      phase = next;
      emit();
    },
    /**
     * 실패 기록(null 이면 지움). 출력은 끝 FAILURE_LOG_LINES 줄만.
     * @param {string | null} reason 계약 UpdateFailReason
     * @param {string} [output]
     */
    setFailure(reason, output = '') {
      const next = reason ? { reason, log: String(output).split('\n').filter((l) => l.trim() !== '').slice(-FAILURE_LOG_LINES) } : null;
      if (!failure && !next) return;
      failure = next;
      emit();
    },
    setActiveSessions(n) {
      const v = Number.isInteger(n) && n > 0 ? n : 0;
      if (activeSessions === v) return;
      activeSessions = v;
      emit();
    },
    /** 이 버전의 알림을 띄울 차례인가(버전마다 한 번). */
    shouldNotify(version) {
      if (notified.has(version)) return false;
      notified.add(version);
      return true;
    },
    /** @returns {() => void} 해제 함수 */
    subscribe(fn) {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
  };
}

/**
 * 앱 메뉴 항목 문구 하나 — 누르면 확인 창이 열린다. 제안이 없으면 null(항목 없음).
 * @param {UpdatePlan | null} plan
 * @param {string | null} [locale] app.getLocale()
 */
export function updateMenuLabel(plan, locale) {
  return plan ? desktopText(locale).menu.update(plan.version) : null;
}
