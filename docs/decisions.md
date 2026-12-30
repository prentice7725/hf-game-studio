# 기획 결정 이력과 변경 영향

기존 [정본 관리](reference.md)에서 등록한 Markdown 또는 Drive 섹션을 결정 ID에 연결한다. 아래 예시는 게임의 `design/sources.json`에 `commands`가 이미 등록되어 있다고 가정한다. 먼저 해당 정본을 동기화한다. 이 조회 도구는 네트워크 요청을 하지 않는다.

## 결정 등록

게임의 `design/decisions.json`에 시간순으로 적는다.

```json
{
  "version": 1,
  "decisions": [{
    "id": "DEC-0042",
    "title": "사수 명령 폐기",
    "state": "retired",
    "source": {"ref": "commands"},
    "impacts": [
      {"area":"Runtime","file":"Game/Orders.cs","contains":["OrderCount = 4"],"excludes":["AimOrder"]},
      {"area":"Tutorial","file":"Guide/tutorial.md","excludes":["사수 명령"]},
      {"area":"Bot","file":"Tests/Bot.cs","excludes":["AimOrder"]},
      {"area":"Localization","file":"Text/ko.json"}
    ]
  }]
}
```

- ID는 DEC- 뒤에 숫자 네 자리 이상을 붙인다. 채택은 adopted, 폐기는 retired, 보류는 deferred다. 변경할 때는 새 결정에 `"supersedes":"DEC-0042"`처럼 이전 ID를 연결한다. 이전 항목을 보존하며 중복·분기·없는 선행 ID는 거절한다.
- 영역 이름은 자유롭게 지정한다. 파일은 게임 루트 아래의 UTF-8 텍스트만 받는다. contains와 excludes는 대소문자를 구분하는 문자열 목록이다. 검사 명령을 실행하거나 코드의 의미를 판정하지 않는다.
- 파일 누락, 필수 문구 누락, 폐기 문구 잔존은 OUTDATED다. 판정 기준을 고정하지 않았거나 파일 해시가 달라지면 REVIEW_REQUIRED다.

## 기존 결정 CSV 연결

`node scripts/decisions.mjs import --repo ../game --csv docs/planning-decisions.csv`로 JSON 목록을 출력한다. 점검번호, 문서, 과제, Google 제안 판정, 결정 기준 열을 사용한다. 원문 URL과 제안 ID는 출력하지 않는다. 중복 점검번호는 거절한다.

decisions.json 최상위에 `"csv":"docs/planning-decisions.csv"`를 지정한다. 각 연결 항목은 title 대신 출력된 csv_id와 csv_sha256을 쓴다. 제목은 CSV의 결정 기준을 따라가며 다섯 열 중 하나가 바뀌면 csv_changed와 재검토 상태가 표시된다. 기존 결정 ID와 상태, 정본 ref 및 영향 경로는 담당자가 지정한다. 제안 거절을 기능 폐기로 자동 해석하지 않는다.

## 대조

스튜디오 폴더에서 실행한다.

```sh
node scripts/decisions.mjs status --repo ../game --id DEC-0042 --json
node scripts/decisions.mjs check --repo ../game
```

총괄이 정본 섹션과 코드·검사 결과를 대조한 뒤 출력의 design.version과 design.sha256을 source에 version과 sha256으로 추가한다. 각 impacts 항목에도 확인한 파일의 sha256을 추가한다. 텍스트는 BOM을 제거하고 CRLF를 LF로 정규화한다. 파일 내용이나 사용자 승인 원문은 출력하지 않는다.

정본이 CURRENT이고 버전·섹션 해시·파일 해시·문구가 모두 일치할 때만 UPDATED다. 상태는 이행 여부를 나중에 재확인하는 기준이며 보류·폐기 결정을 채택으로 바꾸지 않는다. status는 조회만 한다. check는 미결이면 1, 형식 또는 읽기 오류면 2를 반환한다. 전체 검사에서는 대체된 기록을 이력으로 표시하고 후속 결정을 검사한다. 이전 ID만 지정한 check는 후속 ID를 안내하고 1을 반환한다.
