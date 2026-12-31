# Godot 본편(4.7)

리드가 필요할 때 읽는 문서다. 언제나 필요한 것은 [SKILL.md](../../SKILL.md)에 있다. `HFGS`는 스킬 디렉터리, `REPO`는 게임 저장소다.

### Godot 실행 파일 선택

본편 검사, 프로토타입 검사, 효과 미리보기와 격리 캡처는 `GODOT_BIN`을 먼저 읽고, 비어 있으면 `HFGS_GODOT_BIN`을 사용한다. 공백을 포함한 경로도 따옴표 문자 없이 실행 파일의 절대 경로로 지정한다. 두 변수가 다르면 프로토타입도 이제 `GODOT_BIN`을 따른다. 지정한 파일을 실행하지 못하면 다른 엔진으로 자동 전환하지 않는다.

- `godot-check.mjs`의 `--godot BIN`은 두 환경변수보다 우선한다. 모두 없으면 종료 코드 2로 중단한다.
- 두 환경변수가 모두 비어 있을 때만 프로토타입과 효과 도구는 PATH의 `godot`, Windows 격리 캡처는 `godot.exe`를 찾는다.
- 게임에 이미 설치된 `tools/hfgs`는 자동으로 바뀌지 않는다. 기존 검증본에 묶인 도구는 작업 도중 교체하지 않는다. 갱신 전에는 기존 도구도 인식하는 `GODOT_BIN`을 사용한다.

**읽을 때:** `godot-code`·`godot-scene` 작업을 할 때, Godot 에디터를 조작하거나 플레이테스트를 돌릴 때.

## 규칙

- **Godot 본편.** 규칙은 `scripts/rules/`의 static 함수 + gdUnit4이고, 웹 프로토타입에 같은 규칙이 있으면 그 공식과 같은 숫자를 내야 한다. 프로토타입에 없는 규칙(본편에서 새로 넣는 규칙)은 GDD만 따른다. 대사를 바꿨으면 `dialogue-to-dtl.mjs ... --out-dir dialogue`로 `.dtl`을 다시 만든다(`.dtl`은 고치지 않는다). 화자 ID와 같은 이름의 Dialogic 캐릭터(`.dch`)는 에디터에서 만든다(사람, 또는 리드가 godot-ai로). 자동 로드 싱글턴은 `godot-check.mjs syntax`(`--check-only`)가 모르므로 `get_node("/root/Dialogic")`처럼 쓴다. `godot-check.mjs shot`의 프레임은 사람이 보는 용도이고 픽셀 비교는 하지 않는다.

- **새 테스트를 만드는 작업은 `godot_tests`에 적는다.** 자동 검사 `godot-check.mjs all`은 이미 통과하는 트리에 테스트를 더하는 작업에서 손대기 전에도 통과해 start가 `ACCEPTANCE_ALREADY_GREEN`으로 거절한다. 작업 파일에 `"godot_tests": ["test/rules/injury_test.gd"]`(범위 안, 저장소 기준 경로)를 적으면 자동 검사에 `--require`가 붙어 그 파일이 생기기 전까지 실패한다. 파일이 없으면 Godot을 띄우지 않으므로 red-first도 빠르다. 파일 존재만 보는 수용 검사(`node -e accessSync`)를 따로 적을 필요가 없다.

## 에디터 조작과 플레이테스트(godot-ai MCP)

