/**
 * enabled.ts — 이 프로세스가 관계 그래프를 쓰는지.
 *
 * 설치본(컴파일한 실행 파일)에서는 쓰지 않는다. 그래프를 그리는 화면이 아직 없는데, 켜면 서버가 기록을 그래프에 옮기느라 일한다.
 *   설치본에서도 쓰려면 GRAPH_ENABLED 를 true 로 바꾼다. 여는 코드와 함께 넣는 부품은 그대로 있다.
 * 그래프를 여는 길은 모두 이 값을 본다: 새 기록 넣기(sync/worker.ts), 오래된 기록 지우기(queries/retention.ts), 그 밖의 조회(client.ts).
 *   화면과 상태 판정은 getLadybugClientStatus 의 off 로 안다.
 */
export const IS_COMPILED = import.meta.dir.startsWith('/$bunfs');
export const GRAPH_ENABLED = !IS_COMPILED;
