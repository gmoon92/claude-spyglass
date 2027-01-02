# 부품 견본

이 글이 답하는 물음: 단추, 칸, 패널은 상태마다 어떻게 보이고 크기의 값은 얼마인가?

<!-- design-samples 가 만든다. 손으로 고치지 않는다 -->

부품의 모양은 모든 테마가 같고 색만 다르다. 점선은 디자인에는 있고 제품에는 함께 쓰는 모양이 아직 없는 것이다.

## 풍경

![풍경 테마의 단추, 칸, 상태, 패널, 모서리, 간격](parts-landscape.svg)

## 돌

![돌 테마의 단추, 칸, 상태, 패널, 모서리, 간격](parts-stone.svg)

## 시계

![시계 테마의 단추, 칸, 상태, 패널, 모서리, 간격](parts-clock.svg)

## 나무

![나무 테마의 단추, 칸, 상태, 패널, 모서리, 간격](parts-tree.svg)

## 크기와 움직임의 값

| 이름 | 값 |
|---|---|
| `--space-1` | `4px` |
| `--space-2` | `8px` |
| `--space-3` | `12px` |
| `--space-4` | `16px` |
| `--space-5` | `24px` |
| `--space-6` | `32px` |
| `--space-7` | `48px` |
| `--radius-panel` | `18px` |
| `--radius-card` | `14px` |
| `--radius-ctl` | `10px` |
| `--radius-tag` | `6px` |
| `--radius-bar` | `4px` |
| `--w` | `500` |
| `--w-mid` | `650` |
| `--w-big` | `750` |
| `--bar-h` | `52px` |
| `--nav-w` | `200px` |
| `--nav-slim` | `84px` |
| `--panel-w` | `280px` |
| `--ctl-h` | `36px` |
| `--quick` | `.16s` |
| `--move` | `.32s` |
| `--grow` | `.6s` |
| `--ease` | `cubic-bezier(.2, .8, .2, 1)` |
| `--shut` 쓰는 곳 없음 | `.22s` |
| `--settle` 쓰는 곳 없음 | `.14s` |
| `--stretch` 쓰는 곳 없음 | `1.15` |
| `--slim-at` 쓰는 곳 없음 | `1100px` |
| `--win-min-w` 쓰는 곳 없음 | `720px` |
| `--win-min-h` 쓰는 곳 없음 | `600px` |
| `--bar-min` | `2px` |
| `--tick-line` | `1px` |
| `--glass` | `color-mix(in oklab, var(--bg) 62%, transparent)` |
| `--glass-blur` | `blur(28px) saturate(1.5)` |
| `--glass-on` | `color-mix(in oklab, var(--bg) 74%, transparent)` |
| `--chosen` | `color-mix(in oklab, var(--ink) 14%, transparent)` |
| `--wash` | `radial-gradient(90% 70% at 0 100%, color-mix(in oklab, var(--water) 34%, transparent), transparent), radial-gradient(70% 60% at 100% 0, color-mix(in oklab, var(--brand) 20%, transparent), transparent), radial-gradient(60% 60% at 30% 0, color-mix(in oklab, var(--t1) 16%, transparent), transparent), var(--bg)` |