- **Godot 에디터 조작과 플레이테스트는 godot-ai MCP로 한다** (hi-godot/godot-ai 4.3.1, 8단계 평가로 선택, 마일스톤 2에서 실측).
- 준비: `uv`를 설치하고 `godot-addons.mjs`로 `addons/godot_ai/`를 깐 뒤, 사람이(또는 리드가 백그라운드로) 에디터 GUI를 `GODOT_BIN -e --path .`로 띄운다. 애드온이 Python 서버를 띄우면 에디터 로그에 `MCP | started server (PID n)`가 찍힌다. **포트는 로그에 없다.** 기본은 8000/9500이고 이미 쓰는 서버가 있으면 8001/9501로 비켜 뜨므로, `netstat -ano`에서 그 PID가 LISTEN하는 포트를 찾는다.
- 붙이기: `uvx --link-mode copy --from godot-ai==4.3.1 godot-ai attach --port <포트> --ws-port <ws포트> --disable-telemetry`를 호스트의 MCP 서버로 붙인다(Claude Code는 `claude mcp add` 또는 `.mcp.json`, 다른 호스트는 그 호스트의 MCP 설정). 텔레메트리는 `GODOT_AI_DISABLE_TELEMETRY=true`로 끈다.
- 편집: `scene_open`·`node_create`·`node_set_property`(경로는 현재 장면 기준 `/Main/...`, 실행 취소 가능)·`scene_save`, `resource_manage(create)`(Dialogic `.dch`도 만든다. "failed to write its uid" 오류가 와도 파일은 써지므로 무시), `project_manage(settings_set|settings_get)`, `filesystem_manage(scan)`. Dialogic 캐릭터 목록(`dialogic/directories/dch_directory`)은 scan으로 갱신되지 않으니 `settings_set`으로 쓰거나 에디터를 다시 띄운다.
- 실행: `project_run`은 **`autosave:false`** 로 부른다(기본값은 장면을 저장해 템플릿 `.tscn`에 UID 등이 붙어 범위 밖 변경이 된다). 몇 초 안에 게임 쪽 도우미가 안 붙으면 `not_live`를 돌려주는데 실패가 아니라 기다리면 붙는다.
- 조작: `game_manage(get_ui_elements|get_scene_tree)`는 현재 장면 아래만 본다. Dialogic 대사창은 루트에 붙으므로 **`root_path: ".."`** 로 부른다(`/root`는 not_found). Dialogic 대사는 `input_action(dialogic_default_action)`으로는 안 넘어가고 **`input_key Enter`** 로 넘어간다. 클릭은 `input_mouse`(motion → button pressed → released). `editor_screenshot(source=game)`, `logs_read(source=game|editor)`, 끝나면 `editor_manage(op=quit)`.
- 플레이테스트는 손으로 짜지 않고 `node tools/hfgs/godot-playtest.mjs <시나리오.json>`을 쓴다(누르기, 대사 넘기기, 선택지 고르기, 라벨 확인, 보임 확인, 스크린샷은 저장소 밖). 시나리오를 `test/playtest/`에 두고 이 명령을 `acceptance_commands`에 넣으면 화면 기준이 "직접 확인" 대신 자동 검사가 된다. "초상화가 보인다" 같은 기준은 `{"visible":["Portrait"]}` 단계로 본다(보이고 크기가 0이 아닌 컨트롤, 그림 없는 TextureRect는 크기 0). 에디터가 떠 있어야 하는 검사이므로 start·verify·review 동안 에디터를 띄워 둔다.
- **포트는 명령에 박지 않는다.** 기계마다 다르므로 `GODOT_AI_PORT`·`GODOT_AI_WS_PORT`를 환경에 두고 `task.mjs`와 `consult.mjs review`를 그 환경에서 돌린다(예: `GODOT_AI_PORT=8001 GODOT_AI_WS_PORT=9501 node $HFGS/scripts/task.mjs verify ...`). 없으면 8000/9500이다.
- **`godot-check.mjs`는 되도록 에디터를 닫고 돌린다.** 마일스톤 2에서는 열어 둔 채 돌리면 gdUnit4가 통과해도 Godot이 종료하다 죽었다(0xC0000005, 검사 도구가 찍힌 결과를 쓴다). 마일스톤 3에서는 에디터를 띄운 채 여러 번 돌려도 재현되지 않았다. 플레이테스트와 함께 검사하는 작업이면 에디터를 띄운 채 verify하고, 실패가 이 충돌이면 에디터를 닫고 `godot-check.mjs all`만 다시 확인한다.
- 에디터를 열기만 해도 Dialogic이 `project.godot`(`dtl_directory`)과 `.dtl.uid`를 바꾼다. 에디터를 쓰는 작업은 `project.godot`을 범위에 넣는다.
- gdUnit4는 계속 `godot-check.mjs test`로 돌린다(godot-ai의 `test_run`은 다른 규약).

## Windows에서 사용자 입력과 분리해 캡처하기

일반 검사는 `node tools/hfgs/godot-check.mjs all`의 헤드리스 경로를 쓴다. 헤드리스 통과만으로 실화면을 검증했다고 기록하지 않는다. 부팅 프레임만 필요하면 `godot-check.mjs shot`이 Windows의 별도 데스크톱에서 Movie Maker를 실행한다. 실제 PNG 크기는 프로젝트 뷰포트를 따라 창 크기와 다를 수 있다.

