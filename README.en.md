# hf-game-studio

[Plugin and standalone installation](README.md#배포본으로-설치하거나-업데이트하기) · Build with `npm run distribute -- ../hf-studio-0.8.1`.

[한국어](README.md) · [日本語](README.ja.md)

**A skill for making games with an AI coding tool.** An eligible host model leads implementation and verification. HYBRID may delegate work to a host subagent. STUDIO runs a specialist team within an approved budget.

| Work | Done by |
|---|---|
| Design, code, numbers, checking | The lead (your tool's model) |
| Story, dialogue | Gemini (Argon; written by the lead when on a Google-family lead) |
| Images, sound effects | [asset-pipeline](https://github.com/prentice7725/asset-pipeline) (ComfyUI and others) |
| Code review | A model from another vendor (Codex by default; Claude under a Codex lead) |

The other models can't edit files. They only return results. Images and sounds are kept only after a person has seen or heard them.

## Single-model execution contract v1 (opt-in)

Add `"execution": {"version":1,"mode":"STANDARD","review":"self"}` to a task to let the current session implement, check and review its work directly. DIRECT and STANDARD make zero additional model calls by default. An execution contract can require independent review. `task.mjs finish` checks automated results and the required observations, confirmations and reviews against the verified revision.

EXPERIMENT protects its experiment card and records a separate hypothesis result. STUDIO requires explicit roles and an additional-call budget. Experimental parallel writing uses isolated Git worktrees, protected interfaces and integration checks.

[Execution contract](docs/lead/task.md#실행-계약-v1) · [Inventory example](examples/vnext-inventory/README.md)

## Planning and collaboration

Start with a [concept and genre](docs/lead/concept.md) or a [genre template](docs/lead/genres.md). Review the proposed GDD and tasks before execution. [Shared boards](docs/lead/sessions.md) support Claude Code and Codex. [Persistent campaigns](docs/lead/persistent.md) require Codex Persistent mode. Check [review scope](docs/lead/consult.md) and [transfer consent](docs/lead/review-policy.md) before sharing evidence.

## Dream Loop

Ask `$gs-dream-loop Compare this target image with the game at the same camera angle`. Approve the reference views and round limit first. Independent Codex sessions then compare in-game captures with the target, and the workflow checks each view's score and the recorded FPS before another round. [Workflow and Blender-to-Godot example](docs/dream-loop.md)

## Why

When you hand a game to an AI, two things often go wrong.

1. **You can't trust "done".** So every task first defines **checks a machine runs**, and the task is finished only when they pass.
2. **You find out it isn't fun only after building it.** So before building anything big, a **small experiment** asks whether this choice actually changes the outcome (v3, being trialled).

## Install

You need Node.js 24 or later, Git and one tool to act as the lead (Claude Code, Codex, Antigravity or Gemini CLI). Install the other models only if you use them (`codex`, `claude`, `agy`, asset-pipeline).

Select the Gemini route with `HFGS_GEMINI_BACKEND=agy` (default) or `api`. Direct API calls use `GEMINI_API_KEY` and `HFGS_GEMINI_MODEL`.

```bash
git clone https://github.com/prentice7725/hf-game-studio.git ~/.claude/skills/hf-game-studio
```

Set up a game repository:

```bash
node ~/.claude/skills/hf-game-studio/scripts/setup.mjs <game repo>
```

This adds design document templates (`design/`), check tools (`tools/hfgs/`) and helper skills (`.claude/skills/gs-*` by default, depending on `--host`). Existing files are not overwritten.

- Add `--phaser` for a web prototype (Phaser 4)
- Use `--game=phaser` or `--game=babylon` for a production web game in `game/`.
- Add `--godot` for the main game in Godot 4.7

### With a tool other than Claude Code

Clone the skill into that tool's skill folder and set `HFGS_HOST` so the scripts know who the lead is (Claude Code is detected automatically).

| Lead | Clone into | Environment | Setup |
|---|---|---|---|
| Codex | `~/.codex/skills/hf-game-studio` | `HFGS_HOST=codex` | `setup.mjs <game repo> --host=codex` |
| Antigravity | `~/.gemini/config/skills/hf-game-studio` | `HFGS_HOST=agy`, `HFGS_HOST_MODEL=<model ID>` | `setup.mjs <game repo> --host=agy` |
| Gemini CLI | `~/.gemini/skills/hf-game-studio` | `HFGS_HOST=gemini` | `setup.mjs <game repo> --host=gemini` |

The reviewer and the writer depend on the lead. With Codex as the lead, Claude reviews. With Antigravity or Gemini CLI as the lead, the lead writes the text itself. The director must declare its actual `HFGS_HOST_MODEL` (Claude Opus/Fable, GPT Sol/Astra or Gemini Neon/Carbon). See "호스트" in [SKILL.md](SKILL.md) (Korean). Codex reads the director model from the current session when available. Set `HFGS_HOST_MODEL` to the actual model if it cannot be detected.

## How to use

Open your lead tool (Claude Code or another) in the game repository and ask in plain words, for example:

- "Make the first mercenary entry in the data"
- "Prototype the contract board screen"
- "Generate three portrait candidates for the hero"

The lead follows these steps on its own:

```text
define the task → confirm the checks fail first → build → confirm the checks pass → another model reviews → (images and sound) a person approves
```

### Several tasks at once (v4 draft, being trialled)

When several tasks do not depend on each other, ask the lead to "run them as a wave". The lead splits the tasks into waves, workers on the same model as the lead build each task in its own working folder (a git worktree) at the same time, and only work that passed its checks and review is brought into the main repository. Work a person has to choose, such as images and sound, still runs one at a time. Each additional worker uses more tokens. See [docs/lead/waves.md](docs/lead/waves.md) (Korean).

### Parallel Studio in Codex Persistent mode

With [Parallel Studio](docs/lead/persistent.md) (Korean), approve scope, budget, workers and local integration commits up front. Independent tasks run their initial checks in parallel and get separate worktrees. While art awaits approval, rules and UI work can continue. Once the approved art lands, the lead receives the gallery assignment automatically. Checked results land one at a time. We verified this flow with text files in a live Codex session.

### Asset and screen checks

- Run `node scripts/assets.mjs generate A.json B.json --repo GAME` to process multiple asset tasks in one MCP session. Use `reference_images` for an edit source followed by visual guides, within the selected workflow's supported limit. Experimental workflows require a named `workflow_id` and explicit user approval before using `--allow-experimental`.
- Image candidates produce a dark checkerboard PNG and a Markdown review file. HTML remains available with `--format html`. Start a named batch with `assets.mjs batch BATCH.json`, inspect it with `progress ID`, and continue unsubmitted work with `resume ID`. Use `assets.mjs sheet` to regenerate it and approve a candidate by its SHA-256 before import. Set `"min_alpha_ratio": 0.15` in a PNG manifest to require at least 15% fully transparent pixels. [Asset workflow](docs/lead/assets.md)
- Use `--ready-selector` to wait for a Phaser scene and `--steps steps.json` to click, wait for a state, and capture intermediate screenshots in the same page. [Scenario example](docs/lead/prototype.md)

### Experiments (v3, being trialled)

| Skill | What it does |
|---|---|
| `/gs-inspect` | Compares the design documents with the code and lists gaps and the next questions to test |
| `/gs-visual-review` | Scene readability and visual hierarchy |
| `/gs-ui-review` | Input flow and recovery |
| `/gs-playtest` | Player choices and retry behavior |
| `/gs-consistency` | Trace rules from design to runtime |
| `/gs-save-audit` | Save migration, recovery and duplicate rewards |
| `/gs-data-audit` | Data schemas, references and hardcoded values |
| `/gs-asset-audit` | Asset specs, references and provenance |
| `/gs-research` | Looks up, with sources, how similar games solved the problem |
| `/gs-experiment` | Turns one question into an experiment card: hypothesis, what would prove it wrong, and measures, all written before building |

Experiments start with the cheapest step. If a simulation answers the question, no screen is built.

```text
simulation → optional prototype → Phaser / Babylon.js / Godot game
```

## Enforced rules

- **Checks must fail first.** A check that already passes before any change proves nothing, so `task.mjs start` rejects it.
- **The check criteria can't be changed.** Editing schemas, asset specs or the glossary during a task fails `task.mjs verify`.
- **Editing files outside the declared scope fails `task.mjs verify`.**
- **Reviewers don't get the author's explanation.** They judge from the changed code and the check results only.
- **An experiment's threshold is written before building and is not changed after seeing the result.**

## Further reading

The detailed documents are in Korean.

- [docs/reference.md](docs/reference.md): file layout, task file fields, task kinds, asset and Godot procedures, caveats
- [SKILL.md](SKILL.md): the boundaries and procedure the lead always follows. Situation-specific details are in [docs/lead/](docs/lead/) and are read on demand
- [docs/design/game-studio-v2.md](docs/design/game-studio-v2.md), [game-studio-v3.md](docs/design/game-studio-v3.md): design background and field notes

## Tests

```bash
npm test
```

## License

MIT. Sources of borrowed parts are listed in [NOTICE.md](NOTICE.md).
