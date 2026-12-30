# 마일스톤과 실제 완료 이력 대조

게임 저장소의 `design/milestones.json`에 로드맵을 적는다. 다른 파일은 `--file`로 지정한다. 기존 Markdown 로드맵은 직접 수정하지 않으며 자동으로 읽지도 않는다.

```json
{
  "milestones": [
    {"id":"M6.5d","act":1,"status":"PLANNED","task_id":"act1-65d"},
    {"id":"M6.6a","act":1,"status":"READY","depends_on":["M6.5d"]},
    {"id":"M6.6b","act":1,"status":"PLANNED","depends_on":["M6.6a"]}
  ]
}
```

`id`는 전체 로드맵에서 고유하다. 완료 여부를 대조할 때는 마일스톤별로 별도의 최종 통합 작업 `task_id`를 연결한다. 아직 착수하지 않은 단계는 생략할 수 있다. 의존 관계는 ACT 경계를 넘어 참조할 수 있다. 등록되지 않은 의존 항목과 순환은 오류다.

## 조회와 갱신안

스튜디오 설치 폴더에서 다음과 같이 실행한다. 게임 저장소 루트에서 스크립트를 절대 경로로 실행하면 `--repo`를 생략할 수 있다.

```sh
node scripts/milestone.mjs status --repo ../game
node scripts/milestone.mjs report --repo ../game --act 1
node scripts/milestone.mjs reconcile --repo ../game --act 1
```

- `status`는 현재 HEAD 기준 상태와 계획에서 달라진 항목 수를 표시한다. 선행 작업이 전부 DONE이면 READY, 미완료 의존성이 있으면 PLANNED다. 이미 진행 중이거나 보류된 계획은 자동으로 착수 가능 상태로 바꾸지 않는다.
- `report`는 검증 ID, 완료 영수증 식별자와 사용자 확인 AC를 추가한다. 프로젝트 승인 ID가 없는 직접 확인에는 null이 표시된다. 원문은 출력하지 않는다. 두 명령 모두 `--json`을 지원한다.
- `reconcile`은 JSON을 출력한다. `drift`는 모든 상태 차이의 개수이고 `proposals`는 완료가 확인된 항목만 담는다. 적용 전 `head`와 `roadmap_sha256`이 바뀌지 않았는지 다시 조회한다. 각 제안의 id와 from이 원본에 맞으면 프로젝트 절차에 따라 해당 항목의 status, commit, receipt만 갱신한다. 명령 자체는 파일을 쓰지 않는다.

## 완료 판정의 범위

같은 프로젝트의 `task-history/<task_id>/<receipt>.json`에서 완료 기록의 내용 해시와 검증 ID, 검사 성공, 승인 조건을 대조한다. 등록된 작업이 진행 중이면 IN_PROGRESS, 검증은 끝났지만 완료 기록이 없으면 FINISH_REQUIRED로 표시한다. 완료 기록이 여러 개면 SELECT_RECEIPT다. 해당 기록을 확인한 뒤 파일명에서 확장자를 뺀 64자리 해시를 `receipt`에 지정할 수 있다. 다시 열린 작업의 이전 기록을 자동 채택하지 않는다.

검증 기준 커밋 이후 현재 HEAD의 첫 부모 이력에서 검증 파일 전체와 삭제 상태가 일치하는 최초 커밋을 찾는다. `commit`을 지정할 때는 전체 Git 해시를 쓴다. 새 검증은 원본 SHA-256을 유지하고 Git 저장 객체 ID, 파일 모드와 줄끝 변환 여부를 git_forms에 기록한다. 자동 통합은 스테이징 직후와 커밋 직후에 이 값을 검사한다. 기존 완료 영수증은 원본과 Git의 바이트가 다르면 보관 원본 SHA-256, 직계 부모, 전체 변경 경로가 모두 일치하는 경우에만 UTF-8 일반 텍스트의 CRLF → LF 차이를 대조한다. 혼합 줄끝도 허용한다. 원본 누락, 바이너리, 필터, 다른 내용, 마지막 개행 변경은 COMMIT_NOT_VERIFIED로 남는다.

`report --proof NEW.json`은 현재 보고서와 각 영수증·검증 ID, 커밋, 경로별 객체와 모드, 변환 파일 목록을 별도 새 파일에만 기록한다. 과거 기록은 그대로 유지하고 이후 조회 시에도 원본과 Git을 다시 대조한다. 기록이 없는 과거 작업, 검증 파일이 없는 작업, 다른 프로젝트의 같은 ID는 자동 완료하지 않는다.

이 결과는 로컬 브랜치의 역사적 완료 이력이다. 이후 변경의 정상 동작, 현재 승인 권한 또는 원격 푸시 여부는 별도로 확인한다. 보고용 조회로 작업을 완료하거나 승인·검증 기록을 다시 쓰지 않는다.
