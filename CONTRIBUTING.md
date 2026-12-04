# Contributing to Chorale

Thank you for your interest. Chorale is a personal tool, built for one low-vision user, so the bar for changes is that they fit her needs and the plan in `docs/plan.md`.

Work starts as an OpenSpec change in `openspec/changes/`, with a proposal, specs, a design where needed, and tasks. `AGENTS.md` names the few documents that can change without one. Behaviour is agreed in the specs before code is written. The working rules, including the review steps, are in `AGENTS.md`. They apply to people as well as agents.

Every new or changed test is seen to fail on an assertion before it is committed, and a test named after a spec scenario, including an interface test, is written and seen to fail before its code. `AGENTS.md` gives the rule in full. The test layers are described in `docs/testing.md`, and the code style is in `docs/style.md`.

`make check` is the one gate, locally and in continuous integration. A pull request needs it to pass on macOS and Linux, and needs the maintainer's approval. How the repo is set up on GitHub is in `docs/repository.md`.

To report a security problem, follow `SECURITY.md` instead of opening an issue.
