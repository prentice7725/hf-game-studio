---
name: hf-game-studio
description: hf-game-studio 게임 스튜디오. 총괄 디렉터가 Codex·Claude·Gemini 전문가와 부책임자를 구성해 작업을 완수한다. 기획·대사·애셋·밸런스·프로토타입, UI 쇼케이스, 웹·Godot 셰이더·VFX·모션 제작, 수치 시뮬레이션과 플레이테스트에 쓴다.
---
# hf-game-studio

**담당 지정이 없으면 호출 세션이 총괄이다.** [팀 운영](docs/lead/studio.md)의 기존 모델 자격과 실행 계약 v1의 로컬 정책을 적용한다.

`HFGS`는 이 디렉터리, `REPO`는 게임 저장소다.

해당 스킬을 읽는다. [UI](skills/gs-ui/SKILL.md) · [셰이더](skills/gs-shader/SKILL.md) · [VFX](skills/gs-vfx/SKILL.md) · [모션](skills/gs-motion/SKILL.md) · [시뮬레이션](skills/gs-simulation/SKILL.md) · [미술 방향](skills/gs-art-direction/SKILL.md). 미리보기와 읽기 전용 검증은 초기화·작업 생성 없이 수행한다.

Claude·Codex [공유 작업표](docs/lead/sessions.md)는 `board.mjs status` → `join 역할`로 참여한다. Codex Persistent의 M11·M12는 `sessions.mjs status`로 확인하고 전결 계획은 `register`한다. 배정된 워크트리만 쓴다. 정리는 M17 참고.

Codex Persistent 활성 시에만 [페이즈 연속 실행·Parallel Studio](docs/lead/persistent.md)를 따른다. 순차 실행은 단계 전환과 리뷰 시작 시 진행률·예산·종료 조건을 요약하고 CHECKPOINT에서 남은 작업을 기록한다.

## 경계

- **커밋·푸시는 사용자가 시킬 때만 한다.** 작업표·전결로 승인된 로컬 통합은 다시 묻지 않는다. 미승인 커밋은 다음 start 전에 묻고 푸시는 별도 승인받는다.
- **변경은 `scope.paths` 안에서만 한다.** 작업 파일과 작업 중 메모는 게임 저장소 밖(`~/.hf-game-studio/` 아래 등)이나 `.gitignore`된 곳에 둔다.
- **검사 기준 파일은 고치지 않는다.** 스키마, 애셋 매니페스트, 용어집, 정적 검사 설정, 참조 이미지는 범위에 넣을 수 없고 verify에서 바뀌었으면 실패한다. 기준을 고쳐야 하면 사용자와 상의해 별도 작업으로 한다.
- **그림과 소리는 사용자가 보고 듣고 승인한다.** `assets.mjs pick TASK.json N --sha256 HASH --approved`는 사용자의 승인을 받은 후보 해시로만 실행한다. 리드가 임의로 승인하지 않는다. 승인 전 애셋은 아틀라스나 장면에 넣지 않는다.
- **전문가는 읽기 전용이다.** 결과는 리드가 검수해 범위 안 파일로 쓴다. 리뷰가 도는 동안에는 같은 저장소의 파일을 고치지 않는다(바뀌면 답을 버린다).
- **요청이 설계 문서와 어긋나면 사용자가 정한다.** 요청과 `design/` 문서 중 무엇을 따를지 묻는다. 요청을 따르면 설계 문서를 먼저 고쳐 마일스톤 준비 변경에 넣는다(작업의 `scope.paths`에서 제외).
- **새 용어와 넓어지는 구조는 사용자가 정한다.** 작가가 낸 새 고유명사는 사용자에게 물어 용어집에 넣을지 정한다. verify가 구조 변경을 "차단"이나 "승인 필요"로 알리면 그 구조가 요청에 정말 필요한지 사용자에게 묻는다.
- **설계 문서는 통째로 읽지 않는다.** 작업 파일의 `context_sections`에 적은 섹션만 읽는다.
- **Claude·Codex는 세션 모델을 감지한다.** 모델 미감지 시 실제 `HFGS_HOST_MODEL`을 지정한다. 호스트 충돌 시 Claude는 `HFGS_HOST=claude`, 그 외는 `HFGS_HOST=codex|agy|gemini`를 쓴다. Gemini 전문가 요청은 사용자가 고른 `agy` 또는 `api`를 `team.gemini_backend`에 지정한다. 개인 구독으로 agy 자동 호출을 하지 않는다.

## 처음 한 번

