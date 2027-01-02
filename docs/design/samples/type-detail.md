# 줄 높이, 글자 사이, 이름 없는 글자 값

이 글이 답하는 물음: 글의 크기와 굵기 말고 또 무엇이 정해져 있나?

<!-- design-samples 가 만든다. 손으로 고치지 않는다 -->

크기와 굵기의 이름은 [글자 견본](type.md)에 있다. 줄 높이와 글자 사이는 값 이름이 없다.

## 글자 크기마다 — 새 글은 이 값

| 글 | css 의 이름 | 크기 | 줄 높이 | 글자 사이 |
|---|---|---|---|---|
| 본문, 메뉴 | `.kit` | `var(--text-body)` | `1.5` | `-.01em` |
| 화면의 제목 | `.kit h1` | `var(--text-title)` | `1.3` | `-.03em` |
| 큰 값 하나 | `.kit h1.kit-big` | `var(--text-big)` | `1.1` | `-.045em` |
| 작은 제목 | `.kit h2` | `var(--text-head)` | `1.35` | `-.02em` |

## 곁의 설명과 눈금

`--text-small` 과 `--text-tick` 은 줄 높이와 글자 사이를 따로 정하지 않고 본문의 것을 따른다. 아래 표는 화면마다 달리 적은 값이다.

## 줄 높이

| 값 | 속성 | 수 | 파일 |
|---|---|---|---|
| `1.1` | line-height | <!--n-->2<!--/n--> | <!--n-->kit/kit.css, today/today.css<!--/n--> |
| `1.2` | line-height | <!--n-->2<!--/n--> | <!--n-->settings/look-sheet.css, today/today.css<!--/n--> |
| `1.3` | line-height | <!--n-->7<!--/n--> | <!--n-->docs/trim/trim.css, kit/kit.css, menubar/menubar.css, panels/this-computer/this-computer.css, today/detail/detail.css, today/today.css<!--/n--> |
| `1.4` | line-height | <!--n-->4<!--/n--> | <!--n-->app/window/frame.css, menubar/menubar.css, panels/panels.css, talks/talks.css<!--/n--> |
| `1.5` | line-height | <!--n-->3<!--/n--> | <!--n-->panels/panels.css, settings/look-sheet.css, today/today.css<!--/n--> |
| `1.6` | line-height | <!--n-->1<!--/n--> | <!--n-->talks/talks.css<!--/n--> |
| `1.15` | line-height | <!--n-->1<!--/n--> | <!--n-->today/today.css<!--/n--> |
| `1.25` | line-height | <!--n-->1<!--/n--> | <!--n-->today/today.css<!--/n--> |
| `1.35` | line-height | <!--n-->7<!--/n--> | <!--n-->docs/docs.css, kit/kit.css, menubar/menubar.css, notice/notice.css, panels/panels.css<!--/n--> |
| `1.45` | line-height | <!--n-->1<!--/n--> | <!--n-->notice/notice.css<!--/n--> |
| `20px` | line-height | <!--n-->1<!--/n--> | <!--n-->docs/trim/trim.css<!--/n--> |
| `24px` | line-height | <!--n-->2<!--/n--> | <!--n-->docs/docs-flow.css<!--/n--> |
| `26px` | line-height | <!--n-->2<!--/n--> | <!--n-->code-history/code.css, docs/trim/trim.css<!--/n--> |
| `inherit` | line-height | <!--n-->1<!--/n--> | <!--n-->code-history/code.css<!--/n--> |

## 글자 사이

| 값 | 속성 | 수 | 파일 |
|---|---|---|---|
| `-.01em` | letter-spacing | <!--n-->8<!--/n--> | <!--n-->app/window/frame.css, kit/kit.css, menubar/menubar.css, notice/notice.css, panels/panels.css, today/today.css<!--/n--> |
| `-.02em` | letter-spacing | <!--n-->4<!--/n--> | <!--n-->app/window/frame.css, kit/kit.css, menubar/menubar.css, panels/panels.css<!--/n--> |
| `-.03em` | letter-spacing | <!--n-->10<!--/n--> | <!--n-->docs/trim/trim.css, kit/kit.css, menubar/menubar.css, panels/hook-tools/hook-tools.css, panels/savings/savings.css, panels/this-computer/this-computer.css, today/detail/detail.css, today/today.css<!--/n--> |
| `-.04em` | letter-spacing | <!--n-->2<!--/n--> | <!--n-->today/today.css<!--/n--> |
| `-.025em` | letter-spacing | <!--n-->1<!--/n--> | <!--n-->talks/talks.css<!--/n--> |
| `-.045em` | letter-spacing | <!--n-->3<!--/n--> | <!--n-->app/window/frame.css, kit/kit.css, today/today.css<!--/n--> |

## 이름을 쓰지 않은 크기와 굵기

| 값 | 속성 | 수 | 파일 |
|---|---|---|---|

지금의 앱이 쓰는 css 만 센다(`app`, `components`, `features`, `menubar`, `themes`). 수와 파일은 다시 만들 때 새로 센다.
