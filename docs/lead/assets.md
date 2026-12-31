# 애셋(이미지, 효과음)

## 반입 뒤 검증

`asset_pipeline` 작업은 `pick`으로 사용자가 채택한 뒤 검증한다. 파일 규격 검사에 더해 작업·매니페스트·실행 ID·후보·승인 기록과 실제 파일의 SHA-256을 확인한다. `ASSET_PICK_REQUIRED`이면 해당 작업의 반입 기록부터 확인한다. `ASSET_PICK_INVALID`이면 기존 후보와 대상 파일, 영수증을 대조한다. 영수증을 수기로 만들지 않는다.

승인된 최근접 축소본도 모든 픽셀이 원본에서 같은 방식으로 샘플링되어야 한다. `ASSET_PICK_PIXEL_MISMATCH`이면 올바른 축소본을 다시 준비한다. 전송 승인과 이미지 채택은 별개의 절차다.

리드가 필요할 때 읽는 문서다. 언제나 필요한 것은 [SKILL.md](../../SKILL.md)에 있다. `HFGS`는 스킬 디렉터리, `REPO`는 게임 저장소다.

**읽을 때:** `art-image`·`art-edit`·`sfx` 작업을 할 때.

## Claude Code MCP

Claude 호스트에서는 명시적인 HFGS_ASSET_MCP를 우선한다. 그 외에는 `--repo`가 가리키는 게임 루트의 로컬 등록(~/.claude.json의 projects), 승인된 프로젝트 .mcp.json, 사용자 등록 순으로 stdio 서버를 찾는다. 로컬 등록은 해당 루트에서 `claude mcp add`로 등록한 설정이다. 다른 프로젝트의 로컬 등록을 빌려 쓰지 않는다.

저장소의 .mcp.json은 Studio가 서버를 직접 실행하므로 두 가지를 확인한다.

1. Claude에서 해당 서버의 사용을 승인한다. 다음 위치 중 하나의 `enabledMcpjsonServers`에 서버 이름이 있어야 한다. 같은 이름이 어느 한 곳에서라도 `disabledMcpjsonServers`에 있으면 거부한다.
   - `~/.claude.json`의 해당 게임 프로젝트 항목
   - `~/.claude/settings.json` 또는 `CLAUDE_CONFIG_DIR`의 사용자 settings.json
   - Git에서 추적하지 않는 게임의 `.claude/settings.local.json` (Git이 무시한 파일 포함)

   저장소의 `.claude/settings.json`, Git에 추가하거나 커밋한 로컬 설정, 추적 여부를 확인할 수 없는 로컬 설정은 거부에만 사용한다. 해당 서버 이름이 이 설정의 `disabledMcpjsonServers`에 있으면 사용자 승인이 있어도 `CLAUDE_MCP_DISABLED`로 중단하며 다른 등록으로 넘어가지 않는다. 다른 서버 이름의 거부는 영향을 주지 않는다.

   `CLAUDE_MCP_INVALID_SETTINGS`가 나오면 게임의 `.claude`와 설정 파일이 링크가 아닌 실제 디렉터리와 일반 파일인지, 설정이 유효한 JSONC이며 허용·거부 목록이 서버 이름의 배열인지 확인한다.
2. 실제 command, args, env와 실행 대상을 검토하고 사용자에게 확인한 뒤 **그 파일의 SHA-256**을 `HFGS_CLAUDE_MCP_SHA256`으로 해당 실행에만 전달한다. PowerShell에서는 `Get-FileHash -Algorithm SHA256 .mcp.json`의 Hash를 소문자로 사용한다. 해시 오류의 값을 자동으로 승인하지 않는다. 설정이 바뀌면 다시 검토한다.

