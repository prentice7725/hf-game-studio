# 레퍼런스

[README](../README.md)의 자세한 판입니다. 구성 파일, 작업 파일 필드, 작업 종류, 애셋·프로토타입·Godot 절차, 검사 규칙을 모두 적었습니다.

## 구성

```text
SKILL.md                   리드용 메인 스킬: 언제나 지킬 경계, 작업 흐름, 작업 종류
docs/lead/*.md             리드가 상황에 따라 읽는 상세(준비, 작업 파일, 전문가 호출, 애셋, 프로토타입, Godot, 호스트, 구조 변경, 실험, 웨이브)
game-kinds.json            게임 작업 종류: 만드는 쪽, 역할, 자동 수용 검사, 규칙
roles/*.md                 역할 규칙(리드가 따르고, 글 작업은 작가 brief의 style로 들어감. brief에는 수용 기준도 함께 들어간다)
scripts/
  setup.mjs                게임 저장소 준비
  distribute.mjs           Git이 추적하는 파일로 배포본 생성
  install.mjs              배포본의 설치 상태 확인·설치·갱신
  concept.mjs              컨셉에서 GDD와 작업 계획 생성
  references.mjs           레퍼런스 관계와 출처 등록
  setup-semantic.mjs       로컬 임베딩 모델 준비
  dashboard.mjs            멀티세션 작업 상태와 검토·통합 대기를 로컬 HTML·JSON으로 조회
  decisions.mjs            정본 섹션과 결정 이력 및 구현 영향 대조
  milestone.mjs            마일스톤별 완료 영수증·Git 대조와 로드맵 갱신안 출력
  lessons.mjs              교훈 수집·판정·이력 조회·철회와 패턴 신뢰도 조회
  experiment.mjs           실험·조사 자료 검사와 닫힌 실험 수집
  genre.mjs                장르 템플릿 생성과 전략 비교
  check-slice.mjs          컨셉 계획의 구현 단위 검사
  task.mjs                 작업 계획·시작·검증·증거·완료·재판정
  studio.mjs               전문가 배정과 통합 근거 관리
  consult.mjs              검토 준비·발송·처분·보완과 글쓰기
  review-policy.mjs        외부 검토 전결과 전송 동의 관리
  sources.mjs              외부 정본 동기화와 버전 확인
  assets.mjs               후보 생성·비교·승인 반입
  ui.mjs                   UI 제작과 검사
  effects.mjs              셰이더·VFX·모션 제작과 검사
  dream-loop.mjs           목표 화면 승인과 반복 비교
  wave.mjs                 독립 작업트리 배정과 통합
  board.mjs                Claude·Codex 공유 작업표
  persistent.mjs           Codex Persistent 연속·병렬 실행
  sessions.mjs             Codex Persistent 역할 배정과 로컬 전결
  storage.mjs              저장 공간 진단과 정리 계획
  lib/                     외부 모델 CLI를 읽기 전용 전문가로 부르는 공통 부분(hyperfusion에서 옮겨 옴)
    cli.mjs                플래그 확인, 결과 JSON 꺼내기, 읽기 전용 지시문, 호출(invoke)
    adapters/              codex(리뷰, 기본 Sol), agy(글쓰기·리뷰, 기본 Gemini Argon high), claude(글쓰기·리뷰), gemini-api(글쓰기·번들 리뷰)
    checks.mjs             수용 검사 명령 실행(셸 없이 인자 배열로, task.mjs와 consult.mjs가 같이 씀)
    redaction.mjs          보내는 프롬프트의 비밀값·개인정보 가리기
    env.mjs, platform.mjs  CLI에 넘길 환경변수 제한, 실행 파일 찾기와 Windows 명령줄 길이
tools/                     게임 저장소의 tools/hfgs/로 복사되는 수용 검사 도구
  validate-data.mjs        JSON 데이터 스키마 검사(--expect로 바뀔 값 확인)
  check-assets.mjs         PNG 크기·투명도·용량, WAV 길이·채널·샘플레이트·용량 검사
  dialogue-to-dtl.mjs      대사 JSON(엔진 중립 원본) → Dialogic 2 타임라인(.dtl) 변환, --check는 검사만
  screenshot.mjs           화면을 띄워 선택자·문구·콘솔 오류 확인 + 스크린샷(--serve로 서버 띄우고 종료)
  godot-addons.mjs         Godot 애드온을 고정 git 태그로 받아 addons/에 넣고 project.godot에 등록
  godot-check.mjs          Godot 검사: syntax(--check-only), test(gdUnit4), run(헤드리스 부팅), shot(xvfb 스크린샷)
  godot-playtest.mjs       godot-ai MCP로 떠 있는 에디터에서 시나리오(누르기·대사·선택지·글자·보임·스크린샷)대로 게임을 돌려 확인
  check-structure.mjs      구조 검사: 규칙 폴더가 화면 코드·난수·시계·@ts-ignore·장면 트리를 쓰면 줄 번호와 함께 실패(design/structure.json)
templates/design/          단일 원본 문서 뼈대(용어집, 세계관, GDD, 아트 바이블, 애셋 매니페스트, 스키마, 구조 검사 설정)
templates/phaser/          웹 프로토타입 템플릿(Phaser 4 + Vite + TypeScript + Vitest). setup --phaser로 prototype/에 깐다
templates/godot/           Godot 4.7 본편 템플릿(gdUnit4, Dialogic 2, Aseprite Wizard, godot-ai). setup --godot으로 저장소 루트에 깐다
skills/gs-*                게임 저장소에 설치되는 리드 스킬: 검토(밸런스, 설계, 범위)와 실험(점검, 조사, 실험 카드)
schemas/                   실험 카드와 조사 노트의 형식(experiment.mjs lint가 읽음. 게임 저장소에는 복사하지 않는다)
examples/                  첫 마일스톤(milestone-1.md)과 작업 파일 예시(tasks/)
docs/design/               설계 문서. game-studio-v2.md 끝에 마일스톤별 실측 마찰과 반영 내용이 있다. game-studio-v3.md는 실험 주도 층의 설계(초안, P0 진행 중)
```

