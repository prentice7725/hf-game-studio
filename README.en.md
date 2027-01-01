# hf-game-studio

[한국어](README.md) · [日本語](README.ja.md) · [Changelog](CHANGELOG.md)

hf-game-studio is a skill for AI coding assistants. It turns a game idea into a design document and a set of tasks, then checks the implementation against the plan. If you already have a game, you can start with a single screen or rule.

Try this in Codex.

> $hf-game-studio I want to make a game about returning lost belongings. Plan the first day, from inspecting one item to handing it back to its owner. Include acceptance criteria for each task and show me the plan before writing code.

Read through the game design document (GDD) to see what the player will do. Each task card lists the files in scope, acceptance criteria and checks. For this game, you might ask whether the player can finish day one and whether the item stays returned after reloading a save.

## Installation

You need Node.js 24 or later, Git and one of Codex, Claude Code, Antigravity or Gemini CLI. Installation makes no external model calls.

### 1. Prepare the distribution

```bash
git clone https://github.com/prentice7725/hf-game-studio.git
cd hf-game-studio
npm run distribute -- ../hf-studio-0.8.1
cd ../hf-studio-0.8.1
```

If you downloaded the `hf-game-studio` artifact from GitHub Actions, extract the `tar.gz` inside it and enter the distribution directory. Run the remaining installation commands there.

### 2. Choose one installation method per host

**Codex plugin**

```bash
codex plugin marketplace add .
codex plugin add hf-game-studio@hf-studio
```

**Claude Code plugin**

```bash
claude plugin marketplace add .
claude plugin install hf-game-studio@hf-studio
```

Keep the distribution directory for the local marketplace. Use your host’s plugin manager for updates.

**Standalone skill**

```bash
node portable/hf-game-studio/scripts/install.mjs status codex
node portable/hf-game-studio/scripts/install.mjs install codex
```

Use `codex`, `claude`, `agy` (Antigravity) or `gemini` as the last argument. To upgrade, run the second command from the new distribution with `update` in place of `install`. The installer backs up the previous installation and leaves modified files, Git clones and linked directories untouched.

### 3. Open a new session in your game repository

Use `$hf-game-studio` in Codex. In Claude Code, use `/hf-game-studio:hf-game-studio` for the plugin or `/hf-game-studio` for the standalone skill. See [host configuration](docs/lead/hosts.md) if the skill cannot identify your host or model.

For an existing game, follow [project setup](docs/lead/setup.md) to check `design/` and `tools/hfgs/`. Review and commit any setup changes separately before starting your first task.

## From implementation to sign-off

1. **Start the task.** `task.mjs start` records the scope and acceptance criteria and runs the baseline checks. In HYBRID, the default for new Codex tasks, the lead uses the risk assessment to decide whether to implement the change or delegate it to a subagent.
2. **Check the result.** `verify` checks the scope of the changes and runs the tests. Use `evidence` to record observations about visuals or controls against the same verified snapshot.
3. **Finish the task.** `finish` checks that the snapshot has all required test results, reviews and user confirmations. See [task cards and commands](docs/lead/task.md) for examples.

**To pause before external review**, add `--local-only` to `verify` and `evidence` in Codex. This skips automatic review for that command. Required reviews still apply, and test scripts retain network access. Use `consult.mjs prepare` to inspect the recipient model and materials, then run `send` within the approved scope and budget. External calls may incur charges. Adopting an image or sound for the game and authorizing its transfer are separate decisions.

## Guides by task

| Goal | Guides |
| --- | --- |
| Use references and playtest results in the design | [Concept and plan](docs/lead/concept.md) · [Experiments](docs/lead/experiments.md) · [Design decisions](docs/decisions.md) |
| Divide work and track progress | [Specialist teams](docs/lead/studio.md) · [Codex persistent mode](docs/lead/persistent.md) · [Multiple sessions](docs/lead/sessions.md) · [Dashboard](docs/dashboard.md) |
| Compare and adopt images and sounds | [Asset production and import](docs/lead/assets.md) |
| Run the game and compare builds | [Godot](docs/lead/godot.md) · [Web](docs/lead/web.md) · [Visual regression](docs/visual-regression.md) · [Game and bot parity](docs/runtime-parity.md) |
| Check saves and playthroughs | [Save and data audits](docs/game-audit.md) · [Play evidence](docs/play-evidence.md) · [Milestones](docs/milestones.md) |
| Set limits on external reviews | [Review process](docs/lead/consult.md) · [Delegated authority and consent](docs/lead/review-policy.md) |

[Command reference](docs/reference.md) · [MIT license](LICENSE) · [Notices](NOTICE.md)
