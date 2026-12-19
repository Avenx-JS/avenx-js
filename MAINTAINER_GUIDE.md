# Maintainer Guidelines

## Purpose

This document defines the principles and expectations that guide maintainers of Avenx.js when working with contributors, managing issues, reviewing pull requests, and maintaining the framework.

Maintainers play a key role in building not only the framework itself but also the community around it. Their responsibility goes beyond reviewing code: they help contributors get started, create a welcoming environment, and ensure that contributions can have a meaningful impact on the project.

These guidelines are intended to support maintainers in their work while leaving room for individual judgment and flexibility.

## 1. Core Principles

Avenx.js is built with the help of its contributors. Every contribution represents someone's time, effort, and willingness to improve the framework.

As maintainers, we aim to:

- **Welcome contributions.** Treat every contributor with respect, regardless of their experience, background, or contribution size.
- **Show appreciation.** Acknowledge the time and effort people invest in Avenx.js, even when a contribution cannot be accepted.
- **Make contributing accessible.** Provide enough context and guidance for contributors to understand an issue and get started without unnecessary obstacles.
- **Communicate transparently.** Explain decisions, provide constructive feedback, and keep contributors informed when progress takes longer than expected.
- **Encourage ownership.** Give contributors the opportunity to take responsibility for their work and grow alongside the project.
- **Maintain quality.** Balance a welcoming contribution process with the technical standards, architecture, stability, and long-term direction of Avenx.js.

A contribution does not have to be accepted to be appreciated. When declining a contribution, explain the reasoning respectfully and, where possible, suggest a way forward.

## 2. Creating Issues

Issues should provide enough information for a contributor to understand the problem, evaluate the scope, and begin working with minimal guesswork.

Before creating an issue, check whether a similar issue already exists and whether the proposed work aligns with the current direction of Avenx.js.

### 2.1 General Expectations

Every issue should clearly communicate:

- **Context:** What part of Avenx.js is affected, and why does this matter?
- **Objective:** What should be achieved or resolved?
- **Scope:** What is included in the task, and what is outside its scope?
- **Expected outcome:** What should the result look like?
- **Additional references:** Link relevant code, documentation, issues, pull requests, or architectural decisions where useful.

Issues should be detailed enough to guide contributors without unnecessarily restricting their implementation choices.

Avoid vague descriptions such as "improve the router" or "refactor the compiler" without explaining the intended improvement.

### 2.2 Feature Requests

For features that extend existing functionality:

- Describe how the relevant functionality currently works.
- Explain the surrounding architecture and identify the components that may be affected.
- Describe the proposed behavior and how it should integrate with existing functionality.
- Explain the problem the feature solves and why it would benefit Avenx.js.
- Identify relevant compatibility, performance, or architectural considerations where applicable.

For entirely new features, provide a clear vision of the intended functionality, its purpose, and how it fits into the framework.

When the implementation is open to interpretation, describe the desired outcome rather than prescribing every implementation detail. Contributors should have room to propose better solutions.

### 2.3 Tasks and Improvements

Break larger tasks into manageable, understandable steps.

Where appropriate, include:

- A clear description of the work to be completed.
- Relevant files, modules, or subsystems to investigate.
- Dependencies on other tasks or architectural decisions.
- Acceptance criteria that define when the task is complete.
- Relevant testing, documentation, or compatibility requirements.

Avoid combining unrelated tasks into a single issue when they could reasonably be handled independently.

### 2.4 Bug Reports and Bug Fixes

Bug-related issues should make the problem reproducible and the expected behavior unambiguous.

Include, where applicable:

- Steps to reproduce the problem.
- The actual behavior and the expected behavior.
- A minimal code example or reproduction project.
- Relevant environment details, versions, and configuration.
- Error messages, logs, or stack traces.
- The suspected subsystem or relevant implementation details, if known.
- The tests that should be added or updated to prevent regressions.

When the root cause is unknown, do not present speculation as fact. Clearly distinguish confirmed observations from potential explanations.

For bugs that affect existing tests, identify the relevant test coverage where possible. New regression tests should generally accompany bug fixes.

## 2.5 Issue Assignment and Ownership

Maintainers should respect the ownership of issues assigned to contributors. An assignment represents a contributor's commitment to working on a task and should not be overridden casually.