## 설치

필요한 것: Node.js 24 이상, 첫 커밋이 있는 Git 저장소. 전문가는 쓸 것만: `codex`(리뷰), `agy`(Argon 글쓰기), asset-pipeline MCP(이미지·효과음), Playwright(스크린샷 검사를 쓰는 저장소에 `npm i -D playwright`).

```bash
git clone https://github.com/prentice7725/hf-game-studio.git ~/.claude/skills/hf-game-studio
```

이미 받아 둔 저장소를 심볼릭 링크(Windows는 정션)로 `~/.claude/skills/hf-game-studio`에 걸어도 됩니다. 스크립트는 링크 경로로 불러도 실제 경로로 풀어 실행합니다.

```bash
node ~/.claude/skills/hf-game-studio/scripts/setup.mjs <게임 저장소>
```

게임 저장소에 검사 도구(`tools/hfgs/`), 설계 문서 뼈대(`design/`), 리드 검토 스킬(`.claude/skills/gs-*`)이 깔립니다. 이미 있는 파일은 덮어쓰지 않습니다. 검사 도구와 스킬만 새 버전으로 바꾸려면 `--force`를 붙입니다. 설계 문서는 `--force`에도 덮어쓰지 않습니다.

웹 프로토타입을 시작할 때는 `--phaser`(또는 `--phaser=폴더`)를 붙입니다. `prototype/`에 [Phaser 4 템플릿](../templates/phaser/README.md)이 깔리고, 그 안에서 `npm install`을 합니다. 스크린샷 검사에는 저장소 루트에 Playwright가 필요합니다.

```bash
node ~/.claude/skills/hf-game-studio/scripts/setup.mjs <게임 저장소> --phaser
```

Godot 본편을 시작할 때는 `--godot`을 붙입니다. [Godot 4.7 템플릿](../templates/godot/README.md)이 저장소 **루트**에 깔리고(`project.godot`가 루트여야 `data/`·`assets/`가 `res://` 안에 들어옵니다), `prototype/`·`tools/`에는 `.gdignore`가 생깁니다. 애드온은 `node tools/hfgs/godot-addons.mjs .`로 받고, Godot 실행 파일은 `GODOT_BIN`으로 가리킵니다.

```bash
node ~/.claude/skills/hf-game-studio/scripts/setup.mjs <게임 저장소> --godot
```

## 작업 흐름

