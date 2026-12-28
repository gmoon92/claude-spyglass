# typed: false
# frozen_string_literal: true

#
# spyglass.rb — Homebrew Formula for Claude Spyglass.
#
# 책임:
#   - Bun standalone executable + 정적 자원(web, migrations)을 사용자 머신에 배포.
#   - write_env_script 로 SPYGLASS_* env 를 wrapper 에 고정 → CLI/brew services 모두 동일 env.
#   - brew services 통합 — launchd 가 `spyglass serve`(foreground) 를 직접 호출.
#
# 의존성:
#   - 동봉된 standalone bin 안에 Bun 런타임이 포함되어 있어 시스템 bun 불필요.
#   - LadybugDB native(@ladybugdb/core + core-darwin-<arch>) 동봉 — share/spyglass/native/node_modules.
#     NODE_PATH 주입으로 graph projection 이 native 를 찾는다. 실패 시 SQLite 자동 폴백.
#
# 호출 흐름:
#   brew tap gmoon92/spyglass
#   brew trust gmoon92/spyglass            →  비공식 tap 신뢰(trust 명령이 없는 brew 면 생략)
#   brew install spyglass                  →  tarball 다운로드 → bin/share 배치
#   spyglass start                         →  background daemonize wrapper
#   spyglass status / stop                 →  PID/LISTEN 기반 lifecycle
#   brew services start spyglass           →  launchd → `spyglass serve` (foreground)
#   brew upgrade spyglass                  →  새 tarball → 동일 위치 갱신 → (services 사용 시) 자동 재시작
#
# 비범위:
#   - 코드 서명 / Apple Developer ID 는 미적용. ad-hoc codesign 으로만 서명되어 있음.
#   - windows/linux 미지원 — release.yml 이 macOS 전용(darwin arm64/x64)으로 축소됨(e1f8266).
#
# 플랫폼 (macOS 전용):
#   - darwin-arm64 / darwin-x64 2개 url+sha256.
#   - ⚠️ url 은 release.yml 산출물 이름(spyglass-<v>-darwin-<arch>.tar.gz)에 의존.
#     scripts/update-tap.sh 가 version 줄과 on_arm/on_intel 블록의 sha256 줄을 채우므로 그 형식은 바꾸지 말 것.
#   - 이 파일(tap-template)이 단일 출처다. tap 저장소의 사본을 직접 고치지 말 것.

class Spyglass < Formula
  desc "Local observability for Claude Code (token, cost, anomaly)"
  homepage "https://github.com/gmoon92/claude-spyglass"
  version "4.12.1"
  license "MIT" # ※ 본 repo 의 실제 LICENSE 와 일치하도록 갱신

  # ⚠️ on_macos 안에 on_arm/on_intel 중첩 — top-level on_arm 만 쓰면 Linux ARM 머신이
  #     macOS arm64 binary 를 받는 버그가 있다 (steipete/homebrew-tap#19).
  on_macos do
    on_arm do
      url "https://github.com/gmoon92/claude-spyglass/releases/download/v#{version}/spyglass-#{version}-darwin-arm64.tar.gz"
      sha256 "e0e80479047cf01f615d9d0e76337fc445ef74cff429195965b42f9e89d3d42c"
    end
    on_intel do
      url "https://github.com/gmoon92/claude-spyglass/releases/download/v#{version}/spyglass-#{version}-darwin-x64.tar.gz"
      sha256 "f8a471ab2a03524df516a1096fa7450e3927fc13870e4782de2e427da261581c"
    end
  end

  # standalone bin 안에 Bun 런타임이 포함됨 → depends_on "bun" 불필요.
  # git CLI 의존은 brew 채널에서 제거됨 — auto-update 는 `brew upgrade` 가 canonical.

  def install
    # standalone bin 은 libexec 으로 — write_env_script 로 wrapper 만 bin/ 에 노출.
    libexec.install "bin/spyglass" => "spyglass-bin"
    (share/"spyglass").install Dir["share/spyglass/*"]

    # wrapper script — env 주입을 단일 진입점으로 고정.
    #   - 사용자가 `spyglass <cmd>` 로 호출하든 brew services 가 호출하든 동일한 env 보장.
    #   - NODE_PATH: 동봉된 @ladybugdb native(share/spyglass/native/node_modules)를 가리켜
    #     client.ts 의 동적 import('@ladybugdb/core') 가 resolve 되게 한다(PoC 검증 D2-01).
    #     graph projection 은 항상 켜져 있고(모드 개념 없음), 실패하면 circuit breaker 가 SQLite 로 폴백한다.
    #   - SPYGLASS_HOOKS_ROOT: 동봉 훅 스크립트·프로필(share/spyglass/hooks). 서버가 이 경로를
    #     ~/.claude/settings.json 에 등록하므로 업그레이드에도 바뀌지 않는 opt 경로를 준다(Cellar 경로는 버전이 든다).
    (bin/"spyglass").write_env_script libexec/"spyglass-bin",
      SPYGLASS_WEB_ROOT:        share/"spyglass/web",
      SPYGLASS_MIGRATIONS_ROOT: share/"spyglass/migrations",
      NODE_PATH:                share/"spyglass/native/node_modules",
      SPYGLASS_APP_VERSION:     version.to_s,
      SPYGLASS_HOOKS_ROOT:      opt_share/"spyglass/hooks",
      SPYGLASS_UPDATE_CHANNEL:  "brew"
  end

  service do
    # ⚠️ 반드시 `serve`(foreground) 호출. `start` 는 detached spawn 이라 launchd 가 부모 PID 만 잡아
    #     실제 서버 child 를 관리하지 못한다.
    run [opt_bin/"spyglass", "serve"]
    run_type :immediate
    # 크래시만 자동 재기동. 사용자 의도된 정상 종료는 건드리지 않음.
    keep_alive successful_exit: false, crashed: true
    working_dir HOMEBREW_PREFIX
    log_path       var/"log/spyglass.log"
    error_log_path var/"log/spyglass.err.log"
    environment_variables PATH: std_service_path_env
  end

  def caveats
    <<~EOS
      Persistent:
        brew services start spyglass
        spyglass open

      Manual:
        spyglass start
        spyglass open

      Data: ~/.spyglass/
    EOS
  end

  test do
    # smoke test — help text 출력 + 0 exit.
    # 45277(기본 포트) 점유는 CI 환경에 따라 다르므로 status / serve 는 호출하지 않는다.
    assert_match(/spyglass|Usage/i, shell_output("#{bin}/spyglass not-a-real-command 2>&1", 1))
  end
end
