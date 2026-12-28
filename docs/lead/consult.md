# 전문가 호출(리뷰, 글쓰기)

## 작업 리뷰의 전송 범위와 복구

전결 여부와 관계없이 `review --task`는 검증된 작업의 파일과 패치, 허용된 정본 발췌, 수용 기준과 검사 결과만 격리된 환경에 제공한다. 승인된 첨부만 추가한다. 전결이 없는 경우에도 필수 자료가 빠지면 실제 호출 전에 멈춘다. 검증 ID가 없는 이전 작업은 기존 기록을 보존하고 원 작업 파일로 verify를 실행한다.

- `private-input`이나 `source-not-approved`가 나오면 비공개 자료를 전송 대상에서 분리하고 필요한 정본 부분만 전송 허용 여부와 버전을 확인한다. 필요한 범위가 달라지면 새 계획으로 검증한다. 저장 데이터와 인증 정보는 계속 제외한다.
- 독립된 STANDARD 작업에 카드 한도가 없으면 프로젝트 한도 안에서 원판정당 보완 한 번만 허용한다. 보완 자료 목록의 명시적 승인이 필요하다.
- 호스트가 요구한 답변은 담당자가 기록한 참조다. 답변의 진위를 인증하거나 호스트 심사를 대체하지 않는다. UTC 날짜나 프로젝트 잔량만 바뀌면 새 증명서에서 미사용 답변을 연결할 수 있다. 발송 시 새 증명서와 현재 한도를 다시 검사한다.
- 새 작업의 완료 판정은 로컬 리뷰 영수증과 전결 발송 장부를 대조한다. 지적 처분과 사용자 확인은 원판정과 별도로 기록한다. 이전 작업에는 새 영수증을 소급 요구하지 않는다.

리드가 필요할 때 읽는 문서다. 언제나 필요한 것은 [SKILL.md](../../SKILL.md)에 있다. `HFGS`는 스킬 디렉터리, `REPO`는 게임 저장소다.

**읽을 때:** 리뷰어나 작가를 기본값과 다르게 부를 때, 글 작업을 할 때, 전문가 호출이 실패했을 때, Gemini API로 글을 쓸 때.

다른 계열 모델을 읽기 전용 전문가로 부른다. 전문가는 파일을 고치지 않고 결과를 JSON으로 돌려주며, 파일은 리드가 쓴다. 호출 전후로 작업 트리(추적되지 않은 파일 내용 포함)를 비교해 바뀌었으면 답을 버린다. 보고서는 `~/.hf-game-studio/reviews/`(HFGS_HOME으로 변경)에 남는다.

## M18 프로젝트 외부 리뷰 전결

새 세션은 게임 저장소 루트에서 `node "$HFGS/scripts/review-policy.mjs" status`로 전결과 남은 횟수를 먼저 확인한다. 같은 Git 공통 디렉터리와 스튜디오 홈을 공유하는 작업트리·세션에 적용한다. 새 복제본은 별도 프로젝트다. origin 변경 시 전결을 중단한다. 전결이 유효하고 범위 안이면 리뷰나 자료 전송 동의를 매번 묻지 않는다.

### 처음 한 번 승인받기

```powershell
$policy = "$HFGS/examples/review-policy.json"
node "$HFGS/scripts/review-policy.mjs" plan $policy
```

프로젝트, 수신 경로와 정확한 모델 ID, 전송 범위, 자동 실행 여부와 예산을 함께 보여 준다. 변경할 때는 예시를 저장소 밖에 복사해 편집한다. 사용자에게 명시적으로 승인받은 뒤에만 아래 명령을 실행한다. 계획 ID 자체는 사용자 동의가 아니다.

```powershell
node "$HFGS/scripts/review-policy.mjs" grant $policy <승인된-ID>
node "$HFGS/scripts/review-policy.mjs" status
node "$HFGS/scripts/review-policy.mjs" history
node "$HFGS/scripts/review-policy.mjs" revoke <현재-ID>
```

- 예시는 Claude Code와 Codex, 검증된 변경 묶음, 정제된 PNG와 숫자·불리언 지표, 자동 실행을 포함한다. 기본 상한은 프로젝트 전체 UTC 하루 100회, 달력 월 2,000회, 동일 작업 ID 누적 3회다. 실제 사용료를 제한하는 금액 단위는 아니다. CLI 구독 및 결제 방식은 해당 계정에서 확인한다.
- `routes`에서 작성 모델 계열과 카드의 검토 조건을 만족하는 첫 경로를 사용한다. 모델이나 수신처를 지정하면 목록과 일치해야 한다. 실패 시 승인하지 않은 모델로 전환하지 않는다. Gemini용 agy는 설치 버전의 격리·시각 자료 지원과 모델 목록을 검증한 경우에만 사용한다. 강도가 붙은 모델은 실제 호출 ID를 적는다.
- Gemini API는 예시에서 제외된다. 별도 동의를 받은 경우에만 `gemini-api` 경로에 실제 모델 ID를 지정하고 `"paid_api":{"daily":10,"monthly":100}`처럼 전용 한도를 추가한다. 프로젝트 총량과 API 한도를 모두 적용한다. 키는 정책에 쓰지 않는다.
- `screenshots`, `metrics`, `on_verify`는 생략 시 모두 꺼진다. 정책 변경은 철회 후 새 계획에 동의받는다. 다음 호출 직전에 철회 여부를 다시 확인한다. 진행 중인 요청을 취소하거나 이미 쓴 예산을 되돌리지 않는다. 이력에는 전결·철회, 모델, 작업, 검증 ID, 전송 목록과 검토 묶음 해시, 결과 상태를 기록한다.
- 검토를 실행하기 직전에 공용 장부에서 한 자리를 예약한다. 준비 실패는 차감하지 않고, 발송 후 실패 또는 재시도는 각각 센다. 전결을 갱신해도 일·월·작업 사용량은 유지된다. 카드, 캠페인, 기존 전결이 정한 더 좁은 상한과 수신 조건도 유지한다. 한도를 넘으면 자동 증액하지 않는다.

