# hf-game-studio v2: 게임 개발 특화 설계

작성: 2026-10-30. 상태: 방향 결정됨(아래 "결정"). 세부 구현은 실행 순서대로 진행.

## 결정 (2026-10-30)

| 질문 | 결정 |
|---|---|
| hyperfusion 의존 | **의존을 끊고 좋은 부분만 가져온다.** 무엇을 가져올지는 "hyperfusion에서 가져올 것" 참고 |
| Godot 버전 | **4.7 이상으로 고정** (godot-ai MCP 요구 사항, Dialogic 2는 4.5 이상) |
| 대사 형식 | **엔진 중립 JSON이 원본이고, Dialogic 2 타임라인(`.dtl`)으로 변환한다.** 웹 프로토타입도 같은 JSON을 읽는다 |
| 웹 프로토타입 | **Phaser 4** (4.2.x, Vite + TypeScript) |

## 왜 바꾸나

hf-game-studio는 hyperfusion 위에 게임 작업 종류를 얹는 얇은 층으로 시작했다. hyperfusion의 원래 목적은 Claude 토큰을 아끼면서 다른 모델(Codex, Grok, Gemini)에게 일을 넘기는 것이었고, 일반 앱·웹 개발에 맞춰 커졌다. 그 결과 게임 작업에는 맞지 않는 부분이 생겼다.

- 작업 종류가 hyperfusion의 6종(code, ui, image-asset, tests, refactor, docs)에 묶여 효과음을 `image-asset`으로 우회해야 한다(PR 8).
- Claude 일꾼은 MCP를 쓸 수 없어(`--disallowedTools mcp__*`) 애셋 파이프라인과 Godot 에디터를 부를 수 없다.
- 리드 가드도 MCP를 읽기 전용 목록만 통과시킨다.

이제 Claude Max를 쓰므로 "Claude 토큰 아끼기"라는 전제가 이 프로젝트에서는 약해졌다. v2는 **Claude가 주도하고, 분야마다 잘하는 모델을 전문가로 부르는 스튜디오**로 방향을 바꾼다.

## 원칙

1. **Claude가 리드이자 주 구현자다.** 설계, 코드, 통합, 검수를 맡는다. (2026-11-27 덧붙임: 리드를 호스트 모델로 넓혔다. Codex·Antigravity·Gemini CLI에서도 같은 절차로 돌고, 리뷰어와 작가의 기본값이 리드의 계열에 맞춰 바뀐다. 이 문서의 "Claude"는 그때의 리드를 뜻한다. 호스트별 차이는 SKILL.md의 "호스트".)
2. **전문가는 잘하는 일만 한다.**
   - 이미지 생성·편집: Claude는 할 수 없으므로 ComfyUI(로컬), Codex, Grok에 맡긴다.
   - 시나리오·대사·로어: Gemini Argon. 문장이 살아 있다. Claude는 용어집과 설정에 맞는지 검수하는 편집자를 맡는다.
   - 리뷰: 작성한 모델과 **다른 계열**이 한다. Claude가 쓴 코드는 Codex나 Gemini가, 다른 모델이 쓴 결과는 Claude가 본다.
3. **웹은 프로토타입, Godot은 본편이다.** 웹으로 재미를 빨리 확인하고 버린다. 실제 게임은 Godot 4.x로 만들고, 게임 성격에 따라 GDScript와 C# 중 고른다.
4. **엔진과 무관한 산출물이 원본이다.** 설계 문서, 데이터 JSON, 애셋 매니페스트, 애셋 파일은 웹에서 Godot으로 그대로 넘어간다.
5. **사람 승인은 그대로 둔다.** 그림과 소리는 사람이 보고 듣고 승인한다. 기계 검사는 규격만 본다.

## 구조: 저장소 셋, 역할 분명히

코드를 한 저장소로 합치지 않는다. hyperfusion은 아직 빠르게 바뀌고(0.30.0), asset-pipeline은 Python, ComfyUI, Aseprite, ffmpeg를 끌고 오는 무거운 스택이다. 대신 역할을 나눈다.

| 저장소 | 역할 | v2에서의 관계 |
|---|---|---|
| hf-game-studio | 게임 스튜디오의 두뇌: 작업 종류, 역할, 검사 도구, 흐름 | 중심. Claude Code 플러그인(스킬, 에이전트, 훅)으로 게임 저장소에 설치 |
| asset-pipeline | 애셋 공장: 이미지, 픽셀, 애니메이션, 효과음 | MCP 서버로 연결. 리드가 직접 호출 |
| hyperfusion | (의존 끊음, 9단계 완료) | 외부 CLI 어댑터·마스킹(`scripts/lib/`)과 수용 검사 무결성(`scripts/task.mjs`)만 옮겨 왔다 |
| Godot MCP(외부) | Godot 에디터·실행 제어 | MCP 서버로 연결 |

## hyperfusion에서 가져올 것

hyperfusion은 Claude 토큰을 아끼려는 위임 엔진이라 라운드, 리스, 워크트리, 메모리, 자동 조종 같은 장치가 크다. v2는 Claude가 직접 구현하므로 이 장치들은 필요 없다. 아래만 옮겨 오고, 옮길 때 hf-game-studio 규모에 맞게 줄인다.

