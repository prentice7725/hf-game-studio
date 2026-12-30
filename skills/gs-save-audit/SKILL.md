---
name: gs-save-audit
description: 게임 저장 버전 이행, 압축 후 재로드, 손상 복구와 중복 정산을 검토한다.
---
# 저장 호환성 감사

- migration에서 지원하는 구버전별 합성 저장과 신규 빌드의 이행 결과를 비교한다. 버전 번호, 명부 ID와 진행도, 재화 보존을 확인한다.
- recovery에서 압축·재로드 및 손상된 슬롯의 백업 복구 결과를 대조한다. 빈 저장으로 초기화된 경우와 정상 복구를 구분한다.
- settlement에서 보상을 한 번 적용하고 같은 사건을 재처리한다. 기대 잔액, 정산 ID, 중복 지급 여부를 확인한다.
- 실제 사용자 저장은 열거나 변경하지 않는다. 테스트 슬롯과 합성 내보내기만 사용한다. 읽기 전용 전문가는 제공된 자료만 검토한다.

총괄은 설치 경로의 docs/game-audit.md에 따라 게임 루트에서 `node tools/hfgs/game-audit.mjs save PLAN.json`을 실행한다. 내보내기 비교와 실제 빌드의 로드·복구 실행을 구분하고 실행 근거가 없으면 unknown을 기록한다.

팀 보고서는 위 세 검사 ID를 checks에 각각 한 번 넣는다. id, status(pass, fail, unknown), expected, observed, evidence, next를 기록한다. 사용자 원문이나 저장 내용을 보고서에 복사하지 않는다.