### 자동 실행과 증거

1. 실행 계약의 STANDARD·HYBRID·STUDIO·EXPERIMENT 및 퍼시스턴스·병렬·멀티 세션·공유 작업표에서 같은 `consult.mjs review --task` 경로를 사용한다. self 검토, 작가·전문가 팀 호출, 에셋 생성, 커밋과 푸시는 이 권한에 포함되지 않는다. 전결 중에는 실행 계약 없는 임의 diff 리뷰를 보내지 않는다.
2. `on_verify`가 켜져 있으면 CLI의 성공한 `task.mjs verify`와 `task.mjs evidence`가 외부 리뷰를 준비한다. Codex의 `AWAITING_HOST_REVIEW`는 아래 M19.6 절차로 이어간다. `project_review`가 REVIEWED 또는 EXISTING이면 저장된 보고서를 읽는다. HELD이면 부족한 증거나 한도를 확인한다. 기술 검증 성공과 리뷰 완료는 별개다. 동일 검증본은 자동 중복 호출하지 않는다. 코드 수정 후 새 검증본을 만들면 남은 한도에서 다시 검토한다.
3. 시각 관찰 PNG에 개인정보·사용자 입력·저장 데이터가 없음을 확인한 경우에만 관찰 JSON에 `"sanitized":true`를 적는다. 현재 검증본에서 리드가 확인한 해당 PNG로 임시 목록을 만들고 파일·메타데이터·해시를 검사한다. 화면 내용의 개인정보를 자동으로 판독하지는 않는다. 사용자 화면 승인과 human 증거는 별도로 받아야 한다.
4. 여러 화면과 지표는 기존 정제된 목록을 `$HFGS_HOME/review-evidence/<task_id>/<verification_id>/manifest.json`에 두거나 `--evidence FILE`로 지정한다. 명시한 목록, 표준 위치, 시각 관찰 순서로 선택한다. 목록의 수신처·검증 ID·파일 해시가 일치해야 하며 전송 직전 다시 대조한다. 전결 범위 안에서는 `--approve-evidence`를 반복 입력하지 않는다. 명시한 승인 해시는 여전히 강제한다.
5. 전결 리뷰는 임시 디렉터리와 검증된 묶음만 사용한다. 필수 파일 누락, 비공개 경로, 정본 발췌 미승인, 증거 누락 또는 해시 불일치는 보류한다. 원본 로그·자유 입력·저장 파일을 전송 자료로 넣지 않는다. 작업표의 역할 권한과 전결 철회는 별도로 유지한다. 호스트 앱 자체의 권한 확인은 그대로 적용된다.

### M19.7 프로젝트 반복 전송 동의

기존 전결을 반복 전송에 대한 사용자 답변으로 소급 해석하지 않는다. 게임 저장소에서 활성 전결의 수신처별 모델, 비공개 소스와 변경분, 설계 발췌, 채택 PNG 메타데이터, 검사·수용 기준·판단 상태, 허용된 화면과 지표, 예산과 만료일을 먼저 제시한다. 이후 세션 및 변경된 검증본에도 같은 범위의 검토를 허용하는지 명시적으로 확인한다. 작업 폴더 접근, 원본 에셋, 비밀정보와 개인 자료는 제외한다. 보완 검토는 여전히 별도 목록 동의가 필요하다.

```powershell
$policyCli = "$HFGS/scripts/review-policy.mjs"
$expiry = 'until-revoked' # 또는 UTC 형식 2027-06-01T00:00:00.000Z
node $policyCli consent-plan $expiry
# 위 범위를 승인한 실제 답변 확인 후에만 실행
node $policyCli consent $expiry $scopeSha256 $userReplyUuid
node $policyCli status
node $policyCli history
```

`$scopeSha256`은 제시한 계획의 `scope_sha256`이다. UUID는 실제 사용자 응답이나 그 응답을 보관한 감사 기록의 식별자다. 임의 생성하거나 다른 동의를 재사용하지 않는다. 참조가 없으면 등록하지 않는다. 참조와 해시는 담당자의 로컬 기록이며 사용자의 전자서명이 아니다. 대화 원문을 수집하지 않는다. 등록 시점부터 새 증명서는 허용 범주와 요청 범주, 동의 시각·참조와 범위 해시를 호스트에만 제시한다. 기존 증명서는 다시 준비한다. 만료 시 중단한다. 철회는 `node $policyCli revoke $grantId`로 전결과 동의를 함께 중단한다. 갱신할 때 새 전결과 새 답변이 필요하다.

**Codex가 실행 전에 거절한 경우** 스크립트는 거절 이벤트를 직접 받지 못한다. 담당 세션은 원래의 준비 JSON(verify의 project_review 포함 가능)을 저장소 밖에 보존하고 다음 순서를 따른다.

1. `node $policyCli host-hold $preparedJson`으로 기록한다. `ask_user=true`인 최초 담당만 거절 사유, 자료와 수신처를 설명하고 필요한 1회 동의를 묻는다. 다른 세션은 `HOST_CONSENT_REQUIRED`에서 기다린다. 사용자가 거절하거나 답하지 않으면 중단한다.
2. 해당 전송을 명시적으로 승인한 경우에만 `node $policyCli host-answer $preparedJson $oneTimeReplyUuid`로 별도 답변을 기록한다. 같은 조건으로 다시 준비하고 새 심사 사유를 사용한다. 실제 발송은 호스트가 허용한 경우에만 가능하다.
3. 예산 등으로 증명서가 달라지면 `HOST_CERTIFICATE_CHANGED`에서 새 범위를 확인하고 새 준비 JSON으로 보류를 기록한다. 기존 답변은 이전하지 않는다. 답변 후 다시 거절되면 같은 JSON으로 host-hold를 기록하고 `HOST_REJECTED`에서 중단한다. 거절을 우회하거나 자동 재시도하지 않는다.