**Do not assign yourself an issue that already has an assignee.** If a contributor has already taken responsibility for an issue, maintainers must respect that commitment and allow them a reasonable opportunity to work on it.

An exception applies only when all of the following conditions are met:

1. The issue has remained untouched for at least **7 days**.
2. The maintainer has contacted the current assignee and explicitly asked whether they still intend and are able to work on the issue.
3. The assignee has not provided a response or otherwise demonstrated renewed activity on the issue.

Only after all three conditions have been met may a maintainer assign the issue to themselves or reassign it to another contributor.

If the assignee confirms that they still intend to work on the issue, their ownership should be respected. If they indicate that they can no longer continue, the issue may be reassigned by agreement.

Before taking over an issue, consider whether the original assignee may simply need more time or clarification. The purpose of this guideline is to keep issues moving while respecting the time, effort, and commitments of contributors.

Maintainers should never use issue assignments to compete with contributors for work or to take ownership away from someone who is actively contributing.

## 3. Reviewing Pull Requests

Pull request reviews are an opportunity to maintain code quality while helping contributors understand the framework and improve their skills.

Reviews should be constructive, technically justified, and focused on the contribution rather than the person submitting it.

### 3.1 Taking Responsibility for Reviews

When a maintainer starts reviewing a pull request, they should assign it to themselves and request a review from themselves where supported by the repository's workflow.

This makes ownership visible and helps prevent multiple maintainers from unknowingly duplicating work or leaving a pull request unattended.

**Respecting Review Ownership**

Once a reviewer has been assigned to a pull request, other maintainers must not independently review that pull request without first coordinating with the assigned reviewer.

The assigned reviewer is responsible for the review, and their ownership should be respected to avoid conflicting feedback, duplicated effort, and unnecessary confusion for contributors.

An exception applies when **24 hours have passed without any activity from the assigned reviewer**. In that case, another maintainer may take over or begin the review without prior approval. Where practical, they should make the change of ownership clear by updating the assignment or communicating it to the other maintainers.

Once a maintainer takes ownership of a review, they should aim to review it promptly. If the review will take longer than expected, communicate this to the contributor rather than leaving them waiting without an update.

If a maintainer cannot continue reviewing a pull request, they should release ownership or coordinate with another maintainer.

### 3.2 Review Standards

When reviewing a pull request, consider:

- Correctness and whether the proposed changes solve the intended problem.
- Compatibility with the existing architecture and public APIs.
- Code readability, maintainability, and consistency with project conventions.
- Appropriate tests and regression coverage.
- Documentation and examples where relevant.
- Potential security, performance, accessibility, or compatibility implications, where applicable.

Feedback should explain the reason behind a requested change whenever possible. Prefer actionable suggestions over vague comments or personal preferences.

Distinguish between blocking issues, recommended improvements, and optional suggestions. Do not unnecessarily delay a contribution over purely stylistic preferences that do not affect the project's standards.

### 3.3 Small Fixes During Review

Maintainers may fix small, straightforward issues themselves when doing so is more efficient than requesting another round of changes.

Examples include:

- Minor typos or documentation mistakes.
- Simple linting or formatting errors.
- Trivial corrections that do not change the intended behavior.
- Small oversights that can be fixed safely and immediately.

When appropriate, a maintainer may merge a pull request and apply a small follow-up fix, provided the change is low-risk and consistent with the project's contribution and branch policies. `main` is protected (see [3.5](#35-required-checks)), so the fix goes through a pull request of its own unless an administrator deliberately bypasses the rule.

This flexibility should not be used to bypass meaningful review, required tests, CI checks, or safeguards for changes that could affect behavior, public APIs, or stability.

Substantial changes should remain reviewable and follow the normal contribution workflow.

### 3.4 Communicating Review Decisions

When requesting changes, explain what needs to change and why.

When approving a pull request, acknowledge the contributor's work where appropriate.

When declining a pull request, provide a clear explanation based on technical requirements, project direction, scope, or other relevant considerations. Whenever practical, suggest alternatives that could make the contribution viable.

A rejection should never be unnecessarily dismissive of the contributor's effort.

### 3.5 Required Checks

`main` is protected. A pull request can be merged when the required checks pass and its branch is up to date with `main`. The up-to-date rule matters because checks that ran against an older `main` do not show whether the merged result works.

