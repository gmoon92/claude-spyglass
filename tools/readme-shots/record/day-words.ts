/** day.ts 가 쓰는 이름과 글. 모두 지어냈다. 여기 적힌 것은 한국어이고, SEED_LANG(en, ja, zh)이면 words-<말>.ts 의 글로 갈아 끼운다. 날짜와 양은 네 말이 같다. 대화의 이름은 디자인의 보기 값(design/app/data.js)을 따른다. */

export interface Project { name: string; folder: string; files: string[]; commands: string[]; asks: string[]; answers: string[] }

/** 되풀이로 묶이지 않게 부탁 하나는 두 번까지만 쓴다(세 번이면 「내가 또 한 말」이 된다). */
export const PROJECTS: Record<string, Project> = {
  shop: {
    name: '쇼핑몰', folder: 'shop',
    files: ['src/cart.ts', 'src/search.tsx', 'src/coupon.ts', 'src/orders.ts', 'src/banner.tsx', 'src/photo.ts', 'src/review.tsx', 'styles/list.css', 'tests/cart.test.ts', 'docs/꾸러미-목록.md'],
    commands: ['npm test', 'npm run build', 'git status', 'git diff --stat', 'ls src', 'npm run lint', 'grep -rn "total" src'],
    asks: ['장바구니에서 수량을 바꾸면 합계가 늦게 바뀌어', '할인 쿠폰 두 장이 겹칠 때 먼저 쓸 것을 골라 줘', '검색 결과가 없을 때 비슷한 물건을 띄우자', '사진이 세로로 길면 목록이 밀려',
      '주문 번호로 배송 조회까지 이어 줘', '재고가 셋 아래면 메일을 보내게', '첫 화면 배너를 요일마다 다르게', '별점 평균은 소수 첫째 자리까지만', '회원 등급이 바뀌는 날을 달력에 적자', '환불 버튼은 주문 상세에만 두자',
      '상품 이름이 두 줄 넘으면 줄임표로', '결제 창이 두 번 열리는 까닭을 찾아 줘', '옛 주문 표에서 빈 주소를 골라내', '모바일에서 메뉴가 화면 밖으로 나가', '무료 배송까지 남은 금액을 보여 주자', '찜 목록을 친구에게 보내는 링크가 필요해',
      '관리자 화면에 오늘 매출 숫자를 크게', '주소 찾기 창 글씨가 너무 작아', '품절 상품은 맨 뒤로 보내', '로그인 오래 유지하기를 켜 줘'],
    answers: ['고쳤습니다. 시험도 모두 통과합니다.', '원인을 찾아 고쳤습니다. 합계는 한 번만 셉니다.', '화면을 바꾸고 옛 코드는 지웠습니다.'],
  },
  report: {
    name: '4분기 보고서', folder: 'q4-report',
    files: ['보고서.md', '매출-표.csv', '설문-답.csv', '요약.md', '발표-자료.md', '예산.csv', '그림/분기별.svg', '경쟁-제품.md'],
    commands: ['wc -l 설문-답.csv', 'head -5 매출-표.csv', 'python3 tools/sum.py 매출-표.csv', 'ls 그림', 'python3 tools/chart.py 예산.csv'],
    asks: ['분기마다 늘어난 비율을 한 줄로 적어 줘', '설문에서 불만만 따로 모아 봐', '지난해와 나란히 놓은 그림이 있으면 좋겠어', '대표님이 물을 만한 것 다섯을 뽑아', '예산이 넘친 항목의 까닭을 덧붙이자', '첫 쪽은 결론부터 쓰자',
      '경쟁 제품의 값을 표로 나란히', '지역별로 나누면 어디가 가장 줄었지', '발표 시간 십 분에 맞게 줄여 줘', '숫자의 출처를 각주로 달아', '내년 목표는 낮은 쪽과 높은 쪽 둘로', '고객 수와 매출이 어긋나는 달을 찾아',
      '부록은 따로 떼어 내자', '그림 제목을 말로 풀어 써 줘', '재구매한 사람의 비율도 넣고 싶어', '팀마다 한 일을 세 낱말로', '비용이 가장 많이 든 행사 셋', '빠진 주가 있는지 봐 줘', '마지막 쪽에 다음 할 일을 적자', '용어가 섞여 있으니 하나로 맞춰'],
    answers: ['표와 그림을 새로 만들었습니다. 결론은 첫 쪽에 있습니다.', '설문 답을 여섯 갈래로 묶었습니다.', '숫자가 어긋난 두 곳을 고쳤습니다.'],
  },
  writing: {
    name: '글쓰기', folder: 'writing',
    files: ['가입-안내.md', '사용-설명서.md', '새해-소식지.md', '인터뷰/녹취.md', '인터뷰/다듬은-글.md', '공지.md', '소개-영어.md', '초고/겨울.md'],
    commands: ['wc -m 가입-안내.md', 'ls 인터뷰', 'diff 초고/겨울.md 초고/겨울-둘.md', 'grep -n "클릭" 사용-설명서.md'],
    asks: ['첫 문단이 길어서 둘로 나누고 싶어', '처음 보는 사람이 막힐 낱말을 짚어 줘', '제목 후보 열 개만', '녹취에서 말버릇을 걷어 내', '설명서 차례를 쓰는 순서대로', '문장 끝이 모두 같아서 지루해', '공지는 언제부터인지가 먼저 보여야 해', '영어 소개 글을 편지처럼 바꿔 봐',
      '그림이 들어갈 자리를 표시해', '따옴표 모양을 통일하자', '겨울 이야기의 마지막 장면이 급해', '소식지에 사진 설명을 달아', '인용한 말이 정확한지 견줘 봐', '너무 딱딱하지 않게 인사말을', '세 번째 단락과 다섯 번째가 같은 말이야', '받는 사람이 학부모라고 생각하고 읽어 줘',
      '질문과 답을 번갈아 놓아 보자', '비유가 겹치는 곳을 알려 줘', '맞춤법만 봐 줘', '분량을 반으로 줄이면 무엇이 남을까'],
    answers: ['두 문단으로 나누고 첫 문장을 짧게 했습니다.', '어려운 낱말 일곱 개를 쉬운 말로 바꿨습니다.', '차례를 쓰는 순서대로 다시 놓았습니다.'],
  },
  lesson: {
    name: '수업 준비', folder: 'lessons',
    files: ['과학/수업안.md', '과학/실험-순서.md', '수학/분수-문제.md', '수학/답지.md', '모둠-활동.md', '평가-기준표.md', '안내문.md', '단어-카드.csv'],
    commands: ['ls 과학', 'wc -l 단어-카드.csv', 'python3 tools/cards.py 단어-카드.csv', 'head -20 수학/분수-문제.md'],
    asks: ['분수 문제는 쉬운 것 여섯에 어려운 것 넷으로', '실험 사진마다 한 문장씩 붙여', '모둠이 다섯일 때 자리를 어떻게 놓을까', '사십 분 안에 끝나게 활동을 덜어', '평가 기준을 아이들이 읽을 수 있는 말로', '단어 카드 뒤에 예문을 넣어 줘', '지난 시간 복습을 놀이로 바꿔 보자', '준비물 목록을 안내문에 적어',
      '답지에 풀이 과정도 두 줄씩', '빛의 굴절을 물컵으로 보여 주는 법', '조용한 아이도 말할 차례가 오게', '토론 주제를 찬반이 갈리는 것으로', '숙제는 십 분이면 끝나게', '동영상 대신 직접 해 보는 것으로', '틀리기 쉬운 셋을 미리 일러 주자', '한 학기 계획을 주마다 한 줄로',
      '별자리 이야기를 도입에 쓰고 싶어', '발표를 도울 첫 문장 틀', '수준이 다른 세 모둠의 문제지', '마무리 질문 하나만 골라'],
    answers: ['문제 열 개와 답지를 만들었습니다.', '활동 순서를 사십 분에 맞췄습니다.', '안내문에 준비물과 날짜를 넣었습니다.'],
  },
};