플레이테스트는 아래와 같은 설정 파일을 두고 `node tools/hfgs/godot-capture.mjs capture.json`으로 실행한다. 프로젝트는 설정 파일 기준 상대 경로나 절대 경로다. 빌드와 리소스 가져오기를 먼저 끝낸다. `GODOT_BIN`은 Windows용 Godot 실행 파일이며 기본값은 PATH에 있는 `godot.exe`다.

```json
{
  "project": "Game.Godot",
  "resolution": "1280x720",
  "count": 3,
  "markers": ["PLAYTEST_PASS", "HUD_PASS"],
  "outputEnv": "HFGS_CAPTURE_DIR"
}
```

- 게임은 `-- --playtest`를 처리하고 내부 테스트 이벤트로 진행한다. 렌더링 후 지정한 환경변수의 디렉터리에 PNG를 직접 저장하고 성공 표식을 각각 한 줄에 출력한 뒤 종료한다. 기존 게임의 출력 변수는 `*_SCREEN_OUT` 또는 `*_CAPTURE_DIR` 형식도 지원한다.
- 해상도, PNG 개수와 형식, 모든 표식, 종료 코드, 데스크톱 소속, 전면 활성화 표본을 검사한다. 300프레임 또는 90초를 넘기는 장기 시나리오는 분리한다. 격리 실패 시 일반 창으로 재시도하지 않는다.
- 실행마다 `HFGS_HOME/captures/run-*`에 로컬 프로필과 로그, 성공 시 `capture.json`을 남긴다. OS 키보드·마우스를 조작하지 않는다. CPU와 GPU는 공유하며 포커스는 표본 측정이다. 신뢰하는 게임 빌드에서만 실행한다.
- 외부 검토에는 승인한 PNG만 별도 목록에 담는다. 실행 폴더 전체와 프로필, 엔진 로그는 첨부하지 않는다.

## Godot C#과 .NET 검사

기존 GDScript 작업은 그대로 둔다. C# 작업에서는 아래 필드를 작업 카드에 합치고 실제 수용 기준에 명령을 연결한다.

```json
{
  "kind": "godot-dotnet",
  "dotnet": {
    "project": "Game.Godot/Game.Godot.csproj",
    "tests": "Game.Tests",
    "configurations": ["Debug", "Release"],
    "test_framework": "xunit",
    "minimum_tests": {"Debug": 932, "Release": 932},
    "headless": true,
    "regression": ["verify.ps1"]
  },
  "acceptance_map": {"AC1": ["@auto"]}
}
```

경로는 저장소 기준 슬래시 표기다. SDK와 xUnit VSTest 어댑터를 설치하고 프로젝트와 테스트 대상 각각에 대해 `dotnet restore`를 먼저 실행한다. 일반 검사는 `--no-restore`로 실행한다. 이전 기준 932는 예시다. 최소 건수를 생략하면 각 구성에서 실제 실행 1건이 필요하다. 구성마다 build 후 test를 실행하며 새 임시 디렉터리의 TRX만 읽고 집계 후 지운다. 건너뛴 시험은 실행 건수에 넣지 않는다. Debug와 Release 각각 TRX 파일별로 개별 결과와 실행·통과·실패·건너뜀 건수를 대조한 뒤 합산한다. 선택 카운터는 생략할 수 있으나 기재한 값이 결과와 다르면 `INVALID_TRX`로 중단한다. 도구·빌드 오류, TRX 누락·손상 또는 실행 0건은 착수 시 기대한 실패로 인정하지 않는다.

기존 verify.ps1을 유지하고 먼저 tools/hfgs 설치 상태와 부팅 신호를 점검한다. 헤드리스 실행은 선택이다. 사용하면 Debug를 포함하고 `GODOT_BIN` 또는 `HFGS_GODOT_BIN`을 .NET 지원 실행 파일로 지정한다. Windows에서는 콘솔 실행 파일을 권장한다. Godot.NET.Sdk 프로젝트의 시작 장면에서 C# 초기화가 끝나면 `GD.Print("HFGS_READY");`를 출력한다. 화면 검사가 필요한 경우 캡처 검사를 별도 연결한다. 회귀 스크립트는 pwsh로 실행한다. 기존 verify.ps1이 같은 빌드와 시험을 이미 실행한다면 중복 부분을 분리한다.

빌드 성공만으로 신규 기능이 입증되지 않는다. 새 기능의 수용 검사가 구현 전 실패하도록 작성하고 기존 회귀 기준을 낮추지 않는다. 전체가 이미 통과해야 하는 작업이면 기존 baseline_green 사유 규칙을 따른다.