| 가져올 것 | hyperfusion 출처 | 왜 |
|---|---|---|
| 외부 CLI 어댑터: 모델 고정, 지원 플래그·인증 확인, 결과 JSON 스키마 고정 | `scripts/adapters/{codex,antigravity,agy-model,grok,common}.mjs` | Codex 리뷰, Argon 글쓰기를 안정적으로 부르는 핵심. Windows에서 agy 프롬프트 길이 문제 같은 현장 경험이 담겨 있다 |
| 교차 계열 리뷰 규칙: 리뷰어에게 작성자의 요약·주장·이전 판정을 주지 않고 diff, 파일, 검사 결과만 준다 | `review-plan.mjs`, `references/review-protocol.md` | 리뷰가 작성자의 결론에 끌려가지 않게 한다 |
| 지적별 처분: act, consider, noted, dismissed, contract_misread와 이유 | `review-plan.mjs`, `metrics` | 리뷰어별로 쓸모 있는 지적 비율을 볼 수 있다 |
| 수용 검사 무결성: 검사 기준 파일은 작업 범위 밖, 시작 전에 이미 통과하면 거절(red-first) | `acceptance-integrity.mjs`, `acceptance.mjs` | 검사를 느슨하게 고쳐 통과하는 길을 막는다. 지금 `brief.mjs`에도 일부 있다 |
| 비밀 읽기 차단, 출력 마스킹 | `bash-policy.mjs`(`secretReadDeny`), `redaction.mjs` | 외부 CLI에 키나 토큰이 새지 않게 한다 |

가져오지 않는 것: 라운드와 리스(`fusion-state`, `writer-lease`), 워크트리 관리, 메모리 시스템, 자동 조종, 사용량 계산, 팀 구성. 대량 병렬 구현이 꼭 필요해지면 그때 hyperfusion을 따로 쓴다. (2026-12-10 덧붙임: 독립인 작업을 워크트리에서 동시에 돌리는 작은 장치를 시험한다. 라운드·리스·자동 조종은 여전히 가져오지 않는다. [game-studio-v4-waves.md](game-studio-v4-waves.md).)

## 전문가 호출

| 일 | 전문가 | 호출 방식 | Claude의 역할 |
|---|---|---|---|
| 이미지 생성 | ComfyUI(Anima, Krea2) | asset-pipeline MCP `asset_generate` | 프롬프트 작성, 후보 1차 선별(이미지는 볼 수 있음) |
| 참조 편집(표정·포즈 변형) | Codex imagegen, Grok imagine | asset-pipeline MCP, `workflow_id` 명시 | 참조와 결과 비교 |
| 픽셀 스프라이트·걷기 애니메이션 | ComfyUI + Aseprite | asset-pipeline MCP | Pixel Gate 결과 확인 |
| 효과음 | Stable Audio 3 | asset-pipeline MCP, SFX | 프롬프트 작성(소리는 들을 수 없음) |
| 시나리오·대사·로어 | Gemini Argon | `agy` CLI, 읽기 전용 | 용어집·세계관 일관성 검수 |
| 코드 리뷰 | Codex(또는 Gemini) | `codex exec` 읽기 전용 샌드박스 | 지적을 검증하고 반영 |

리드가 asset-pipeline을 직접 부르므로 MCP 차단 문제는 사라진다.

## 단계별 흐름

### 1. 컨셉
- GDD, 세계관, 용어집 초안: Claude가 구조를 잡고 Argon이 문장과 분위기를 쓴다.
- 아트 바이블과 무드: asset-pipeline으로 컨셉 이미지 후보를 만든다.

### 2. 웹 프로토타입(버림): Phaser 4
- Phaser 4(4.2.x) + Vite + TypeScript. 공식 생성기 `npm create @phaserjs/game@latest`로 시작한다.
- 핵심 루프만 만든다. 데이터 JSON, 애셋, 대사 JSON은 Godot과 같은 파일을 읽는다.
- 검사는 두 층이다.
  - 규칙 로직: 엔진과 분리해 Vitest로 단위 테스트한다.
  - 화면: Playwright로 부팅을 확인하고 스크린샷을 찍는다. 화면 비교가 흔들리지 않게 소프트웨어 GL(swiftshader), 고정 프레임, 움직이는 영역 가리기를 쓴다.
  - 기존 `screenshot.mjs`를 Phaser용으로 넓힌다.
- 남기는 것: 재미 판정, 수치(데이터 JSON), 대사, 설계 문서 수정. 코드는 버린다.

### 3. Godot 본편: 4.7 이상
- 데이터 JSON, 대사 JSON, 애셋을 그대로 가져온다.
- 언어는 게임별로 정한다. 기본은 GDScript이고, 무거운 시뮬레이션이나 .NET 라이브러리가 필요하면 C#을 쓴다.

## 대사: 엔진 중립 JSON → Dialogic

원본은 엔진 중립 JSON 하나다. Argon이 쓰고, Claude가 스키마와 용어집으로 검수한다.

- **스키마:** 화자, 표정(portrait), 대사, 선택지, 조건, 변수 설정, 점프와 라벨. Dialogic 2의 이벤트(text, join/leave, choice, condition, set, label/jump)에 1:1로 대응하는 범위만 쓴다. 여기서 벗어나는 기능은 넣지 않는다.
- **변환:** `tools/dialogue-to-dtl.mjs`(setup이 게임 저장소의 `tools/hfgs/`로 복사)가 JSON을 Dialogic 타임라인 텍스트(`.dtl`)로 만든다. `.dtl`은 사람이 읽을 수 있는 텍스트 형식이라 변환 결과를 바로 리뷰할 수 있다.
- **캐릭터:** 화자 ID는 Dialogic 캐릭터 파일(`.dch`) 이름과 같게 맞춘다. 캐릭터 파일은 Godot에서 만든다.
- **번역:** Dialogic의 CSV 번역 기능을 쓴다. 원본 JSON에는 대사 ID를 둬서 번역 키로 쓴다.
- **웹 프로토타입:** Phaser 쪽은 같은 JSON을 읽는 작은 재생기를 둔다. 프로토타입이 끝나면 버린다.
- **검사:** JSON 스키마 검사, 용어집에 없는 고유명사 검사, 변환한 `.dtl`을 Godot에서 `DialogicTimeline.from_text`로 읽어 보는 스모크 테스트.

## Godot 검증