/** 짧은 대답 — 되풀이로 세지 않는 말이다. */
export const YES = ['좋아 계속', '응 그대로 해줘', '그렇게 하자', '네 계속해줘', '이대로 진행', '응 바로 해줘'];

/** 지난 24시간의 일곱. 시각마다의 무게는 시안을 따른다. 시각은 시계의 시각이고, 지난 24시간에 한 번씩 온다. */
export const LAST_DAY = [
  { id: 's1', project: 'shop', name: '쇼핑몰 새로 만들기', share: 0.27, at: { 17: 2, 20: 1, 21: 1, 22: 6, 23: 5, 0: 2, 9: 3, 10: 5, 14: 2 } },
  { id: 's2', project: 'report', name: '4분기 보고서 만들기', share: 0.24, at: { 11: 6, 12: 1, 13: 2, 14: 8, 15: 2, 16: 3 } },
  { id: 's3', project: 'shop', name: '검색 화면 정리하기', share: 0.14, at: { 11: 1.5, 12: 1, 13: 2.5, 18: 1 } },
  { id: 's4', project: 'writing', name: '가입 안내 글 다듬기', share: 0.13, at: { 20: 1.5, 21: 3, 22: 1.5, 8: 0.5 } },
  { id: 's5', project: 'lesson', name: '중학 과학 수업안 짜기', share: 0.1, at: { 15: 2, 16: 1, 19: 1 } },
  { id: 's6', project: 'shop', name: '장바구니 합계 고치기', share: 0.07, at: { 15: 1, 10: 1, 1: 0.4 } },
  { id: 's7', project: 'writing', name: '새해 소식지 쓰기', share: 0.05, at: { 7: 0.6, 9: 1, 23: 1 } },
] as const;

