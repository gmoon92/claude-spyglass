# 움직임의 길이

이 글이 답하는 물음: 움직임은 몇 초이고 어느 곡선인가?

<!-- design-samples 가 만든다. 손으로 고치지 않는다 -->

무엇이 언제 움직이는지는 [움직임](../motion.md)과 [창](../window.md)에 있다.

## 이름이 있는 값

| 이름 | 값 | 쓰는 때 | 코드와 css | css 에서 쓰는 수 | css 파일 |
|---|---|---|---|---|---|
| `--quick` | `.16s` | 누름, 올림, 작은 고르기 | 쓴다 | <!--n-->15<!--/n--> | <!--n-->app/window/frame.css, docs/docs-flow.css, docs/docs.css, docs/trim/trim.css, kit/kit.css, notice/notice.css, panels/made-files/made-files.css, panels/panels.css, picture/picture.css, today/detail/detail.css, today/today.css<!--/n--> |
| `--move` | `.32s` | 열림, 옮김 | 쓴다 | <!--n-->6<!--/n--> | <!--n-->app/window/frame.css, panels/panels.css, talks/talks.css, today/detail/detail.css, today/today.css<!--/n--> |
| `--shut` | `.22s` | 닫힘 | 쓴다 | <!--n-->0<!--/n--> | <!--n--><!--/n--> |
| `--grow` | `.6s` | 그림이 솟음 | 쓴다 | <!--n-->2<!--/n--> | <!--n-->today/today.css<!--/n--> |
| `--ease` | `cubic-bezier(.2, .8, .2, 1)` | 곡선 | 쓴다 | <!--n-->10<!--/n--> | <!--n-->app/window/frame.css, kit/kit.css, notice/notice.css, panels/panels.css, talks/talks.css, today/detail/detail.css, today/today.css<!--/n--> |
| `--settle` | `.14s` | 창을 끌다 멈췄다고 보는 시간 | 쓰는 곳 없음 | <!--n-->0<!--/n--> | <!--n--><!--/n--> |
| `--stretch` | `1.15` | 창을 끌 때 그림을 늘여 쓰는 한도 | 쓰는 곳 없음 | <!--n-->0<!--/n--> | <!--n--><!--/n--> |

## 이름 없이 초를 적은 곳(흩어져 있다)

| 값 | 속성 | 수 | 파일 |
|---|---|---|---|
| `.32s` | animation-duration | <!--n-->1<!--/n--> | <!--n-->themes/base.css<!--/n--> |
| `1ms` | animation-duration | <!--n-->1<!--/n--> | <!--n-->today/today.css<!--/n--> |
| `talks-working 1.6s var(--ease) infinite alternate` | animation | <!--n-->1<!--/n--> | <!--n-->talks/talks.css<!--/n--> |
| `today-in var(--grow) var(--ease) 1s backwards` | animation | <!--n-->1<!--/n--> | <!--n-->today/today.css<!--/n--> |

지금의 앱이 쓰는 css 만 센다(`app`, `components`, `features`, `menubar`, `themes`). 수와 파일은 다시 만들 때 새로 센다.
