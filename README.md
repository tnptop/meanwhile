# Meanwhile · พลาง

**Focus on one conversation. Come back to the rest without losing your place.**

You leave for a meeting with several AI agents working on different tasks. When you return, one needs a decision, a fix has passed verification, and you’ve lost your place in a design discussion. Which conversation do you open first?

Meanwhile is a personal workspace for answering that question across projects and coding tools.

**Status** — The command-line interface (CLI) can list, inspect, archive and restore local work. A fresh index starts empty. Session import and Bearings are planned.

[Explore the vision and design](docs/README.md)

## Run from a checkout

Use **Node.js 26.8.1 or later** and npm. The `.node-version` file pins the development version. Run these commands in the repository root.

```sh
npm ci
npm run build
node dist/cli.js --help
node dist/cli.js list
```

The first `list` creates `~/.meanwhile/index.sqlite`. Opening an M0 index upgrades it to schema version 2. The M0 executable cannot open the upgraded file. Set `MEANWHILE_HOME` to an absolute directory path to use a separate workspace. The CLI works offline after installation.

To try both command names in a temporary directory on macOS or Linux, run the following commands after building.

```sh
demo="$(mktemp -d)"
npm install --offline --install-links --prefix "$demo" --cache "$demo/cache" .
MEANWHILE_HOME="$demo/work" "$demo/node_modules/.bin/meanwhile"
MEANWHILE_HOME="$demo/work" "$demo/node_modules/.bin/plang" list
```

Both commands should show **No tracked work yet.** Run `npm run typecheck` and `npm test` to verify the build and test both installed commands in temporary workspaces.

## Try a populated index

**Use the synthetic example in the checkout.** The example creates its own temporary workspace and prints its path. The installed package excludes test data. Run the following commands in the repository root after building.

```sh
example="$(node test/example.mjs)"
MEANWHILE_HOME="$example" node dist/cli.js list
MEANWHILE_HOME="$example" node dist/cli.js show t1
MEANWHILE_HOME="$example" node dist/cli.js show c2
```

The example has two conversations under task `t1` and one unassigned conversation. Try `archive t1` with the same workspace. The unassigned conversation stays visible. Use `list --archived` to find the task and `restore t1` to bring it back. Archiving leaves all session links intact.

## Bearings · ตั้งหลัก

Ask *“What changed while I was away?”* The first feature, **Bearings**, will give you a read-only briefing. You can follow any item back to the conversation or evidence behind it.

> **One decision before 12:00**
>
> The team changed how we count repeat orders. The export still uses the old rule. You can request a corrected file until noon or hold delivery until 13:45.
>
> **Reporting team unblocked**
>
> The fix you merged passed verification. The reporting team can resume its work.
>
> **Where you left off**
>
> You were comparing two retry strategies. The open question was whether a retry could send the same notification twice.

You can ask why the export is affected, open the test result, or return to the exact exchange where you paused. If Meanwhile cannot verify whether a task is still running, the briefing should say so.

## Nomenclatures

| | English | Thai |
|---|---|---|
| Workspace | Meanwhile | พลาง · `plang` |
| First feature | Bearings | ตั้งหลัก · `tanglak` |

In the proposed command line, either workspace name pairs with either feature name. `meanwhile bearings` and `plang tanglak` would open the same briefing, regardless of your language settings.

## Design principles

- **Keep conversations separate.** A question about another project should leave your current discussion in place.
- **Preserve the trail.** Keep the original exchange available when an agent starts with fresh context.
- **Respect decisions.** An agent’s suggestion stays a suggestion until you accept it. Approval applies only to the work it covers.
- **Keep the workspace portable.** Changing a model, coding tool, or terminal should leave your work history intact.

## The first test

After two hours focused on one problem, can you tell what changed, what needs your judgment, and what can continue without you?

The goal is **30 seconds after the full briefing appears**, without reopening every conversation. We’ll measure preparation time separately.