1. `node $HFGS/scripts/setup.mjs $REPO`로 검사 도구(`tools/hfgs/`), 설계 문서 뼈대(`design/`), 검토 스킬(`gs-*`)을 깐다. 실험은 `--phaser`, 본편은 `--game=phaser`, `--game=babylon`, `--godot` 중 선택한다. 준비 단계에서 바뀐 것은 첫 작업 전에 커밋한다.
2. 사용자와 `design/glossary.md`, `design/world.md`, `design/gdd.md`, `design/art-bible.md`를 채운다. 모든 모델이 읽는 단일 원본이다. 결과물 형식은 `design/schemas/*.schema.json`과 `design/asset-manifest.json`에 먼저 적는다. 이 파일들이 수용 검사의 기준이 된다.
3. 전문가(리뷰어 CLI, 작가 CLI, asset-pipeline MCP)가 준비됐는지 본다.
4. 마일스톤은 `$HFGS/examples/milestone-1.md`처럼 작게 작업 목록으로 적고 사용자 승인을 받는다. 게이트는 이것 하나다.

## 작업마다

Codex는 기본으로, Claude는 선택 시 [HYBRID 절차](docs/lead/task.md#위험도-기반-하이브리드-실행)를 따른다. 담당·호출 상한 승인 후 직접 구현하거나 delegate에 따라 위임하고 근거를 남긴다.

1. **작업 파일.** `kind`(아래 표), `task_id`, `objective`, `scope.paths`, `success_criteria`(AC1, AC2…)와 종류별 검사 입력을 적는다. 예시는 `$HFGS/examples/tasks/`. 화면 변경은 화면 검사 필수. 상시 검사(타입, 린트)는 `static_commands`에 적는다.
2. **시작.** `node $HFGS/scripts/task.mjs start TASK.json --repo $REPO`로 변경 전 정적 검사 통과와 수용 검사 1개 이상 실패를 확인한다.
3. **위임·통합.** [실행 계약 v1](docs/lead/task.md#실행-계약-v1)은 finish까지 진행한다. 승인 후 막히면 `task.mjs reconcile`로 재판정한다. STUDIO는 `studio.mjs run TASK_ID`로 팀을 가동하고 필요시 retry 후 통합 근거를 `studio.mjs resolve`로 남긴다. 글은 `consult.mjs write` 후 검수한다(Google 리드는 직접 작성). `assets.mjs generate` 후보는 사용자가 고른다. 점검은 `task.mjs check`, 보류는 `task.mjs hold TASK.json --reason "이유"`.
4. **검증.** `node $HFGS/scripts/task.mjs verify TASK.json --repo $REPO`. 통과·범위·기준 파일 불변을 점검한다. 직접 확인은 리드가 한다.
5. **리뷰.** `review-policy.mjs status` 전결 내 새 검증본도 재질문 없이 `project_review` 미실행 시 `consult.mjs review --task ID`. Codex는 [M19.6·7](docs/lead/consult.md)에 따라 심사 사유에 `approval_certificate.justification`을 제시하고 `resume_args`로 이어간다. 거절 시 `host-hold`의 `ask_user=true`일 때만 묻는다. 지적은 `consult.mjs dispose`, act는 수정·재검증·재검토.
6. **사람 확인.** 소리와 보이는 모양은 사용자가 확인하고, 결과를 dispose에 `"AC5=confirmed:확인 내용"`(아니면 `"AC5=rejected:이유"`)으로 남긴다.

`check`·`verify`·`consult`가 출력 끝에 붙이는 `사용량:` 줄은 쓴 시간·토큰·비용을 알려 주기만 한다.

## 여러 작업을 동시에(웨이브, 시험 중)

독립 작업은 동의 후 같은 모델로 워크트리를 나눈다. `node $HFGS/scripts/wave.mjs plan`으로 나누고 `open` → 워커마다 위 2~5 → M14 전결 시 `publish`, 그 외에는 `land` 후 커밋 승인 → `close`. 공용 도우미에 영향이 있으면 즉시 총괄에게 영향 범위와 수정안을 넘긴다. 워커는 커밋하지 않고, 사용자가 정할 일은 hold로 리드에게 넘긴다. 절차는 [docs/lead/waves.md](docs/lead/waves.md).

## 작업 종류(kind)

| kind | 만드는 쪽 | 역할 규칙 | 자동 수용 검사 | 필수 입력 |
|---|---|---|---|---|
| gdd | 리드 구조 + Argon 문장 | game-designer | 없음 | |
| lore | 리드 구조 + Argon 문장 | world-builder | 없음 | |
| narrative | Argon 쓰고 리드 검수 | writer | `dialogue-to-dtl.mjs --check`(스키마·그래프·용어집 인물·Dialogic 변환) | `schema` |
| balance-data | 리드 | systems-designer | 스키마(+`expect`) | `schema` |
| economy-data | 리드 | economy-designer | 스키마(+`expect`) | `schema` |
| level | 리드 | level-designer | 스키마(`schema` 있을 때) | |
| art-image | asset-pipeline | technical-artist | PNG 매니페스트 | `assets_manifest`, `asset_pipeline` |
| art-edit | asset-pipeline(CLI provider) | technical-artist | PNG 매니페스트 | 위 + `asset_pipeline.reference_image` 또는 `reference_images`, `workflow_id` |
| sfx | asset-pipeline | sound-designer | WAV 매니페스트 | `assets_manifest`, `asset_pipeline` |
| art-vector | 리드 | technical-artist | SVG 렌더 검사 | `assets_manifest` |
| art-procedural | 리드 | technical-artist | SVG 재현·렌더 검사 | `assets_manifest` |
| art-direction | 리드 | art-director | 토큰 검증·사용자 선택 기록 | |
| ui-component | 리드 | ui-designer | 웹 컴포넌트·Showcase 화면 검사 | `screenshot`(또는 `no_visual_check`) |
| ui-mockup | 리드 | ui-designer | 클릭 후 화면 검사 | `screenshot` |
| web-prototype | 리드 | ui-programmer | 실험용 Phaser | `screenshot` |
| web-code | 리드 | gameplay-programmer | Vitest·빌드 | |
| web-scene | 리드 | ui-programmer | Vitest·빌드 | `screenshot` |
| code | 리드 | gameplay-programmer | `acceptance_commands`의 테스트. 정적: 구조 검사 | |
| shader | 리드 | technical-artist | Godot 또는 target=web | 화면 검사 |
| vfx | 리드 | technical-artist | Godot 또는 target=web | 화면 검사 |
| motion | 리드 | motion-designer | Godot 또는 target=web | 화면 검사 |
| godot-code | 리드 (Godot 4.7, 루트) | gameplay-programmer | `godot-check.mjs all`(문법+gdUnit4+헤드리스 부팅, `GODOT_BIN` 필요). 정적: 구조 검사 | |
| godot-scene | 리드 (Godot 4.7) | ui-programmer | `godot-check.mjs all`; 화면 동작은 `acceptance_commands`의 `godot-playtest.mjs`, 모양은 `shot` 프레임을 사람이 봄. 정적: 구조 검사 | `godot-playtest.mjs`나 `godot-check.mjs shot` 수용 검사(또는 `no_visual_check`) |

## 검토 스킬

기획은 [문샷](skills/gs-moonshot/SKILL.md), 목표 화면 재현은 [Dream Loop](skills/gs-dream-loop/SKILL.md).

필요한 부분만 읽는다. `gs-balance-check` 수치·전략, `gs-design-review` GDD 구현성, `gs-scope-check` 범위, `gs-inspect` 문서·코드·작업 기록·실험 차이. `gs-research`와 `gs-experiment`는 조사 노트와 실험 카드를 design/에 쓴다.

## 필요할 때 읽는 문서

| 상황 | 문서 |
|---|---|
| 화면·UI·플레이테스트·규칙 정합성·에셋 감사 | [docs/lead/quality.md](docs/lead/quality.md) |
| 레퍼런스·플레이 결과 축적, 컨셉으로 GDD와 작업 계획 생성 | [docs/lead/concept.md](docs/lead/concept.md) |
| 장르 템플릿·전략 비교 | [docs/lead/genres.md](docs/lead/genres.md) |
| 팀 구성·위임·통합 | [docs/lead/studio.md](docs/lead/studio.md) |
| 저장소 준비·마일스톤 시작·검사 도구 불일치 | [docs/lead/setup.md](docs/lead/setup.md) |
| 작업 파일·수용 검사·외부 정본(M16), start·verify 거절 | [docs/lead/task.md](docs/lead/task.md) |
| 글 작업·리뷰어 변경·호출 실패·Gemini API | [docs/lead/consult.md](docs/lead/consult.md) |
| `art-image`·`art-edit`·`sfx` 작업을 한다 | [docs/lead/assets.md](docs/lead/assets.md) |
| 셰이더·VFX·모션 | [docs/lead/effects.md](docs/lead/effects.md) |
| gs-ui, /gs-art-direction, 목업, 토큰, SVG, 화면 비교, Godot 입력, 시뮬레이션 | [docs/lead/visual.md](docs/lead/visual.md) |
| 엔진 선택·웹 본편·성능 변경 전 필독 | [docs/lead/web.md](docs/lead/web.md) |
| `web-prototype` 작업을 한다 | [docs/lead/prototype.md](docs/lead/prototype.md) |
| `godot-code`·`godot-scene` 작업을 한다, 에디터를 조작하거나 플레이테스트를 돌린다 | [docs/lead/godot.md](docs/lead/godot.md) |
| Claude 호출·모델·장시간 작업, 리뷰 계열 | [docs/lead/hosts.md](docs/lead/hosts.md) |
| verify가 구조 변경을 알렸다, `change_profile`을 정한다 | [docs/lead/change-profile.md](docs/lead/change-profile.md) |
| 무엇을 만들지 정해지지 않아 실험으로 정한다 | [docs/lead/experiments.md](docs/lead/experiments.md) |
| 독립인 작업 여럿을 동시에 돌린다, `wave.mjs`가 거절했다 | [docs/lead/waves.md](docs/lead/waves.md) |
