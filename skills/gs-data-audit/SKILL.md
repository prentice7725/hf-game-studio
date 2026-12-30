---
name: gs-data-audit
description: 게임 데이터 정의와 스키마, ID 및 테이블 간 참조, 코드에 중복된 고정값을 검토한다.
---
# 데이터 무결성 감사

- schema에서 실제 로드 대상과 스키마를 대조한다. 누락·범위·자료형과 지원하지 않는 제약을 확인한다.
- references에서 ID 중복, 누락된 참조 대상, 타입 불일치와 빈 참조 경로를 확인한다.
- constants에서 정본 수치가 코드, 튜토리얼, 테스트 봇에 별도로 고정됐는지 대조한다. 예시와 실제 실행 경로를 구분한다.
- 읽기 전용 전문가는 제공된 자료만 검토하고 구체적인 재검사 방법을 남긴다.

총괄은 설치 경로의 docs/game-audit.md에 따라 게임 루트에서 `node tools/hfgs/game-audit.mjs data PLAN.json`을 실행한다. 금지 문자열 검색만으로 확인할 수 없는 동적 참조나 계산식은 unknown으로 남긴다.

팀 보고서는 위 세 검사 ID를 checks에 각각 한 번 넣는다. id, status(pass, fail, unknown), expected, observed, evidence, next를 기록한다. 사용자 원문이나 저장 내용을 보고서에 복사하지 않는다.
