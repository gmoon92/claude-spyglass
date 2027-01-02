# 부품

이 글이 답하는 물음: 단추, 입력칸, 작은 표를 새로 놓을 때 어느 것을 골라 어떻게 쓰나?

![오늘 화면의 메뉴, 머리, 패널. 돌 테마의 밝은 바탕. 값은 모두 지어낸 것](images/today-stone-light.jpg)

## 정한 것

단추, 입력칸, 작은 표, 상태, 패널, 모서리, 간격의 모습은 [부품 견본](samples/parts.md)에서 본다. 누를 것마다의 크기와 상태는 [표](samples/states.md)에, 흔히 어긋나는 모양은 [본보기](samples/dont.md)에 있다. 모두 값 파일과 css 에서 뽑아 만든다.

### 부품과 쓰는 때

| 부품 | 쓰는 때 |
|---|---|
| 으뜸 단추 | 지금 할 일 하나. 한 화면에 하나다 |
| 보통 단추 | 나머지 일 |
| 위험 단추 | 되돌리기 어려운 일. 주홍 글과 테두리 |
| 글 단추 | 덜 중요한 일 |
| 이어진 고르기 | 서로 하나만 고르는 것(하루, 한 주, 30일) |
| 입력칸 | 글을 치는 곳. 치는 중에는 테두리가 테마색 |
| 작은 표 | 짧은 곁 정보 |
| 상태 표시 | 입력 필요, 반복된 오류, 작업 중, 대기 중 |
| 값 표 | 그림의 조각에 올렸을 때 이름과 값 |
| 카드 | 가운데의 한 덩이 |
| 패널 | 오른쪽에 쌓는 것. 이름, 무엇을 알려 주는지 한 줄, 점 셋 메뉴(위로, 아래로), 닫기 |
| 큰 판 | 패널에서 크게 여는 것. 본문 자리를 차지한다 |

### 모양의 약속

- 단추의 높이는 `--ctl-h` 하나다. 좌우 안쪽은 `--space-4`, 글 단추는 `--space-3`, 기호와 글 사이는 `--space-2` 다.
- 단추의 글은 `--text-body` 에 `--w-mid` 다. 보통 단추는 `--lift` 바탕에 `--line` 한 줄을 안쪽으로 두른다.
- 모서리는 한 겹 안으로 들어갈 때마다 줄어든다: `--radius-panel` → `--radius-card` → `--radius-ctl` → `--radius-tag`.
- 간격은 `--space-1` 부터 `--space-7` 까지만 쓴다.
- 층은 셋이다: 바탕(`--bg`), 면(`--face`), 떠 있는 것(`--lift`). 떠 있는 것만 `--shadow` 를 쓴다.
- 눌림은 0.97배로 줄어들고 `--press` 를 덮는다(`--quick`, `--ease`).  올림은 `--hover` 를 덧칠한다. 못 누르는 것은 흐리게 하고 덧칠하지 않는다.
- 키보드가 가 있는 곳은 테마색(`--brand`) 2px 테두리를 2px 띄워 두른다.
- 상태 표시는 색과 기호의 모양이 함께 다르다.

### 닫기

패널의 닫기는 곱하기 기호다. 올리면 「이 패널 닫기」가 뜬다.

### 따로 적은 것

| 부품 | 글 |
|---|---|
| Mac 사용 현황 | [parts/mac-usage.md](parts/mac-usage.md) |
| 이전 시각 보기의 손잡이와 단추 | [parts/time-travel.md](parts/time-travel.md) |
| 생성·수정한 파일 | [parts/made-files.md](parts/made-files.md) |
| 큰 판 | [parts/big-board.md](parts/big-board.md) |
| 설정 화면 | [parts/settings.md](parts/settings.md) |
| 안내 카드 | [parts/notice-card.md](parts/notice-card.md) |

### 단추 하나를 더하는 법

1. 위 「부품과 쓰는 때」에서 종류를 고른다. 화면에 으뜸 단추가 이미 있으면 보통 단추나 글 단추다.
2. `<button type="button" className="kit-btn plain">` 처럼 쓴다. 뒤의 이름은 `main`, `plain`, `text` 다.
3. `kit-` 부품은 `kit` 클래스와 테마 속성을 단 요소 안에서만 산다(`features/docs/DocsScreen.tsx` 가 본보기). 설정 화면은 [설정 화면](parts/settings.md)을 본다.
4. 위험 단추는 `kit.css` 에 아직 없다. 처음 쓰는 사람이 더한다: 바탕을 비우고 글과 안쪽 테두리를 `--call` 로 한다.
5. 높이, 모서리, 간격을 새로 적지 않는다. 기호를 넣으면 글 앞에 `<Icon name="copy" />` 를 둔다([기호](icons.md)).
6. 글은 네 말의 언어 파일에 함께 넣고 [기획의 말](../product/5.8/words.md)을 따른다.

## 까닭

- 으뜸 단추가 둘이면 어느 것을 눌러야 할지 고르게 된다.
- 겹과 모서리를 맞추면 안쪽 것이 바깥 것에 담긴 것으로 보인다.

## 고칠 때 볼 곳

| 무엇 | 파일(`packages/web/src/` 아래) |
|---|---|
| 단추, 카드, 입력칸의 모양 | `components/kit/kit.css` |
| 장면 안의 기호 | `components/kit/Icon.tsx` |
| 간격, 모서리, 높이의 값 | `themes/base.css` |
| 메뉴, 머리의 단추와 고르기 | `app/window/frame.css` |
| 패널 | `components/panels/` (`panels.css`) |
| 값 표 | `components/picture/picture.css` |

## 하지 않는 것

- 부품마다 새 높이, 새 모서리, 새 간격을 만들지 않는다.
- 테마가 부품의 모양을 덮어쓰지 않는다. 색만 바뀐다.
- 점수, 등급, 「잘된 요청」, 「낭비」 같은 말을 표에 적지 않는다.