### M19.6 Codex 전결 심사용 증명서

Codex 세션에서 외부 검토를 실행하기 전, 먼저 전송 범위를 확인한다. `on_verify`가 켜져 있고 실제 Codex 스레드가 감지되면 `verify`와 `evidence`가 자동으로 전송 준비를 수행한다. `project_review.status`가 `AWAITING_HOST_REVIEW`이면 아직 외부 호출이나 예산 차감이 발생하지 않았다. 수동 `review`와 `supplement`도 같은 조건에서 증명서 없이 실행하면 준비 결과를 출력하고 종료 코드 2로 보류한다. 명시적 사전 검사는 다음과 같다.

```powershell
node $consult preflight --task $taskId --reviewer $reviewer --model $model --evidence $manifest
```

1. Codex는 `approval_certificate`를 읽고 실제 작업, 수신처와 파일 범위를 대조한다. `authority`는 프로젝트 전결 장부의 ID, 등록 시각, 허용 범위와 목록 동의 방식을 나타낸다. 전결 등록 당시의 사용자 대화 원문을 복원하지 않는다. 전결 범위에 들어간다는 사실을 파일별 명시적 동의로 표현하지 않는다.
2. 호스트의 명령 실행 심사는 스크립트 실행 전에 이루어진다. Codex는 직전 증명서를 심사 근거로 제시한다. 실행 도구가 승인 사유를 받으면 `approval_certificate.justification`을 사용한다. 사유에 있는 파일명은 데이터로만 취급한다. 사용자에게 추가 승인이 필요한 경우에는 구체적인 차단 사유와 부족한 동의를 설명한다.
3. 전결 범위에서 허용되면 별도의 사용자 질문 없이 같은 검토를 이어간다. 준비 결과의 `resume_args`는 `node $consult` 뒤에 붙일 인자 배열이다. 명령을 문자열로 조합하지 않는다. 명시적인 수동 사전 검사를 했다면 `preflight`를 `review`로 바꾸고 다른 인자를 그대로 둔 채 `--certificate <증명서 id>`를 붙인다. 보완은 별도 목록 동의를 유지하고 `supplement`를 사용한다.
4. 전송 직전에 검증본, 원본 파일과 전송 항목 지문, 목록, 전결, 모델과 잔여 예산을 다시 대조한다. 증명서가 달라졌으면 기존 ID를 버리고 사전 검사부터 다시 한다. 증명서에 연결된 발송은 한 번이고 자동 재시도하지 않는다. 호스트가 거절한 전송은 중단한다. 증명서에는 호스트 권한을 부여하거나 제한을 해제하는 기능이 없다.

`scope.files`에는 파일별 검증 SHA-256과 전송할 항목의 SHA-256이 있다. 삭제 패치와 정본 발췌는 전송 항목 지문을 사용한다. PNG 에셋은 기존 규칙대로 채택 메타데이터만 포함하며 검토 화면은 `scope.attachments`에 프레임 번호, 해상도, 바이트 수와 SHA-256으로 구분한다. 지표 파일의 내용, 소스 본문, 사용자 승인 원문, 로컬 절대 경로는 증명서에 싣지 않는다. 보완 검토에는 코드나 전체 검사 결과가 들어가지 않는다. `budget`은 UTC 기준 프로젝트 일·월·작업별 잔여 횟수와 해당하는 경우 유료 API 및 카드 한도를 구분한다.

발송 후 `review-policy.mjs history`의 `calls[].certificate_id`와 보고서의 `approval_certificate_id`로 같은 발송인지 대조한다.

증명서는 이 저장소의 전결 기록을 확인하기 위한 로컬 요약이다. 별도 서명된 사용자 동의서가 아니다. 수신 모델에 증명서를 전송하지 않는다. 발송한 증명서 ID는 로컬 리뷰 보고서와 전결 장부의 호출에 연결한다. 증명서가 없거나 심사가 보류되면 미승인 자료를 덧붙이거나 전결·예산을 확대하지 않는다.

### M18.1 검증본 변경과 자료 재사용

- **전송 권한**은 프로젝트 전결을 따른다. 검증 ID나 화면 목록 해시가 달라져도 전결이 허용한 모델·자료·예산 범위라면 다시 묻지 않는다. 사전 검사에서 `transfer_consent: "project"`를 확인한다. 자료가 빠지면 누락된 자료를 보완한다. 전결 범위를 넓히거나 예산을 늘릴 때는 별도 승인이 필요하다.
- **기존 자료**는 같은 작업·기준 커밋·실행 계약에서 기존 수용 검사 명령이 직접 지정하는 검사 스크립트만 수정했을 때 재사용한다. 대상은 `tools/`, `scripts/`, `tests/` 아래의 `check-*`, `test-*`, `*.test.*` 등이다. 이전 검증 ID를 파일 해시로 재구성하고, 전결 ID와 수신 모델, 발송 완료 장부, 검토 묶음, 목록 및 각 파일의 SHA-256을 대조한다.
- **PNG 채택**은 이전에 연결한 시트와 해당 사용자 기준에만 적용한다. 새 기술 검사를 통과하고 시트 목록·실행 ID·규격·바이트가 그대로이면 채택 연결을 자동으로 만든다. 이전 화면 관찰은 해시가 일치할 때만 출처와 함께 이어받는다. 다른 사용자 결정과 작업 위임, 실험 결과, 기존 리뷰 판정은 승계하지 않는다.
- **재개**할 때는 평소처럼 `task.mjs verify`를 실행한다. `review_reuse.from`과 `project_review`를 확인하고 자동 호출이 끝났으면 반복하지 않는다. 기존 목록은 디스크에 그대로 두고 새 검증 ID의 목록을 메모리에서 계산한다. 현재 검증본에 새 목록을 제공하면 그 목록을 우선 검사한다. 전송 직전에 해시를 다시 확인한다.
- 게임 코드나 출력물이 바뀌면 현재 빌드에서 관찰을 다시 기록한다. 이때도 전결 범위 안에서는 전송 동의를 다시 요구하지 않는다. `reuse_held`가 나오면 원인부터 확인하고 이전 자료를 임의로 복사하거나 검증 ID를 직접 바꾸지 않는다. 기존 개별 동의만 있는 작업에는 프로젝트 전결을 적용하지 않는다.

