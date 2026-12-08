# 웹 프로토타입(Phaser 4)

리드가 필요할 때 읽는 문서다. 언제나 필요한 것은 [SKILL.md](../../SKILL.md)에 있다. `HFGS`는 스킬 디렉터리, `REPO`는 게임 저장소다.

**읽을 때:** `web-prototype` 작업을 할 때.

- **웹 프로토타입은 버린다.** `prototype/`(templates/phaser)에서 핵심 루프만 만든다. 규칙은 `src/rules/` 순수 함수 + Vitest, 글자 UI는 DOM 패널 `#hud`(스크린샷 검사가 읽음), 수치·대사는 `data/`에서 읽는다. 작업 파일의 검사는 `screenshot.serve: "npm --prefix prototype run dev"`, `selector: "#hud"`, `acceptance_commands: ["npm --prefix prototype test"]`. 남기는 것은 재미 판정, 데이터, 대사, 설계 수정이고 코드는 Godot으로 옮기지 않는다.
- **로컬 서버 스크린샷은 `serve`.** 검사는 아무 때나 돌 수 있어야 하므로 떠 있는 서버에 기대지 않는다. `screenshot.serve`에 서버 실행 명령을 적어 검사 도구가 띄우고 종료하게 한다(없으면 plan이 거절). 빌드 결과물을 바로 열 수 있으면 `file`이 더 단순하다.