리서치 결과를 정리하면 다음과 같다.

| 검사 | 방법 | 비고 |
|---|---|---|
| 문법 | `godot --headless --check-only --script <file>.gd` | 오토로드를 참조하는 스크립트는 실행해 봐야 한다 |
| 단위 테스트 | **gdUnit4** (GDScript와 C# 모두), GUT (GDScript 전용) | gdUnit4 CLI 종료 코드: 0 성공, 100 실패, 101 경고. GUT은 실패 시 1 |
| C# 테스트 | gdUnit4Net(`gdUnit4.api`, `gdUnit4.test.adapter`), `dotnet test` | .NET 8 또는 9 SDK 필요 |
| 화면 | 헤드리스는 렌더링이 없다. 창을 띄우는 OpenGL 렌더러로 SubViewport를 캡처하거나 Movie Maker(`--write-movie out.png --quit-after N`)로 프레임을 남긴다 | 시각 회귀 도구: godot-visual-regression, GDSnap, godot-vrt |
| 플레이테스트 | Godot MCP로 실행, 입력 전송, 스크린샷 | GameDevBench 보고에 따르면 스크린샷과 영상을 주면 에이전트 통과율이 올라간다(Codex 41.1% → 52.0%) |

두 언어를 모두 지원해야 하므로 **기본 테스트 프레임워크는 gdUnit4**로 한다.

## Godot MCP 후보

공식 서버는 없다(2026년 10월 기준). 모두 커뮤니티 프로젝트다.

| 후보 | 방식 | 장점 | 주의 |
|---|---|---|---|
| hi-godot/godot-ai | 에디터 애드온 + MCP | 120개 이상 도구, 스크린샷, 테스트 실행, C# 프로젝트 사용 후기 있음. MCP for Unity 제작진 | Godot 4.7 이상 |
| Coding-Solo/godot-mcp | 외부에서 Godot 실행 | 가장 가볍다(`npx`). 실행과 디버그 출력 | 에디터 실시간 편집은 약함 |
| tomyud1/godot-mcp (Godlink) | 에디터 애드온 + MCP | 입력 전송, 스크린샷, 배치 실행 취소 | 에디터 하나만 연결 |
| IvanMurzak/Godot-MCP | C# 애드온 + 클라우드 | C# 실행, 스크린샷 | 클라우드 연결 전제 |

Godot 4.7 이상으로 고정하므로 1차 평가 대상은 **hi-godot/godot-ai**, 가벼운 대안은 **Coding-Solo/godot-mcp**로 한다. 실제 프로젝트에서 한 장면을 만들고, 실행하고, 스크린샷을 찍고, 테스트를 돌려 본 뒤 고른다.

### 평가 결과(2026-11-01, Godot 4.7.2, Windows)

`templates/godot` + 애드온 셋을 깐 임시 프로젝트에서 둘 다 같은 일을 시켰다: Control 장면 만들기 → Label 추가·속성 설정 → 실행 → 출력 읽기 → 스크린샷.

| | godot-ai 4.3.1 | Coding-Solo godot-mcp 0.1.1 |
|---|---|---|
| 붙는 방식 | 에디터 GUI가 떠 있어야 함. 애드온이 `uvx`로 Python 서버(HTTP 8000, WS 9500)를 띄우고, 클라이언트는 `uvx --from godot-ai==4.3.1 godot-ai attach --port … --ws-port …`로 stdio 연결 | `node build/index.js`가 Godot 실행 파일을 `--headless --script godot_operations.gd`로 호출 |
| 장면 편집 | 에디터 안에서 되며 실행 취소 가능(`undoable: true`). 경로는 장면 루트 기준(`/root/Reward`) | `.tscn`을 헤드리스로 열어 저장. 호출마다 Godot 부팅 3.8초 |
| 실행·출력 | `project_run`(main/current/custom) 후 게임 헬퍼가 살아나면 `logs_read(source=game)`에 run_id별 경고·오류가 구조화돼 옴 | `run_project` + `get_debug_output`: stdout/stderr 원문 |
| 스크린샷 | `editor_screenshot(source=game)` 960×540 PNG, 0.15초. 글자가 또렷해 리드가 바로 본다 | 없음 |
| 게임 안 검사 | `game_manage`: UI 요소 목록(rect 포함), 키·마우스·액션 입력, 프레임 단위 정지 | 없음 |
| 테스트 | `test_run`은 자체 `res://tests/test_*.gd` 규약이라 gdUnit4(`test/`)와 안 맞음 | 없음 |
| 도구 수 | 47(묶음 안에 120여 동작) | 14 |
| 걸림돌 | 사용자 계정에 이미 다른 godot-ai 서버가 8000을 쓰고 있으면(전역 클라이언트 설정의 잔재) 에디터가 8001/9501로 비켜 뜨므로, attach 포트는 에디터 로그의 `MCP \| started server` 앞뒤에서 확인해야 한다. 첫 attach는 uvx 캐시가 비어 있으면 16초 | `properties`의 문자열이 공백에서 잘려 로그에 찍히지만(`text = 곡물`) 저장된 `.tscn`은 온전하다. `--headless`라 에디터에 보이는 상태와 무관 |

**선택: godot-ai.** 플레이테스트에 필요한 셋(실행, 입력, 스크린샷)을 다 갖췄고 리드가 스크린샷을 직접 볼 수 있다. Coding-Solo는 `godot-check.mjs run`이 이미 하는 일(헤드리스 실행과 로그)에 장면 생성을 더한 정도라 따로 들이지 않는다. gdUnit4 실행은 계속 `godot-check.mjs test`로 한다(godot-ai의 `test_run`은 쓰지 않는다).

쓰는 법은 `SKILL.md`의 Godot 본편 절에 있다. 평가 중 템플릿에서 하나 더 드러났다: Dialogic 2가 게임 실행 중 `InputMap action "dialogic_default_action" doesn't exist`를 매 프레임 찍는다(`subsystem_input.gd:148`). 헤드리스 `run` 검사는 `HFGS_READY`만 보므로 못 잡았다. 템플릿 `project.godot`에 그 액션을 넣거나 Dialogic 설정으로 끌지 결정해야 한다.

**마일스톤 2 실측 (2026-11-03).** merc-guild의 Godot 이식(4작업)을 이 스킬로 돌려 마찰 18건을 모았고(merc-guild `design/milestone-2.md`), 다음을 반영했다.

- 플레이테스트 드라이버를 손으로 짜야 했다 → `tools/godot-playtest.mjs`(시나리오 JSON: 누르기, 대사 넘기기, 선택지, 라벨 기대값, 스크린샷은 저장소 밖). 화면 기준을 수용 검사로 넣을 수 있다.
- godot-ai 사용법이 문서와 달랐다(포트는 로그에 없음, 대사창은 `root_path: ".."`, 대사는 Enter, `project_run`은 `autosave:false`, `not_live`는 기다림) → `SKILL.md` 고침.
- verify가 Godot의 `.uid`·`.import`를 범위 밖으로 막았다 → 범위 안 파일 곁의 것은 범위로 본다. 준비 단계 변경을 커밋하지 않고 시작하면 리뷰 diff가 오염됐다 → start가 범위 밖 미커밋 변경을 경고.
- 검사 도구: 자동 로드를 모르는 `--check-only`는 실패 메시지에서 `get_node("/root/이름")`을 알려 주고, 에디터를 열어 둔 채 돌린 gdUnit4가 이상한 종료 코드로 죽으면 찍힌 결과를 쓴다. 대사 변환기에 `--compare`(낡은 `.dtl` 잡기)와 작업 파일 `dtl_dir`, 변환만 하는 글 작업의 `writer: "none"`.
- setup: 있는 `.gitignore`에 템플릿 줄을 합치고(`reports/` 추가), `godot-addons.mjs`가 godot-ai도 깐다. consult는 용량 초과를 한 번 재시도한다.

**수용 검사를 셸 없이 (2026-11-04).** 마일스톤 3 리뷰에서 Windows cmd.exe가 `--expect "/p=\"A&B\""`의 `&`를 명령 구분자로 읽는다는 지적이 나왔다(`quote`가 만드는 `\"`는 bash 규칙이라 cmd는 모른다). `lib/checks.mjs`가 명령을 bash 따옴표 규칙대로 나눠 `shell:false`로 돌리고, `node`·`npm`·`npx`는 지금 도는 node로 실행한다(npm.cmd는 진입점을 변수로 고르는 배치 파일이라 풀 수 없다). 셸로 도는 것은 셸 문법이 있는 명령(따옴표 밖의 파이프·리다이렉트·`&&`·줄바꿈·글롭·`$`, 큰따옴표 안이라도 이스케이프되지 않은 `$`·백틱, 따옴표 밖의 `#` 주석, 따옴표 밖 역슬래시 뒤의 공백·따옴표처럼 bash 이스케이프로 읽히는 것)과 실행 파일을 못 찾는 명령(셸 내장 명령, 진입점을 풀 수 없는 배치 래퍼)뿐이다. `expect`의 `$`·백틱 거절은 남겼다. verify가 내는 리뷰 명령을 리드가 bash에 붙여 넣으면 확장되기 때문이다. 같은 이유로 큰따옴표가 든 인자를 담은 리뷰 명령은 bash 전용이다(PowerShell은 `\"`를 모른다).

**수용 검사를 인자 배열로 (2026-11-06).** 남은 문자열 왕복을 걷어 냈다. task.mjs가 만든 인자를 `quote`로 문자열로 굳혔다가 `lib/checks.mjs`가 다시 쪼개는 왕복, 그리고 verify가 기준·검사를 `--criteria`·`--check`로 풀어 리드가 셸에 붙여 넣는 왕복이다(마일스톤 1·3과 PR #25의 따옴표 버그가 모두 여기서 났다). 수용 검사는 이제 명령 문자열이나 인자 배열이고, 자동 검사는 배열로 저장·실행된다. 표시 문자열(`displayCheck`)이 검사의 이름이라 `acceptance_map`·수용 기준 판정·리뷰 결과는 그대로다. 사람이 쓰는 `acceptance_commands`도 배열로 적을 수 있다(merc-guild M2-T3의 세 겹 이스케이프된 `node -e`). verify는 그때의 plan과 리뷰 기준 커밋을 작업 기록에 남기고 `consult.mjs review --task <task_id>`만 출력해, 리뷰가 그 기록을 읽는다. 그래서 `expect`의 `$`·백틱 거절과 "리뷰 명령은 bash 전용" 제약을 뺐다. 배열로 적은 검사는 실행 파일을 못 찾으면 셸로 넘기지 않고 실패한다.

**고장 난 검사는 red가 아니다 (2026-11-07).** red-first는 exit 0이 아닌 결과를 모두 실패로 쳐서, 스키마 경로 오타나 잘못된 `--expect`(exit 2), 없는 실행 파일로도 start를 통과했다. 그런 검사는 작업과 상관없이 계속 실패해 verify에 가서야 드러난다. 도구의 exit 코드를 0 통과 / 1 결과가 틀림 / 2 검사를 돌릴 수 없음으로 정하고(`lib/checks.mjs`의 `passed`·`broken`), start는 0·1이 아닌 검사가 하나라도 있으면 `ACCEPTANCE_BROKEN`으로 거절한다. 도구를 훑어보니 validate-data·check-assets·dialogue-to-dtl·godot-check·godot-playtest는 이미 이 규칙대로였고, screenshot만 `--file`로 준 페이지가 없을 때 2로 끝나 1로 바꿨다(새 페이지를 만드는 작업의 정상적인 red). 플레이테스트 검사는 이제 start할 때도 에디터가 떠 있어야 한다.

**글 규칙을 기계 검사로 (2026-11-17).** 작업 종류의 `rules`에 글로만 있던 규칙("규칙은 순수 함수에, 화면은 그리기만") 가운데 기계가 볼 수 있는 것을 verify로 내렸다([설계 초안](mechanical-checks-draft.md)의 M1·M2·M4. M3 공식 일치 검사는 남음). 정적 검사(`static_commands`)는 수용 검사와 반대로 start 때 통과해야 하고(`STATIC_BASELINE_FAILING`·`STATIC_BROKEN`·`STATIC_DIRTY`) verify에서도 통과해야 한다. 타입 검사를 수용 검사에 넣으면 red-first가 "처음부터 통과"로 거절하던 문제를 칸을 나눠 풀었다. 작업 종류가 조건이 맞으면 자동으로 만든다: `design/structure.json`이 있으면 구조 검사(`check-structure.mjs`: 규칙 폴더의 화면 코드 import, 난수·시계, `@ts-ignore`, Godot 장면 노드), `prototype/package.json`에 `typecheck`가 있으면 타입 검사. 설정 파일은 검사 기준 파일로 잠근다. 화면을 바꾸는 작업(web-prototype, godot-scene)은 화면 검사가 없으면 plan이 `VISUAL_CHECK_REQUIRED`로 거절하고(`no_visual_check`에 이유를 적으면 예외, 리뷰어에게 전달), verify는 스크린샷 경로와 해시를 `verify.evidence`에 남긴다. 절감은 아직 주장하지 않는다. 게임 저장소의 마일스톤 하나에서 리뷰 지적 종류, verify가 리뷰 전에 잡은 건수, 검사 때문에 막힌 건수를 세어 본다.

**마일스톤 4 실측: 기계 검사 (2026-11-17).** merc-guild에서 `hire_cost`를 규칙·화면에 옮기는 작업 셋(web-prototype 둘, godot-scene 하나)으로 PR #32의 경로를 모두 지나갔다(merc-guild `design/milestone-4.md`). 정적 검사 기준선은 바로 통과했고 `STATIC_*` 거절은 없었다. 실제 구현에서 정적 검사가 잡은 위반은 0건이고, 일부러 넣은 `Math.random`·`randf()`는 줄 번호와 함께 잡았다. red-first는 빈 매치로 통과하는 `vitest -t` 수용 검사 1건을 잡았다. 리뷰 지적은 minor 2건(커밋 안 된 다음 작업의 화면 변경 때문에 `no_visual_check`를 의심, 화면 검사는 하드코딩한 값도 통과)이었다. 고친 것: start가 정적 검사 기준선 결과를 출력, 스크린샷을 임시 폴더 대신 `HFGS_HOME/screenshots`에 저장, `godot-check shot`은 마지막 프레임 한 장만 증거로, 화면 증거 경로를 리뷰어의 `controller_notes`로 전달, SKILL.md에 "리뷰 중 저장소를 고치지 않음·다음 작업 전에 커밋을 물음", reference에 `vitest -t` 빈 매치 경고. 남긴 것: start 전에 써 둔 테스트 파일이 verify의 변경 파일에서 빠짐(리뷰에는 들어감), 리뷰가 도는 동안 다음 작업을 못 함, T3 리뷰어가 넘겨받은 `godot-check all` 결과를 못 보고 "입증되지 않음"이라 한 일(리뷰어 실수로 보고 shot 출력을 줄인 것으로 대응).

**마일스톤 3 실측 (2026-11-03).** 승인한 애셋을 Godot 장면에 넣는 마일스톤(2작업)을 돌려 마찰 12건을 모았고(merc-guild `design/milestone-3.md`), 다음을 반영했다. 초상화·효과음 작업은 끝났고, 픽셀 스프라이트 작업은 asset-pipeline의 생성 크기 문제로 보류 중이다.

- asset-pipeline이 매니페스트 크기(128×128)를 생성 크기로 써서 픽셀 워크플로가 색 덩어리를 냈다 → `prepareBrief`가 `PIXEL_STATIC`에는 `resolution`을 넘기지 않는다(축소는 리드가 `pick --from`). asset-pipeline 쪽 수정도 필요하다.
- 규격 검사와 Pixel Gate가 엉터리 그림을 통과시켜 사람 확인만이 방어선이었다 → 후보 곁에 생성 단계 원본(`-raw`)을 남겨 함께 보여 준다. plan의 낡은 PIXEL_STATIC 경고도 고쳤다.
- 막힌 작업을 내려놓을 길이 없었다 → `task.mjs hold --reason`. 보류한 작업은 `start --restart` 전까지 verify·start를 거절한다.
- 준비 변경을 작업 도중에 커밋해 리뷰 `--base`를 손으로 고쳤다 → `verify --base`(시작 커밋에서 이어진 커밋만), SKILL.md에 "첫 start 전에 준비 커밋을 묻는다".
- Godot 작업의 데이터 `--expect`를 손으로 써서 따옴표가 벗겨졌다 → godot 종류도 `schema`·`expect`로 데이터 검사를 자동으로 만든다.
- 플레이테스트 포트를 명령에 박을 수 없었다 → `GODOT_AI_PORT`·`GODOT_AI_WS_PORT` 환경변수로 task.mjs·review를 돌리라고 문서화. "초상화가 보인다"를 못 봤다 → 시나리오 `visible` 단계.
- 리뷰어가 카운터만 보는 테스트를 잡았다 → godot-scene 규칙 "효과는 노드 상태(texture, visible, playing)로 검사". 사람 확인 기준이 `decision`으로 끝나 확인을 남길 곳이 없었다 → `dispose ... "AC5=confirmed:..."`.
- 에디터가 템플릿 `main.tscn`을 저장해 범위 밖 변경이 반복됐다 → 템플릿에 `grow_*`를 넣고, 에디터를 한 번 열어 저장된 형태를 준비 커밋에 넣으라고 문서화(uid는 프로젝트마다 달라 템플릿에 넣을 수 없다). 에디터를 띄운 채 돌린 `godot-check`의 충돌은 이번에 재현되지 않아 문서의 단정을 누그러뜨렸다.

## 애셋을 Godot으로

- **정지 이미지(PNG):** 그대로 가져온다. 매니페스트의 크기·투명도 검사를 유지한다.
- **스프라이트 애니메이션:** asset-pipeline이 Aseprite로 내보내고, **Aseprite Wizard**(Godot 4.4 이상, 9.x)의 자동 가져오기로 SpriteFrames를 만든다.
- **효과음(WAV):** Godot이 바로 가져온다. 길이·채널·샘플레이트는 매니페스트로 검사한다(PR 8의 WAV 검사).

**픽셀아트는 v2 범위에서 뺀다 (결정, 2026-11-05).** 생성 모델이 내는 것은 픽셀아트처럼 보이게 그린 그림(유사픽셀)이다. 한 칸의 크기가 자리마다 다르고 격자에 맞지 않으며, 외곽선·음영에 중간색이 번지고, 줄이면 선이 끊긴다. 32색 양자화는 색 수만 줄이고 점 배치는 고치지 못하며, Pixel Gate·규격 검사는 크기·색 수만 봐서 이것을 잡지 못한다(마일스톤 3에서 색 덩어리가 PASS). 그래서 v2 검증은 일반 일러스트(`NONPIXEL_IMAGE`)로 마치고, `PIXEL_STATIC`은 지우지 않되 실험적(사람 승인 필수)으로만 남긴다. 픽셀이 필요한 게임이 생기면 그때 (가) AI는 밑그림만 내고 사람이 Aseprite로 찍는 방식, (나) 격자 추정·재샘플링 후처리와 격자 검사를 asset-pipeline에 넣는 방식, (다) 픽셀 전용 모델 중에서 따로 정한다.

asset-pipeline에 남은 빈틈은 다음과 같다. 이건 asset-pipeline 쪽에서 고쳐야 한다(픽셀은 위 결정으로 급하지 않다).
- `PIXEL_STATIC`의 색 줄이기는 PR 43의 32색 양자화로 해결됐다. 남은 문제는 brief의 `constraints.resolution`을 생성 크기로 쓰는 것이다(마일스톤 3: 128×128로 바로 그려 노이즈). 생성은 워크플로 기본 크기로 하고 그 뒤에 줄여야 한다.
- `PIXEL_ANIMATION`은 검토된 걷기 동작만 지원한다. idle과 attack은 아직 없다.

## 효과(VFX): 별도 프로젝트로 (결정, 2026-11-03)

asset-pipeline은 정지 이미지와 효과음만 만든다. 프레임이 이어지는 효과(휘두르기 궤적, 금화 수집, 폭발)는 코드로 만드는 편이 맞다. 같은 시드와 옵션이면 같은 프레임이 나오므로 검사와 재현이 된다.

**결정: VFX는 hf-game-studio에 넣지 않고 별도 프로젝트로 뺀다.** 자체 도구 effect_studio를 바탕으로 입맛에 맞게 다시 만들고, 그 프로젝트가 자리 잡은 뒤에 hf-game-studio와 연동할지 합칠지 정한다. 그 전까지 hf-game-studio에는 `vfx` 작업 종류가 없다.

검토한 생성기 둘(2026-11-03, 코드만 읽음):

| | effect_studio | pixelfx |
|---|---|---|
| 출처 | `D:\workspace\effect_studio`(자체, Python: numpy·Pillow, GUI는 PySide6) | [patch-gg/pixelfx](https://github.com/patch-gg/pixelfx)(MIT, Node만, 검토한 커밋 `a841596`) |
| 잘하는 것 | 무기 휘두르기 궤적 하나를 속성 12종(불·얼음·번개·독·바람·공허·피·신성·사이버·대지·사령·우주)으로 깊게 | 효과 244종을 넓게(불·폭발·마법·UI·줍기·전환 등) |
| 그림체 | 256px, 외곽선 있는 부드러운 그림 | 저해상도 픽셀(예: 176×116)을 확대 |
| 후광 | 본체 시트와 후광 시트를 따로 굽는다 | 코드에는 color·light 버퍼가 따로 있지만 시트에는 알파로 섞어 굽는다 |
| 엔진 연결 | GameMaker 설치 도구(쓰지 않음) | Aseprite식 JSON(`meta.pixelfx`: fps, loop, 프레임 크기, 열 수, 기준점) |

별도 프로젝트로 넘길 메모:

- effect_studio는 지금 git 저장소가 아니다. GUI 없이 굽는 명령이 없지만 굽기 함수(`effect_baker.bake_full_element`)는 GUI와 떨어져 있다. 구울 때마다 `VERSION` 번호를 올려 출력 이름에 붙이므로 같은 입력이 같은 파일 이름을 내지 않는다. GameMaker 설치 도구와 셰이더 비교 스크립트에는 다른 PC 경로(`C:/Users/hanya/...`)가 박혀 있다.
- pixelfx는 생긴 지 며칠 된 저장소이고 릴리스가 없다. 쓴다면 커밋을 고정한다. 효과마다 `palette` 옵션이 있어 아트 바이블 색으로 바꿀 수 있다. 캐릭터 연기(`act`, 회색 더미)는 우리 그림과 맞지 않는다. 렌더는 자동 모드가 외부 코드 실행을 막아 확인하지 못했다.

나중에 연동할 때 hf-game-studio 쪽 접점은 기존 애셋 규칙을 그대로 쓴다: 결과물은 시트 PNG(+ 선택적 후광 PNG)와 프레임·fps·기준점·생성 입력(생성기, 버전, 시드, 옵션)을 적은 JSON, 매니페스트 규격 검사, 사람 승인 뒤에만 게임 저장소에 넣기. Godot 쪽은 Aseprite Wizard가 `.aseprite` 파일용이라 JSON 시트에는 작은 로더가 필요할 것으로 본다(확인 전).

## 게임 작업 종류(자체 등록)

`game-kinds.json`이 직접 정의한다(9단계에서 반영). 작업 흐름은 `task.mjs start → 구현 → verify → consult review`다.

| 종류 | 담당 | 검사 | 상태 |
|---|---|---|---|
| gdd, lore | Claude 구조 + Argon 문장 | 용어집 일관성 검수(리드) | 있음 |
| narrative(대사) | Argon 쓰고 Claude 검수 | `dialogue-to-dtl.mjs --check`(스키마 + 그래프 규칙 + 용어집 + `.dtl` 변환) | 있음 |
| balance-data, economy-data, level | Claude | JSON 스키마(+ `expect`) | 있음 |
| art-image, art-edit | asset-pipeline(`assets.mjs`가 MCP 호출) | 매니페스트 + 사람 승인(`pick --approved`) | 있음 |
| sfx | asset-pipeline(`assets.mjs`) | WAV 매니페스트 + 사람 청취 | 있음 |
| web-prototype | Claude (Phaser 4) | Playwright 스크린샷(+ `acceptance_commands`의 Vitest) | 있음(템플릿 `templates/phaser/`) |
| code | Claude | `acceptance_commands`의 테스트 | 있음 |
| sprite, sprite-animation | asset-pipeline + Aseprite | Pixel Gate + 사람 승인 | 5·10단계 뒤 |
| vfx | 별도 프로젝트 | 연동할 때 정함 | 없음(별도 프로젝트로 분리) |
| godot-scene, godot-code | Claude (+ godot-ai MCP로 실행·입력·스크린샷) | `godot-check.mjs all`(문법 + gdUnit4 + 헤드리스 부팅) + `shot` 프레임 | 있음(템플릿 `templates/godot/`) |
| review | 다른 계열 모델 | 지적 목록 | 있음(`consult.mjs review`, 작업 종류가 아니라 모든 작업의 마지막 단계) |

## 참고할 외부 프로젝트

- **Claude-Code-Game-Studios** (Donchitos): 원본 템플릿. 질문 → 선택지 → 결정 → 초안 → 승인으로 이어지는 협업 절차와 엔진 전문가 에이전트(Godot specialist 등).
- **GodotPrompter** (jame581): Godot 4.x용 스킬 59개와 에이전트 9개. GDScript와 C# 모두 다룬다. 테스트 스킬(GUT, gdUnit4)이 있다. 직접 쓰기보다 설치해서 쓰는 쪽을 검토한다.
- **everything-game-dev-code**: 엔진 중립 표준과 엔진별 확장을 나누는 구조. 웹과 Godot을 오가는 우리 흐름과 맞는다.

## 실행 순서

진행 표시는 PR이 main에 들어간 시점 기준이다.

1. ✅ (PR 8) **PR 8 정리:** WAV 검사와 폴링 지시문 수정은 v2에서도 쓴다. 머지한다.
2. ✅ (PR 10) **hyperfusion에서 옮겨 오기:** 외부 CLI 어댑터(codex, agy, grok), 비밀 차단과 마스킹을 `scripts/lib/`로 줄여 옮긴다.
3. ✅ (PR 11) **전문가 호출 스크립트:** `scripts/consult.mjs`에 `review`(codex 읽기 전용, 결론 없이 diff와 검사 결과만 전달, 지적별 처분)와 `write`(agy Argon)를 만든다.
4. ✅ (PR 12) **대사 파이프라인:** 대사 JSON 스키마, 용어집 검사, `dialogue-to-dtl.mjs` 변환기. narrative brief의 수용 검사는 이 `--check`로 자동 생성된다.
5. ✅ **애셋 스크립트:** `scripts/assets.mjs`가 매니페스트 항목의 `prompt`와 작업 파일의 `asset_pipeline`(종류, 길이, workflow, 참조)을 읽어 asset-pipeline MCP 서버를 stdio로 직접 띄우고 brief → route → generate → inspect를 한 프로세스 안에서 돈다(서버가 죽으면 STARTING run의 자식을 추적할 수 없어서). `--candidates N --seed S`로 후보 여러 개를 순서대로 만들고(ComfyUI는 GPU 하나라 동시 실행하지 않음), 후보는 `HFGS_HOME/assets/<task_id>/`에 모아 규격 검사를 붙인다. 사람이 고른 것만 `pick --approved`로 매니페스트 경로에 들어간다. 실패하면 재시도 없이 멈춘다. 가짜 MCP 서버로 흐름을 테스트하고, 실제 asset-pipeline에 붙여 SFX(Stable Audio 3, 1.49초 스테레오 WAV, 규격 OK)와 NONPIXEL_IMAGE(krea2_base 초상화) 후보 생성까지 확인했다. 실측: ComfyUI 이미지 결과는 1024×1024·알파 없음·913KB라 매니페스트(256×256, 투명, 512KB)와 맞지 않는다. 크기·용량은 리드가 변환해 `pick --from`으로 넘길 수 있지만 배경 제거는 "변환만"의 범위를 넘는다. asset-pipeline의 초상화 전달(리사이즈 + 배경 제거)은 프로젝트 SOT의 `delivery_profile`과 `project_contract_required`가 있어야 켜지므로 10단계에서 다룬다.
6. ✅ **Phaser 템플릿:** `templates/phaser/`에 Phaser 4.2 + Vite 8 + TypeScript, Vitest(규칙·대사 재생기), 데이터·대사 JSON 로더, DOM 패널(`#hud`)을 둔다. `setup.mjs --phaser`로 `prototype/`에 깐다. 스크린샷은 기존 `tools/hfgs/screenshot.mjs --serve`로 찍고, 글자 확인은 캔버스 픽셀이 아니라 DOM 패널로 한다(Phaser 4는 WebGL 전용이라 헤드리스 SwiftShader에서 픽셀 비교가 흔들림). CI 잡 `phaser-template`이 실제 설치·테스트·빌드·스크린샷을 돌린다.
7. ✅ **Godot 템플릿:** `templates/godot/`에 Godot 4.7 project.godot(GL Compatibility), 규칙·데이터 로더·gdUnit4 테스트, Dialogic 스모크 테스트를 두고 `setup.mjs --godot`으로 저장소 루트에 깐다. 애드온은 `tools/hfgs/godot-addons.mjs`가 git 태그(gdUnit4 v6.2.2, Dialogic 2.0-alpha-20, Aseprite Wizard v9.8.0-4)로 받는다. 검사는 `tools/hfgs/godot-check.mjs`(syntax·test·run·shot). 세션 환경에서는 외부 바이너리 실행이 막혀 CI 잡 `godot-template`이 실제 Godot 4.7.2로 검증한다. Dialogic 2는 아직 alpha라 4.7에서의 동작은 그 잡의 스모크 테스트가 확인한다.
8. ✅ **Godot MCP 평가:** godot-ai 4.3.1과 Coding-Solo 0.1.1을 Godot 4.7.2 임시 프로젝트에 붙여 비교했다(위 "Godot MCP 후보"의 평가 결과). godot-ai를 쓴다. 코드 변경은 없고 `SKILL.md`에 붙이는 법만 적었다.
9. ✅ (5~8보다 앞당겨 진행) **hyperfusion 의존 제거:** `brief.mjs`(hyperfusion brief 변환)를 `task.mjs`(plan·start·check·verify)로 바꾸고, `game-kinds.json`에서 task_kind 매핑을 걷어 내 종류를 직접 정의하고, setup의 hyperfusion 프리셋과 CI의 hyperfusion 체크아웃을 지웠다. red-first와 검사 기준 파일 불변 규칙은 `task.mjs`에 남겼다. 두 경로를 함께 유지하는 기간이 길수록 문서·테스트 중복이 늘어 앞당겼다. `brief.mjs`의 hyperfusion brief 변환, `game-kinds.json`의 task_kind 매핑, setup의 hyperfusion 설정을 걷어 낸다. 작업 종류는 hf-game-studio가 직접 정의한다.
10. ✅ (asset-pipeline [PR 43](https://github.com/prentice7725/asset-pipeline/pull/43), 2026-11-01 열림) **asset-pipeline 개선 요청:** brief의 `constraints.resolution`·`transparency`만으로 리사이즈·배경 제거(rembg)가 돌고 `constraints.max_file_kb`로 용량을 검사한다(프로젝트 SOT가 있으면 SOT가 우선). PIXEL_STATIC은 Pixel Gate 앞에 32색 양자화. idle·attack은 조사 메모만. hf-game-studio 쪽은 `assets.mjs`의 `prepareBrief`가 매니페스트의 `width/height/alpha/max_kb`를 그 constraints로 넘긴다. 사람 검토 게이트는 그대로다.

11. ✅ **마일스톤 1 실측 보정(2026-11-01):** `C:\workspace\merc-guild`에서 `examples/milestone-1.md`를 한 바퀴 돌리고 나온 마찰 4건. (1) 작가 brief에 `success_criteria`가 없어 Argon이 거절 분기 없는 대사를 썼다 → brief와 `consult.mjs write` 프롬프트에 수용 기준을 넣고 지키라는 지시를 붙였다. (2) `task.mjs verify`의 리뷰 명령이 Windows 경로를 `"C:\\workspace\\..."`로 이중 이스케이프해 git bash에 붙여 넣으면 깨졌다 → 경로는 슬래시로, 인자는 큰따옴표로만 감싼다(bash·PowerShell 공통). (3) 화면이 읽는 `data/contracts.json`을 만드는 작업이 없었다 → `examples/tasks/contract-data.json`을 표 2번에 넣었다. (4) `contract-board-ui.json`이 템플릿이 이미 하는 일(목록·확률)을 시켜 red-first가 처음부터 통과했다 → 목표를 GDD "계약 해결"(받기 → `resolveContract` → `guild.ts` 장부 → 금화 표시)로 바꿨다. 템플릿에는 그 기능을 넣지 않는다(작업이 할 일).

12. **효과(VFX):** 별도 프로젝트로 분리하기로 했다(위 "효과(VFX)" 절). hf-game-studio에서 할 일은 그 프로젝트가 자리 잡은 뒤 연동이나 합체를 정하는 것뿐이다.

## 남은 확인 거리

- Phaser 쪽 에이전트 도구(Phaser Agent MCP)가 프로토타입에 쓸 만한지. 공식 사이트에 있다는 것만 확인했다. 템플릿은 공식 생성기(`npm create @phaserjs/game`) 대신 직접 짠 최소 구성이다(생성기 결과물이 Vite 8·TS 설정과 맞는지 확인하지 않았다).
- Dialogic 2 최신 릴리스(2.0-alpha-20, "Godot 4.5+")가 Godot 4.7에서 문제없이 도는지. CI의 godot-template 잡에 있는 `DialogicTimeline.from_text → process` 스모크가 1차 확인이고, 에디터 안에서의 동작은 사람이 봐야 한다.
- 2단계에서 hyperfusion 코드를 옮길 때 라이선스와 출처 표기(같은 저자이지만 NOTICE에 남긴다).
