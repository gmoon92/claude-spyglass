# 디자인

이 글이 답하는 물음: 화면의 무엇을 고치려면 어느 글을 읽고 어느 파일을 여나?

## 한눈에

![테마 넷의 메인 색, 밝은 바탕과 어두운 바탕, 대화의 다섯 색, 글꼴, 대표 기호](samples/overview.svg)

찾는 길은 넷이다. 아는 것에서 시작하면 두 번 안에 닿는다.

| 아는 것 | 길 |
|---|---|
| 하고 싶은 일 | [물음으로 찾기](#물음으로-찾기) |
| 부품의 이름 | [부품 이름으로 찾기](#부품-이름으로-찾기) |
| css 의 값 이름 | [값 이름으로 찾기](#값-이름으로-찾기) |
| 화면의 이름 | [화면 이름으로 찾기](#화면-이름으로-찾기) |

파일 경로는 저장소 루트에서 센다. `web/` 은 `packages/web/src/` 를 줄인 것이다.

## 물음으로 찾기

| 무엇을 고치나 | 어느 글 | 눈으로 보기 | 어느 파일 |
|---|---|---|---|
| 색은 무엇을 뜻하나, 밝고 어두운 바탕 | [color.md](color.md) | [견본](samples/README.md)의 테마마다의 색 | `web/themes/<이름>/tokens.css` |
| 글자 크기와 굵기, 줄바꿈 | [typography.md](typography.md) | [글자](samples/type.md), [줄 높이와 글자 사이](samples/type-detail.md) | `web/themes/base.css` |
| 간격은 얼마, 모서리는 얼마나 둥글게 | [components.md](components.md) | [간격과 모서리](samples/spacing.md) | `web/themes/base.css` |
| 틀 사이와 창 가장자리, Mac 창 단추의 자리 | [layout.md](layout.md) | [틀의 간격](samples/frame.md) | `web/app/window/frame.css` |
| 새 화면의 바탕과 면 | [layout.md](layout.md) | [바탕과 면](samples/surfaces.md) | `web/themes/base.css` |
| 목록의 줄, 가로 막대, 고른 것의 색 | [color.md](color.md), [components.md](components.md) | [줄과 막대](samples/rows.md) | 화면마다의 css |
| 선은 몇 px | 없음 | [선 굵기](samples/lines.md) | css 곳곳 |
| 그림자를 어디에 | [color.md](color.md) | [그림자](samples/shadows.md) | `web/themes/<이름>/tokens.css` |
| 커서 모양 | 없음 | [커서](samples/cursors.md) | css 곳곳 |
| 누를 것의 크기, 올림·누름·고름·못 누름 | [components.md](components.md) | [크기와 상태](samples/states.md) | `web/components/kit/kit.css` |
| 화살표, 기호 | [icons.md](icons.md) | [기호](samples/icons.md), [화살표와 글자 기호](samples/symbols.md) | `web/components/kit/Icon.tsx` |
| 움직임, 몇 초 | [motion.md](motion.md), [누르면 이어지는 모습](parts/press-motion.md) | [움직임의 길이](samples/durations.md) | `web/themes/base.css`, `web/lib/` |
| 창을 줄이고 키울 때 | [window.md](window.md), [layout.md](layout.md) | [창 너비](samples/widths.md) | `web/app/window/` |
| 무엇이 어디에 있나, 처음 읽는 동안 | [layout.md](layout.md) | 아래 화면 표 | `web/app/window/` |
| 그래프가 그리는 값, 눈금 | [charts.md](charts.md) | [선 굵기](samples/lines.md)의 「그림 안의 선」 | `web/components/picture/` |
| 새 테마, 테마의 그림 | [themes/README.md](themes/README.md) | [한 장 견본](samples/overview.svg) | `web/themes/<이름>/` |
| 키보드, 대비, 동작 줄이기 | [accessibility.md](accessibility.md) | 색 견본의 대비 | `web/components/picture/Picture.tsx` |
| 흔히 어긋나는 모양 | 각 글의 「하지 않는 것」 | [본보기](samples/dont.md) | 없음 |
| 앱 아이콘, 메뉴 막대의 그림 | [brand.md](brand.md) | 글 안의 그림 | `packages/desktop/build/`, `packages/desktop/src/assets/tray/` |
| 화면의 말 | [기획의 말](../product/5.8/words.md) | 없음 | `packages/web/locales/{ko,en,ja,zh}/ui.json` |
| 이 앱이 보이려는 것 | [concept.md](concept.md) | 없음 | 없음 |

## 부품 이름으로 찾기

| 부품 | 어느 글 | 어느 파일 |
|---|---|---|
| 단추(으뜸, 보통, 위험, 글) | [components.md](components.md) | `web/components/kit/kit.css` |
| 이어진 고르기(하루, 한 주, 30일) | [components.md](components.md) | `web/app/window/frame.css` |
| 입력칸 | [components.md](components.md), [상태 표](samples/states.md) | `web/components/kit/kit.css` |
| 카드, 꼬리표, 상태 표시 | [components.md](components.md), [부품 견본](samples/parts.md) | `web/components/kit/kit.css` |
| 목록의 줄, 빈 목록, 가로 막대 | [components.md](components.md), [줄과 막대](samples/rows.md) | 화면마다의 css |
| 값 표(올리면 뜨는 것) | [components.md](components.md) | `web/components/picture/picture.css` |
| 안내 카드 | [parts/notice-card.md](parts/notice-card.md) | 아직 정해지지 않음 |
| 패널, 닫기 | [components.md](components.md), [layout.md](layout.md) | `web/components/panels/` |
| 큰 판 | [parts/big-board.md](parts/big-board.md) | `web/components/panels/` |
| 왼쪽 메뉴, 창 머리 | [layout.md](layout.md) | `web/app/window/` |
| 손잡이(이전 시각) | [parts/time-travel.md](parts/time-travel.md) | `web/components/picture/` |
| 파일의 줄 | [parts/made-files.md](parts/made-files.md) | `web/components/panels/made-files/` |
| 설정의 항목 | [parts/settings.md](parts/settings.md) | `web/features/settings/` |
| 기호 | [icons.md](icons.md) | `web/components/kit/Icon.tsx`, `web/app/window/icons.tsx` |
| 그림(산, 돌, 시계) | [charts.md](charts.md), [themes/README.md](themes/README.md) | `web/themes/<이름>/pictures.js` |

## 값 이름으로 찾기

이름을 하나씩 찾으려면 [값 이름 모두](samples/names.md)를 열고 그 이름으로 찾는다.

| 이름 | 무엇 | 견본 |
|---|---|---|
| `--bg`, `--face`, `--lift`, `--line`, `--ink`, `--sub`, `--dim` | 바탕, 면, 글의 진하기 | 테마의 색([견본](samples/README.md)) |
| `--brand*`, `--call*`, `--live`, `--t1`~`--t5`, `--rest` | 뜻이 있는 색, 대화의 색 | [color.md](color.md) |
| `--space-1`~`--space-7` | 간격 | [간격과 모서리](samples/spacing.md) |
| `--radius-*` | 모서리 | [간격과 모서리](samples/spacing.md) |
| `--text-*`, `--w*`, `--font`, `--mono` | 글자 | [글자](samples/type.md) |
| `--quick`, `--move`, `--shut`, `--grow`, `--ease` | 움직임 | [움직임의 길이](samples/durations.md) |
| `--ctl-h` | 누를 것의 높이 | [크기와 상태](samples/states.md) |
| `--shadow` | 떠 있는 것의 그림자 | [그림자](samples/shadows.md) |
| `--slim-at`, `--win-min-*` | 창의 너비 | [창 너비](samples/widths.md) |
| `--bar-h`, `--nav-*`, `--panel-w` | 창의 틀 | [값 이름 모두](samples/names.md), [틀의 간격](samples/frame.md) |
| `--bar-min`, `--tick-line` | 그래프 | [값 이름 모두](samples/names.md) |

## 화면 이름으로 찾기

| 화면 | 배치와 부품 | 그림과 움직임 | 무엇을 보이나(기획) | 파일 |
|---|---|---|---|---|
| 오늘 | [layout.md](layout.md), [이전 시각](parts/time-travel.md), [Mac 사용 현황](parts/mac-usage.md) | [charts.md](charts.md), [motion.md](motion.md), [누르면 이어지는 모습](parts/press-motion.md) | [오늘](../product/5.8/today.md) | `web/features/today/` |
| 대화 | [layout.md](layout.md), [생성·수정한 파일](parts/made-files.md) | [charts.md](charts.md) | [대화](../product/5.8/talks.md) | `web/features/talks/` |
| 문서 | [layout.md](layout.md) | [charts.md](charts.md) | [문서](../product/5.8/documents.md) | `web/features/docs/` |
| 설정 | [설정 화면](parts/settings.md) | 없음 | [패널](../product/5.8/panels.md) | `web/features/settings/` |
| 코드 변경 이력, 줄일 수 있는 사용량, 훅·도구별 시간과 토큰 | [큰 판](parts/big-board.md) | [charts.md](charts.md) | [개발자 패널](../product/5.8/for-devs.md) | `web/features/code-history/`, `web/components/panels/` |
| 메뉴 막대의 작은 창 | [brand.md](brand.md) | [themes/README.md](themes/README.md) | [창 밖](../product/5.8/outside-window.md) | `web/menubar/` |
| 새 버전, 별 안내 | [안내 카드](parts/notice-card.md) | 없음 | 없음 | 아직 정해지지 않음 |
| 나무 보기(다음 판) | 아직 없음 | 아직 없음 | [나무와 가지치기](../product/next/tree.md) | 아직 정해지지 않음 |

## 정한 것

- 값은 값 파일에만 있다. 이 글들은 값의 이름, 까닭, 쓰는 법을 적는다.
- 뼈대(배치, 간격, 모서리, 단추, 글자, 움직임의 길이)는 한 벌이다.
- 테마는 넷이다: [풍경](themes/landscape.md), [돌](themes/stone.md), [시계](themes/clock.md), [나무](themes/tree.md). 색과 그림만 다르다.

디자인 글의 그림은 앱 창이 아니라 시안을 찍은 것이다. 값은 모두 지어냈다.

![오늘 화면, 풍경 테마의 어두운 바탕. 값은 모두 지어낸 것](images/today-landscape-dark.jpg)

## 까닭

- 값을 글에 베끼면 한쪽만 바뀌고, 어느 쪽이 맞는지 알 수 없게 된다.
- 뼈대와 테마를 가르면 테마를 더해도 누를 것, 누르는 순서, 글의 자리가 같다.
- 견본을 손으로 그리면 값과 어긋난다. 명령이 만들면 어긋난 것을 명령이 알려 준다.

## 이어지는 글

| 알고 싶은 것 | 색인 |
|---|---|
| 무엇을 왜 만드나 | [기획](../product/5.8/README.md) |
| 어떻게 만드나 | [개발](../development/5.8/README.md) |

이 폴더는 판이 바뀌어도 이어지는 기준이다. 기획과 개발의 글은 판마다 따로 둔다.

## 하지 않는 것

- 색 값과 크기를 글에 손으로 적지 않는다. 값이 보여야 하면 [견본](samples/README.md)을 가리킨다.
- 견본 파일을 손으로 고치지 않는다.
- 실제 기록에서 나온 수를 적지 않는다. 그림 속 값은 모두 지어낸 것이다.
