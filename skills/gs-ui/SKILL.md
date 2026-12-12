---
name: gs-ui
description: HF Game Studio의 웹 UI 컴포넌트를 미리 보거나 상태를 비교하고 게임 목업에 적용한다. 쇼케이스 확인과 프로젝트 변경을 구분한다.
---
# 게임 UI

호스트가 직접 수행한다. HFGS는 메인 hf-game-studio 스킬의 루트다. 이 문서가 메인 스킬에 포함돼 있으면 두 단계 위에 scripts/ui.mjs가 있다. 게임 저장소에 복사된 보조 스킬이면 설치된 hf-game-studio의 위치를 사용한다. REPO는 사용자가 작업 중인 게임 루트다. 경로에 공백이 있을 수 있으므로 인수를 따옴표로 감싼다.

## 미리보기와 검토

- 보여 달라거나 비교해 달라는 요청에는 `node "$HFGS/scripts/ui.mjs" preview`로 화면 경로를 얻는다. 현재 프로젝트의 화면을 원하면 REPO를 마지막 인수로 넘긴다. 이미 게임에 ui/index.html이 있고 메인 스킬이 없으면 해당 파일을 직접 사용해도 된다. 응답의 source가 bundled이면 기본 샘플임을 밝힌다.
- 반환된 index.html의 절대 경로 링크를 제공하고, 열어 달라면 사용 가능한 뷰어로 연다. 상태를 비교할 때는 페이지의 상태 비교 버튼(#compare)이나 요청한 상태(#states button[data-state])를 조작해 실제 차이를 설명한다. 가능한 경우 스킬의 tools/screenshot.mjs로 해당 화면을 캡처한다.
- 미리보기는 게임 파일, 설정, 작업 기록을 변경하지 않는다. Git, setup, 마일스톤 준비 없이 수행한다. 설치 명령만 안내하고 끝내지 않는다.

## 게임에 적용

- 사용자가 프로젝트 변경을 요청한 경우 적용 대상을 확인한다. 웹 목업은 기존 UI와 토큰을 우선 사용한다. Godot 본편에는 웹 파일을 복사하지 않고 메인 스킬의 godot-scene 절차와 Theme을 사용한다.
- 웹에서 필요한 파일이 없으면 메인 스킬의 작업 범위에 추가한다. 라이브러리는 ui/components.js, ui/components.css, ui/tokens.css 세 파일이다. 쇼케이스 설치를 명시한 경우에만 ui/index.html, ui/showcase.js, ui/showcase.css도 포함한다.
- 준비 또는 구현 단계에서 `node "$HFGS/scripts/ui.mjs" library "$REPO"`를 실행한다. 예시 화면까지 설치할 때는 library 대신 showcase를 사용한다. 기존 파일은 유지되므로 이름이 충돌하면 먼저 호환성을 검토한다. 기본 토큰은 미승인 샘플이다.
- 메인 스킬 docs/lead/visual.md의 UI Showcase 절을 읽고 HFUI.create로 요청한 컴포넌트를 실제 화면에 연결한다. ui-component 또는 ui-mockup 작업으로 클릭 전후와 키보드 조작을 검증한다. 추가한 파일과 확인한 동작을 보고한다.

## 수량과 선택

HFUI.create의 quantity는 정수 min, max, value를 받아 경계에서 버튼을 비활성화한다. choice와 inventory는 items 문자열 배열과 selected 인덱스(기본 −1)를 받는다. 좌우 방향키로 이동하고 Enter 또는 Space로 선택한다. hf-change 이벤트의 detail은 수량 또는 선택한 0부터 시작하는 인덱스다. 게임 데이터 갱신은 호출부가 담당한다.
