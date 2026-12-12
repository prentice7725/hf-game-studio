---
name: gs-art-direction
description: 같은 게임 상황을 여러 미술 방향으로 비교하고 사용자 선택을 목업과 제작 규격에 반영한다.
---
# 미술 방향 탐색

1. GDD에서 주 조작, 가장 작은 화면, 가장 긴 문구, 오류 상태를 뽑고 기존 아트 바이블의 거절 사유를 확인한다.
2. 같은 데이터로 3가지 방향을 제안한다. 초점 순서와 모양, 재질, 움직임, 제작 비용과 재사용 가능성을 비교한다.
3. 리드의 작업 절차로 ui-mockup 작업을 구성한다. screenshot 배열에 초기 화면과 click 이후 결과를 넣고 실제 캡처로 비교한다. 목업은 임시 데이터로 동작하게 한다.
4. 사용자 선택 전에는 후보로 표시한다. 선택 후 art-direction 작업으로 design/art-bible.md와 design/visual/tokens.json, 승인·거절 기록, 컴포넌트별 제작 방식과 담당을 갱신한다.
5. 게임 저장소에서 `node tools/hfgs/design-tokens.mjs design/visual/tokens.json`으로 검증한다. 본편에는 승인된 규격과 데이터만 넘긴다.
