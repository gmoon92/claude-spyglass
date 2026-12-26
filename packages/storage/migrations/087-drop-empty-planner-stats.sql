-- 빈 테이블에서 만든 플래너 통계를 지운다.
-- 025·047·048·059 의 ANALYZE 는 새 설치에서 행이 없을 때 돌아 부분 색인 통계가 '0 0' 으로 남는다.
-- 플래너가 그 색인을 비었다고 보고 골라, 세션 토큰 트리거(076)가 이벤트마다 전 세션 행을 훑는다.
-- 통계 표가 없는 DB 에서도 아래 DELETE 가 실패하지 않게 표를 먼저 만든다(분석은 하지 않는다).
ANALYZE sqlite_schema;

DELETE FROM sqlite_stat1 WHERE stat LIKE '0 %';

-- 지운 결과를 이 연결의 플래너가 바로 읽게 한다(sqlite_schema 는 분석 없이 통계만 다시 읽는다).
ANALYZE sqlite_schema;
