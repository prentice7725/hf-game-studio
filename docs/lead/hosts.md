# 호스트(리드가 어느 CLI인지)

리드가 필요할 때 읽는 문서다. 언제나 필요한 것은 [SKILL.md](../../SKILL.md)에 있다. `HFGS`는 스킬 디렉터리, `REPO`는 게임 저장소다.

**읽을 때:** Claude Code 등 호스트를 설정할 때, 리뷰가 작성자 계열을 정하지 못해 멈췄을 때, 리뷰어·작가 기본값이 왜 그런지 볼 때.

리드는 이 스킬을 읽고 스크립트를 부르는 호스트 모델이다. 스크립트는 호스트를 `--host` → `HFGS_HOST` → 감지 순서로 정한다. Claude Code는 `CLAUDECODE=1`, Codex는 `CODEX_THREAD_ID`로 감지한다. Gemini CLI는 `GEMINI_CLI=1`, Antigravity는 `ANTIGRAVITY_AGENT`, `AGY_SESSION_ID`, `ANTIGRAVITY_SESSION_ID` 중 하나로 감지한다. 호스트마다 신호 제공 여부가 다르다. 신호가 없거나 여러 호스트가 동시에 감지되면 `--host gemini` 또는 `HFGS_HOST=agy`처럼 실제 호스트를 지정한다. 근거 없이 Claude로 본 경우 경고가 나온다.

| 리드 호스트 | `HFGS_HOST` | 계열 | 리드 스킬 폴더 | 기본 리뷰어 | 글 작업 |
|---|---|---|---|---|---|
| Claude Code | (자동) `claude` | Anthropic | `.claude/skills` | Codex | Argon에게 맡김 |
| Codex | (자동) `codex` | OpenAI | `.codex/skills` | Claude | Argon에게 맡김 |
| Antigravity | `agy` | Google | `.agents/skills` | Codex | 리드가 직접 |
| Gemini CLI | `gemini` | Google | `.gemini/skills` | Codex | 리드가 직접 |

