# 호스트(리드가 어느 CLI인지)

리드가 필요할 때 읽는 문서다. 언제나 필요한 것은 [SKILL.md](../../SKILL.md)에 있다. `HFGS`는 스킬 디렉터리, `REPO`는 게임 저장소다.

**읽을 때:** Claude Code가 아닌 호스트에서 리드를 할 때, 리뷰가 작성자 계열을 정하지 못해 멈췄을 때, 리뷰어·작가 기본값이 왜 그런지 볼 때.

리드는 이 스킬을 읽고 스크립트를 부르는 호스트 모델이다. 스크립트는 호스트를 `--host` → `HFGS_HOST` → 감지 순서로 정한다. Claude Code만 자동으로 감지하므로(`CLAUDECODE=1`), **다른 호스트에서는 `HFGS_HOST=codex|agy|gemini`를 환경에 두고 쓴다.** 근거 없이 Claude로 본 경우 경고가 나온다.

| 리드 호스트 | `HFGS_HOST` | 계열 | 리드 스킬 폴더 | 기본 리뷰어 | 글 작업 |
|---|---|---|---|---|---|
| Claude Code | (자동) `claude` | Anthropic | `.claude/skills` | Codex | Argon에게 맡김 |
| Codex | `codex` | OpenAI | `.codex/skills` | Claude | Argon에게 맡김 |
| Antigravity | `agy` | Google | `.agents/skills` | Codex | 리드가 직접 |
| Gemini CLI | `gemini` | Google | `.gemini/skills` | Codex | 리드가 직접 |

- **작성자 기록.** `task.mjs start`가 호스트를 작업 기록에 남기고, 리뷰는 그 값을 작성자로 쓴다. 검증과 리뷰를 다른 셸에서 돌려도 시작한 호스트를 따른다.
- **Antigravity는 리드 모델을 적는다.** agy는 Gemini도 Claude도 돌리므로 `HFGS_HOST_MODEL=<모델 ID>`를 함께 둔다. 없으면 리뷰가 작성자 계열을 정하지 못해 멈춘다. 다른 호스트에서도 이 값을 두면 호스트 이름보다 먼저 본다.
- **리드 모델 하한.** `HFGS_HOST_MODEL`이 지정돼 있으면 `task.mjs start`가 호스트별 최상위 모델(Claude Opus 이상·Codex Sol 이상·Gemini Neon 이상) 미만은 `LEAD_MODEL_BELOW_MINIMUM`으로 거절한다.
- **구글 개인 요금제에서 agy를 전문가로 부르지 않는다.** 구글 측 답변에 따르면 다른 에이전트가 개인 로그인으로 `agy`를 구동하는 것은 약관 6조 위반이다. Claude·Codex 리드에서 Gemini의 글이 필요하면 `--writer vertex`(서비스 계정 키)를 쓴다. 리뷰어 기본값이 agy를 마지막에 고르는 것도 이 때문이다.
- **실측 범위.** 마일스톤 실측은 모두 Claude Code 리드에서 했다. Codex·Antigravity·Gemini CLI 리드는 스크립트와 기본값만 맞춰 두었고 실제 세션으로 돌려 보지는 않았다. 스킬 폴더 위치는 CraftHelm이 쓰는 경로를 따랐다.
