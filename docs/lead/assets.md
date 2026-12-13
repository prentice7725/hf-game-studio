# 애셋(이미지, 효과음)

리드가 필요할 때 읽는 문서다. 언제나 필요한 것은 [SKILL.md](../../SKILL.md)에 있다. `HFGS`는 스킬 디렉터리, `REPO`는 게임 저장소다.

**읽을 때:** `art-image`·`art-edit`·`sfx` 작업을 할 때.

## 후보 생성과 복구

`asset_pipeline`에 `project_id`와 `output_class`를 지정한다. 효과음(`SFX`)은 `duration_seconds`로 길이를 정한다. 음악·음성은 사양서로만 다룬다. 참조 편집은 `workflow_id`와 `reference_image`가 모두 필요하다. 현재 작업 형식으로는 실험 동의 출처를 검증할 수 없어 실험 경로는 `BLOCKED`로 중단한다.

```bash
node "$HFGS/scripts/assets.mjs" generate TASK.json --repo "$REPO"
node "$HFGS/scripts/assets.mjs" status TASK.json --repo "$REPO"
```

- 생성은 첫 명령으로 한 번만 요청한다. 기본 후보는 1개다. 사용자가 허용한 수만큼만 `--candidates N`(최대 8)으로 지정하고 필요하면 `--seed S`를 붙인다. 스크립트가 매니페스트의 `prompt`로 brief를 만들고 납품 조건을 반영한 뒤 경로를 결정한다. MCP를 직접 호출하지 않는다.
- `PIXEL_STATIC`은 `resolution` 키를 유지한다. `krea2_pixel64`를 명시하면 `[64,64]`, 크기 미지정이면 `null`이다. 납품 크기 128을 생성 크기로 쓰지 않는다. `alpha`와 `max_kb`는 납품 조건으로 유지한다.
- 제출 전 후보별 의도를 `HFGS_HOME/assets/<task_id>.json`에 기록한다. 중단 후에는 두 번째 명령으로 저장된 `run_id`만 조회한다. ID 없이 `UNKNOWN`이면 의도 ID·시드·워크플로·시각을 서버 기록과 수동 대조한다. 작업 재시도 때도 재제출하지 않는다.
- 기한 내 `STARTING`·`RUNNING`만 반복 조회한다. 실패·차단·시간 초과·알 수 없는 상태·무결성 오류·납품 역할 불명·기술 검토 대기 시 후속 후보 생성도 중단한다.

## 사용자 선택과 반입

`result_v1`의 기술 QA와 납품 역할을 확인한다. 투명 이미지는 `TRANSPARENT_DELIVERY`, 효과음은 `AUDIO_WAV`만 허용한다. 실패 원본은 진단용이고 역할이나 QA가 불명확한 구형 결과는 검토용이다. Pixel64는 마스터와 요청한 투명 납품본 각각의 승인 근거가 필요하다.

사용자가 그림을 보거나 소리를 듣고 해당 번호와 SHA-256의 후보를 승인한 뒤에만 아래 명령을 실행한다. 리드가 임의로 승인하거나 파일을 직접 복사하지 않는다.

```bash
node "$HFGS/scripts/assets.mjs" pick TASK.json N --repo "$REPO" --approved --sha256 HASH
```

일반 PNG의 비율을 유지한 최근접 축소만 `--from FILE --conversion RECORD.json`으로 허용한다. 변환본은 게임 저장소 밖에 두고 기록에는 `operation` 값 `nearest-downscale`, `run_id`, `input_sha256`, `output_sha256`, `reviewed_by`와 사용자 확인 `approved_by_user: true`가 필요하다. 픽셀과 효과음에는 사용할 수 없다.

반입 시 실행 결과·해시·규격·대상 경로와 기존 파일을 재검사한다. 변경되면 멈춘다. 반입 후 출처와 복사본 해시를 기록하며 엔진의 `game_ready`는 그대로 둔다.