지원되지 않는 승인 방식은 신뢰한 명령을 Claude의 프로젝트별 로컬 설정에 등록하여 사용한다. 서버 실행 승인은 후보 채택·실험 동의·픽셀 검수·파일 해시 승인을 대신하지 않는다. [Claude MCP 범위](https://code.claude.com/docs/en/mcp)

## 장기 배치와 세션 재개

생성 전에 전체 작업 목록과 후보 수, 실험 워크플로 사용 여부를 확인한다. 배치 파일의 `tasks`에는 배치 파일이 있는 폴더를 기준으로 작업 JSON 경로를 적는다. 작업 ID와 납품 경로는 각기 달라야 한다. 아래 예는 작업 두 개에 각각 후보 두 장, 총 네 건까지 제출한다.

```json
{
  "id": "portraits-01",
  "tasks": ["ash.json", "luna.json"]
}
```

```bash
node "$HFGS/scripts/assets.mjs" batch portraits.json --repo "$REPO" --candidates 2 --seed 42
node "$HFGS/scripts/assets.mjs" progress --repo "$REPO"
node "$HFGS/scripts/assets.mjs" progress portraits-01 --repo "$REPO"
node "$HFGS/scripts/assets.mjs" resume portraits-01 --repo "$REPO"
```

- `generate`도 자동으로 배치 ID를 만든다. stderr에 표시되는 ID 또는 작업 노트의 `batch.id`를 다음 세션에 전달한다. `--json`으로 기계가 읽을 기록을 출력한다. 기존 generate JSON은 작업별 노트 형식을 유지한다.
- `HFGS_HOME` 기본값은 `~/.hf-game-studio`다. 같은 홈과 게임 저장소에서 이어 간다. `runs/<id>/run.json`에 작업 카드 경로와 해시, 승인한 후보 수·시드·실험 플래그, 후보별 의도 ID·run_id·검수 상태·SHA-256을 기록한다. `assets/<task_id>.json`은 제출과 반입의 원본 기록이다. 두 기록과 작업 카드, 매니페스트, 참조 이미지, 후보 파일을 보존한다.
- 같은 홈에서 다른 게임이 동일한 작업 또는 배치 ID를 쓰면 먼저 생성된 기록은 그대로 두고, 나중 게임의 해당 기록은 `assets/.projects/<프로젝트 키>/` 또는 `runs/.projects/<프로젝트 키>/`에 보관한다. 게임 루트에서 조회·재개·반입하면 프로젝트를 자동으로 선택한다. 파일을 수동으로 옮기거나 다른 게임의 승인 기록을 복사하지 않는다.
- ID 없는 `progress`는 현재 게임 저장소의 마지막 체크포인트 목록을 최신순으로 보여 준다. `progress ID`는 원격 호출 없이 로컬 기록에서 `progress.md`와 배치 시트를 재구성한다. 한 페이지에 최대 16개 후보를 표시한다. 예를 들어 `3-#2`는 세 번째 작업의 두 번째 후보다. 효과음은 원본 링크로 확인한다.
- `resume`은 이미 제출한 후보의 run_id부터 조회한다. 실행 중이면 기존 실행만 기다린다. 규격과 기술 QA를 통과한 후보는 건너뛰고 승인했던 수량 중 제출하지 않은 후보만 남은 순서대로 만든다. 완료된 배치에서 반복 호출해도 다시 생성하지 않는다. 새 세션에서 후보 수, 시드, 워크플로 또는 실험 동의를 바꿀 수 없다.
- `PENDING`은 기존 ID로 조회할 작업, `PARTIAL`은 후보가 일부 준비된 작업, `QUEUED`는 미시작 작업이다. `MANUAL_CHECK`는 ID 수신 전 응답 유실이다. 제출 여부를 확인할 때까지 자동 재전송하지 않는다. `BLOCKED`는 실패·검토 대기·규격 불일치 등의 이유를 먼저 확인한다. 동일 ID의 새 배치를 만들거나 노트를 삭제해 재시도하지 않는다.
- `REVIEW`는 사람이 원본을 검토할 단계다. Asset Pipeline의 채택이 필요하면 채택 후 `status TASK.json`으로 갱신한다. 사용자가 승인한 원본의 SHA-256으로만 기존 `pick`을 호출한다. `PICKED`는 반입 영수증이 있는 작업이다. 배치 재개는 자동 반입하지 않는다.
- 같은 배치와 작업의 동시 실행은 차단한다. 같은 호스트에서 종료가 확인된 프로세스의 잠금만 복구한다.

## 후보 생성과 복구

`asset_pipeline`에 `project_id`와 `output_class`를 지정한다. 효과음(`SFX`)은 `duration_seconds`로 길이를 정한다. 음악·음성은 사양서로 다룬다. 참조 편집에는 `workflow_id`와 단일 `reference_image` 또는 순서가 있는 `reference_images` 배열을 적는다. 배열의 첫 항목은 편집 원본이고 나머지는 시각 기준본이다. 모든 참조는 게임 저장소 안의 파일이며 작업 범위 밖에 둔다.

```bash
node "$HFGS/scripts/assets.mjs" generate TASK.json --repo "$REPO"
node "$HFGS/scripts/assets.mjs" generate TASK1.json TASK2.json --repo "$REPO" --candidates 3
node "$HFGS/scripts/assets.mjs" status TASK.json --repo "$REPO"
node "$HFGS/scripts/assets.mjs" sheet TASK.json --repo "$REPO"
```

- 작업별 납품 파일은 하나다. `generate`에 작업 파일을 여러 개 주면 같은 게임 저장소의 작업을 하나의 Asset Pipeline MCP 세션에서 순서대로 처리한다. `--candidates N`은 작업당 후보 수이며 기본 1개, 최대 8개다. `--seed S`를 지정하면 각 작업에서 같은 시작 시드를 쓴다. 작업마다 기존 후보 기록과 상태를 유지한다.
- 사용자에게 해당 작업과 워크플로의 실험 실행을 명시적으로 승인받은 경우에만 `generate` 또는 `batch`에 `--allow-experimental`을 추가한다. 플래그는 호출에 포함된 모든 작업에 적용되므로 각 작업의 `workflow_id`와 사용자 승인을 확인한다. 스크립트는 워크플로와 플래그, 기록 시각을 제출 노트에 저장한다.
- 이미지 후보 생성 뒤에는 원본·기준본·후보를 어두운 체크무늬 위에 배치한 PNG와 Markdown 검수 파일이 저장된다. Markdown에서 원본 링크와 전체 SHA-256을 확인한다. SRC는 원본, R1 등은 기준본, #1 등은 후보 번호다. VIEW는 미리보기 전용, QA!는 규격 또는 기술 검토 문제, OK는 검수 가능 표시다. 사용자의 승인은 별도다. `sheet`로 재생성하거나 `sheet TASK.json --format html`로 기존 HTML을 선택한다. PNG는 추가 설치가 필요 없다. JPEG·WebP 참조를 PNG에 합성하려면 Playwright와 Chromium이 필요하다. 사용할 수 없으면 참조는 Markdown에서 원본으로 표시하고 PNG에는 후보만 합성한다.
- `--json`에서 기본 `comparison_sheet`는 Markdown 경로, `comparison_png`는 PNG 경로다. HTML 모드에서는 `comparison_sheet`가 HTML 경로다.
- `PIXEL_STATIC`은 `resolution` 키를 유지한다. `krea2_pixel64`를 명시하면 `[64,64]`, 크기 미지정이면 `null`이다. 납품 크기 128을 생성 크기로 쓰지 않는다. `alpha`와 `max_kb`는 납품 조건으로 유지한다.
- 제출 전 후보별 의도를 `HFGS_HOME/assets/<task_id>.json`에 기록한다. 중단 후에는 두 번째 명령으로 저장된 `run_id`만 조회한다. ID 없이 `UNKNOWN`이면 의도 ID·시드·워크플로·시각을 서버 기록과 수동 대조한다. 작업 재시도 때도 재제출하지 않는다.
- 기한 내 `STARTING`·`RUNNING`만 반복 조회한다. 실패·차단·시간 초과·알 수 없는 상태·무결성 오류·납품 역할 불명·기술 검토 대기 시 후속 후보 생성도 중단한다.
- PNG 매니페스트의 선택 항목 `"min_alpha_ratio": 0.15`는 완전 투명 픽셀(`alpha == 0`)이 전체의 15% 이상이어야 한다는 뜻이다. 0~1 사이 숫자를 쓰며, 양수는 투명 납품을 요청한다. 생성 후보 검사, 반입, 매니페스트 검사에서 같은 기준을 적용한다.

## 사용자 선택과 반입

`result_v1`의 기술 QA와 납품 역할을 확인한다. 투명 이미지는 `TRANSPARENT_DELIVERY`, 효과음은 `AUDIO_WAV`만 허용한다. 실패 원본은 진단용이고 역할이나 QA가 불명확한 구형 결과는 검토용이다. Pixel64는 마스터와 요청한 투명 납품본 각각의 승인 근거가 필요하다.

새 채택 계약(`result_v1.review`가 CANDIDATE, ADOPTED, REJECTED 중 하나인 응답)은 다음 순서로 처리한다.

- CANDIDATE는 출처·역할·크기·SHA-256을 확인해 저장소 밖에 미리보기와 비교 시트를 만든다. 기술 QA 실패도 검토할 수 있으나 반입은 허용하지 않는다. REJECTED는 반입 및 비교 시트 대상에서 제외한다.
- 사용자가 정확한 후보와 SHA-256을 승인하면 Asset Pipeline의 채택 장부(설정된 ledger)에 그 파일을 인간의 결정으로 기록한다. 노트의 원본 경로(output)를 SOURCE_FILE로 사용하고 실제 MCP 장부 경로를 지정해 `assetpipe adopt SOURCE_FILE --ledger MCP_LEDGER_FILE --reason "사용자 승인 근거"`로 기록할 수 있다. Studio는 장부를 자동 변경하지 않는다.
- `status`는 기존 후보들의 동일 run_id를 재조회한다. 이전 계약과 호환되지 않아 BLOCKED였던 완료 응답도 다시 확인하며 생성 요청을 재전송하지 않는다.
- 반입 시 ADOPTED 전체 상태와 선택된 아티팩트의 usage=ADOPTED, 기술 QA 통과, 기존 역할 및 무결성, 사용자 승인과 SHA-256을 모두 확인한다. 이 계약에서 변환 파일은 별도로 채택해야 한다.

구형 응답의 사용자 시각·청취 승인 절차도 유지한다. 사용자가 그림을 보거나 소리를 듣고 해당 번호와 SHA-256의 후보를 승인한 뒤에만 아래 명령을 실행한다. 리드가 임의로 승인하거나 파일을 직접 복사하지 않는다.

```bash
node "$HFGS/scripts/assets.mjs" pick TASK.json N --repo "$REPO" --approved --sha256 HASH
```

구형 계약의 일반 PNG의 비율을 유지한 최근접 축소만 `--from FILE --conversion RECORD.json`으로 허용한다. 변환본은 게임 저장소 밖에 두고 기록에는 `operation` 값 `nearest-downscale`, `run_id`, `input_sha256`, `output_sha256`, `reviewed_by`와 사용자 확인 `approved_by_user: true`가 필요하다. 픽셀과 효과음에는 사용할 수 없다.

반입 시 실행 결과·해시·규격·대상 경로와 기존 파일을 재검사한다. 변경되면 멈춘다. 반입 후 출처와 복사본 해시를 기록하며 엔진의 `game_ready`는 그대로 둔다.

## Asset Pipeline에 넘길 다중 참조 요구사항

HFGS의 `reference_images: ["design/refs/source.png", "design/refs/uniform.png"]`는 다음 brief의 `source`로 전달된다. 경로는 모두 절대 경로다.

```json
{
  "type": "REFERENCE_IMAGE",
  "paths": ["/game/design/refs/source.png"],
  "references": ["/game/design/refs/uniform.png"]
}
```

- `asset_route`와 `asset_generate`가 같은 사전 검증을 사용한다. 첫 파일을 편집 원본으로, `references`의 파일을 입력 순서대로 시각 기준으로 해석한다. 현재 `nonpixel_image.preflight_reference`는 추가 참조를 거부하고 CLI provider는 첫 경로만 첨부한다. 지원하는 provider에서 검증한 파일을 모두 실제 편집 호출에 첨부해야 한다.
- 선택한 워크플로가 해당 요청을 처리할 수 있을 때 `asset_route`의 `ROUTED` 응답에 정수 `max_reference_images`를 반환한다. 이 수에는 편집 원본이 포함된다. 미지원 provider, 한도 초과, 손상된 이미지, 허용 루트 밖 파일은 생성 작업을 시작하기 전에 `BLOCKED`와 사유를 반환한다. 이 필드가 없는 엔진에서는 HFGS가 다중 참조 생성을 제출하기 전에 중단한다. `moss_image_edit`의 로컬 라우팅에서 원본 포함 최대 4장과 512×512 투명 납품 프로필 응답을 확인했다.
- 실행 기록에는 편집 원본과 기준본의 순서, 역할, SHA-256을 남긴다. 실험 워크플로는 명시적 ID와 `workflow_preferences.allow_experimental: true`가 있을 때만 사용한다. 기존 `asset_inspect_run`의 기술 QA, 납품 역할, 후보 해시, 사람 검토 절차를 유지한다.
- 엔진 회귀 테스트에서 두 장의 실제 첨부 순서, 단일 참조 호환, 미지원·한도 초과 시 생성 호출 0회, 실험 동의가 없을 때 차단을 확인한다. 외부 생성 비용 없이 가짜 provider로 계약을 확인할 수 있다.
