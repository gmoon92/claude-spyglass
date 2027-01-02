# 줄 높이, 글자 사이, 이름 없는 글자 값

이 글이 답하는 물음: 글의 크기와 굵기 말고 또 무엇이 정해져 있나?

<!-- design-samples 가 만든다. 손으로 고치지 않는다 -->

크기와 굵기의 이름은 [글자 견본](type.md)에 있다. 아래 값들은 이름이 없고 css 곳곳에 흩어져 있다.

## 줄 높이

| 값 | 속성 | 수 | 파일 |
|---|---|---|---|
| `1.1` | line-height | <!--n-->2<!--/n--> | <!--n-->kit/kit.css, today/today.css<!--/n--> |
| `1.2` | line-height | <!--n-->2<!--/n--> | <!--n-->settings/look-sheet.css, today/today.css<!--/n--> |
| `1.3` | line-height | <!--n-->5<!--/n--> | <!--n-->kit/kit.css, menubar/menubar.css, panels/this-computer/this-computer.css, today/detail/detail.css, today/today.css<!--/n--> |
| `1.4` | line-height | <!--n-->4<!--/n--> | <!--n-->app/window/frame.css, menubar/menubar.css, panels/panels.css, talks/talks.css<!--/n--> |
| `1.5` | line-height | <!--n-->3<!--/n--> | <!--n-->panels/panels.css, settings/look-sheet.css, today/today.css<!--/n--> |
| `1.6` | line-height | <!--n-->1<!--/n--> | <!--n-->talks/talks.css<!--/n--> |
| `1.15` | line-height | <!--n-->1<!--/n--> | <!--n-->today/today.css<!--/n--> |
| `1.25` | line-height | <!--n-->1<!--/n--> | <!--n-->today/today.css<!--/n--> |
| `1.35` | line-height | <!--n-->6<!--/n--> | <!--n-->docs/docs.css, kit/kit.css, menubar/menubar.css, panels/panels.css<!--/n--> |
| `24px` | line-height | <!--n-->2<!--/n--> | <!--n-->docs/docs-flow.css<!--/n--> |
| `26px` | line-height | <!--n-->1<!--/n--> | <!--n-->code-history/code.css<!--/n--> |
| `inherit` | line-height | <!--n-->1<!--/n--> | <!--n-->code-history/code.css<!--/n--> |

## 글자 사이

| 값 | 속성 | 수 | 파일 |
|---|---|---|---|
| `-.01em` | letter-spacing | <!--n-->7<!--/n--> | <!--n-->app/window/frame.css, kit/kit.css, menubar/menubar.css, panels/panels.css, today/today.css<!--/n--> |
| `-.02em` | letter-spacing | <!--n-->4<!--/n--> | <!--n-->app/window/frame.css, kit/kit.css, menubar/menubar.css, panels/panels.css<!--/n--> |
| `-.03em` | letter-spacing | <!--n-->8<!--/n--> | <!--n-->kit/kit.css, menubar/menubar.css, panels/hook-tools/hook-tools.css, panels/savings/savings.css, panels/this-computer/this-computer.css, today/detail/detail.css, today/today.css<!--/n--> |
| `-.04em` | letter-spacing | <!--n-->2<!--/n--> | <!--n-->today/today.css<!--/n--> |
| `-.025em` | letter-spacing | <!--n-->1<!--/n--> | <!--n-->talks/talks.css<!--/n--> |
| `-.045em` | letter-spacing | <!--n-->3<!--/n--> | <!--n-->app/window/frame.css, kit/kit.css, today/today.css<!--/n--> |

## 이름을 쓰지 않은 크기와 굵기

| 값 | 속성 | 수 | 파일 |
|---|---|---|---|

지금의 앱이 쓰는 css 만 센다(`app`, `components`, `features`, `menubar`, `themes`). 수와 파일은 다시 만들 때 새로 센다.
