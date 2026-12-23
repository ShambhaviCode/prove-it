# prove-it

Prove It fixes one low-risk SonarQube issue overnight and checks the fix before calling it fixed.
It is built on [Omega](https://github.com/future-agi/omega) (`@future-agi/omega-core`).

**Status:** the tests use labelled fixtures. A run against a real SonarQube with a real Tirion
fixer has **not been done yet**.

## Run it

Needs Node 22.18+, git, and `tirion` on `PATH` and signed in.

```
npm install
copy .env.example .env   # then fill in the SonarQube values
npm start
```

`npm start` creates a small demo repository in `runs/demo-target`, analyses it, and runs the
pipeline on it. The result is `runs/report.html`. To start a new run, delete the `runs` folder.

## Steps

1. **Scout** picks one minor code smell from a short list of safe rules, outside test files.
2. **Fixer** runs `tirion` through Omega's `SubagentSupervisor` in its own git worktree, with a
   short list of environment variables and no Sonar token. It commits locally.
3. **Skeptic** checks the diff, runs `node --test` on clean checkouts before and after, and scans
   again under `<project key>-verify`. It rejects removed test lines, skipped tests, suppression
   comments and changed config. Evidence goes to `runs/evidence/`.
4. **Reporter** writes one HTML page: needs you, rejected, fixed.

Each Omega checkpoint is written to a `.tmp` file and renamed. A restart resumes from it, so
finished steps are not redone. `runs/night-shift.log` has one timestamped line per real event.
Nothing is pushed.

## Test

```
npm run typecheck
npm test
```

The SonarQube results and the fixer in the tests are fixtures (`test/fixtures.ts`), not real data.

## Limits

- One issue per run, and only the demo repository.
- The tests run the fixed code on your machine without OS isolation.
- A kill while the fixer is working reruns the fixer. On Windows, stop any leftover `tirion`
  process first.

## AI tools used

- Tirion, on Claude Sonnet: wrote the code, tests and this README.
- The Claude app: planning and operating Tirion.
