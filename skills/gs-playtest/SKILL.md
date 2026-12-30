---
name: gs-playtest
description: 게임 빌드의 첫 플레이, 선택과 결과, 실패 후 복귀를 재현하고 재미 가설을 검토한다. 밸런스 수치 분석은 gs-balance-check를 쓴다.
---
# 핵심 루프 플레이테스트

빌드, 시드, 입력 장치와 초기 상태를 고정한다. 실제 저장 파일을 덮어쓰지 않는 테스트 슬롯을 사용한다. Godot은 애드온과 에디터가 준비된 경우 `node tools/hfgs/godot-playtest.mjs <시나리오.json>`을 실행한다. 웹은 로컬 빌드에서 실제 입력을 재생한다.

## 검토 기준

- loop에서 첫 목표 인지, 첫 행동, 즉시 피드백, 보상과 다음 목표까지 시간순으로 입력과 관찰값을 짝짓는다. 진행 정지는 마지막 정상 단계와 함께 기록한다.
- choice에서 같은 초기 상태로 돌아가 선택 하나를 바꿔 자원, 위험, 다음 선택지 차이를 비교한다. 관찰된 차이와 재미 가설을 분리한다. 사용자 반응을 지어내지 않는다.
- retry에서 의도적 실패 후 재시작하고 상태 초기화, 중복 보상과 복귀 비용을 확인한다. 실제 실행 로그가 없으면 재현 절차만 제안한다.
- 직접 확인한 증거만 사용한다. 파일명이나 설명만으로 이미지·소리·실행 결과를 추측하지 않는다. 배정된 읽기 전용 전문가는 제공받은 자료만 검토하고 추가 실행은 총괄에 요청한다.

## M9 자동 정리

독립 보고서는 build와 checks, 실행한 항목의 evidence와 sha256을 남긴 직후 리드가 `node $HFGS/scripts/lessons.mjs collect report.json --repo .`를 실행한다. learning이 있는 작업은 task.mjs evidence 응답을 확인하고 같은 실행을 중복 수집하지 않는다. 리드는 대기 항목을 다른 판단 요청과 모아 확인한다. 실행하지 않은 검사는 증거 없는 unknown으로 둔다. 읽기 전용 전문가는 관찰만 보고한다. 절차는 설치 경로의 docs/lead/concept.md를 따른다.

## M8 개별 수동 등록

재사용 요청이 있으면 실행한 빌드 식별자를 최상위 build에, 등록할 checks 항목에 실제 증거 파일 경로 evidence와 그 파일의 소문자 SHA-256인 sha256을 적는다. 시드, 시작 상태, 입력 순서와 관찰값을 로그에 남긴다. 실행하지 않은 항목은 pass나 fail로 만들지 않는다. 사용자 평가와 자동 재생을 구분한다. 설치 경로의 docs/lead/concept.md에 따라 리드가 요약을 검토해 `node $HFGS/scripts/lessons.mjs record report.json meta.json --check choice`로 등록한다. 읽기 전용 전문가는 등록하지 않는다.

## 플레이 증거 등급

완료 보고에는 E1 단위 검사, E2 시뮬레이션·서비스 통합, E3 장면·사전 구성 상태, E4 실제 입력 자동 완주, E5 사용자 직접 완주·실물 장치의 상태와 최고 통과 등급을 적는다. 실행하지 않은 등급은 PENDING으로 둔다. 화면 승인으로 직접 플레이를 대신할 수 없다.

총괄은 설치 경로의 docs/play-evidence.md에 따라 같은 빌드·구간의 실행 JSON과 SHA-256을 play_evidence에 연결하고 게임 저장소에서 `node tools/hfgs/play-evidence.mjs report.json`을 실행한다. 기존 checks가 있으면 `node tools/hfgs/quality-review.mjs gs-playtest report.json`으로 함께 확인한다. 읽기 전용 팀 응답은 기존 checks 형식을 유지한다.

## 보고

원본을 수정하지 않는다. 단독 검토는 대화에 결과를 남긴다. 진행을 막는 문제부터 각 항목의 기대값, 관찰, 증거 위치와 재검사 방법을 적는다. 자료가 없으면 필요한 캡처나 로그를 구체적으로 지정한다.

예를 들어 우회와 직진의 결과가 같다면 두 경로의 남은 시간과 재화를 제시하고 다음 플레이어에게 물을 중립적인 질문을 적는다.

팀 응답에서는 `checks`에 `loop`, `choice`, `retry`를 각각 한 번 포함한다. 각 항목은 `id`, `status`(pass, fail, unknown), `expected`, `observed`, `evidence`(출처 문자열), `next`(재검사 방법)로 작성한다. 미확인은 unknown으로 두고 evidence는 빈 문자열로 둘 수 있다.
