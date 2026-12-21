# 단일 모델 실행 인벤토리 예제

이 폴더를 별도 게임 저장소로 복사하고 Git 커밋을 만듭니다. 초기 가방 상한은 10개이며 테스트는 12개를 요구합니다. `task.json`은 게임 저장소 밖에 복사합니다.

1. `node <HFGS>/scripts/task.mjs start <TASK> --repo <GAME>`으로 red-first를 확인합니다.
2. `bag.mjs`의 상한을 12로 변경합니다.
3. `node <HFGS>/scripts/task.mjs verify <TASK> --repo <GAME>`를 실행합니다. 자동 검사는 통과하고 finish는 화면 관찰과 자체 검토를 요구합니다.
4. 게임 저장소에서 `node server.mjs`를 실행하고 http://127.0.0.1:4177/ 에서 추가 버튼을 13번 누릅니다. 화면 수량과 경고를 관찰하고 캡처합니다.
5. [실행 계약 v1](../../docs/lead/task.md#실행-계약-v1) 형식으로 AC2 화면 관찰과 자체 검토를 기록합니다. finish가 DONE을 반환하는지 확인합니다.