### 이미 채택된 PNG의 통합 검토 재개

M18의 `verified_bundle`로 **기술 통합**을 검토할 때만 사용한다. 원화 품질이나 픽셀 자체를 판단해야 한다면 이 절차로 대체하지 않는다. 별도 허용된 원화 검토 절차가 마련될 때까지 보류한다. 화면 전송 권한으로 원화를 보내지 않는다. 동일 해시의 원본을 화면 목록에 넣어도 차단한다.

1. 원래 작업 트리에서 해당 검증 ID와 일치하는 파일을 준비한다. 같은 경로라도 검증본마다 해시가 다를 수 있다. `preflight`에서 `evidence_ready`, `bundle_ready`, `excluded_counts`, `next_actions`를 확인한다. 둘 다 준비되어야 `ready`가 참이다. 확인 자체가 실패하면 오류를 해결하기 전까지 전송하지 않는다.
2. 필수 PNG에 `png-adoption-unbound`가 표시되면 기존 검증본의 사용자 채택 기준과 기술 검사 기준을 지정한다. 검증된 JSON 배열에는 각 파일의 저장소 상대 경로 `path`, `sha256`, 32자리 소문자 16진수 `run_id`가 필요하다. 같은 폴더의 시트 목록은 `id`에 `.png`를 붙여 경로로 쓰며 `hash`와 `credits.run`도 읽는다. 목록의 승인 문구로는 채택을 인정하지 않는다.
3. 리드가 **기존 사용자 승인 범위가 표시된 모든 파일과 실행 ID에 해당하는지** 채택 당시 기록과 대조한다. 무관한 화면 승인이나 일부 파일만 승인한 경우 연결하지 않는다. 아래 예의 AC 번호와 경로는 실제 기록에 맞춘다.

```powershell
$consult = "$HFGS/scripts/consult.mjs"
$binding = @("bind-png", "--task", $taskId, "--index", "Game.Godot/Swordsman/sheets.json", "--human", "AC4", "--technical", "AC1")
node $consult @binding
# 검토한 목록의 id를 $bindingId에 넣어 한 번만 연결한다.
node $consult @binding --confirm-integration $bindingId
node $consult preflight --task $taskId
```

4. 연결 기록은 스튜디오 홈의 `review-png-v1`에 별도로 보관한다. 검증 ID, 기존 사용자 기록, 전결, 기술 검사 결과는 변경하지 않는다. 확인과 연결은 외부 호출이나 차감 없이 진행된다. 기존 검토가 없고 사전 검사가 통과하면 `node $consult review --task $taskId`로 재개한다. 수동 화면 목록을 사용한 경우 사전 검사와 검토에 같은 `--evidence`를 지정한다. 판정과 지적을 처리하고 `task.mjs finish`를 실행한다.
5. 검토 묶음에는 PNG별 경로, 추가·교체, 바이트 수, 크기·색 형식, SHA-256, 실행 ID, 채택·기술 검사 기준 및 연결 해시가 들어간다. 원본 PNG와 로컬 확인 기록 원문은 첨부하지 않는다. 검토자가 보는 범위는 `integration-only`다. 검증본이 바뀌면 M18.1이 재검증한 연결만 이어 쓴다.

## 리뷰

자동 리뷰가 없을 때 verify가 출력하는 `consult.mjs review --task <task_id>`를 돌린다(셸 무관). 저장소·기준 커밋·수용 기준·정적 검사·수용 검사는 verify가 남긴 작업 기록에서 읽는다. 리뷰어(기본 Codex)는 작성자의 요약·주장 없이 diff, 바뀐 파일, 스크립트가 직접 돌린 검사 결과만 본다. 지적마다 `consult.mjs dispose <보고서> F1=act "F2=dismissed:이유"`로 처분을 남기고, act는 고쳐서 다시 verify → review. Argon이 쓴 글은 `--author agy --author-model gemini-4-argon-high`로 적는다(Claude가 다른 계열이므로 리드가 직접 보거나 `--reviewer codex`). 사람이 확인할 기준(소리, 보이는 모양)이 있으면 판정이 `decision`으로 끝난다. 사용자가 실행해 확인하면 같은 dispose에 `"AC5=confirmed:들어 봄"`(아니면 `"AC5=rejected:이유"`)을 남긴다. 리뷰가 도는 동안에는 같은 저장소의 파일을 고치지 않는다(바뀌면 consult가 답을 버린다). 다음 작업은 이 작업의 커밋을 사용자에게 물은 뒤 start한다. 커밋하지 않은 앞 작업의 변경은 다음 리뷰 diff에 섞여, 리뷰어가 남의 변경으로 판단한다(예: 규칙만 고친 작업의 `no_visual_check`를 다음 작업의 화면 변경 때문에 틀렸다고 봄).

기존 보고서에서 시각 관찰만 요구한 기준에 검토자가 `AC3: HUMAN_CONFIRMATION_REQUIRED`처럼 정확한 코드로 사용자 확인을 요청했다면, 같은 검증본의 해당 기준에 리드의 유효한 PNG 관찰과 사용자의 명시적 확인 처분이 모두 있어야 한다. 두 기록이 이미 있으면 원본 보고서를 유지하고 `task.mjs finish`부터 다시 실행한다. 기술적 차단이나 미해결 중대 지적은 별도로 해결한다.