/** 그 앞의 날들. days 는 며칠째인가(0 = 29일 전, 29 = 오늘). */
export const BEFORE: Array<{ id: string; project: string; name: string; days: number[] }> = [
  { id: 's1', project: 'shop', name: '쇼핑몰 새로 만들기', days: [24, 26, 27, 28] },
  { id: 's2', project: 'report', name: '4분기 보고서 만들기', days: [25, 26, 27] },
  { id: 'm1', project: 'shop', name: '상품 사진 한꺼번에 줄이기', days: [20, 21, 22] },
  { id: 'm2', project: 'shop', name: '옛 주문 옮기기', days: [11, 12, 13, 14, 15] },
  { id: 'm3', project: 'writing', name: '사용 설명서 쓰기', days: [4, 5, 6, 7] },
  { id: 'p01', project: 'report', name: '매출 표를 그래프로 바꾸기', days: [0, 1] },
  { id: 'p02', project: 'lesson', name: '분수 문제지 만들기', days: [0, 1, 2] },
  { id: 'p03', project: 'shop', name: '쿠폰 계산 틀린 곳 찾기', days: [1, 2] },
  { id: 'p04', project: 'writing', name: '블로그 글 제목 뽑기', days: [0, 2] },
  { id: 'p05', project: 'report', name: '고객 설문 답 묶기', days: [3, 4] },
  { id: 'p06', project: 'lesson', name: '실험 사진에 설명 달기', days: [4, 5] },
  { id: 'p07', project: 'shop', name: '배송 조회 링크 잇기', days: [6, 7] },
  { id: 'p08', project: 'report', name: '경쟁 제품 다섯 견주기', days: [6, 8] },
  { id: 'p09', project: 'lesson', name: '모둠 활동 순서 정하기', days: [7, 8] },
  { id: 'p10', project: 'writing', name: '인터뷰 녹취 정리하기', days: [8, 10, 11] },
  { id: 'p11', project: 'shop', name: '재고 알림 메일 꾸미기', days: [10, 11] },
  { id: 'p12', project: 'report', name: '내년 계획 초안 잡기', days: [12, 13] },
  { id: 'p13', project: 'lesson', name: '기말 평가 기준표 만들기', days: [12, 14] },
  { id: 'p14', project: 'writing', name: '공지 문장 쉽게 고치기', days: [13, 15, 16] },
  { id: 'p15', project: 'shop', name: '첫 화면 배너 바꾸기', days: [14, 15] },
  { id: 'p16', project: 'report', name: '회의 발표 자료 줄이기', days: [17, 18] },
  { id: 'p17', project: 'lesson', name: '학부모 안내문 쓰기', days: [17, 19] },
  { id: 'p18', project: 'shop', name: '리뷰 별점 모양 다듬기', days: [18, 19, 20] },
  { id: 'p19', project: 'writing', name: '영어 소개 글 옮기기', days: [18, 20] },
  { id: 'p20', project: 'report', name: '예산 항목 나누기', days: [21, 22] },
  { id: 'p21', project: 'lesson', name: '단어 카드 백 장 만들기', days: [22, 23] },
  { id: 'p22', project: 'writing', name: '겨울 이야기 초고 읽기', days: [23, 24] },
  { id: 'p23', project: 'shop', name: '회원 등급표 그리기', days: [23, 24, 25] },
  { id: 'p24', project: 'lesson', name: '독서 토론 질문 뽑기', days: [25, 26] },
  { id: 'p25', project: 'writing', name: '소개 영상 대본 쓰기', days: [26, 27, 28] },
  { id: 'p26', project: 'shop', name: '가격표 한꺼번에 바꾸기', days: [3, 9, 28] },
];