**Required**

| Check | Why |
| --- | --- |
| `test (18)`, `test (20)`, `test (22)` | Tests on every supported Node.js version. `test (20)` and `test (22)` also run lint, and `test (22)` runs the documentation, diagnostic, snapshot, schema and type checks. |
| `Documentation site` | A broken build would otherwise only show up in the deploy from `main`. |

**Not required**

| Check | Why not |
| --- | --- |
| `Unit + system (windows-latest)`, `Unit + system (macos-latest)` | They repeat tests that `test` already runs, and the Windows job was red on `main` for a long time. Require them once they have been reliably green. |
| `E2E (Chromium)` | Two specs are flaky (#2421). Require it once they are fixed. |
| `Enforce Test Coverage & Area Gates` | It runs the same tests again, slowed down by instrumentation, so timing-sensitive tests fail there more easily. |
| `Check Bundle Size` | The bundle size ceiling is still under discussion (#2416). |
| `Check Compiler Test Coverage` | It is an advisory report. |
| `Compare Benchmarks` | Timings vary on shared runners. |
| Nightly and weekly workflows | They do not run on pull requests. A required check that never reports blocks every merge. |

**Bypassing the rule.** Administrators can merge despite a failing required check. Do this only when the failure is clearly unrelated to the pull request, and leave a comment that says why. If `main` itself is red, fix `main` first: otherwise every open pull request inherits the failure.

**Changing the checks.** GitHub matches required checks by name. Renaming a job or changing the Node.js versions in `ci.yml` therefore blocks every pull request until the protection is updated as well. An administrator applies the settings with:

```bash
gh api --method PUT repos/Avenx-JS/avenx-js/branches/main/protection --input - <<'JSON'
{
  "required_status_checks": {
    "strict": true,
    "checks": [
      { "context": "test (18)", "app_id": 15368 },
      { "context": "test (20)", "app_id": 15368 },
      { "context": "test (22)", "app_id": 15368 },
      { "context": "Documentation site", "app_id": 15368 }
    ]
  },
  "enforce_admins": false,
  "required_pull_request_reviews": null,
  "restrictions": null
}
JSON
```

`15368` is GitHub Actions, so no other app can report these checks as passed.

## 4. Supporting Contributors

Maintainers should help contributors navigate the framework and its development workflow without expecting everyone to have prior knowledge of the codebase.

Where appropriate:

- Answer questions about issue scope, architecture, and expected behavior.
- Point contributors to relevant documentation, code, or examples.
- Clarify requirements when an issue turns out to be ambiguous.
- Provide constructive feedback that helps contributors understand their mistakes.
- Recognize meaningful contributions, including documentation, tests, bug reports, and smaller improvements.

Contributors should not be expected to understand the entire framework before making their first contribution. Maintainers should help them identify the relevant parts of the codebase and understand the decisions that matter for their task.

## 5. Maintaining Project Quality

Avenx.js welcomes contributions, but maintainers remain responsible for protecting the framework's long-term quality and direction.

Maintainers should use their judgment to ensure that changes are consistent with the project's architecture, design principles, and release standards.

When a proposed change introduces unnecessary complexity, duplicates existing functionality, creates compatibility problems, or conflicts with the project's direction, explain the concern and work with the contributor to explore alternatives.

Not every improvement needs to be implemented immediately. Some contributions may need further discussion, additional preparation, or alignment with future architectural work.

Technical decisions should be based on the needs of Avenx.js and its users, not on personal preferences or the status of individual contributors.

## 6. Flexibility and Judgment

These guidelines establish shared expectations, not rigid rules that must be followed mechanically in every situation.

Maintainers have the freedom to adapt their approach to the circumstances, provided they act responsibly, communicate clearly, and preserve the principles outlined above.

Use common sense. A trivial documentation correction does not require the same process as a compiler change or a breaking API modification.

The goal is not to introduce bureaucracy. The goal is to make collaboration easier, reviews more effective, and contributions more enjoyable.

## 7. Final Principle

**Build the framework. Build the community. Respect the people behind both.**

Every maintainer helps shape the experience of contributing to Avenx.js. By being approachable, responsive, transparent, and technically responsible, we can build a framework that people are proud to contribute to and a community in which they want to remain involved.