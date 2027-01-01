# Spyglass

[English](README.md) | **한국어** | [日本語](README_ja.md) | [简体中文](README_zh.md) | [繁體中文](README_zh-TW.md)

**Claude Code 에 맡긴 일이 어떻게 진행됐는지 그림으로 보여 주는 Mac 앱입니다.** 어디에 많이 썼고 어디서 오류가 났는지 알면, 다음에는 더 잘 맡길 수 있습니다.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/images/ko/today.webp">
  <img src="docs/images/ko/today-light.webp" alt="「오늘」 화면. 지난 24시간의 사용량이 산 모양으로 그려져 있고, 많이 쓴 대화 다섯 개가 서로 다른 색이다">
</picture>

*그림에 나오는 이름과 숫자는 모두 지어낸 것입니다.*

## 이런 점이 좋습니다

**Claude Code 를 쓰는 누구나**

- **많이 쓴 곳을 압니다.** 오늘 사용량을 어느 대화가 언제 썼는지 한눈에 봅니다.
- **반복되는 문제를 줄입니다.** 자꾸 하게 되는 요청과 자꾸 나는 오류를 모아 보여 줍니다.
- **지난 요청과 파일을 찾습니다.** 내가 한 말, 받은 답, 파일 이름으로 찾습니다.

**개발하는 분**

- **이 코드를 왜 이렇게 썼는지 찾습니다.** 코드 한 줄을 붙여 넣으면 그 줄을 추가한 요청이 나옵니다.
- **사용량을 어디서 줄일 수 있는지 봅니다.** 같은 파일을 다시 읽었거나 명령 출력이 너무 길었던 곳을 짚어 줍니다.
- **훅과 MCP 도구에 드는 시간과 토큰을 봅니다.** 무엇이 느리고 무엇이 토큰을 많이 차지하는지 나옵니다.

## 설치

