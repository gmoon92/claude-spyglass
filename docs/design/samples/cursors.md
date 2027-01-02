# 커서

이 글이 답하는 물음: 어느 것 위에서 커서가 어떤 모양인가?

<!-- design-samples 가 만든다. 손으로 고치지 않는다 -->

커서의 값 이름은 없다. css 곳곳에 흩어져 있다. 커서의 크기와 생김새는 macOS 가 그리고, 앱은 종류만 고른다.

## 지금 쓰는 커서

| 값 | 모양 | 수 | 쓰는 곳 |
|---|---|---|---|
| `default` | 보통 화살표 | <!--n-->8<!--/n--> | <!--n-->`.again-hit summary` `.kit button` `.menubar` `.menubar button` `.picture` `.today button` `.trim-list summary` `.win-head button` `.win-note-alone button` `.win-side button`<!--/n--> |
| `ew-resize` | 좌우 화살표 | <!--n-->1<!--/n--> | <!--n-->`.picture .picture-grip`<!--/n--> |
| `grab` | 편 손(끌 수 있음) | <!--n-->2<!--/n--> | <!--n-->`.picture-grip[data-ring]` `html[data-desktop-app] .win-grip`<!--/n--> |
| `grabbing` | 쥔 손(끄는 중) | <!--n-->1<!--/n--> | <!--n-->`.picture-grip[data-ring].held`<!--/n--> |

지금의 앱이 쓰는 css 만 센다(`app`, `components`, `features`, `menubar`, `themes`). 수와 파일은 다시 만들 때 새로 센다.
