# prove-it

Prove It fixes one low-risk SonarQube issue overnight and checks the fix before calling it fixed.
It is built on [Omega](https://github.com/future-agi/omega) (`@future-agi/omega-core`).

**Status (2026-12-23): no issue has been fixed and verified on a real run yet.** The real attempts
were short (the log spans about 11 minutes, from 14:41 to 14:52 UTC), not a 6-hour night shift.

- Some early starts stopped at once because `SONAR_TOKEN` had not been saved in `.env`.
- **Attempt 1:** the workflow finished, but SonarQube Cloud reported 0 issues because the rules the
  scout accepted were not active in its default profile. Fixed by also accepting safe S7773 cases.
- **Attempt 2:** the scout picked a real issue and the Tirion fixer edited the file, but the demo
  had no `test` script, so the fixer exited as failed. Verdict: **needs you**. Fixed in the demo.
- **Attempt 3:** SonarScanner did not finish the baseline analysis, probably hitting the 10-minute
  limit on a machine short of memory. It added no log lines and wrote no report.

`runs/night-shift.log` is the unedited log. `runs/report.html` and `runs/evidence/` are from
attempt 2. The tests use labelled fixtures, not real SonarQube data.

## Run it

Needs Node 22.18+, git, and `tirion` on `PATH` and signed in.

```
npm install
copy .env.example .env   # then fill in the SonarQube values
npm start
```

`npm start` creates a small demo repository in `runs/demo-target`, analyses it, and runs the
pipeline on it. The result is `runs/report.html`. To start a new run, move `checkpoint.json`,
`demo-target` and `worktrees` out of `runs`.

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
