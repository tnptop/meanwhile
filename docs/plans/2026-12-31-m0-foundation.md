# M0 · Launch an empty workspace

**Proposal** · 2026-12-31 · [Design index](../README.md)

**Deliver one executable path from the terminal to an empty local work index.** An engineer should be able to install the project from a clean checkout, run either command name and inspect the same workspace from another directory.

## First experience

Both `meanwhile` and `plang` should show the same empty workspace on first use.

```text
Meanwhile · พลาง

Work index
No tracked work yet.

Use --help to see available commands.
```

The first command is `list`. Invoking either name without arguments runs it. Reserve the conversational prompt and the `bearings` and `tanglak` aliases for later milestones. Do not advertise commands that cannot run yet.

## Build in order

1. **Package the command-line interface (CLI).** Use TypeScript, Node.js and npm. Pin a supported Node.js version for development, include the dependency lockfile and document the minimum supported version. Point both executable names at one entry point.
2. **Separate display from data.** Parse arguments in the terminal layer. Ask the application core for the work index. Render its result as text. Keep terminal formatting and exit codes outside the core.
3. **Open the local store.** Use one SQLite file per local workspace. Resolve the default under the user's home directory, independent of the current project. Accept an explicit `MEANWHILE_HOME` directory for isolated use and tests. Record a schema version. Leave task and session tables to M1.
4. **Handle errors.** Show help without opening storage. Reject unknown commands with usage guidance and a nonzero exit code. If the store is unreadable or newer than supported, report the problem without replacing it or presenting an empty index.
5. **Prove the package works.** Add build, type check and test commands. Document how to run the built CLI from a fresh checkout. Exercise the installed executable names in an isolated directory.

## Acceptance checks

| Check | Expected result |
|---|---|
| Clean checkout | The documented install, build, type check and test steps pass. Both executable names resolve. |
| Empty start | With a fresh temporary home, the default command and `list` show the same empty state and exit successfully. |
| Return from another directory | Both names reopen the same file. The schema version and existing data survive. A second temporary home remains independent. |
| Invalid input or store | Help creates no database. Invalid input fails clearly. A deliberately invalid or newer file remains byte-for-byte unchanged. |
| No supporting services | After installation, run without a network, model credentials, source data or running agents. The CLI still works. |

Use temporary homes for every test. Keep the user's actual home and harness records out of the test suite.

## Handoff

**Stop with the empty index.** Include the two launch commands, observed output and test results in the pull request. The next deliverable is [selecting real work in M1](2026-12-31-m1-work-index.md).