- **리뷰:** `node $HFGS/scripts/consult.mjs review --task <task_id>`. verify가 이 명령을 출력하고, 리뷰는 verify를 통과한 작업 기록(그때의 plan과 `--base`)을 읽는다. 작업 밖에서 리뷰할 때만 `--repo $REPO --base <커밋> --criteria "AC1: ..." --check "<검사 명령>"`을 직접 쓴다. 기본 리뷰어는 작성자와 계열이 다른 첫 전문가다(Claude·Google 계열 리드면 Codex(Sol), Codex 리드면 Claude(Opus)). `--reviewer codex|claude|agy`로 바꾼다. 작성자와 같은 계열의 리뷰어는 거절한다. 리드가 아닌 모델이 쓴 변경이면 `--author codex|claude|agy|gemini`, agy가 썼으면 `--author-model`까지 적는다. pass면 종료 코드 0, 아니면 1. 근거가 부족한 redo는 별도로 표시하며 실행 계약의 완료 판정은 계속 차단한다. 용량 초과(`at capacity`)·과부하 같은 일시 오류는 한 번 다시 부르고, 또 실패하면 다른 계열로 바꾸라고 알린다(글쓰기도 같다).
- **처분:** `consult.mjs dispose <보고서> F1=act "F2=dismissed:이유"`(act, consider, noted, dismissed, contract_misread). 기각과 계약 오독에는 이유가 필요하다. `consult.mjs stats`가 리뷰어별로 쓸모 있는 지적 비율과 쓴 토큰·비용·시간을 보여 준다. 큰 변경의 리뷰나 긴 글은 `--timeout-minutes N`(1~120, 기본 리뷰 20·글 30)으로 호출 시간 제한을 늘린다.

## 글쓰기

- 글(`writer: argon`): 리드가 Google 계열(Antigravity, Gemini CLI)이면 plan이 작가 brief를 만들지 않고 리드가 직접 쓴다. 그 밖의 리드는 plan이 보여 주는 작가 brief(수용 기준 `success_criteria` 포함)를 파일로 저장해 `node $HFGS/scripts/consult.mjs write BRIEF.json --repo $REPO`로 Argon에게 맡긴다. 작가는 기준을 지키라는 지시를 받고, 못 지키면 메모에 적는다. 결과 글은 표준 출력으로, 새 용어(`new_terms`)와 작가 메모는 표준 오류로 나온다. 리드가 용어집·세계관과 맞는지 검수한 뒤 범위 안 파일로 쓴다. 새 용어는 사용자에게 물어 용어집에 넣을지 정한다(용어집은 검사 기준이라 이 작업 범위에서 고치지 않는다). 글을 새로 쓰지 않는 글 작업(이미 있는 대사 JSON을 `.dtl`로 변환만 하는 등)은 작업 파일에 `"writer": "none"`을 적어 brief를 뺀다. 대사 작업에 `"dtl_dir": "dialogue"`를 적으면 그 폴더의 `.dtl`이 지금 JSON의 변환 결과와 같은지도 자동 검사한다.
- **글쓰기:** `consult.mjs write <brief.json> --repo $REPO`. 기본 작가는 Gemini이고 `--writer claude|codex|agy|gemini-api`로 바꾼다. 리드가 Google 계열이면 작가를 정하지 않은 호출은 거절한다(리드가 직접 쓴다). brief는 `task`(필수), `kind`, `language`(기본 ko), `format`(markdown|json), `length`, `style`, `structure`, `context_docs`, `context_sections`. `task.mjs plan`이 글 작업의 brief를 만들어 준다. agy는 한 번에 2분 정도 걸린다.
- **대사는 JSON이 원본, Dialogic은 변환물.** 대사는 `design/schemas/dialogue.schema.json` 형식이다. 화자와 등장·퇴장 인물은 용어집 ID(Dialogic 캐릭터 파일 이름과 같음)이고, 화자가 없으면 서술이다. `enter`는 대사 앞, `exit`는 대사 뒤이고 `exit`는 선택지와 함께 쓸 수 없다. 대사에 Dialogic 문법 기호(`[ ] { } < >`, 선택지는 `|`도)를 쓰지 않는다. `.dtl`은 `tools/hfgs/dialogue-to-dtl.mjs`로 만들고 직접 고치지 않는다.

## Gemini 호출 경로