Mac, [Claude Code](https://code.claude.com/docs), [Homebrew](https://brew.sh) 가 필요합니다.

1. 터미널에 붙여 넣습니다. 둘째 줄은 Homebrew 가 이 저장소의 앱을 설치하도록 허락하는 명령이고, 처음 한 번만 하면 됩니다.
   ```bash
   brew tap gmoon92/spyglass
   brew trust gmoon92/spyglass
   brew install --cask gmoon92/spyglass/spyglass-app
   ```
2. 응용 프로그램 폴더에서 **Claude Spyglass** 를 엽니다.
3. **[연결하기]** 를 누릅니다. 설정 파일에서 무엇이 바뀌는지 먼저 보여 줍니다. **[적용]** 을 누르기 전에는 아무것도 바뀌지 않습니다.
4. 터미널을 새로 열고 Claude Code 에 요청을 보냅니다. 첫 요청부터 「오늘」에 나타납니다.

전에 Spyglass 를 쓰던 분과 Homebrew 를 쓰지 않는 분은 [릴리스 노트](https://github.com/gmoon92/claude-spyglass/releases/latest)를 먼저 봐 주세요.

## 둘러보기

### 오늘

지난 24시간이 그림 한 장에 담깁니다. 많이 쓴 시간일수록 산이 높고, 대화마다 색이 다릅니다. 꽃이 핀 나무는 파일을 만들거나 고친 요청입니다. 산을 누르면 그때 한 요청이 나옵니다.

**[하루 재생]** 을 누르면 하루가 처음부터 다시 흘러갑니다. 「지금」을 왼쪽으로 끌면 이전 시각으로 돌아갑니다. 주간 한도는 이전 기간의 같은 시점과 비교해 봅니다.

### 대화

<img src="docs/images/ko/talk.webp" alt="「대화」 화면. 왼쪽에 대화 목록이 있고, 오른쪽에 고른 대화의 요청마다 사용량이 그려져 있다">

지난 대화를 요청, 답, 파일 이름으로 찾습니다. 대화 하나를 열면 어느 요청에서 사용량이 커졌고 어디서 오류가 났는지 보입니다. 다시 쓰고 싶은 요청은 복사합니다.

대화에서 만들거나 고친 파일도 모여 있습니다. 스페이스 키로 미리 보고, 메일이나 Finder 로 끌어다 놓으면 됩니다.

### 문서

<img src="docs/images/ko/docs.webp" alt="「문서」 화면. 반복되는 문제가 한 줄에 하나씩 있고, 나온 날이 30일 위에 표시되어 있다">

반복되는 문제를 지난 30일 위에 한 줄씩 보여 줍니다. **[규칙 문구 복사]** 를 눌러 `CLAUDE.md` 같은 문서에 붙여 넣으세요. 그 뒤로 같은 문제가 또 나왔는지 알려 줍니다.

### 메뉴 막대

<img src="docs/images/ko/menubar.webp" alt="메뉴 막대를 눌러 연 작은 창. 오늘 사용량, 한도, 작업 중인 대화가 보인다" width="384">

메뉴 막대의 아이콘을 누르면 오늘 사용량과 한도, 내 답을 기다리는 대화가 나옵니다. 큰 창을 열지 않아도 됩니다. Claude 가 답을 기다리면 알림도 옵니다.

### 개발자 패널

<img src="docs/images/ko/code.webp" alt="「코드 변경 이력」 패널. 코드 한 줄을 추가한 요청과 바뀌기 전과 후의 코드가 보인다">

처음에는 꺼져 있습니다. 설정에서 「개발자 패널」을 켜세요. 「코드 변경 이력」에 코드 한 줄 전체를 붙여 넣으면 그 줄을 추가한 요청과 Claude 의 답이 나옵니다.

「줄일 수 있는 사용량」은 원인과 줄이는 법을 함께 보여 줍니다. 「훅·도구별 시간과 토큰」도 있습니다.

### 테마

<img src="docs/images/ko/themes.webp" alt="같은 하루를 그린 세 가지 테마. 왼쪽부터 풍경, 돌, 시계">

같은 기록을 **풍경**, **돌**, **시계** 가운데 마음에 드는 그림으로 봅니다. 어느 것을 골라도 숫자는 같습니다.

## 기록은 이 Mac 밖으로 나가지 않습니다

- 기록은 이 Mac 의 `~/.spyglass/` 폴더에만 저장합니다.
- 인터넷에는 새 버전을 확인하고 내려받을 때, 필요한 도구를 내려받을 때만 접속합니다. 기록은 보내지 않습니다.
- 사용량 수집을 켜면 Claude Code 가 주고받는 내용이 이 Mac 의 Spyglass 를 거쳐 원래 가던 곳으로 갑니다.
- Spyglass 가 Claude 를 따로 부르는 일은 없습니다. 그래서 사용량이 늘지 않습니다.

## 알아 두세요

- Mac 에서만 됩니다. Windows 와 Linux 용 앱은 없습니다.
- 브라우저로도 같은 화면을 볼 수 있습니다. Mac 을 켠 뒤 앱을 한 번 열고, 브라우저에서 `http://127.0.0.1:45277` 로 들어가세요. 메뉴 막대, 알림, 단축키로 여는 작은 창은 앱에만 있습니다. 파일 미리 보기와 끌어다 놓기, 밝기 설정도 앱에서만 됩니다.
- 한국어, 영어, 일본어, 중국어로 나옵니다. 처음에는 Mac 에서 쓰는 언어를 따르고, 「테마와 설정」에서 바꿀 수 있습니다.
- Claude Code 의 기록만 봅니다. claude.ai 나 Claude 앱에서 나눈 대화는 나오지 않습니다.
- 기록은 기본으로 30일 동안 보관합니다.
- 연결한 뒤의 대화부터 기록합니다. 그 전에 한 대화는 나오지 않습니다.
- 한도와 정확한 사용량은 사용량 수집을 켜야 나옵니다.
- 새 버전이 나오면 알려 줍니다. 저절로 설치하지는 않습니다.

## 지우기

1. 설정(⌘,)의 「연결」에서 「자세히」를 펼쳐 연결을 되돌립니다.
2. 터미널에 붙여 넣습니다.
   ```bash
   brew uninstall --cask spyglass-app
   ```
3. 쌓인 기록까지 지우려면 아래 줄도 실행합니다. 지운 기록은 되살릴 수 없습니다.
   ```bash
   rm -rf ~/.spyglass
   ```

## 더 알아보기

- [기획](docs/product/5.8/README.md): 누구를 위해 무엇을 만드나
- [디자인](docs/design/README.md): 색, 배치, 움직임, 테마
- [개발](docs/development/5.8/README.md): 기능마다 어떻게 만들었나
- [서버 구조와 수집 방식](docs/architecture/index.md)

<details>
<summary><b>소스 코드로 직접 실행하기</b></summary>

Bun 1.4 이상이 필요합니다.

```bash
git clone https://github.com/gmoon92/claude-spyglass.git
cd claude-spyglass
bun install
bun run dev            # 서버(이 터미널은 열어 둡니다)
bun run desktop:dev    # Mac 앱(다른 터미널에서)
```

</details>

<details>
<summary><b>기록을 모으는 방법</b></summary>

두 가지가 있고, 설정의 「연결」에서 켜고 끕니다.

- **이벤트 수집(훅)**: Claude Code 가 일하면서 보내는 신호를 받습니다. 대화, 도구, 오류가 여기서 나옵니다.
- **사용량 수집(프록시, 선택)**: `ANTHROPIC_BASE_URL` 을 이 Mac 의 서버로 돌립니다. 정확한 사용량과 구독 한도가 여기서 나옵니다.

어느 쪽이든 `~/.claude/settings.json` 이나 셸 설정 파일에서 바뀌는 곳을 먼저 보여 주고, 원래 파일을 백업합니다. 연결한 뒤에는 터미널을 새로 열어 Claude Code 를 다시 시작하세요.

</details>

<details>
<summary><b>설정 파일</b></summary>

`~/.spyglass/config/application.yml` 을 고친 뒤 서버를 다시 시작합니다. 바꿀 만한 값이 주석으로 들어 있습니다. `SPYGLASS_SERVER_PORT` 같은 환경 변수가 있으면 그 값을 먼저 씁니다.

```yaml
spyglass:
  server:
    port: 45277          # 서버와 사용량 수집이 쓰는 포트
  storage:
    retention-days: 30   # 기록을 보관하는 날 수
```

</details>
