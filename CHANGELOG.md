# 변경 내역

## 미출시

- S21. 외부 검토의 비밀값 가림과 장르·부정 표현 분류를 보강했다. log·profile·secret 폴더의 소스 허용 범위, 리뷰 용량과 웨이브 복구 안내를 정리했다.
- S20. 전역 제외 목록의 호스트 파일을 구분하고 준비 커밋 이후 범위를 검사한다. [작업 리뷰](docs/lead/consult.md#읽기-전용-관련-파일과-바이너리)에 읽기 전용 파일, 바이너리 메타데이터와 계약 없는 작업의 사전 확인을 지원한다. 장르·부정 표현 분류와 코드 가림 오류를 수정했다.
- S19. 본편·프로토타입 검사, 효과 도구와 격리 캡처의 [Godot 실행 파일 선택](docs/lead/godot.md#godot-실행-파일-선택)을 통일했다. 두 환경변수가 모두 설정되면 GODOT_BIN이 HFGS_GODOT_BIN보다 우선한다.
- S18. [Drive 정본 확인 기한 만료](docs/lead/task.md#진행-중인-작업에서-drive-확인-기한이-지난-경우)를 작업 계약·승인 변경과 구분한다. 검사 도중 기한이 지나면 기존 검증 기록을 보존한다.
- S17. Claude 프로젝트의 [에셋 MCP 설정](docs/lead/assets.md)에서 공유 서버의 명시적 거부를 사용자 승인보다 먼저 적용한다. 저장소 설정만으로 실행을 승인할 수 없으며 기존 SHA-256 확인을 유지한다.
- S16. [Git에서 보이지 않는 변경](docs/lead/task.md#git에서-보이지-않는-변경)도 작업 시작과 검증본 확인 시 검사한다. 인덱스 숨김 표시나 로컬 제외 파일의 변경이 발견되면 기존 기록을 보존하고 중단한다.
- S15. 작업 리뷰에서 [수용 기준별 검사 대응표](docs/lead/consult.md#수용-기준별-검사-확인)를 제공한다. 사전 확인, 전결 증명서와 실제 검토 요청이 같은 검사 종류·AC·명령 지문과 종료 코드를 사용한다.
- S14. 외부 리뷰 응답의 형식과 보고서 저장을 확인한 뒤 완료로 집계한다. 발송 후 실패한 호출은 예산에 포함한다. agy의 MCP 서버 목록을 확인할 수 없으면 발송 전에 중단한다.
- S13. 같은 출처의 교훈을 수동·자동 경로에서 중복 집계하지 않고, 승인 기록이 완성될 때까지 반영을 보류한다. 기존 계획과 원본을 보존하는 [교훈 이력 확인과 철회](docs/lead/concept.md#교훈-이력-확인과-철회)를 추가했다.
- S12. 새 프로토타입의 재고·거래 카드에서 이름 때문에 생기는 과잉 검토를 줄였다. 의미 검색 사용 여부를 기록하고 Windows 호환성 검사와 브라우저 방문 증거 테스트를 보강했다.
- S11. 압축 CSV의 수동 중복 정리, 과거 증거 참조 보호, 프로젝트별 저장 경로 격리와 설치 갱신 시 백업 검증을 추가했다.
- S10. 보류한 작업을 기존 기준선으로 재개하고, 검증본을 그대로 커밋한 단독 작업의 완료 판정을 복구한다. STUDIO 선검증과 HYBRID 위임 누락에 대한 후속 절차를 추가했다.

## 0.5.1

- Concurrent task updates now reject stale writes. Wave dependencies require completed verification and approvals.
- Recover interrupted wave publication and prevent conflicting execution modes in the same project.
- Enforce exclusive bounds, uniqueItems and oneOf. Unsupported schema keywords and Godot launch errors are tool failures.

## 0.5.0

- **작업 기록** — 실행 계약이 없어도 시작한 입력·기준과 검증본을 확인한다. 동일 ID를 프로젝트별로 구분한다. 파일 이름을 바꾸면 원본 삭제와 신규 파일을 모두 검사한다.
- **검토와 에셋** — 작업 단위 검토는 전결 유무와 관계없이 검증 범위와 승인 자료를 확인한다. 승인 반입 영수증과 실제 에셋을 대조한다.
- **복구** — 비정상 종료 뒤 남은 잠금, 개발 서버와 통합 작업트리의 복구를 개선했다. Antigravity의 동일 모델 강도 표기 차이로 검증이 중단되는 문제를 수정했다.
- **기획** — 한영 컨셉 분류, 실험 가설과 반증 조건의 재사용을 개선했다. 기본 문구만 반복되거나 반증 조건이 다르면 신뢰도 승격을 보류한다.
- **작업 안내** — 명시적 STUDIO 계약에서만 시작 직후 전문가 실행을 안내한다. [기본 리뷰](docs/lead/consult.md)와 [프로젝트 전결](docs/lead/review-policy.md)을 구분하고 PowerShell과 Bash 예시를 제공한다.

### 기존 작업 이어가기

작업 파일이나 승인 기록을 일괄 수정하지 않는다. [작업 기록과 검증본](docs/lead/task.md)을 확인하고, 기존 검증이 유효하면 실행 계약의 `reconcile`로 미결 항목을 확인한다. 모델 비교 오류로 멈췄다면 [호스트 설정](docs/lead/hosts.md)을 확인한 뒤 같은 작업 파일로 `verify`부터 재개한다.
