# 웹 프로토타입(Phaser 4)

리드가 필요할 때 읽는 문서다. 언제나 필요한 것은 [SKILL.md](../../SKILL.md)에 있다. `HFGS`는 스킬 디렉터리, `REPO`는 게임 저장소다.

**읽을 때:** `web-prototype` 작업을 할 때.

- **폐기형 실험 전용이다.** 본편으로 이어 갈 때는 [웹 본편 절차](web.md)를 따른다. `prototype/`(templates/phaser)에서 핵심 루프만 만든다. 규칙은 `src/rules/` 순수 함수 + Vitest, 글자 UI는 DOM 패널 `#hud`(스크린샷 검사가 읽음), 수치·대사는 `data/`에서 읽는다. 작업 파일의 검사는 `screenshot.serve: "npm --prefix prototype run dev:check -- --port {HFGS_PORT}"`, `selector: "#hud"`, `acceptance_commands: ["npm --prefix prototype test"]`. 남기는 것은 재미 판정, 데이터, 대사, 설계 수정이고 코드는 Godot으로 옮기지 않는다.
- **로컬 서버 스크린샷은 `serve`.** 검사는 아무 때나 돌 수 있어야 하므로 떠 있는 서버에 기대지 않는다. `screenshot.serve`에 서버 실행 명령을 적어 검사 도구가 띄우고 종료하게 한다(없으면 plan이 거절). 빌드 결과물을 바로 열 수 있으면 `file`이 더 단순하다.
- **Phaser 장면이 완성되면 준비 신호를 보낸다.** `preload()` 이후 `create()`에서 화면을 구성하고 다음 프레임에 `stageReady`를 호출한다. 이 신호를 받은 뒤에만 `#hud`에 `ready`를 표시하고 `data-stage-ready="true"`를 붙인다. 작업 파일에는 `"ready_selector":"#hud[data-stage-ready=true]"`를 쓰고 CLI에는 `--ready-selector`를 쓴다.
- **한 페이지에서 여러 화면을 검사할 수 있다.** 작업 파일에 `"steps":"design/checks/dialogue.json"`을 지정한다. CLI에서는 `--steps design/checks/dialogue.json`이다. 선택자와 상태 텍스트로 기다릴 수 있으며, 중간 스크린샷과 마지막 스크린샷이 모두 화면 증거로 남는다. 시나리오 파일은 작업 범위 밖에 둔다.

```json
[
  {"click":"#begin"},
  {"wait_for":{"selector":"#dialogue","text":"어서 오세요"}},
  {"shot":"opening"},
  {"click":"#next"},
  {"wait_for":{"selector":"#ending"}},
  {"shot":"ending"}
]
```
