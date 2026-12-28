# tap-template — Homebrew Tap 부트스트랩

이 디렉터리는 **별도 GitHub repo `gmoon92/homebrew-spyglass`** 의 초기 콘텐츠 템플릿입니다.
본 repo 안에서는 동작하지 않으며, 아래 순서로 tap repo 를 만들 때 복사·푸시하세요.

## 1. tap repo 생성

GitHub 에서 새 public repo:

```text
이름:  homebrew-spyglass
설명:  Homebrew tap for spyglass (Claude Code observability).
```

> 레포명은 **반드시 `homebrew-` 접두사**가 붙어야 `brew tap` 명령이 인식합니다.

## 2. 본 디렉터리 콘텐츠 복사

```bash
cd <appropriate workspace>
git clone https://github.com/gmoon92/homebrew-spyglass.git
cd homebrew-spyglass
cp -r <claude-spyglass repo>/tap-template/* .
git add Formula/spyglass.rb README.md
git commit -m "init: spyglass formula skeleton"
git push origin main
```

## 3. 릴리스마다 갱신 — 이 디렉터리가 단일 출처

- `scripts/bump-version.sh X.Y.Z` 커밋을 main 에 푸시하면 `.github/workflows/release.yml` 의 tap 잡이
  `scripts/update-tap.sh` 로 **이 디렉터리의 Formula·Cask 를 그대로 복사한 뒤 version·sha256 만 채워** tap 에 커밋·푸시한다.
- 그래서 tap 저장소의 Formula·Cask 를 직접 고치지 않는다. 여기(tap-template)를 고치면 다음 릴리스에 반영된다.
- 로컬에서: `scripts/update-tap.sh X.Y.Z <tap 경로>` → tap 에서 커밋·푸시.
- 어긋남 확인: `scripts/update-tap.sh --check <tap 경로>` — version·sha256 말고 다른 곳이 다르면 diff 를 보이고 exit 1.

## 4. 사용자 흐름

```bash
brew tap gmoon92/spyglass
brew trust gmoon92/spyglass      # trust 명령이 없는 brew 면 건너뜁니다
brew install spyglass
spyglass start
spyglass open   # 포트: ~/.spyglass/config/application.yml 의 spyglass.server.port (기본 45277)

# 업데이트
brew upgrade spyglass
```

## tap 푸시 인증 (release.yml tap 잡)

본 repo `gmoon92/claude-spyglass` 의 Settings → Secrets and variables → Actions 에 **둘 중 하나**:

- `TAP_DEPLOY_KEY`(권장): tap 저장소 Settings → Deploy keys 에 "Allow write access" 로 등록한 키의 **개인 키**. tap 하나만, 만료 없음.
- `TAP_TOKEN`: Resource owner `gmoon92`, Repository access "Only select repositories" → `homebrew-spyglass`,
  Permissions → Repository → Contents: Read and write 인 fine-grained PAT. 만료 전에 갱신.

둘 다 없으면 tap 잡이 실패한다.
