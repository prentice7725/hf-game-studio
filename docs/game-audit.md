# 저장과 데이터 감사

게임 저장소에 설치된 도구를 사용한다. 모든 경로는 계획 파일의 폴더 아래 상대 경로이고 구분자는 /다. 각 입력과 압축 해제 결과는 최대 16 MiB다. 실제 사용자 저장이나 개인정보를 가져오지 않는다.

## 저장 이행과 복구

`gs-save-audit`는 구버전별로 같은 테스트 슬롯의 여섯 상태를 비교한다. 먼저 테스트 빌드에서 합성 저장을 만들고 각 실행 결과를 JSON 또는 gzip으로 압축한 JSON으로 내보낸다. 시각이나 임의 ID 같은 실행별 가변 메타데이터는 게임의 테스트용 내보내기 단계에서 제외한다.

```json
{
  "version":1, "version_path":"/version", "target":2,
  "preserve":["/roster","/gold"], "settlement":["/gold"], "unchanged_on_settlement":["/roster"],
  "cases":[{
    "id":"M01-v1", "from":1,
    "original":"v1.json", "migrated":"v2.json",
    "reloaded":"reload.json.gz", "recovered":"recovered.json",
    "settled":"reward-once.json", "replayed":"reward-twice.json",
    "expected":{"/gold":144}
  }]
}
```

```sh
node tools/hfgs/game-audit.mjs save save-plan.json
```

1. original에서 migrated로 이행할 때 버전과 preserve 필드를 확인한다.
2. 다시 읽은 reloaded와 손상 후 백업에서 복구한 recovered가 migrated의 전체 JSON과 같아야 한다.
3. 보상을 한 번 적용한 settled에서 settlement 항목이 expected와 일치하고 하나 이상 실제로 변해야 한다. 선택 항목 unchanged_on_settlement는 reloaded와 settled 사이에 그대로 남아야 하는 경로다. 명부 전체가 바뀔 수 있으면 보전할 하위 필드만 지정한다. 같은 사건을 다시 적용한 replayed는 settled와 같아야 한다.

이 도구는 게임의 이행 코드를 실행하지 않는다. 압축 파일을 읽어 비교할 수 있지만 게임 엔진의 압축·복구 성공은 실행 로그로 확인한다. 원본 세이브 포맷이 바이너리라면 게임에서 테스트용 JSON을 내보낸다.

## 데이터와 참조

`gs-data-audit`는 테이블별 스키마, ID, 테이블 간 참조와 지정한 고정값을 확인한다.

```json
{
  "version":1,
  "tables":[
    {"name":"units","file":"units.json","schema":"units.schema.json","rows":"/units","id":"id"},
    {"name":"contracts","file":"contracts.json","schema":"contracts.schema.json","rows":"/contracts","id":"id"}
  ],
  "references":[{"from":"contracts","values":"/contracts/*/unit","to":"units"}],
  "forbidden":[{"file":"Bot.cs","literal":"salary = 44"}]
}
```

```sh
node tools/hfgs/game-audit.mjs data data-plan.json
```

rows는 배열 하나를 가리킨다. ID는 빈 문자열을 제외한 문자열 또는 안전한 정수다. 숫자와 문자열은 다른 ID로 취급한다. values는 validate-data.mjs의 경로 문법을 쓴다. 결과가 비면 실패한다. 각 행의 필수 필드는 스키마의 required에 명시한다. forbidden은 파일별 단순 문자열 검색이므로 주석까지 포함한다. 계산식이나 간접 참조는 따로 점검한다.

두 명령은 통과 시 0, 내용 불일치 시 1, 형식·읽기·압축 오류 시 2를 반환한다. 원본을 수정하지 않는다. 단독 검토와 Studio 팀의 검토 기록은 [품질 검토 절차](lead/quality.md)에 따라 처리한다.

저장 감사는 명부 ID처럼 JavaScript 안전 정수 범위를 넘는 JSON 정수도 원문 숫자로 정확하게 비교한다. 큰 ID는 정수 또는 문자열 중 한 형식을 유지한다. 안전 범위를 벗어난 소수점·지수 표기는 입력 오류로 처리한다.
