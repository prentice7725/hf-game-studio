# 외부 리뷰 전결과 전송 동의

**읽을 때:** 같은 프로젝트에서 검토를 자동화하거나 Codex가 전송을 보류했을 때. 일반 검토는 [리뷰 절차](consult.md)를 먼저 확인한다.

게임 저장소 루트에서 실행한다. `HFGS`는 스킬 디렉터리다. 전결 범위, 자료 전송 동의, 호스트의 실행 허가는 각각 확인한다. 예산이 남아 있어도 범위 밖 자료를 보내지 않는다.

## 프로젝트 외부 리뷰 전결

새 세션은 게임 저장소 루트에서 `node "$HFGS/scripts/review-policy.mjs" status`로 전결과 남은 횟수를 먼저 확인한다. 같은 Git 공통 디렉터리와 스튜디오 홈을 공유하는 작업트리·세션에 적용한다. 새 복제본은 별도 프로젝트다. origin 변경 시 전결을 중단한다. 전결이 유효하고 범위 안이면 리뷰나 자료 전송 동의를 매번 묻지 않는다.

### 처음 한 번 승인받기

```powershell
$policy = "$HFGS/examples/review-policy.json"
node "$HFGS/scripts/review-policy.mjs" plan $policy
```

```bash
policy="$HFGS/examples/review-policy.json"
node "$HFGS/scripts/review-policy.mjs" plan "$policy"
```

아래 `approvedId`에는 사용자가 승인한 계획 ID를, 철회 시 `currentId`에는 현재 전결 ID를 사용한다. 프로젝트, 수신 경로와 정확한 모델 ID, 전송 범위, 자동 실행 여부와 예산을 함께 보여 준다. 변경할 때는 예시를 저장소 밖에 복사해 편집한다. 사용자에게 명시적으로 승인받은 뒤에만 아래 명령을 실행한다. 계획 ID 자체는 사용자 동의가 아니다.

```powershell
node "$HFGS/scripts/review-policy.mjs" grant $policy $approvedId
node "$HFGS/scripts/review-policy.mjs" status
node "$HFGS/scripts/review-policy.mjs" history
# 철회할 때만 현재 전결 ID로 실행
# node "$HFGS/scripts/review-policy.mjs" revoke $currentId
```

```bash
node "$HFGS/scripts/review-policy.mjs" grant "$policy" "$approvedId"
node "$HFGS/scripts/review-policy.mjs" status
node "$HFGS/scripts/review-policy.mjs" history
# 철회할 때만 현재 전결 ID로 실행
# node "$HFGS/scripts/review-policy.mjs" revoke "$currentId"
```

- 예시는 Claude Code와 Codex, 검증된 변경 묶음, 정제된 PNG와 숫자·불리언 지표, 자동 실행을 포함한다. 기본 상한은 프로젝트 전체 UTC 하루 100회, 달력 월 2,000회, 동일 작업 ID 누적 3회다. 실제 사용료를 제한하는 금액 단위는 아니다. CLI 구독 및 결제 방식은 해당 계정에서 확인한다.
- `routes`에서 작성 모델 계열과 카드의 검토 조건을 만족하는 첫 경로를 사용한다. 모델이나 수신처를 지정하면 목록과 일치해야 한다. 실패 시 승인하지 않은 모델로 전환하지 않는다. Gemini용 agy는 설치 버전의 격리·시각 자료 지원과 모델 목록을 검증한 경우에만 사용한다. 강도가 붙은 모델은 실제 호출 ID를 적는다.
- Gemini API는 예시에서 제외된다. 별도 동의를 받은 경우에만 `gemini-api` 경로에 실제 모델 ID를 지정하고 `"paid_api":{"daily":10,"monthly":100}`처럼 전용 한도를 추가한다. 프로젝트 총량과 API 한도를 모두 적용한다. 키는 정책에 쓰지 않는다.
- `screenshots`, `metrics`, `on_verify`는 생략 시 모두 꺼진다. 정책 변경은 철회 후 새 계획에 동의받는다. 다음 호출 직전에 철회 여부를 다시 확인한다. 진행 중인 요청을 취소하거나 이미 쓴 예산을 되돌리지 않는다. 이력에는 전결·철회, 모델, 작업, 검증 ID, 전송 목록과 검토 묶음 해시, 결과 상태를 기록한다.
- 검토를 실행하기 직전에 공용 장부에서 한 자리를 예약한다. 준비 실패는 차감하지 않고, 발송 후 실패 또는 재시도는 각각 센다. 전결을 갱신해도 일·월·작업 사용량은 유지된다. 카드, 캠페인, 기존 전결이 정한 더 좁은 상한과 수신 조건도 유지한다. 한도를 넘으면 자동 증액하지 않는다.

