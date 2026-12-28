// tmux-agent-indicator extension for pi (https://github.com/earendil-works/pi).
// Install to ~/.pi/agent/extensions/ (copy or symlink). Needs pi 0.84.4+.
// Tracks session state and calls agent-state.sh to update tmux pane visuals.
import { existsSync, realpathSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";

type State = "running" | "needs-input" | "done" | "off";

export default function tmuxAgentIndicator(pi: ExtensionAPI) {
	// Without TMUX_PANE, agent-state.sh would have to guess the pane.
	if (!process.env.TMUX || !process.env.TMUX_PANE) return;

	// The checkout this file lives in (when symlinked from it), then the plugin
	// tmux loaded, then the TPM default.
	const scripts = [
		dirname(dirname(realpathSync(fileURLToPath(import.meta.url)))),
		process.env.TMUX_AGENT_INDICATOR_DIR,
		`${process.env.HOME}/.tmux/plugins/tmux-agent-indicator`,
	]
		.filter((dir): dir is string => Boolean(dir))
		.map((dir) => join(dir, "scripts", "agent-state.sh"));
	const script = scripts.find((s) => existsSync(s)) ?? scripts[scripts.length - 1];

	let last: State = "off";
	// Serialize calls without blocking pi's event dispatch.
	let queue: Promise<void> = Promise.resolve();

	// Returns the queue tail for session_shutdown to await. Other handlers must
	// NOT return it: pi awaits handler results, which would block event dispatch.
	const set = (state: State): Promise<void> => {
		if (state === last) return queue;
		last = state;
		queue = queue.then(async () => {
			try {
				// The timeout keeps a stuck tmux from blocking pi's exit.
				await pi.exec("bash", [script, "--agent", "pi", "--state", state], { timeout: 5000 });
			} catch {
				// Non-fatal: tmux may not be available.
			}
		});
		return queue;
	};

	let activity: State = "off"; // what pi is doing, open prompts aside
	let prompting = false;
	let closed = false;
	let settling: ReturnType<typeof setTimeout> | undefined;

	const show = () => {
		clearTimeout(settling);
		const state = prompting ? "needs-input" : activity;
		// pi may carry on right after it settles: /compact and quitting abort the
		// run first, and an extension can start the next one from agent_settled.
		if (state === "done") settling = setTimeout(() => set("done"), 200);
		else set(state);
	};

	const enter = (state: State) => {
		activity = state;
		prompting = false; // an overlay that stays open is not a question
		show();
	};

	// Only the interactive UI owns the pane. `pi -p`, `--mode json` and
	// `--mode rpc` (subagents, editors, other front ends) load this extension
	// too, maybe with the TMUX_PANE of a pane they were merely started from.
	const active = (ctx: ExtensionContext) => !closed && ctx.mode === "tui";

	pi.on("agent_start", (_event, ctx) => {
		if (active(ctx)) enter("running");
	});
	// Not agent_end: a retry, a compaction or a queued message can follow it.
	pi.on("agent_settled", (_event, ctx) => {
		if (active(ctx)) enter("done");
	});

	// Automatic compaction is part of a run, but can precede its agent_start.
	// /compact has no run, so its own end is the end.
	pi.on("session_before_compact", (_event, ctx) => {
		if (active(ctx)) enter("running");
	});
	const compacted = (event: { reason: string }, ctx: ExtensionContext) => {
		if (active(ctx) && event.reason === "manual" && activity === "running") enter("done");
	};
	pi.on("session_compact", compacted);
	pi.on("session_compact_failed", compacted);

	pi.on("ui_prompt_start", (event, ctx) => {
		// custom() is a question during a run. Outside one it is a screen the user
		// opened, or a loader.
		if (!active(ctx) || (event.kind === "custom" && activity !== "running")) return;
		prompting = true;
		if (last === "done") activity = "off"; // whoever answers has seen it
		show();
	});
	pi.on("ui_prompt_end", (_event, ctx) => {
		if (!active(ctx)) return;
		prompting = false;
		show();
	});

	// Awaited by pi, so "off" lands before the process exits. A prompt that
	// closes during the shutdown must not bring a state back.
	pi.on("session_shutdown", async () => {
		closed = true;
		clearTimeout(settling);
		await set("off");
	});
}
