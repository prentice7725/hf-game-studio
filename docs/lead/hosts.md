# 호스트(리드가 어느 CLI인지)

리드가 필요할 때 읽는 문서다. 언제나 필요한 것은 [SKILL.md](../../SKILL.md)에 있다. `HFGS`는 스킬 디렉터리, `REPO`는 게임 저장소다.

**읽을 때:** Claude Code가 아닌 호스트에서 리드를 할 때, 리뷰가 작성자 계열을 정하지 못해 멈췄을 때, 리뷰어·작가 기본값이 왜 그런지 볼 때.

리드는 이 스킬을 읽고 스크립트를 부르는 호스트 모델이다. 스크립트는 호스트를 `--host` → `HFGS_HOST` → 감지 순서로 정한다. Claude Code는 `CLAUDECODE=1`, Codex는 `CODEX_THREAD_ID`로 감지한다. Gemini CLI는 `GEMINI_CLI=1`, Antigravity는 `ANTIGRAVITY_AGENT`, `AGY_SESSION_ID`, `ANTIGRAVITY_SESSION_ID` 중 하나로 감지한다. 호스트마다 신호 제공 여부가 다르다. 신호가 없거나 여러 호스트가 동시에 감지되면 `--host gemini` 또는 `HFGS_HOST=agy`처럼 실제 호스트를 지정한다. 근거 없이 Claude로 본 경우 경고가 나온다.

| 리드 호스트 | `HFGS_HOST` | 계열 | 리드 스킬 폴더 | 기본 리뷰어 | 글 작업 |
|---|---|---|---|---|---|
| Claude Code | (자동) `claude` | Anthropic | `.claude/skills` | Codex | Argon에게 맡김 |
| Codex | (자동) `codex` | OpenAI | `.codex/skills` | Claude | Argon에게 맡김 |
| Antigravity | `agy` | Google | `.agents/skills` | Codex | 리드가 직접 |
| Gemini CLI | `gemini` | Google | `.gemini/skills` | Codex | 리드가 직접 |

- **작성자 기록.** `task.mjs start`가 호스트를 작업 기록에 남기고, 리뷰는 그 값을 작성자로 쓴다. 검증과 리뷰를 다른 셸에서 돌려도 시작한 호스트를 따른다.
- **총괄 자격.** 자동 감지가 불가능하면 실제 `HFGS_HOST_MODEL`을 지정한다. Claude Fable·Opus, GPT Astra·Sol, Gemini Neon·Carbon을 허용한다. Antigravity는 여러 계열을 지원한다. 모델을 확인할 수 없거나 등급이 낮으면 작업을 시작하지 않는다. [팀 운영](studio.md)을 따른다.
- Gemini 전문가는 [agy CLI 또는 Gemini API](consult.md#gemini-호출-경로)로 호출한다. 개인 구독으로 agy 자동 호출을 하지 않는다. API는 GEMINI_API_KEY를 사용한다.
- **실측 범위.** 마일스톤 실측은 모두 Claude Code 리드에서 했다. Codex·Antigravity·Gemini CLI 리드는 스크립트와 기본값만 맞춰 두었고 실제 세션으로 돌려 보지는 않았다. 스킬 폴더 위치는 CraftHelm이 쓰는 경로를 따랐다.
