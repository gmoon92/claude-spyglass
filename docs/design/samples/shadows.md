# 그림자

이 글이 답하는 물음: 무엇에 그림자를 달고 무엇에 선을 두르나?

<!-- design-samples 가 만든다. 손으로 고치지 않는다 -->

떠 있는 것만 `--shadow` 를 쓴다. 나머지 `box-shadow` 는 그림자가 아니라 자리를 밀지 않는 테두리다.

![테마마다의 그림자와 안쪽 테두리](shadows.svg)

## `--shadow` 의 값

| 테마 | 밝음 | 어두움 |
|---|---|---|
| 풍경 | `0 18px 44px rgba(30, 70, 95, .18)` | `0 18px 50px rgba(0, 0, 0, .42)` |
| 돌 | `0 18px 44px rgba(40, 25, 80, .18)` | `0 18px 50px rgba(0, 0, 0, .5)` |
| 시계 | `0 18px 44px rgba(40, 70, 110, .18)` | `0 18px 50px rgba(0, 0, 0, .45)` |
| 나무 | `0 18px 44px rgba(60, 80, 40, .18)` | `0 18px 50px rgba(0, 0, 0, .45)` |

## 떠 있는 것

| 값 | 속성 | 수 | 파일 |
|---|---|---|---|
| `var(--shadow), 0 0 0 1px var(--line)` | box-shadow | <!--n-->6<!--/n--> | <!--n-->docs/trim/trim.css, notice/notice.css, panels/panels.css, picture/picture.css, today/today.css<!--/n--> |

## 안쪽 테두리

| 값 | 속성 | 수 | 파일 |
|---|---|---|---|
| `inset 0 0 0 1.5px var(--hand, var(--ink))` | box-shadow | <!--n-->1<!--/n--> | <!--n-->picture/picture.css<!--/n--> |
| `inset 0 0 0 1px var(--dim)` | box-shadow | <!--n-->1<!--/n--> | <!--n-->code-history/code.css<!--/n--> |
| `inset 0 0 0 1px var(--line)` | box-shadow | <!--n-->31<!--/n--> | <!--n-->app/window/frame.css, code-history/code.css, docs/docs-flow.css, docs/trim/trim.css, kit/kit.css, menubar/menubar.css, notice/notice.css, panels/made-files/made-files.css, panels/panels.css, panels/this-computer/this-computer.css, picture/picture.css, settings/look-sheet.css, talks/talks.css, themes/theme-picker.css, today/today.css<!--/n--> |
| `inset 0 0 0 2px var(--brand-mark)` | box-shadow | <!--n-->1<!--/n--> | <!--n-->docs/docs.css<!--/n--> |
| `inset 0 0 0 2px var(--brand)` | box-shadow | <!--n-->1<!--/n--> | <!--n-->kit/kit.css<!--/n--> |
| `inset 0 0 0 2px var(--dim)` | box-shadow | <!--n-->1<!--/n--> | <!--n-->panels/hook-tools/hook-tools.css<!--/n--> |
| `inset 0 0 0 2px var(--weave-2)` | box-shadow | <!--n-->2<!--/n--> | <!--n-->talks/talks.css<!--/n--> |

## 안쪽 한 변

| 값 | 속성 | 수 | 파일 |
|---|---|---|---|
| `inset 2px 0 var(--brand-mark)` | box-shadow | <!--n-->1<!--/n--> | <!--n-->docs/docs.css<!--/n--> |

## 바깥 테두리

| 값 | 속성 | 수 | 파일 |
|---|---|---|---|
| `0 0 0 1px var(--line)` | box-shadow | <!--n-->3<!--/n--> | <!--n-->app/window/frame.css, settings/look-sheet.css<!--/n--> |
| `0 0 0 2px var(--bg)` | box-shadow | <!--n-->1<!--/n--> | <!--n-->app/window/frame.css<!--/n--> |

## 글과 기호 뒤의 번짐

| 값 | 속성 | 수 | 파일 |
|---|---|---|---|
| `0 0 8px var(--air-2), 0 0 3px var(--air-2)` | text-shadow | <!--n-->1<!--/n--> | <!--n-->docs/trim/trim.css<!--/n--> |
| `0 1px 12px var(--bg)` | text-shadow | <!--n-->4<!--/n--> | <!--n-->menubar/menubar.css, today/today.css<!--/n--> |
| `0 1px 18px var(--bg)` | text-shadow | <!--n-->1<!--/n--> | <!--n-->today/today.css<!--/n--> |
| `drop-shadow(0 1px 9px var(--bg))` | filter | <!--n-->1<!--/n--> | <!--n-->today/today.css<!--/n--> |

## 그 밖

| 값 | 속성 | 수 | 파일 |
|---|---|---|---|
| `0 0 18px 12px var(--under, transparent)` | box-shadow | <!--n-->1<!--/n--> | <!--n-->today/today.css<!--/n--> |
| `calc(var(--space-2) * -1) 0 var(--hover), var(--space-2) 0 var(--hover)` | box-shadow | <!--n-->1<!--/n--> | <!--n-->panels/hook-tools/hook-tools.css<!--/n--> |
| `calc(var(--space-3) * -1) 0 var(--hover), var(--space-3) 0 var(--hover)` | box-shadow | <!--n-->1<!--/n--> | <!--n-->docs/docs.css<!--/n--> |

지금의 앱이 쓰는 css 만 센다(`app`, `components`, `features`, `menubar`, `themes`). 수와 파일은 다시 만들 때 새로 센다.
