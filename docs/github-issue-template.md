# GitHub Issue Template

Use this template when creating issues for agent work.

## Title
- `[area] short action phrase`

## Background
- Why this work exists.
- What user-visible outcome is expected.

## Goal
- One sentence description of the desired result.

## Scope
- What is in scope.
- What is explicitly out of scope.

## Acceptance Criteria
- [ ] Criterion 1
- [ ] Criterion 2
- [ ] Criterion 3

## Input Data
- Use the canonical ES explain response sample in [`docs/examples/es-explain-sample.json`](examples/es-explain-sample.json).
- Include a different exact payload shape only if it matters for parsing.

## Implementation Notes
- Mention constraints, browser assumptions, and static-file requirements.
- Mention any required labels, URL encoding, or state restoration rules.

## Agent Assignment
- Owner: `architect`
- Implementer: `front-engineer` or `es-engineer`
- Reviewer: `qa-ux-reviewer`

## Review Flow
- Implementer updates the issue when work is complete.
- `qa-ux-reviewer` checks the PR and acceptance criteria.
- `architect` closes the issue after review is complete.

## Comments
- Use this section for links, blockers, and decisions.