1. 게임 저장소 밖에 [작업 파일](lead/task.md)을 둔다. `HFGS`는 설치 경로, `REPO`는 게임 저장소, `taskFile`은 작업 파일 경로다. `plan`으로 수용 기준·범위·검사·담당과 호출 예산을 확인한다.
2. `start`로 기준선을 기록하고 승인된 범위에서 구현한다. DIRECT와 STANDARD는 총괄이 구현한다. HYBRID는 배정 결과에 따르고 명시적인 STUDIO 계약은 [전문가 팀](lead/studio.md)을 가동한다. 에셋은 [사용자 채택과 반입](lead/assets.md)을 거친다.
3. `verify`로 시작 이후의 변경을 검사한다. 실행 계약이 없어도 시작 입력과 검증본이 고정된다. `--base`로 작업 변경을 검토에서 제외할 수 없다.
4. [리뷰](lead/consult.md)가 필요하면 자동 실행 여부부터 확인하고, 미실행 시 수신처와 전송 동의를 확인한다. 실행 계약은 관찰·사용자 확인·검토를 기록하고 `finish`에서 DONE을 확인한다. [재판정](lead/task.md#승인과-재판정)은 기존 증거를 읽기만 한다.

```sh
node "$HFGS/scripts/task.mjs" plan "$taskFile" --repo "$REPO"
node "$HFGS/scripts/task.mjs" start "$taskFile" --repo "$REPO"
# 구현 후 실행
node "$HFGS/scripts/task.mjs" verify "$taskFile" --repo "$REPO"
```

빈 값·공백뿐인 `HFGS_HOME`은 기본 경로를 사용한다. 기본 기록은 `~/.hf-game-studio`에 두며 `HFGS_HOME`으로 변경한다. 작업 ID가 여러 프로젝트에 있으면 해당 게임 루트에서 실행한다. [역할별 공유 작업표](lead/sessions.md)와 [Codex 연속 실행](lead/persistent.md)은 사용 조건이 다르다.

`check`와 `verify`는 출력 끝에 사용량 한 줄을 붙입니다(`사용량: 검사 실행 12.3초 | 시작 후 1시간 5분`). `consult.mjs review`·`write`도 전문가 호출이 쓴 토큰·비용·시간을 한 줄로 알려 주고(`사용량: codex 입력 12,345 · 출력 678 토큰, 비용 미측정, 42.0초`) 보고서에 `usage`와 `duration_ms`로 남깁니다. 알려 주기만 하고 한도를 정하거나 통과 여부를 바꾸지 않습니다. CLI가 알려 주지 않은 값은 0으로 채우지 않고 "미측정"으로 둡니다(구독 로그인으로 도는 CLI는 대개 비용을 알려 주지 않습니다). `consult.mjs stats`는 리뷰어별로 잰 토큰·비용·시간의 합을 함께 보여 줍니다(`metered`는 토큰을 잰 보고서 수).

전문가 호출의 시간 제한은 `consult.mjs review|write --timeout-minutes N`(1~120)으로 호출마다 정합니다. 기본은 리뷰 20분, 글 30분입니다.

### 여러 작업을 동시에 진행하기

서로 기다릴 것이 없고 범위가 겹치지 않는 작업은 작업마다 다른 git 워크트리에서 워커(리드와 같은 모델의 서브에이전트)가 동시에 할 수 있습니다. 작업 하나하나의 명령은 위와 같고 `--repo`만 그 작업의 워크트리입니다.

```text
wave.mjs plan T1.json T2.json ...   의존(after)·범위 겹침·검사 기준 파일로 웨이브를 나눔
  → wave.mjs open <한 웨이브>        본 트리가 깨끗할 때 작업마다 워크트리(~/.hf-game-studio/worktrees/ 아래)
  → 워커마다 start → 구현 → verify → 필요한 검토와 증거 → 계약이 있으면 finish
  → wave.mjs land <작업들>           verify·리뷰가 끝난 변경을 본 트리로 복사(커밋 안 함) + 합친 트리에서 검사를 다시 돌림
  → 사용자에게 커밋을 물음 → wave.mjs close <작업들> → 다음 웨이브
```

브라우저 검사는 [작업별 포트와 동시 실행 한도](lead/waves.md#병렬-브라우저-검사)를 따릅니다. 고정 포트를 공유하는 스크린샷 검사는 순서대로 실행합니다. 승인된 [웨이브 전결](lead/waves.md#공용-파일과-일반-웨이브-전결)이 있으면 해당 범위에서 publish를 사용합니다.

### 작업 파일

```json
{
  "task_id": "M1-T1-merc-data",
  "kind": "balance-data",
  "objective": "Create the first mercenary, Ash, in data/mercenaries.json ...",
  "scope": {"paths": ["data/mercenaries.json"]},
  "schema": "design/schemas/mercenaries.schema.json",
  "context_sections": {"design/gdd.md": ["규칙", "수치와 공식"]},
  "success_criteria": ["AC1: data/mercenaries.json validates against the schema ...", "AC2: ..."],
  "acceptance_map": {"AC1": ["@auto"]}
}
```

| 필드 | 뜻 |
|---|---|
| `kind` | 아래 표의 작업 종류 |
| `task_id`, `objective`, `scope.paths`, `success_criteria` | 필수. 수용 기준은 `AC1: ...`처럼 ID로 시작 |
| `acceptance_commands`, `acceptance_map` | 직접 적는 검사(명령 문자열, 또는 셸 없이 그대로 도는 인자 배열 `["node","-e","..."]`)와 기준↔검사 연결. map은 검사를 표시 문자열이나 같은 배열로 가리키고, `"@auto"`는 자동으로 만든 검사 전부 |
| `static_commands`, `static_config`, `static_off` | 정적 검사: 작업과 상관없이 언제나 통과해야 하는 검사(타입 검사, 린트). 형식은 `acceptance_commands`와 같고 자동 정적 검사에 더해진다. `static_config`는 그 설정 파일(검사 기준 파일이 됨). `"static_commands": []`는 자동 정적 검사를 끄고, 그때는 `static_off`에 이유가 필요 |
| `check_timeout_minutes` | 검사 하나의 시간 제한(분, 1~120의 정수, 기본 10). 정적 검사와 수용 검사 모두에 적용되고 `start`·`check`·`verify`와 리뷰가 돌리는 검사가 같은 값을 쓴다. 긴 플레이테스트나 내보내기처럼 원래 오래 걸리는 검사가 있는 작업은 늘리고, 금방 끝나야 하는 검사만 있는 작업은 줄여 멈춘 검사를 일찍 드러낸다. 제한을 넘긴 검사는 `ERR(timeout)`으로 나오고 출력 끝에 제한 값이 적힌다 |
| `no_visual_check` | web-prototype·web-scene·godot-scene에서 화면 검사를 건너뛰는 이유(규칙 함수만 고침 등). 리뷰어에게 넘어감 |
| `allow_out_of_scope` | 범위 밖이지만 바뀌어도 되는 파일 |
| `after` | 이 작업보다 먼저 끝나 커밋돼 있어야 하는 작업의 `task_id` 배열. `wave.mjs`가 웨이브를 나눌 때 읽는다 |
| `baseline_green` | 처음부터 검사가 통과하는 게 맞는 이유(리팩터 등). 적으면 red-first를 건너뜀 |
| `role` | 역할 덮어쓰기. `null`이면 역할 규칙을 넣지 않음 |
| `context_docs`, `context_sections` | 읽을 단일 원본 문서와 섹션. 기본은 `design/` 네 문서 중 있는 것 |
| `schema`, `data_files`, `expect` | 데이터 스키마 검사. `expect`는 바뀌어야 할 값 `{"/mercenaries/[id=ash]/hire_cost": 120}`. Godot 작업에 적으면 `godot-check`와 함께 데이터 검사도 만든다(`test/` 아래 JSON은 데이터로 보지 않음) |
| `glossary` | narrative 전용. 대사 검사의 용어집(기본 `design/glossary.md`) |
| `assets_manifest`, `asset_files` | 애셋 규격 검사. `asset_files`를 생략하면 `scope.paths`의 PNG·WAV. 매니페스트 항목의 `prompt`(선택 `negative_prompt`)가 생성 프롬프트 |
| `asset_pipeline` | `project_id`, `output_class`, `duration_seconds`(SFX). 참조 편집은 `workflow_id`와 `reference_image` 또는 순서가 있는 `reference_images` |
| `screenshot` | `url`·`file`·`electron` 중 하나와 `selector`(필수), `serve`, `ready_selector`, `expect_text`, `steps`, `name`. 로컬 서버 주소면 `serve` 필수 |
| `writer`, `dtl_dir` | 글 작업. `"writer": "none"`은 작가 brief를 뺌(변환만 하는 작업), `dtl_dir`는 그 폴더의 `.dtl`이 JSON의 변환 결과와 같은지도 검사 |
| `godot_project` | Godot 프로젝트가 루트가 아닐 때의 폴더 |
| `godot_tests` | godot-code·godot-scene: 이 작업이 만드는 gdUnit4 테스트 파일(범위 안). 자동 검사가 `--require`로 이 파일이 있어야 통과해 red-first가 걸린다 |

### 작업 종류

| kind | 만드는 쪽 | 자동 수용 검사(정적 검사) | 필수 입력 |
|---|---|---|---|
| gdd, lore | Claude 구조 + Argon 문장 | 없음 | |
| narrative | Argon 쓰고 Claude 검수 | `dialogue-to-dtl.mjs --check`(스키마·그래프 규칙·용어집 인물·Dialogic 변환) | `schema` |
| balance-data, economy-data | Claude | 스키마(+`expect`) | `schema` |
| level | Claude | 스키마(`schema` 있을 때) | |
| art-image | asset-pipeline | PNG 매니페스트 | `assets_manifest`, `asset_pipeline` |
| art-edit | asset-pipeline(Codex CLI provider) | PNG 매니페스트 | 위 + `reference_image` 또는 `reference_images`, `workflow_id` |
| sfx | asset-pipeline | WAV 매니페스트 | `assets_manifest`, `asset_pipeline` |
| web-code | 리드 | game/ Vitest, 빌드, 구조 검사 | [웹 본편](lead/web.md) |
| web-scene | 리드 | web-code와 화면 검사 | `screenshot` 또는 `no_visual_check` |
| web-prototype | Claude (Phaser 4) | 스크린샷 (타입 검사, 구조 검사) | `screenshot` 또는 `no_visual_check` |
| code | Claude | `acceptance_commands`의 테스트 (구조 검사) | |
| godot-code | Claude (Godot 4.7) | `godot-check.mjs all`(+`schema` 있으면 데이터 검사) (구조 검사) | |
| godot-scene | Claude (Godot 4.7) | 위와 같음. 화면 흐름은 `acceptance_commands`의 `godot-playtest.mjs` (구조 검사) | `godot-playtest.mjs`나 `godot-check.mjs shot` 수용 검사, 또는 `no_visual_check` |

괄호 안의 정적 검사는 조건이 맞을 때만 생깁니다. 타입 검사(`npm --prefix prototype run typecheck`)는 `prototype/package.json`에 `typecheck` 스크립트가 있을 때, 구조 검사(`node tools/hfgs/check-structure.mjs design/structure.json`)는 `design/structure.json`이 있을 때입니다. 둘 다 템플릿을 깔면 생깁니다.

### 애셋(이미지·효과음)

[애셋 실행 절차](lead/assets.md)에 따라 `scripts/assets.mjs`로만 생성·조회·반입한다. 스크립트는 [asset-pipeline](https://github.com/prentice7725/asset-pipeline) MCP 서버를 stdio로 실행한다. 서버 명령은 `HFGS_ASSET_MCP`(JSON)를 우선하고, 없으면 현재 호스트부터 Antigravity·Gemini·Claude·Codex 설정에서 찾는다. 프롬프트와 납품 규격은 매니페스트에서 읽는다.

중단 시 `status`로 기존 실행만 확인한다. 사용자가 직접 검토하고 선택한 후보에만 `pick TASK.json N --approved --sha256 HASH --repo GAME`을 사용한다. 반입 후 `task.mjs verify`로 매니페스트를 검사한다.

### 웹 프로토타입(Phaser 4)

재미를 빨리 확인하고 **버리는** 프로토타입입니다. 데이터(`data/*.json`)와 대사 JSON은 Godot 본편과 같은 파일을 읽습니다(Vite `publicDir`가 `../data`). 규칙 로직은 `src/rules/`의 순수 함수에 두고 Vitest로 테스트하며, 목록·대사 같은 글자 UI는 캔버스 옆 DOM 패널(`#hud`)에 그려 스크린샷 검사가 글자를 읽을 수 있게 합니다. 엔진 중립 대사 JSON의 작은 재생기(`src/dialogue/player.ts`, 조건·변수 포함)도 들어 있습니다. 자세한 것은 [templates/phaser/README.md](../templates/phaser/README.md).

web-prototype 작업 파일은 `screenshot: {"serve": "npm --prefix prototype run dev", "url": "http://localhost:5173", "selector": "#hud", "expect_text": "<작업이 새로 그리는 글자>"}`와 `acceptance_commands: ["npm --prefix prototype test"]`로 검사합니다(예: `examples/tasks/contract-board-ui.json`). 템플릿이 이미 계약 목록과 성공 확률을 그리므로 `expect_text`에 계약 제목을 적으면 red-first가 처음부터 통과합니다. 작업은 템플릿에 없는 것(예: GDD "계약 해결": 받기 버튼 → `src/rules/contract.ts`의 `resolveContract` 판정 → `src/rules/guild.ts` 장부 → `#hud`에 결과와 금화 표시)을 시키고, `expect_text`에는 그 결과 글자(예: `금화`)를 적습니다.

### Godot 본편(4.7)

프로토타입에서 확인한 재미를 Godot으로 만듭니다. 데이터·대사 JSON·애셋은 프로토타입과 같은 파일이고, 규칙 공식(`scripts/rules/contract_rules.gd`)은 프로토타입의 `contract.ts`와 같은 숫자를 내야 합니다(두 테스트가 같은 경우를 봅니다). 대사는 `tools/hfgs/dialogue-to-dtl.mjs ... --out-dir dialogue`로 `.dtl`을 만들어 Dialogic 2가 읽습니다. 자세한 것은 [templates/godot/README.md](../templates/godot/README.md). 에디터 조작과 플레이테스트(실행·입력·스크린샷)는 hi-godot/godot-ai MCP로 합니다. 붙이는 법은 [SKILL.md](../SKILL.md)의 Godot 본편 절, 선택 근거는 [설계 문서](design/game-studio-v2.md)의 "Godot MCP 후보"에 있습니다.

| 검사 | 명령 | 하는 일 |
|---|---|---|
| 문법 | `godot-check.mjs syntax` | `--import`로 클래스 캐시를 만든 뒤 `scripts/`·`test/`의 `.gd`를 `--check-only`로 파싱 |
| 테스트 | `godot-check.mjs test` | gdUnit4 CLI(헤드리스). 종료 코드 0 성공, 100 실패, 101 경고 |
| 부팅 | `godot-check.mjs run` | 헤드리스로 시작 장면을 띄워 스크립트 오류와 `HFGS_READY` 로그 확인 |
| 화면 | `godot-check.mjs shot` | 창을 띄워(리눅스는 xvfb-run) Movie Maker로 프레임 PNG. 사람이 봄 |

godot-code·godot-scene 작업은 `godot-check.mjs all`(문법+테스트+부팅)이 자동 수용 검사입니다(예: `examples/tasks/contract-rules-godot.json`). Dialogic 2는 아직 alpha(2.0-alpha-20)라 버전을 고정했습니다.

화면 흐름은 `tools/hfgs/godot-playtest.mjs`로 자동 검사합니다. 에디터를 godot-ai와 함께 띄워 둔 채, 시나리오(`test/playtest/*.json`)대로 버튼을 누르고, 대사를 Enter로 넘기고, 선택지를 고르고, 라벨 글자(`expect`)와 컨트롤이 보이는지(`visible`)를 확인합니다. 누를 곳은 컨트롤의 캔버스 좌표(기준 해상도)인데 godot-ai는 창 좌표로 입력을 넣으므로, 누를 때마다 루트 창의 `size`·`content_scale_*`(stretch 모드·비율)를 읽어 창 좌표로 바꿉니다. 정수 배율 stretch(`content_scale_stretch=integer`)는 다루지 않습니다. 이 명령을 `acceptance_commands`에 넣으면 "직접 확인"이던 화면 기준이 수용 검사가 됩니다. 포트는 기계마다 다르므로 `GODOT_AI_PORT`·`GODOT_AI_WS_PORT` 환경변수로 주고 `task.mjs`·`consult.mjs review`를 그 환경에서 돌립니다. 소리처럼 자동으로 못 보는 기준은 사람이 확인하고 `consult.mjs dispose <보고서> "AC5=confirmed:들어 봄"`으로 남깁니다.

```bash
GODOT_AI_PORT=8001 GODOT_AI_WS_PORT=9501 node tools/hfgs/godot-playtest.mjs test/playtest/accept.json
```

## 검사를 믿을 수 있게 하는 규칙

- **red-first.** `start`는 손대기 전 트리에서 수용 검사를 돌려 적어도 하나는 실패해야 넘어갑니다. 모두 통과하면 `ACCEPTANCE_ALREADY_GREEN`으로 거절합니다. 그 검사는 맞는 결과와 엉터리 결과를 가르지 못하기 때문입니다. 새 파일을 만드는 작업은 파일이 없어 자연히 실패합니다. 이미 있는 데이터를 고치는 작업은 `expect`에 바뀔 값을 적으면 수정 전에는 실패하고 수정 후에 통과하는 검사가 됩니다. 처음부터 통과하는 게 맞으면(리팩터) `baseline_green`에 이유를 적습니다. 검사를 돌릴 수 없으면(exit 0·1이 아닌 끝: 인자·경로 오류, 시간 초과, 실행 파일 없음) 그 실패는 작업과 상관없으므로 `ACCEPTANCE_BROKEN`으로 거절합니다.
- **정적 검사는 시작 전에 통과해야 합니다.** 타입 검사·구조 검사처럼 작업과 상관없이 언제나 통과해야 하는 검사는 수용 검사와 반대로 `start` 때 통과해야 합니다. exit 1이면 `STATIC_BASELINE_FAILING`, 0·1이 아니면 `STATIC_BROKEN`, 검사가 작업 트리를 바꾸면(`--fix` 같은 자동 수정) `STATIC_DIRTY`로 거절합니다. 원래 있던 위반을 눈감아 주는 기준선은 두지 않습니다. 먼저 고치는 작업을 따로 하거나 검사 대상을 통과하는 폴더로 좁힙니다. `check`·`verify`는 정적 검사를 먼저 돌리고, 실패해도 수용 검사까지 돌려 둘을 나눠 보여 줍니다. 정적 검사가 하나라도 실패하면 `verify`는 통과가 아니고 리뷰 명령도 내지 않습니다. 정적 검사는 수용 기준 판정(AC 표)에 들어가지 않고, 리뷰어에게는 검사 결과로 함께 넘어갑니다. 정적 검사가 red-first를 대신하지는 않습니다.
- **구조 검사.** `design/structure.json`의 층(layer)마다 `files`(저장소 기준 글롭)의 파일을 읽어, `forbid_imports`(패키지 이름이나 경로 글롭. 상대 경로 import는 파일 위치에서 풀어 비교)와 `forbid_patterns`(줄 단위 정규식과 `why`. 주석 줄은 `in_comments: true`일 때만 봄)에 걸리는 줄을 `파일:줄: [층] 이유`로 출력합니다. 기본 설정은 프로토타입 규칙(`prototype/src/rules/`, 테스트 제외)의 `phaser`·장면·UI import, `Math.random`·`Date.now`·`new Date`, `@ts-ignore`·`@ts-expect-error`와 Godot 규칙(`scripts/rules/`)의 `Node`·`Control` 상속, `get_node`·`$노드`, `randf`·`randi`, `res://scenes/`를 막습니다. 규칙 함수가 순수해야 시뮬레이션과 테스트가 같은 입력에서 같은 답을 냅니다. 파일이 없는 층은 경고만 내고 통과합니다. 정규식 검사라 우회할 수 있으니 리뷰는 그대로 필요합니다. ESLint를 쓰고 싶으면 `static_commands`에 적습니다.
- **화면 검사는 빠뜨릴 수 없습니다.** 화면을 바꾸는 작업(web-prototype은 `screenshot`, godot-scene은 `godot-playtest.mjs`나 `godot-check.mjs shot` 수용 검사)은 화면 검사가 없으면 `plan`이 `VISUAL_CHECK_REQUIRED`로 거절합니다. 규칙 함수만 고치는 작업은 `no_visual_check`에 이유를 적고, 그 이유는 리뷰어에게 넘어갑니다. `verify`가 통과하면 화면 검사가 출력한 스크린샷·프레임의 경로와 SHA-256을 작업 기록의 `verify.evidence`에 남기고 출력 끝에 보여 줍니다. 보이는 모양은 그 파일을 열어 사람이 확인합니다. 리뷰어에게는 증거 경로를 `controller_notes`로 알려 주고, 이미지를 읽을 수 있는 리뷰어는 직접 엽니다. `godot-check.mjs shot`은 여러 프레임 가운데 마지막 한 장만 `프레임:` 줄로 내므로 증거도 그 한 장입니다.
- **검사 도구의 exit 코드.** `tools/`의 검사 도구는 0 통과, 1 결과가 틀림(작업이 만들 파일이 아직 없는 것 포함), 2 검사를 돌릴 수 없음(사용법, 스키마·용어집 같은 검사 기준 파일이 없음, Godot·에디터 연결 실패)으로 끝납니다. 직접 적는 수용 검사도 이 규칙을 따라야 red-first가 뜻을 가집니다.
- **테스트 이름 필터는 빈 매치도 통과합니다.** `vitest run -t 이름`은 맞는 테스트가 하나도 없으면 모두 건너뛰고 exit 0입니다. start가 `ACCEPTANCE_ALREADY_GREEN`으로 거절하지만, 새 규칙의 테스트는 새 파일에 두고 그 파일을 수용 검사로 적는 편이 낫습니다(`npm --prefix prototype test -- src/rules/hire.test.ts`).
- **검사 기준은 범위 밖.** 스키마, 애셋 매니페스트, 대사 검사의 용어집, 참조 이미지, 정적 검사의 설정 파일(`design/structure.json`, `prototype/tsconfig.json`, `static_config`)은 `scope.paths`에 둘 수 없고(plan이 거절), `start` 때 해시를 기록해 `verify`에서 바뀌었으면 실패합니다. 기준을 느슨하게 고쳐 통과시키는 길을 막습니다.
- **범위 검사.** 개별 경로를 지정하고 이름 변경은 삭제·추가 두 경로를 모두 포함합니다. `verify`는 작업 전과 비교해 바뀐 파일이 `scope.paths`(또는 `allow_out_of_scope`) 안에 있어야 통과합니다. 작업 전부터 바뀌어 있던 파일은 내용이 더 바뀌었을 때만 이 작업의 변경으로 봅니다.
- **섹션 단위 읽기.** 설계 문서가 커질수록 통째로 읽는 비용이 빠르게 늘고, Read 한도(약 2.5만 토큰)를 넘으면 실패합니다(원본 템플릿 [#64](https://github.com/Donchitos/Claude-Code-Game-Studios/issues/64), [#136](https://github.com/Donchitos/Claude-Code-Game-Studios/issues/136)). `context_sections`에 섹션을 적으면 plan이 줄 범위를 찾아 그 범위만 읽게 하고, 40KB가 넘는 문서는 섹션을 안 적어도 통째로 읽지 않게 합니다. 작가 brief에도 같은 지시가 들어갑니다.
- **효과는 노드 상태로 검사합니다.** 소리를 틀었는지는 테스트용 카운터가 아니라 `AudioStreamPlayer.playing`으로, 그림은 `texture`와 보임으로 봅니다(godot-scene 규칙). 마일스톤 3에서 리뷰어가 카운터만 보는 테스트를 잡았습니다.
- **검사는 셸 없이 돕니다.** 자동으로 만든 검사와 배열로 적은 검사는 인자 배열 그대로 실행하고, 명령 문자열은 bash 따옴표 규칙대로 인자로 나눠 바로 실행합니다. Windows의 cmd.exe는 큰따옴표 안의 `\"`를 모르고 `%이름%`을 확장해서, `--expect "/p=\"A&B\""` 같은 기대값이 쪼개지거나 바뀌었습니다. 앞에 붙인 `NAME=값`은 환경변수가 됩니다. 셸로 도는 명령은 셸 문법이 있는 명령(따옴표 밖의 파이프·리다이렉트·`&&`·줄바꿈·글롭·`$`, 큰따옴표 안이라도 이스케이프되지 않은 `$`·백틱, 따옴표 밖의 `#` 주석, 따옴표 밖 역슬래시 뒤의 공백·따옴표처럼 bash 이스케이프로 읽히는 것)과 실행 파일을 못 찾는 명령(셸 내장 명령, 진입점을 풀 수 없는 배치 래퍼)뿐입니다.
- **작업 리뷰 범위.** 검증한 변경·수용 기준·검사 결과와 허용한 정본 발췌 및 승인된 증거만 보냅니다. [사전 확인](lead/consult.md#전송-전에-확인)에서 실제 수신처와 자료 목록을 대조합니다.

### JSON 데이터 검사

validate-data는 숫자의 exclusiveMinimum·exclusiveMaximum, 배열의 uniqueItems(객체 키 순서 무시), 정확히 한 가지 조건만 만족해야 하는 oneOf를 검사한다. 로컬 참조만 허용한다. 지원하지 않는 키워드(UNSUPPORTED_SCHEMA)와 잘못된 스키마(INVALID_SCHEMA)는 데이터에 해당 필드가 없어도 종료 코드 2로 중단한다. Godot 프로세스 시작 실패도 도구 오류다. 둘 다 시작 전 수용 검사의 예상 실패로 인정하지 않는다.

## 주의

- **asset-pipeline은 준비 상태부터 확인합니다.** 마일스톤 1·3에서 초상화·표정 편집·효과음은 실제 모델로 돌았습니다. 첫 작업 전에 `asset_capabilities`로 준비 상태를 보고 한 건 돌려 보세요. `PIXEL_STATIC`은 32색 양자화와 Pixel Gate를 통과해도 그림이 엉터리일 수 있습니다(plan이 경고). 생성 모델이 내는 것은 격자가 맞지 않는 유사픽셀이라 **픽셀아트는 v2 범위에서 뺐습니다**(실험적으로만 남김, [설계 문서](design/game-studio-v2.md)의 "애셋을 Godot으로").
- **그림과 소리는 사람 승인까지.** `check-assets.mjs`는 크기·투명도·용량·길이·채널만 봅니다. 화풍·캐릭터 일관성과 소리 품질은 사람이 보고 들어 승인합니다. 승인 전 애셋은 아틀라스나 장면에 넣지 않습니다.
- **스크린샷 검사.** 대상 저장소에 Playwright가 있어야 합니다. 스크린샷은 저장소 밖 `~/.hf-game-studio/screenshots`(`HFGS_CAPTURE_ROOT`를 지정하면 그 아래 screenshots, `HFGS_SCREENSHOT_DIR`가 최우선)에 저장합니다. 화면 증거로 남으므로 정리되는 임시 폴더에 두지 않습니다. 서버 종료는 Linux·macOS에서 프로세스 그룹 단위로 테스트했고, Windows(`taskkill /T`)는 테스트하지 않았습니다.
- **agy 모델.** 기본 작가는 `gemini-4-argon`(high)입니다. `agy models` 목록에 없는 모델은 실행 전에 막습니다(agy는 모르는 모델을 받으면 조용히 기본 모델로 돕니다).
- **스팀 출시.** AI 생성 콘텐츠 공개 의무와 각 생성 서비스의 상업적 이용 조건을 확인하세요(`design/art-bible.md`에 기록란이 있습니다).
- **v1에서 설치한 `hyperfusion.config.json`**이 게임 저장소에 남아 있으면 setup이 알려 줍니다. hyperfusion을 따로 쓰지 않으면 지워도 됩니다.

## 테스트

```bash
npm test
```

`windows-compat` 잡은 Windows PowerShell에서 `tools/godot-desktop.ps1 -CompileOnly`로 격리 데스크톱 코드를 컴파일하고 명령 실행, 브라우저 증거, 워크트리 복구와 카드 분류를 검사합니다. 실제 화면 캡처는 Godot이 설치된 Windows에서 `HFGS_TEST_DESKTOP=1`을 설정한 뒤 `node --test tests/godot-capture.test.mjs`로 따로 확인합니다.

`start`·`verify` 테스트는 임시 git 저장소를 만들어 실제로 커밋하고 비교합니다. Godot 검사 도구는 가짜 Godot 실행 파일로 명령 구성과 종료 코드 처리를 테스트합니다. CI는 Node 24에서 돌고, 별도 잡 둘이 템플릿을 실제로 검증합니다: `phaser-template`(npm install·Vitest·tsc·빌드·Playwright 스크린샷)과 `godot-template`(Godot 4.7.2 다운로드·애드온 설치·문법·gdUnit4·헤드리스 부팅·xvfb 스크린샷). Phaser·Vite·Godot 새 버전에서 템플릿이 깨지면 거기서 드러납니다.