/**
 * 한 번만 말한 대화와 그 밖의 것. from 은 며칠 전 몇 시(ago 0 은 지금부터 몇 분 전), tools 는 도구를 쓴 번, answer 가 false 면 답이 없다.
 * 하루가 지난 「한 번만」은 접은 묶음에, given 은 「맡긴 것」에 든다. cleaned 는 원본을 지우고 합계만 남긴다.
 */
export const BRIEF: Array<{ id: string; project: string; name: string; ago: number; at: number; tools: number; answer?: false; asks?: number; given?: true; cleaned?: true }> = [
  { id: 'b1', project: 'writing', name: '「되도록」과 「가능한 한」은 어떻게 달라?', ago: 5, at: 16, tools: 0 },
  { id: 'b2', project: 'shop', name: '주문 표에서 전화번호 칸이 빈 줄만 세어 줘', ago: 9, at: 11, tools: 5 },
  { id: 'b3', project: 'lesson', name: '물의 세 가지 모습을 한 문장으로', ago: 0, at: 170, tools: 0 },
  { id: 'b4', project: 'report', name: '지난 분기 표를 이번 것과 합쳐 줘', ago: 0, at: 320, tools: 3, answer: false },
  { id: 'b5', project: 'shop', name: '맡은 일: 상품 설명 서른 개에서 틀린 글자를 찾아 고친다', ago: 6, at: 15, tools: 6, asks: 2, given: true },
  { id: 'b6', project: 'writing', name: '가을 소식지 마무리', ago: 33, at: 14, tools: 8, asks: 3, cleaned: true },
];

interface Rule { file: string; head: string; lines: string[] }
/** 대화를 열 때 저절로 실리는 글. 첫 줄은 모든 대화에, 나머지는 그 폴더의 대화에만. times 는 줄을 되풀이하는 번(길이를 만든다). */
const RULES: Array<Rule & { project: string | null; times: number }> = [
  { project: null, times: 1, file: '.claude/CLAUDE.md', head: '모든 폴더에서', lines: ['답은 우리말로 한다', '글은 짧게 쓴다', '모르는 것은 모른다고 말한다'] },
  { project: 'shop', times: 9, file: 'CLAUDE.md', head: '쇼핑몰', lines: ['값을 셈하는 곳은 한 군데에만 둔다', '고친 곳의 시험을 먼저 돌린다', '화면의 말은 존댓말로 쓴다', '사진은 가로 800 으로 맞춘다', '주문과 결제는 함께 고치지 않는다'] },
  { project: 'report', times: 5, file: 'CLAUDE.md', head: '4분기 보고서', lines: ['결론을 첫 쪽에 쓴다', '숫자마다 나온 곳을 적는다', '표는 합계부터 놓는다'] },
  { project: 'shop', times: 8, file: '.claude/rules/화면의-말.md', head: '화면의 말', lines: ['단추에는 하는 일을 적는다', '한 줄에 하나만 말한다'] },
];

/** 날마다 쓴 양이 평소 하루의 몇 배인가. 쉰 날과 몰아서 쓴 날이 있다. 마지막 칸(오늘)은 따로 셈한다. */
export const DAILY = [0.9, 1.3, 0.7, 0.15, 1.1, 0.4, 1.5, 1.2, 0.8, 0, 0.3, 1.4, 0.9, 1, 1.6, 0.6, 0.15, 1.1, 1.3, 0.8, 0.5, 2.9, 2.1, 0.8, 0.5, 1.2, 0.9, 1.4, 0.8, 1];

/** 내가 또 한 말: [말, 며칠째들]. 사흘 넘게, 세 번 넘게 나온다. */
export const SAID: Array<[string, number[]]> = [
  ['회의록은 세 줄로 줄여 줘', [4, 12, 18, 24]],
  ['표는 합계부터 보여 줘', [2, 10, 15, 20, 28]],
  ['영어 말고 우리말로 써 줘', [6, 16, 23]],
];

