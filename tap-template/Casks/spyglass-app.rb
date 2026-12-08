# spyglass-app — Claude Spyglass 데스크톱 앱(Dock 앱) cask.
#
# 설치:   brew install --cask gmoon92/spyglass/spyglass-app
# 업데이트: 앱이 새 버전을 알리면 "지금 업데이트" (= brew upgrade --cask gmoon92/spyglass/spyglass-app)
#
# 서명: 무료 배포라 Apple Developer ID 서명·공증이 없다(ad-hoc 서명). Homebrew 는 내려받은 앱에
#   quarantine 표시를 붙이고, 표시가 있으면 macOS 가 실행을 막는다. 그래서 설치 직후 이 cask 가
#   표시를 지운다(postflight_steps, Homebrew 7+). homebrew/cask 공식 저장소는 2026-09-01 부터 이런 앱을 받지 않으므로
#   개인 tap(gmoon92/homebrew-spyglass)에서만 배포한다.
#
# 갱신: 릴리스마다 scripts/update-tap.sh 가 이 파일을 tap 에 복사하고 version 과 두 sha256 만 채운다(이 파일이 단일 출처).
cask "spyglass-app" do
  arch arm: "arm64", intel: "x64"

  version "4.12.0"
  sha256 arm:   "REPLACE_WITH_ARM64_ZIP_SHA256",
         intel: "REPLACE_WITH_X64_ZIP_SHA256"

  url "https://github.com/gmoon92/claude-spyglass/releases/download/v#{version}/spyglass-app-#{version}-#{arch}.zip"
  name "Claude Spyglass"
  desc "Local observability for Claude Code (desktop app)"
  homepage "https://github.com/gmoon92/claude-spyglass"

  depends_on :macos

  app "Claude Spyglass.app"

  # Homebrew 7+: 설치 후 단계는 선언형 postflight_steps 로만 쓴다(샌드박스 — 쓸 수 있는 경로를 밝힌다).
  postflight_steps do
    run "/usr/bin/xattr",
        args:           ["-dr", "com.apple.quarantine", "{{appdir}}/Claude Spyglass.app"],
        writable_paths: ["Claude Spyglass.app"],
        writable_base:  :appdir
  end

  zap trash: [
    "~/Library/Application Support/Claude Spyglass",
    "~/Library/Preferences/com.spyglass.desktop.plist",
    "~/Library/Saved Application State/com.spyglass.desktop.savedState",
  ]
end