- 팀 배정은 `team.gemini_backend`가 공통 환경변수 `HFGS_GEMINI_BACKEND`보다 우선한다. 값은 `agy` 또는 `api`이고 기본은 `agy`다. 작업에서 만든 작가 brief에도 선택한 경로와 모델을 전달한다.
- 개별 작가는 `--writer agy` 또는 `--writer gemini-api`로 명시할 수 있다. 생략하거나 `--writer gemini`로 호출하면 brief와 공통 설정을 따른다. Google 계열 리드가 별도 작가를 호출할 때는 writer를 명시한다.
- **agy CLI**는 허용된 인증 환경에서 로컬 agy의 plan 모드와 sandbox를 사용한다. 기본 모델은 Gemini Argon(high)이다. CLI용 ID는 team.models.gemini 또는 --model로 변경한다.
- **Gemini API**는 `GEMINI_API_KEY`와 `HFGS_GEMINI_MODEL`을 환경에 설정한다. team.models.gemini나 --model에 API 모델 ID를 지정해도 된다. 키를 대화, 작업 JSON, 보고서에 기록하지 않는다. 요청은 [generateContent](https://ai.google.dev/api/generate-content)로 보낸다.
- `--effort low|medium|high`는 Gemini 2.5 Pro·Flash에 각각 1024/8192/24576 토큰 예산을 지정한다. Gemini 3 Flash Preview와 3.1 Pro Preview는 LOW/MEDIUM/HIGH, 3 Pro Preview는 LOW/HIGH만 매핑한다. 이는 Studio의 설정값이며 모델 가용성은 별도로 확인한다. 매핑이 없으면 `THINKING_UNSUPPORTED` 경고와 함께 해당 설정을 생략한다.
- `HFGS_GEMINI_THINKING_PROFILES`에 JSON 파일 경로를 지정하면 모델 ID별로 기본 설정을 교체하거나 추가한다. 예를 들어 `{"gemini-example":{"efforts":{"high":{"thinkingLevel":"HIGH"},"xhigh":{"thinkingLevel":"HIGH"}}}}`처럼 적는다. 각 단계에는 thinkingLevel 또는 음이 아닌 정수 thinkingBudget 하나만 지정한다. 잘못된 파일은 `INVALID_THINKING_PROFILE`로 중단한다.
- 검증된 vNext 작업은 `consult.mjs review --task <task_id> --reviewer auto`로 다른 계열의 설치된 Codex, Claude, 설정된 Gemini API 순으로 선택할 수 있다. 모델 계열 확인이 필요한 경우 기본 모델이 불명확한 후보는 건너뛴다. 자동 선택 시 --model을 생략한다. Gemini API는 키와 모델 ID가 모두 필요하며 검토 번들만 받는다. 직접 선택하려면 `--reviewer gemini-api`를 쓴다. agy는 허용된 조직 환경에서 명시적으로 선택한다.
- API 작가는 context_docs의 본문과 context_sections에 지정한 섹션을 전달받는다. 40KB를 넘는 문서는 섹션을 지정한다. 팀의 API 전문가는 team.context를 읽는다. 직접 파일을 열어야 하는 독립 리뷰는 CLI에 맡긴다.
- 경로 사이에 자동 재시도는 없다. 인증 또는 모델 설정이 잘못되면 선택한 경로를 확인한다.

## 한계와 MCP

- **작업 트리 비교의 한계:** 추적 파일은 git status와 diff로만 비교한다. assume-unchanged나 clean 필터로 git이 숨기는 변경은 잡지 못한다. 실수를 잡는 장치이지 의도적 우회를 막는 장치가 아니다.
- **MCP:** Codex는 사용자 설정의 MCP 서버(asset_pipeline 등)를 모두 끄고 부른다. Claude는 읽기 도구(Read, Glob, Grep)만 주고 MCP·셸·편집을 막아 부른다. agy는 실행 단위로 끌 수 없어 켜진 서버를 경고한다. 쓰기 도구가 있는 서버는 `agy mcp disable`로 꺼 두는 편이 안전하다.

## 검증 재사용과 리뷰 종료

실행 계약이 있는 작업의 `review --task`는 최근 60분 이내 통과한 `task verify`의 정적·수용 검사 결과를 재사용한다. 검증 전후 작업 트리가 같고 현재 검증 ID, 계획, 명령, 결과 해시, 런타임·환경, 루트와 하위 프로젝트의 의존성 잠금 파일과 설치 메타데이터가 일치해야 한다. 보고서의 `checks_reused`를 확인한다. 검증본 자체가 달라졌으면 새로 verify한다. 환경 변경, 만료 또는 이전 기록이면 전체 명령을 실행한다. `task verify` 자체는 항상 전체 검사를 실행한다. 예를 들어 `prototype/node_modules/.package-lock.json`의 생성·변경·삭제도 재검사를 유발한다. 디렉터리 링크와 설치된 개별 패키지 내부는 순회하지 않는다. 외부 서비스, 설치 폴더 내부 수동 편집 같은 미추적 입력에 의존하는 작업은 `HFGS_VERIFY_TTL_MINUTES=0`으로 재사용을 끈다.

리뷰 CLI의 준비 시간은 기본 30초이며 `HFGS_PROBE_TIMEOUT_SECONDS`로 1~60초를 지정한다. 설정값이 없으면 Codex MCP 목록 조회만 최초 조회와 비활성화 후 재확인에 각각 최대 90초를 허용한다. 어느 쪽이든 시간 초과 시 리뷰를 시작하지 않는다. 준비·인증 사전 검사와 요청 파일 작성 실패는 예산을 쓰지 않는다. CLI가 시작된 뒤 원격 전송 여부를 알 수 없으면 실패도 한 번으로 센다. 자동 재시도 역시 별도 시도다.

- `blocker`(Critical)와 `major`는 수정 후 verify와 독립 리뷰를 다시 실행한다. 오탐은 재현 근거와 함께 `dismissed` 또는 `contract_misread`를 기록한다. 차단된 수용 기준이 남으면 완료할 수 없다.
- `minor`는 리드가 판단한다. 수정하면 `act`, 후속 작업이면 `noted` 또는 근거가 있는 `consider`를 쓴다. `nit`는 미처분이어도 후속 목록에 자동 등록한다. PASS라도 기존 증거·승인 조건이 모두 충족되어야 finish가 DONE을 반환한다.

## 실행 증거를 첨부하는 리뷰

게임 저장소 **밖**에 전용 폴더를 준비한다. 저장 데이터, 사용자 입력, 비밀값이 화면에 보이지 않는지 사람이 먼저 확인한다. 자동으로 화면 속 글자를 지우지 않는다. 파일과 수신 경로를 제시하고 사용자가 전송을 승인한 매니페스트의 SHA-256을 사용한다. 승인한 뒤 파일이나 수신 경로가 달라지면 새 승인을 받는다.

```json
{
  "verification_id": "<현재 verify ID>",
  "reviewer": "gemini-api",
  "sanitized": true,
  "files": [
    {"path":"screenshots/desk.png","sha256":"<파일 SHA-256>"},
    {"path":"performance.json","sha256":"<파일 SHA-256>"}
  ]
}
```

### M19 구조화 검토

새 검토의 `review_format`은 2다. `blocking_criteria`의 각 항목에 수용 기준 ID, 분류, 쌍 번호, 설명을 기록한다. 설명은 표시용이며 승인과 종료의 근거로 해석하지 않는다.

```json
{"criterion":"AC4","category":"HUMAN_CONFIRMATION","pair":0,"description":"사용자가 선택한 화면 확인"}
```

| 분류 | 처리 |
|---|---|
| `HUMAN_CONFIRMATION` | 계약상 사용자 판단은 유효한 로컬 확인을 조회한다. 시각 전용 기준은 직접 관찰과 동일 검증본의 사용자 확인 처분이 모두 필요하다. |
| `IDENTITY_CHECK` | 해당 AC에 명시한 프로젝트 승인과 실제 파일·맥락의 지문을 대조한다. 계약에 없는 동일성 판정은 허용하지 않는다. |
| `EVIDENCE_MISSING` | 번호가 있는 화면 쌍의 경우 원래 목록과 연결된 현재 화면을 확인한 뒤 기존 보완 절차를 따른다. 그 외 누락은 보류한다. |
| `TECHNICAL_DEFECT` | 기술 결함으로 처리한다. 사용자 확인으로 해제하지 않는다. |
| `UNKNOWN` | 판단 근거를 더 확인할 때까지 보류한다. |
| `ADVISORY` | 일반 개선 제안은 minor·nit 지적에 기록하고 후속 목록에 남긴다. 차단 목록에 권고가 들어오면 판정 모순으로 보류한다. |

쌍 번호는 비교 증거가 누락된 경우에만 양수이며 그 외에는 0이다. `redo`, 미해결 중대 지적, 거절, 서로 다른 검증본은 계속 차단한다. 새 응답에 자유 문장만 담긴 차단 목록은 수용하지 않는다. 기존 보고서는 원본을 보존하고 [재판정](task.md#m19-승인과-재판정)으로 확인한다.

`consult.mjs preflight`의 `ready`는 전송 준비 여부다. `completion`은 현재 증거로 예상한 종료 상태와 남은 조건이다. 외부 검토가 아직 없으면 전송 준비가 끝나도 종료 조건이 남아 있다. 검토 직전에 파일과 승인 상태를 다시 확인한다. 일반 검토 요청에는 AC별 담당 범위와 사용자 판단의 확인 상태만 추가하며 장부·대화·승인 근거·맥락 파일 목록은 추가하지 않는다. 보완 검토는 요청받은 화면 쌍만 보낸다.

### M18.2 화면 쌍과 보완 검토

화면을 비교할 때는 아래처럼 `files`에 두 항목을 연속으로 둔다. 역할을 포함한 최종 목록의 SHA-256을 확인한다. 일반 단일 화면 목록도 그대로 사용할 수 있다.

```json
[
  {"path":"screenshots/a.png","sha256":"<첫 촬영 해시>","pair":1,"role":"adopted","scene":"transition","viewport":[1280,720],"ac":["AC3","AC4"]},
  {"path":"screenshots/b.png","sha256":"<두 번째 촬영 해시>","pair":1,"role":"current","scene":"transition","viewport":[1280,720],"ac":["AC3","AC4"]}
]
```

- 첫 화면은 채택본 `adopted` 또는 비교용 대안 `reference`, 두 번째는 현재 촬영본 `current`다. 대안을 채택본으로 취급하지 않는다. 각 쌍은 1~999 사이의 고유 번호를 쓰고 장면·실제 PNG 해상도·기준이 일치해야 한다. `ac`는 visual 또는 human 기준 한 개나 최대 8개의 배열이다.
- `scene`은 battle, transition, hud, menu, results, dialogue, gameplay, dense, late, handoff 중 하나다. 두 촬영이 같은 바이트여도 서로 다른 파일로 기록한다. 같은 파일을 두 번 등록할 수 없다. 외부에는 프레임 번호, 해시와 제한된 분류만 표시한다. 자유 문구나 원본 경로를 라벨에 적지 않는다.
- 기존 형식의 `AC3: PAIR_EVIDENCE_REQUIRED P1`은 비교 증거 누락, `AC3: HUMAN_CONFIRMATION_REQUIRED`는 사용자 판단 요청이다. 결함과 섞인 문장이나 임의의 서술은 보완 대상으로 자동 분류하지 않는다. 구형 보고서에서는 알려진 C안 AC3·AC4 문구 두 개가 정확히 함께 있는 경우에만 쌍 번호를 미지정으로 둔다.
- `finish`가 `PAIR_EVIDENCE_REQUIRED`를 반환하면 `supplement.parent`, `needs`, 표시된 경우 `card_remaining`을 확인한다. 남은 한도가 없으면 발송을 중단한다. 단독 작업은 아래 M18.3 절차로 보완 예산을 요청할 수 있다. 기존 사용자 확인, 원 판정 수정, 전체 검토 반복으로 대체하지 않는다.

**보완은 자동 발송하지 않는다.** 유효한 M18 전결과 원래의 검증 ID·모델·프로젝트·카드 예산을 유지한다. 별도 목록 최상위에 `"supplement_of":"<parent 전체 해시>"`를 추가하고 요청받은 채택본과 현재 촬영본만 넣는다. 기존 쌍 번호가 있으면 현재 화면의 해시와 장면·해상도를 그대로 유지한다. 원본 에셋, 지표 JSON, 다른 쌍과 코드 묶음은 보내지 않는다.

```powershell
$consult = "$HFGS/scripts/consult.mjs"
$scope = @("--task", $taskId, "--supplement-of", $parent, "--evidence", $manifest)
node $consult preflight @scope
# 사용자가 새 목록과 보완 1회를 명시적으로 승인한 뒤에만 실행
node $consult supplement @scope --approve-evidence $approvedSha256
node "$HFGS/scripts/task.mjs" finish $taskFile --repo $repo --json
```

사전 검사에서 보완 동의 전에는 `TRANSFER_APPROVAL_REQUIRED`가 정상이다. 보완은 별도 파일과 발송 장부에 기록하며 자동 재시도하지 않는다. 동일 원판정에는 한 번만 발송할 수 있다. 차단 문구와 지적이 없는 보완 PASS만 화면 누락을 해소한다. 기존 지적 처분·기술 검사·사용자 확인 요건은 그대로 적용된다.

### M18.3 단독 작업의 보완 예산 1회

작업표와 캠페인이 없는 단독 작업에서 카드 한도를 모두 사용했고 프로젝트 전결에 잔여 한도가 있을 때만 적용한다. 원 계약과 검증본, 원판정, 기존 호출 기록을 유지한다. `$parent`에는 `finish`의 `supplement.parent` 전체 해시를 쓴다.

```powershell
$target = @("--task", $taskId, "--supplement-of", $parent)
node $consult budget-request @target
# 검증 ID, 원판정, 대상 AC, 수신 모델, 기존 사용량과 추가 1회를 사용자가 확인하고 승인한 뒤에만 실행한다.
# $requestId는 사용자가 승인한 요청의 id 전체 값이다.
node $consult budget-approve @target --approve-budget $requestId
node $consult budget-status @target
```

요청과 조회는 예산을 변경하지 않는다. 승인은 기존 호출 디렉터리의 `pair-supplement.json`에 한 번만 기록한다. `card_limit`은 원래 한도이고 `card_spent`는 보완을 포함한 사용량이다. `card_remaining`에 반영된 추가 1회는 같은 검증본과 원판정의 지정된 화면 쌍에만 쓴다. 일반 검토와 다른 검증본에 사용할 수 없으며 프로젝트 한도도 늘어나지 않는다.

**예산 승인 후에도 발송에는 별도 동의가 필요하다.** M18.2 절차에 따라 새 보완 목록으로 사전 검사를 하고 사용자에게 실제 목록과 1회 발송 동의를 받은 뒤 승인한 목록의 SHA-256을 `--approve-evidence`에 넣는다. 로컬 대조 자료나 기존 전송 동의로 대체하지 않는다. 발송 후 실패해도 추가 1회는 소진된다.

### 전송 전에 확인

`task.mjs verify`가 실행 계약의 외부 리뷰에 대해 출력하는 `preflight_command`로 먼저 점검한다. M18 전결이 없고 자동 선택을 썼다면 실제로 표시된 수신처와 모델을 확인하고 동일한 수신처로 전송 동의를 받는다. 이 단계는 모델을 호출하거나 호출 예산을 차감하지 않는다.

```sh
node "$HFGS/scripts/consult.mjs" preflight --task M0-28 --reviewer gemini-api --evidence /external/review-evidence/manifest.json
```

- `local`은 검증 ID가 일치하는 관찰과 사용자 결정이다. 사용자 확인 원문, 로컬 경로와 검사 로그를 검토 증거로 보내지 않는다. `external`에서 자동 검사 수와 통과 수, 첨부 이미지 수, 총 파일 수와 바이트, 목록 해시를 확인한다.
- 필수 `visual`은 기록한 PNG와 SHA-256이 일치하는 첨부가 필요하다. 필수 `human`은 사용자가 확인한 관찰, `playtest`는 변경되지 않은 관찰 파일이 있어야 한다. 확인되지 않은 항목은 `missing`에 표시된다.
- 화면 채택과 외부 전송 동의는 별개다. 목록의 해시를 계산하는 것만으로 동의가 기록되지 않는다. 전결이나 개별 승인 전에는 `TRANSFER_APPROVAL_REQUIRED`와 종료 코드 1이 정상이다. 개별 동의 경로에서는 사용자가 승인한 해시만 `--approve-evidence`에 넣는다. 사전 확인을 건너뛰어도 실제 리뷰가 전송 직전에 다시 검사한다.

```sh
node "$HFGS/scripts/consult.mjs" review --task M0-28 --reviewer gemini-api --evidence /external/review-evidence/manifest.json --approve-evidence <승인된-매니페스트-SHA256>
```

- 파일은 최대 12개다. `screenshots/`와 `gameplay/`의 RGB·RGBA PNG 프레임 합계는 15 MB 이하다. Claude Code, Gemini API 또는 번들·시각 입력을 검증한 조직용 agy에서만 이미지를 전달한다. agy는 최대 3장이며 `HFGS_AGY_BUNDLE_VERIFIED_VERSION`과 `HFGS_AGY_VISION_VERIFIED_VERSION`이 실제 버전과 일치해야 한다. 지원하지 않는 경로는 호출 전에 중단한다.
- Claude를 사용하려면 매니페스트의 `reviewer`와 명령의 `--reviewer`를 모두 `claude`로 지정하고 해당 매니페스트를 승인받는다. 승인한 PNG는 장당 최대 5 MB이며 CLI 표준 입력으로 전달한다. 이미지 리뷰에는 `--input-format stream-json`과 `--no-session-persistence`를 지원하는 Claude Code가 필요하다. 이미지 없이 실행하면 기존 텍스트 경로를 사용한다.
- 모든 리뷰어에게 `performance.json`, `browser-results.json`, `acceptance-results.json`을 전달할 수 있다. 파일별 16 KiB 이내의 평면 객체만 허용한다. 키는 `fps`, `fps_p95`, `frame_ms`, `load_ms`, `memory_mb`, `passed`, `failed`, `skipped`, `AC1` 같은 수용 기준 ID이며 값은 숫자 또는 불리언이다. 예시는 `{"fps":60,"load_ms":830}`이다.
- 첨부 자료는 리뷰를 돕는다. 필수 관찰 기록과 사용자 확인을 별도로 남긴다.