/** 또 막힌 것: 며칠째에 몇 번. */
export const WALLS: Record<'glob' | 'server' | 'read' | 'program', Array<[number, number]>> = {
  glob: [[0, 2], [2, 3], [7, 2], [11, 3], [14, 1], [19, 2], [22, 2], [26, 1], [27, 2]],
  server: [[1, 2], [5, 2], [10, 1], [13, 2], [17, 1], [21, 2], [25, 1]],
  read: [[3, 1], [8, 2], [12, 1], [18, 1], [24, 2]],
  program: [[2, 1], [4, 1], [6, 1], [13, 1], [15, 1], [17, 1]],
};

/** 스킬: [이름, 하는 일, 지난 30일에 부른 번]. */
export const SKILLS: Array<[string, string, number]> = [
  ['report-writing', '보고서를 결론부터 쓴다. 보고서, 요약, 발표 자료를 부탁하면 쓴다.', 24],
  ['screen-words', '화면의 말을 짧고 쉽게 쓴다. 단추와 안내 글을 고칠 때 쓴다.', 19],
  ['make-table', '표를 합계부터 만든다. 숫자를 나란히 견줄 때 쓴다.', 17],
  ['run-tests', '고친 곳의 시험만 돌린다.', 14],
  ['worksheet', '문제지와 답지를 함께 만든다. 수업 자료를 부탁하면 쓴다.', 9],
  ['translate', '우리말과 영어를 옮기고 용어를 맞춘다.', 6],
];

/** 도구에 넣는 글. */
export const CODE = { done: '끝\n', was: '앞의 글', now: '고친 글', fresh: '새로 쓴 글\n', a: '가', b: '나', report: '보고서', budget: '예산.csv', total: '합계', amount: '총액', remove: '옛 검색 파일 지우기', coupon: '쿠폰 계산을 더한다', ask: '쿠폰은 합계가 정해진 뒤에 한 번만 적용해 줘', reply: '합계를 모두 구한 뒤 쿠폰을 한 번만 적용하도록 고쳤습니다.' };

/** 다른 말의 글. 칸의 수가 한국어와 같아야 한다. */
export interface Words {
  projects: Record<string, Omit<Project, 'folder'>>; yes: string[]; talks: Record<string, string>; loaded: Rule[]; said: string[]; skills: Record<string, string>; code: typeof CODE;
}

export const LANG = process.env.SEED_LANG || 'ko';
if (!['ko', 'en', 'ja', 'zh'].includes(LANG)) throw new Error(`SEED_LANG 은 ko, en, ja, zh 가운데 하나: ${LANG}`);
if (LANG !== 'ko') {
  const { words } = await import(`./words-${LANG}.ts`) as { words: Words };
  const same = (what: string, a: number, b: number): void => { if (a !== b) throw new Error(`${LANG} 의 ${what}: ${a}개여야 하는데 ${b}개`); };
  for (const [id, p] of Object.entries(PROJECTS)) {
    const w = words.projects[id]!;
    for (const k of ['files', 'commands', 'asks', 'answers'] as const) same(`${id}.${k}`, p[k].length, w[k].length);
    Object.assign(p, w);
  }
  same('yes', YES.length, words.yes.length); same('said', SAID.length, words.said.length); same('loaded', RULES.length, words.loaded.length);
  YES.splice(0, YES.length, ...words.yes);
  for (const t of [...LAST_DAY, ...BEFORE, ...BRIEF] as Array<{ id: string; name: string }>) {
    if (!words.talks[t.id]) throw new Error(`${LANG} 에 대화 이름이 없다: ${t.id}`);
    t.name = words.talks[t.id]!;
  }
  SAID.forEach((s, i) => { s[0] = words.said[i]!; });
  SKILLS.forEach((s) => { s[1] = words.skills[s[0]]!; });
  RULES.forEach((r, i) => { same(`loaded.${i}`, r.lines.length, words.loaded[i]!.lines.length); Object.assign(r, words.loaded[i]); });
  Object.assign(CODE, words.code);
}

export const LOADED = RULES.map(({ project, file, head, lines, times }) => ({ project, file, text: `# ${head}\n\n${lines.map((l) => `- ${l}\n`).join('').repeat(times)}` }));
/** 만들었다가 지운 파일. 이것만 「지금은 없음」으로 나온다. */
export const DELETED = [PROJECTS.shop!.files.at(-1)!];
