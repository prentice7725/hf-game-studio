# 준비(처음 한 번)

리드가 필요할 때 읽는 문서다. 언제나 필요한 것은 [SKILL.md](../../SKILL.md)에 있다. `HFGS`는 스킬 디렉터리, `REPO`는 게임 저장소다.

**읽을 때:** 게임 저장소를 처음 준비하거나, 새 단계(웹 프로토타입, 웹 또는 Godot 본편)나 새 마일스톤을 시작할 때.

## 도구와 템플릿 깔기

[본편 엔진 선택](web.md)을 먼저 확인한다. 웹 본편은 `--game=phaser` 또는 `--game=babylon`으로 game/에 설치한다.

`node $HFGS/scripts/setup.mjs $REPO`: 검사 도구(`tools/hfgs/`), 설계 문서 뼈대(`design/`), 리드 검토 스킬(호스트의 스킬 폴더 `gs-*`. `--host=claude|codex|agy|gemini|all`로 정하고, 없으면 지금 호스트)을 깐다. 있는 파일은 덮어쓰지 않는다. 웹 프로토타입 단계면 `--phaser`를 붙여 `prototype/`에 Phaser 4 템플릿을 깔고 그 안에서 `npm install`을 한다(스크린샷 검사용 Playwright는 저장소 루트에 `npm i -D playwright && npx playwright install chromium`). Godot 본편 단계면 `--godot`을 붙여 루트에 Godot 4.7 템플릿을 깔고, `node tools/hfgs/godot-addons.mjs .`로 애드온(gdUnit4, Dialogic 2, Aseprite Wizard, godot-ai)을 받고, `GODOT_BIN`을 Godot 4.7 실행 파일로 둔다. 이미 있는 `.gitignore`에는 템플릿의 없는 줄(`.godot/`, `shots/`, gdUnit4의 `reports/`)만 더한다. **준비 단계에서 바뀐 것(애드온 등)은 첫 작업을 시작하기 전에 커밋한다.** 리뷰는 시작 커밋과의 diff를 보므로 커밋하지 않으면 애드온 수천 파일이 리뷰 대상에 섞인다(start가 경고한다). Godot은 애드온을 깐 뒤 에디터를 한 번 열어 닫고, 에디터가 저장한 형태(`.uid` 파일, `main.tscn`의 uid 등)까지 이 준비 커밋에 넣는다. 그러지 않으면 에디터로 실행할 때마다 템플릿 장면이 다시 저장되어 범위 밖 변경이 생긴다.

**독립 배포본 갱신.** `install.mjs update`는 변경된 설치 파일이나 추가 파일을 발견하면 경로를 최대 10개까지 표시하고 중단한다. 기존 설치본은 `HFGS_HOME/backups/<host>/`에 복사하고 해시를 확인한 뒤 교체한다. 백업 폴더가 다른 드라이브여도 교체와 복구는 설치 드라이브 안에서 수행한다. `HFGS_HOME`이 비었거나 공백뿐이면 기본값 `~/.hf-game-studio`를 쓴다.

**도구 갱신.** 스킬이 바뀌면 게임 저장소의 `tools/hfgs/`가 옛 버전으로 남는다. `task.mjs plan`·`start`는 저장소의 도구가 스킬의 `tools/`와 다르면(줄 끝 문자 차이는 빼고) 다른 파일을 경고로 알린다. 새 마일스톤을 시작할 때 이 경고가 나오면 `node $HFGS/scripts/setup.mjs $REPO --force`로 도구와 `gs-*` 스킬을 갱신한다. `--force`는 설계 문서를 덮어쓰지 않는다. 덮어쓰기 전에 내용이 다른 도구·스킬 파일을 HFGS_HOME/backups/setup/ 아래에 상대 경로 그대로 백업한다. 진행 중인 작업은 먼저 마치고 갱신한다. 갱신한 것은 준비 변경으로 커밋한 뒤 start한다.

## 설계 문서

사용자와 `design/glossary.md`, `design/world.md`, `design/gdd.md`, `design/art-bible.md`를 채운다. 모든 모델이 읽는 단일 원본이다. 비어 있으면 모델마다 세계관과 수치를 지어낸다. 결과물 형식은 `design/schemas/*.schema.json`과 `design/asset-manifest.json`에 먼저 적는다. 이 파일들이 수용 검사의 기준이 된다.

## 전문가 준비

전문가가 준비됐는지 본다: 리뷰어(Claude 리드면 `codex`, Codex 리드면 `claude`)와 작가(`agy`, 리드가 Google 계열이면 필요 없음)가 설치·로그인되어 있는지, asset-pipeline MCP가 호스트에 등록되어 있는지(`asset_capabilities`로 확인).

## 마일스톤

마일스톤은 `$HFGS/examples/milestone-1.md`처럼 작게(용병 1명 + 계약 1개 + 대사 1개 + 화면 1개) 작업 목록으로 적고 사용자 승인을 받는다. 화면이 읽는 데이터 파일(예: `data/contracts.json`)마다 데이터 작업을 앞에 둔다. 게이트는 이것 하나다. 마일스톤이 설계 문서와 어긋나면(GDD "범위 밖"의 기능 등) 승인을 받을 때 어느 쪽을 따를지도 함께 묻고, 요청을 따르기로 하면 설계 문서를 고쳐 준비 변경에 넣는다. 마일스톤마다 준비 변경(마일스톤 문서, 고친 설계 문서, `setup.mjs --force`로 갱신한 도구)이 생기면 **첫 작업을 start하기 전에 사용자에게 커밋을 묻는다.** 늦게 커밋했으면 `verify --base <준비 커밋>`으로 리뷰 기준을 옮긴다.

- **작게 시작.** 첫 마일스톤은 `examples/milestone-1.md` 크기로 한다. 원본 템플릿(Claude-Code-Game-Studios)의 디렉터 게이트·GDD 섹션 강제·질문 우선 절차는 가져오지 않았다. 프로세스가 무거울수록 결과가 나빠졌다는 실측이 있다.
