# delight-2.1 -- ground rules

Holistic quality, UX delight, and simplification batch governed by
[ADR-0208](../../adr/0208-delight-first-simplification.md) and `AGENTS.md`.

## Hard boundaries

1. Never touch `/private/`, `saps/`, or `local/`.
2. Never start a second live `ghostlight-service` against `~/.ghostlight`; isolate any test build
   under `.target-lane-delight` and isolated temp homes.
3. Keep `crates/relay` and `crates/edge` untouched at `RELAY = 5` (`connectors.test.mjs` must stay
   green).
4. Pure ASCII in all tracked files (`scripts/check-repository-integrity.ps1`).
5. Keep total Rust `#[test]` attributes across `crates/` at or below `500`
   (`tests/guards/test-budget.test.mjs`). Fold new cases into table-driven tests or replace weaker
   tests; retiring 1.x migration frees additional headroom.
6. Preserve Ghostlight product identity: mascot, sky-blue `#38bdf8` passive in-page feedback,
   `#0f0e12` + `#5eead4` teal workbench where teal means live, and the complete TCG Guardian card on
   About.

## Execution model

Work runs in two waves across disjoint file-ownership lanes executed by fast worker agents,
followed by one build/test/golden integration pass and a gated review before committing logical
slices on `dev`.
