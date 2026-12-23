# Prove It

**A night-shift crew that has to prove every fix before you hear about it.**

Agents are quick to say "fixed". Prove It picks one low-risk SonarQube issue, has Tirion fix it, and
then checks the fix independently before calling it fixed. Built with Tirion,
[Omega](https://github.com/future-agi/omega) (`@future-agi/omega-core`) and SonarQube Cloud.

## Why it's worth leaving running

- **Catches cheating fixes.** A fix that deletes a test and hides the warning with `NOSONAR` is
  rejected, and the evidence is saved to a file.
- **Survives a pulled plug.** Killed during verification, it resumes from the last Omega checkpoint
  without repeating finished steps.
- **Keeps secrets away from the fixer.** Tirion never gets the SonarQube token.
- **Asks instead of guessing.** On real SonarQube Cloud, the scout picked a real issue and Tirion made
  the right one-line change. The crew couldn't prove the fix, so it reported "needs you".
- **Never pushes by itself.** Fixes stay on a local branch until a person decides.
- **Held to its own standard.** SonarQube found two issues in this code, and Tirion fixed both.

The cheating and crash results come from the automated tests, which use a stand-in fixer and labelled
fixtures. Git, Omega and the checks run for real.

## The crew

1. **Scout** picks one minor code smell from a short list of safe rules, outside test files.
2. **Fixer** is Tirion, launched through Omega's `SubagentSupervisor` in its own git worktree.
3. **Skeptic** looks for deleted or skipped tests, suppression comments and config changes, runs the
   tests on clean checkouts before and after, and scans the code again with SonarQube.
4. **Reporter** writes one page for the morning: needs you, rejected, fixed.

Omega saves a checkpoint after every step, and `runs/night-shift.log` gets a timestamped line for each
event.

## Run it

Needs Node 22.18+, git, and `tirion` on `PATH` and signed in.

```
npm install
copy .env.example .env   # then fill in the SonarQube values
npm start
```

This creates a small demo repository in `runs/demo-target`, analyses it and runs the crew on it. The
result is `runs/report.html`. To start a new run, move `checkpoint.json`, `demo-target` and `worktrees`
out of `runs`.

## Test

```
npm run typecheck
npm test
```

## Status

Early version, working on one issue per run in the demo repository. Real runs so far are short (the log
spans about 11 minutes, not 6 hours), and no fix has been verified on a real run yet. The unedited log
is in `runs/night-shift.log`.

Good to know: the tests run the fixed code on your machine without OS isolation. If the process is killed
while the fixer is working, that step starts again. On Windows, stop any leftover `tirion` process first.

## AI tools used

- Tirion, on Claude Sonnet: wrote the code and tests.
- The Claude app: planning, operating Tirion, this README and the demo video.
- Kokoro: the AI voice in the demo video.

## License

MIT
