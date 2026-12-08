# 애셋(이미지, 효과음)

리드가 필요할 때 읽는 문서다. 언제나 필요한 것은 [SKILL.md](../../SKILL.md)에 있다. `HFGS`는 스킬 디렉터리, `REPO`는 게임 저장소다.

**읽을 때:** `art-image`·`art-edit`·`sfx` 작업을 할 때.

## 만들고 고르기

- `asset-pipeline`: `node $HFGS/scripts/assets.mjs generate TASK.json --repo $REPO [--candidates N] [--seed S]`. 이 스크립트가 asset_pipeline MCP 서버를 직접 띄워 plan의 규칙대로 돈다(`asset_build_brief` → `asset_route` → `asset_generate` → `asset_inspect_run`, `STARTING`·`RUNNING`을 벗어날 때까지 기다리기, 실패하면 재시도 없이 멈춤). 프롬프트는 매니페스트 항목의 `prompt`에서 읽는다. 후보와 규격 검사 결과는 `~/.hf-game-studio/assets/<task_id>/`에, run_id·상태·검토 상태는 작업 노트 `<task_id>.json`에 남는다. 사용자가 후보를 보고(들고) 고르면 `assets.mjs pick TASK.json <번호> --approved --repo $REPO`로 매니페스트 경로에 옮긴다. 이미지 후보는 생성 단계 원본(`NN-<run>-raw.png`)도 함께 보여 준다. 규격 검사와 Pixel Gate는 크기·알파·용량·색 수만 봐서 색 덩어리도 "규격 OK"가 되고, 원본을 보면 생성부터 망가졌는지 바로 가린다. `--approved`는 사용자의 승인을 뜻하므로 리드가 혼자 붙이지 않는다. 스크립트가 없는 환경에서만 리드가 MCP 도구를 같은 순서로 직접 부른다.

## 규칙

- **asset-pipeline.** `asset_pipeline`에 `project_id`, `output_class`(`NONPIXEL_IMAGE`·`PIXEL_STATIC`·`SFX`), SFX는 `duration_seconds`를 적는다. 참조 편집(art-edit)은 ComfyUI 워크플로가 모두 text-to-image라 `workflow_id`(`codex_imagegen`·`grok_imagine`)와 `reference_image`를 함께 적는다. `PIXEL_STATIC`은 asset-pipeline이 32색으로 양자화한 뒤 Pixel Gate를 돈다. 매니페스트 크기로 바로 그리면 노이즈가 나오므로 `assets.mjs`는 픽셀 종류에 생성 크기(`resolution`)를 넘기지 않는다. 후보가 매니페스트보다 크면 리드가 최근접 축소만 해 저장소 밖에 두고 `pick --from`으로 넘긴다. 결과는 asset-pipeline에서도 REVIEW_REQUIRED 후보이므로 사람 승인 규칙이 그대로다. **픽셀아트는 v2 범위 밖이다**(설계 문서 "픽셀아트는 v2 범위에서 뺀다"): 생성물은 격자가 맞지 않는 유사픽셀이라, 픽셀 화풍을 사용자가 따로 원하지 않으면 `NONPIXEL_IMAGE`를 쓴다.
- **오디오는 효과음만.** 음악·음성 생성은 없으므로 사양서(gdd)로만 다룬다.
- **사람 승인.** 그림과 소리는 사용자가 보고 듣고 승인한다. 승인 전 애셋은 아틀라스나 장면에 넣지 않는다.
