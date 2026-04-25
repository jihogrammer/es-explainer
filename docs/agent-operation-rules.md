# Agent Operation Rules

## Purpose
This repository is driven by LLM agents coordinated by `architect`.
GitHub issues are the source of truth for work assignment and progress.

## Roles
- `architect`: controls planning, task splitting, routing, and closure.
- `qa-ux-reviewer`: reviews implementation and can create follow-up issues.
- `front-engineer`: implements the static UI and interaction layer.
- `es-engineer`: implements parsing, scoring, and visualization data logic.

## Issue Lifecycle
1. `architect` or `qa-ux-reviewer` creates an issue using the shared template.
2. `architect` assigns the issue to the correct engineer.
3. Engineer implements the task and links a PR.
4. Engineer marks the ticket as implementation-complete and ready for review.
5. `qa-ux-reviewer` reviews the PR and issue against acceptance criteria.
6. `architect` closes the issue after review passes.

## Meaning of States
- `open`: ticket exists and is not yet assigned or completed.
- `in-progress`: engineer is actively working.
- `ready-for-review`: implementation is done and awaiting qa review.
- `reviewed`: qa-ux-reviewer has validated the work.
- `closed`: architect has finished the ticket.

## Ticket Rules
- One issue should represent one bounded deliverable.
- Keep issues specific enough that one agent can finish them in a short cycle.
- Put acceptance criteria in the issue body, not only in comments.
- Use comments for status changes, blockers, and PR links.

## GitHub CLI
- Use `gh` CLI for issue creation, reading, commenting, labeling, and closure.
- Authenticate `gh` before expecting agent automation to work.
- Do not depend on manual browser-only workflows for routine ticket handling.

## Review Policy
- Engineers do not close issues.
- `qa-ux-reviewer` does not close implementation issues unless acting as architect in a separate decision.
- The reviewer may create new issues when a new problem is discovered.

## Recommended Labels
- `role:architect`
- `role:qa-ux-reviewer`
- `role:front-engineer`
- `role:es-engineer`
- `state:in-progress`
- `state:ready-for-review`
- `state:reviewed`
- `state:blocked`

## Handoff Rules
- Engineers hand off only after the PR is linked and the ticket is ready for review.
- Reviewer handoff should include concrete verification notes.
- Architect handoff should include the final close decision.

## Non-Goals
- No agent should rely on hidden chat context instead of the issue thread.
- No agent should overwrite another agent's scope without a documented decision.
- No agent should treat `ready-for-review` as a final close.