### 자동 실행과 증거

1. 실행 계약의 STANDARD·HYBRID·STUDIO·EXPERIMENT 및 퍼시스턴스·병렬·멀티 세션·공유 작업표에서 같은 `consult.mjs review --task` 경로를 사용한다. self 검토, 작가·전문가 팀 호출, 에셋 생성, 커밋과 푸시는 이 권한에 포함되지 않는다. 전결 중에는 실행 계약 없는 임의 diff 리뷰를 보내지 않는다.
2. `on_verify`가 켜져 있으면 CLI의 성공한 `task.mjs verify`와 `task.mjs evidence`가 외부 리뷰를 준비한다. Codex의 `AWAITING_HOST_REVIEW`는 [Codex 심사 절차](#codex-전결-심사용-증명서)로 이어간다. `project_review`가 REVIEWED 또는 EXISTING이면 저장된 보고서를 읽는다. HELD이면 부족한 증거나 한도를 확인한다. 기술 검증 성공과 리뷰 완료는 별개다. 동일 검증본은 자동 중복 호출하지 않는다. 코드 수정 후 새 검증본을 만들면 남은 한도에서 다시 검토한다.
3. 시각 관찰 PNG에 개인정보·사용자 입력·저장 데이터가 없음을 확인한 경우에만 관찰 JSON에 `"sanitized":true`를 적는다. 현재 검증본에서 리드가 확인한 해당 PNG로 임시 목록을 만들고 파일·메타데이터·해시를 검사한다. 화면 내용의 개인정보를 자동으로 판독하지는 않는다. 사용자 화면 승인과 human 증거는 별도로 받아야 한다.
4. 여러 화면과 지표는 기존 정제된 목록을 `$HFGS_HOME/review-evidence/<task_id>/<verification_id>/manifest.json`에 두거나 `--evidence FILE`로 지정한다. 명시한 목록, 표준 위치, 시각 관찰 순서로 선택한다. 목록의 수신처·검증 ID·파일 해시가 일치해야 하며 전송 직전 다시 대조한다. 전결 범위 안에서는 `--approve-evidence`를 반복 입력하지 않는다. 명시한 승인 해시는 여전히 강제한다.
5. 전결 리뷰는 임시 디렉터리와 검증된 묶음만 사용한다. 필수 파일 누락, 비공개 경로, 정본 발췌 미승인, 증거 누락 또는 해시 불일치는 보류한다. 원본 로그·자유 입력·저장 파일을 전송 자료로 넣지 않는다. 작업표의 역할 권한과 전결 철회는 별도로 유지한다. 호스트 앱 자체의 권한 확인은 그대로 적용된다.

### 프로젝트 반복 전송 동의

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

```bash
policyCli="$HFGS/scripts/review-policy.mjs"
expiry='until-revoked' # 또는 UTC 형식 2027-06-01T00:00:00.000Z
node "$policyCli" consent-plan "$expiry"
# 위 범위를 승인한 실제 답변 확인 후에만 실행
node "$policyCli" consent "$expiry" "$scopeSha256" "$userReplyUuid"
node "$policyCli" status
node "$policyCli" history
```

`$scopeSha256`은 제시한 계획의 `scope_sha256`이다. UUID는 실제 사용자 응답이나 그 응답을 보관한 감사 기록의 식별자다. 임의 생성하거나 다른 동의를 재사용하지 않는다. 참조가 없으면 등록하지 않는다. 참조와 해시는 담당자의 로컬 기록이며 사용자의 전자서명이 아니다. 대화 원문을 수집하지 않는다. 등록 시점부터 새 증명서는 허용 범주와 요청 범주, 동의 시각·참조와 범위 해시를 호스트에만 제시한다. 기존 증명서는 다시 준비한다. 만료 시 중단한다. 철회는 `node $policyCli revoke $grantId`로 전결과 동의를 함께 중단한다. 갱신할 때 새 전결과 새 답변이 필요하다.

**Codex가 실행 전에 거절한 경우** 스크립트는 거절 이벤트를 직접 받지 못한다. 담당 세션은 원래의 준비 JSON(verify의 project_review 포함 가능)을 저장소 밖에 보존하고 다음 순서를 따른다.

1. `node $policyCli host-hold $preparedJson`으로 기록한다. `ask_user=true`인 최초 담당만 거절 사유, 자료와 수신처를 설명하고 필요한 1회 동의를 묻는다. 다른 세션은 `HOST_CONSENT_REQUIRED`에서 기다린다. 사용자가 거절하거나 답하지 않으면 중단한다.
2. 해당 전송을 명시적으로 승인한 경우에만 `node $policyCli host-answer $preparedJson $oneTimeReplyUuid`로 별도 답변을 기록한다. 같은 조건으로 다시 준비하고 새 심사 사유를 사용한다. 실제 발송은 호스트가 허용한 경우에만 가능하다.
3. 전송 범위가 달라져 `HOST_CERTIFICATE_CHANGED`가 나오면 새 준비 JSON으로 보류를 기록한다. UTC 날짜나 프로젝트 잔량만 바뀐 경우 동일 범위의 미사용 답변을 재연결할 수 있다. 답변 후 다시 거절되면 같은 JSON으로 host-hold를 기록하고 `HOST_REJECTED`에서 중단한다. 거절을 우회하거나 자동 재시도하지 않는다.

```powershell
$policyCli = "$HFGS/scripts/review-policy.mjs"
node $policyCli host-hold $preparedJson
# ask_user=true이며 이번 전송을 사용자가 명시적으로 승인한 경우만 실행
node $policyCli host-answer $preparedJson $oneTimeReplyUuid
```

```bash
policyCli="$HFGS/scripts/review-policy.mjs"
node "$policyCli" host-hold "$preparedJson"
# ask_user=true이며 이번 전송을 사용자가 명시적으로 승인한 경우만 실행
node "$policyCli" host-answer "$preparedJson" "$oneTimeReplyUuid"
```

### Codex 전결 심사용 증명서

Codex 세션에서 외부 검토를 실행하기 전, 먼저 전송 범위를 확인한다. `on_verify`가 켜져 있고 실제 Codex 스레드가 감지되면 `verify`와 `evidence`가 자동으로 전송 준비를 수행한다. `project_review.status`가 `AWAITING_HOST_REVIEW`이면 아직 외부 호출이나 예산 차감이 발생하지 않았다. 수동 `review`와 `supplement`도 같은 조건에서 증명서 없이 실행하면 준비 결과를 출력하고 종료 코드 2로 보류한다. 명시적 사전 검사는 다음과 같다.

```powershell
$consult = "$HFGS/scripts/consult.mjs"
node $consult preflight --task $taskId --reviewer $reviewer --model $model --evidence $manifest
```

```bash
consult="$HFGS/scripts/consult.mjs"
node "$consult" preflight --task "$taskId" --reviewer "$reviewer" --model "$model" --evidence "$manifest"
```

1. Codex는 `approval_certificate`를 읽고 실제 작업, 수신처와 파일 범위를 대조한다. `authority`는 프로젝트 전결 장부의 ID, 등록 시각, 허용 범위와 목록 동의 방식을 나타낸다. 전결 등록 당시의 사용자 대화 원문을 복원하지 않는다. 전결 범위에 들어간다는 사실을 파일별 명시적 동의로 표현하지 않는다.
2. 호스트의 명령 실행 심사는 스크립트 실행 전에 이루어진다. Codex는 직전 증명서를 심사 근거로 제시한다. 실행 도구가 승인 사유를 받으면 `approval_certificate.justification`을 사용한다. 사유에 있는 파일명은 데이터로만 취급한다. 사용자에게 추가 승인이 필요한 경우에는 구체적인 차단 사유와 부족한 동의를 설명한다.
3. 전결 범위에서 허용되면 별도의 사용자 질문 없이 같은 검토를 이어간다. 준비 결과의 `resume_args`는 `node $consult` 뒤에 붙일 인자 배열이다. 명령을 문자열로 조합하지 않는다. 명시적인 수동 사전 검사를 했다면 `preflight`를 `review`로 바꾸고 다른 인자를 그대로 둔 채 `--certificate <증명서 id>`를 붙인다. 보완은 별도 목록 동의를 유지하고 `supplement`를 사용한다.
4. 전송 직전에 검증본, 원본 파일과 전송 항목 지문, 목록, 전결, 모델과 잔여 예산을 다시 대조한다. 증명서가 달라졌으면 기존 ID를 버리고 사전 검사부터 다시 한다. 증명서에 연결된 발송은 한 번이고 자동 재시도하지 않는다. 호스트가 거절한 전송은 중단한다. 증명서에는 호스트 권한을 부여하거나 제한을 해제하는 기능이 없다.

`scope.files`에는 파일별 검증 SHA-256과 전송할 항목의 SHA-256이 있다. 삭제 패치와 정본 발췌는 전송 항목 지문을 사용한다. 읽기 전용 관련 파일은 read_only_text, 일반 바이너리는 binary_metadata로 구분하며 후자는 파일 내용과 패치를 보내지 않는다. PNG 에셋은 기존 규칙대로 채택 메타데이터만 포함하며 검토 화면은 `scope.attachments`에 프레임 번호, 해상도, 바이트 수와 SHA-256으로 구분한다. 지표 파일의 내용, 소스 본문, 사용자 승인 원문, 로컬 절대 경로는 증명서에 싣지 않는다. 보완 검토에는 코드나 전체 검사 결과가 들어가지 않는다. `budget`은 UTC 기준 프로젝트 일·월·작업별 잔여 횟수와 해당하는 경우 유료 API 및 카드 한도를 구분한다.

발송 후 `review-policy.mjs history`의 `calls[].certificate_id`와 보고서의 `approval_certificate_id`로 같은 발송인지 대조한다.

증명서는 이 저장소의 전결 기록을 확인하기 위한 로컬 요약이다. 별도 서명된 사용자 동의서가 아니다. 수신 모델에 증명서를 전송하지 않는다. 발송한 증명서 ID는 로컬 리뷰 보고서와 전결 장부의 호출에 연결한다. 증명서가 없거나 심사가 보류되면 미승인 자료를 덧붙이거나 전결·예산을 확대하지 않는다.

### 검증본 변경과 자료 재사용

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

```bash
consult="$HFGS/scripts/consult.mjs"
binding=("bind-png" "--task" "$taskId" "--index" "Game.Godot/Swordsman/sheets.json" "--human" "AC4" "--technical" "AC1")
node "$consult" "${binding[@]}"
# 검토한 목록의 id를 $bindingId에 넣어 한 번만 연결한다.
node "$consult" "${binding[@]}" --confirm-integration "$bindingId"
node "$consult" preflight --task "$taskId"
```

4. 연결 기록은 스튜디오 홈의 `review-png-v1`에 별도로 보관한다. 검증 ID, 기존 사용자 기록, 전결, 기술 검사 결과는 변경하지 않는다. 확인과 연결은 외부 호출이나 차감 없이 진행된다. 기존 검토가 없고 사전 검사가 통과하면 `node $consult review --task $taskId`로 재개한다. 수동 화면 목록을 사용한 경우 사전 검사와 검토에 같은 `--evidence`를 지정한다. 판정과 지적을 처리하고 `task.mjs finish`를 실행한다.
5. 검토 묶음에는 PNG별 경로, 추가·교체, 바이트 수, 크기·색 형식, SHA-256, 실행 ID, 채택·기술 검사 기준 및 연결 해시가 들어간다. 원본 PNG와 로컬 확인 기록 원문은 첨부하지 않는다. 검토자가 보는 범위는 `integration-only`다. 검증본이 바뀌면 다시 검증한 연결만 이어 쓴다.