- **작성자 기록.** `task.mjs start`가 호스트를 작업 기록에 남기고, 리뷰는 그 값을 작성자로 쓴다. 검증과 리뷰를 다른 셸에서 돌려도 시작한 호스트를 따른다.
- **총괄 자격.** 자동 감지가 불가능하면 실제 `HFGS_HOST_MODEL`을 지정한다. Claude Fable·Opus, GPT Astra·Sol, Gemini Neon·Carbon을 허용한다. Antigravity는 여러 계열을 지원한다. 실행 계약 유무와 관계없이 start와 verify에서 자격을 확인한다. [팀 운영](studio.md)을 따른다.
- Gemini 전문가는 [agy CLI 또는 Gemini API](consult.md#gemini-호출-경로)로 호출한다. 개인 구독으로 agy 자동 호출을 하지 않는다. API는 GEMINI_API_KEY를 사용한다.
## Claude Code에서 시작하기

- 개별 스킬 설치 시 Claude는 `/hf-game-studio`, `/gs-playtest`를 쓴다. 플러그인으로 설치했다면 `/hf-game-studio:gs-playtest`처럼 설치된 이름을 확인한다. Codex는 `$hf-game-studio`, `$gs-playtest`를 쓴다.
- `CLAUDECODE=1`과 `CLAUDE_CODE_SESSION_ID`가 있으면 `CLAUDE_CONFIG_DIR`(기본 ~/.claude)의 projects 아래에서 현재 UUID와 일치하는 주 세션 JSONL 하나를 찾는다. 최근 64MiB에서 마지막 주 세션 assistant의 모델 메타데이터만 사용한다. 사용자 본문이나 서브에이전트 응답에서 모델을 추정하지 않는다. 감지한 모델과 수동 선언이 다르면 중지한다.
- 세션 기록이 없으면 현재 모델을 확인해 실제 ID를 `HFGS_HOST_MODEL`로 전달한다. 예를 들어 실제 Opus 5.6이면 Bash의 한 호출에 `HFGS_HOST_MODEL=claude-opus-5-6 node "$HFGS/scripts/task.mjs" plan TASK.json`처럼 설정한다. start와 verify에도 같은 실제 값을 전달한다. 모델을 바꾼 뒤 옛 값을 재사용하지 않는다.
- 기본 작업은 허용된 총괄 등급만 시작한다. `opus[1m]`은 `opus`로 비교한다. 모델의 `[1m]`, 지원하는 Bedrock 접두사·버전, Vertex 날짜 표기도 정규화한다. Bedrock ARN은 모델 ID를 확인할 수 있는 `foundation-model`과 `inference-profile`만 해석한다. 임의 배포 이름이나 애플리케이션 프로필에서 총괄 등급을 추측하지 않는다. 원래 ID는 기록에 유지한다. Sonnet은 기본 총괄로 승격되지 않는다. 실행 계약 v1과 HYBRID에도 동일한 총괄 자격을 적용한다. `HFGS_DIRECTOR_ALLOWLIST`가 있으면 원본 ID가 정확히 일치해야 한다. 교차 리뷰가 필요한 HYBRID 작업은 작성 모델 계열도 확인한다.
- HYBRID를 선택하면 승인된 delegate.action이 spawn_agent인 경우 Claude의 Agent 도구에 같은 범위·목표·금지 사항을 전달하고 위임 증거를 남긴다. 직접 구현과 독립 리뷰 요건은 [작업 절차](task.md)를 따른다. Codex Persistent, Parallel Studio와 Multi-Session Studio는 Codex 전용이다. Claude에서 독립 작업을 병행하려면 [웨이브](waves.md)를 사용한다.
- Bash와 PowerShell 전경 명령의 기본 제한은 2분, 기본 상한은 10분이다. Studio 검사는 기본적으로 명령당 10분, 외부 리뷰는 20분이다. 긴 verify, consult review, studio run은 백그라운드로 실행하고 작업 ID를 저장한다. 종료 코드와 결과 파일을 확인한 뒤 다음 단계로 진행한다. 리뷰 중에는 파일을 수정하지 말고, 타임아웃이 나면 기존 프로세스와 사용량부터 확인한다.
- Claude 리뷰 기본값은 `claude-opus-5-6`이다. consult review에서는 명시한 `--model`, `HFGS_CLAUDE_MODEL`, 기본값 순으로 적용한다. 작성 모델을 선언하는 HFGS_HOST_MODEL과 별개다. 교차 리뷰의 다른 계열 요건은 유지된다.

[Claude Code 환경 변수](https://code.claude.com/docs/en/env-vars) · [모델 설정](https://code.claude.com/docs/en/model-config) · [스킬 호출](https://code.claude.com/docs/en/skills)

## 시작 또는 검증이 멈췄을 때

- `LEAD_MODEL_BELOW_MINIMUM`이면 실제 세션 모델과 허용 등급을 대조한다. 설치나 plan 성공만으로 자격이 확인되지는 않는다. 감지가 실패한 경우에만 실제 모델 ID를 지정한다.
- `DIRECTOR_CHANGED`이면 시작 기록의 호스트와 모델, 현재 세션과 `HFGS_HOST_MODEL`을 대조한다. Antigravity에서 `gemini-4-neon-high`와 `gemini-4-neon`은 같은 모델로 비교한다. 기존 계약은 다시 시작하지 않고 같은 작업 파일로 verify부터 재개한다. 실제 모델이 달라졌다면 원래 모델로 돌아간다.
- `DIRECTOR_NOT_ALLOWED`는 실행 계약의 `HFGS_DIRECTOR_ALLOWLIST`를 확인한다. 쉼표로 구분한 실제 ID에 시작 모델과 현재 모델이 모두 있어야 한다. 강도 접미사 제거 전의 값을 검사한다.

## CLI 환경 설정

| 변수 | 쓰임 |
|---|---|
| `HFGS_CODEX_BIN`, `HFGS_CLAUDE_BIN`, `HFGS_AGY_BIN` | 각 CLI의 실행 경로를 지정한다. |
| `HFGS_ENV_PASS` | 자식 CLI에 추가로 전달할 변수 이름을 쉼표로 구분한다. 비밀값을 포함하는 변수는 전달 범위를 먼저 검토한다. |
| `HFGS_CODEX_ALLOW_MCP` | 1이면 Codex의 MCP 비활성화 확인을 건너뛴다. 기본 격리를 유지한다. |
| `HFGS_DIFF_MAX` | 작업 검토 묶음 크기의 한도를 지정한다. 기본값은 200000, 명시 설정 상한은 700000이다. |

실제 플레이 검증과 호스트 호환성 검사는 구분한다. CLI 모의 응답과 세션 감지 테스트는 실제 외부 전송이나 구독 사용 가능 여부를 입증하지 않는다.
