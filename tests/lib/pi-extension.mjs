// Feed lifecycle events to the pi extension, in the order pi emits them, and
// check which states it reports.
//
//   node pi-extension.mjs              run every case below against a stub pi
//   node pi-extension.mjs <event>...   send events, really calling agent-state.sh
//
// `event:x` sets the event's `kind` or `reason` to x. `pause` waits until a
// settled run counts as done. PI_EXTENSION overrides the file under test.
import { execFile } from "node:child_process";

const { default: extension } = await import(
    process.env.PI_EXTENSION ?? "../../plugins/pi-tmux-agent-indicator.ts"
);

async function run(events, { mode = "tui", env = {}, exec = async () => {} } = {}) {
    const handlers = {};
    const states = [];
    let stale = false;
    const ctx = {
        // Like pi, whose contexts throw once their session is gone.
        get mode() {
            if (stale) throw new Error("stale ctx");
            return mode;
        },
    };

    const saved = { ...process.env };
    Object.assign(process.env, env);
    for (const key of Object.keys(env)) {
        if (env[key] === undefined) delete process.env[key];
    }
    extension({
        on: (name, handler) => {
            handlers[name] = handler;
        },
        exec: (command, args) => {
            states.push(args.at(-1));
            return exec(command, args);
        },
    });
    process.env = saved;

    for (const event of events.split(" ")) {
        const [name, detail] = event.split(":");
        if (name === "pause") {
            await new Promise((resolve) => setTimeout(resolve, 300));
            continue;
        }
        await handlers[name]?.({ type: name, kind: detail, reason: detail }, ctx);
        if (name === "session_shutdown") stale = true;
    }
    return states.join(" ");
}

if (process.argv.length > 2) {
    const exec = (command, args) => new Promise((resolve) => execFile(command, args, resolve));
    await run([...process.argv.slice(2), "pause"].join(" "), { exec });
    process.exit(0);
}

const everything =
    "agent_start ui_prompt_start:select ui_prompt_end:select agent_end agent_settled pause " +
    "session_before_compact:manual session_compact:manual pause session_shutdown";

const cases = [
    ["a run", "agent_start agent_end agent_settled pause", "running done"],
    ["a retry", "agent_start agent_end pause agent_start agent_end agent_settled pause", "running done"],
    [
        "compaction at the end of a run",
        "agent_start agent_end session_before_compact:threshold session_compact:threshold pause agent_settled pause",
        "running done",
    ],
    [
        "compaction before a run starts",
        "session_before_compact:threshold session_compact:threshold pause agent_start agent_end agent_settled pause",
        "running done",
    ],
    ["/compact", "session_before_compact:manual pause session_compact:manual pause", "running done"],
    ["a cancelled /compact", "session_before_compact:manual session_compact_failed:manual pause", "running done"],
    ["/compact with nothing to compact", "session_compact_failed:manual pause", ""],
    [
        "/compact during a run, which it aborts first",
        "agent_start agent_end agent_settled session_before_compact:manual pause session_compact:manual pause",
        "running done",
    ],
    [
        "an extension that continues once the run settled",
        "agent_start agent_end agent_settled agent_start agent_end agent_settled pause",
        "running done",
    ],
    [
        "a question during a run",
        "agent_start ui_prompt_start:custom ui_prompt_end:custom agent_end agent_settled pause",
        "running needs-input running done",
    ],
    ["a dialog outside a run", "ui_prompt_start:confirm ui_prompt_end:confirm pause", "needs-input off"],
    [
        "a dialog after a finished run",
        "agent_start agent_settled pause ui_prompt_start:select ui_prompt_end:select pause",
        "running done needs-input off",
    ],
    [
        "a dialog opened as the run settles",
        "agent_start agent_settled ui_prompt_start:select pause ui_prompt_end:select pause",
        "running needs-input done",
    ],
    ["a screen the user opened outside a run", "ui_prompt_start:custom pause ui_prompt_end:custom pause", ""],
    [
        "an overlay that stays open",
        "agent_start ui_prompt_start:custom agent_end agent_settled pause",
        "running needs-input done",
    ],
    ["quitting", "agent_start agent_settled pause session_shutdown", "running done off"],
    ["quitting during a run", "agent_start agent_end agent_settled session_shutdown pause", "running off"],
    [
        "a dialog that closes after the shutdown",
        "agent_start ui_prompt_start:select session_shutdown ui_prompt_end:select pause",
        "running needs-input off",
    ],
    ["pi --mode rpc", everything, "", { mode: "rpc" }],
    ["pi --mode json", everything, "", { mode: "json" }],
    ["pi -p", everything, "", { mode: "print" }],
    ["interactive pi", everything, "running needs-input running done running done off"],
    ["TMUX unset", everything, "", { env: { TMUX: undefined } }],
    ["TMUX_PANE unset", everything, "", { env: { TMUX_PANE: undefined } }],
];

const results = await Promise.all(
    cases.map(async ([name, events, expected, options]) => {
        const env = { TMUX: "/tmp/stub,1,0", TMUX_PANE: "%0", ...options?.env };
        const states = await run(events, { ...options, env });
        return states === expected ? undefined : `${name}: expected '${expected}', got '${states}'`;
    }),
);
const failures = results.filter(Boolean);
for (const failure of failures) console.log(failure);
process.exit(failures.length > 0 ? 1 : 0);
