/**
 * Plugin que o Orquestra instala no OpenCode quando o usuário ativa a integração.
 * Roda na interface do terminal, que recebe as variáveis `ORQUESTRA_*` do card. Fora do
 * Orquestra não faz nada. Traduz os eventos do OpenCode para o formato dos hooks.
 */

export const OPENCODE_PLUGIN_NAME = "orquestra-opencode";

const TUI = `import net from "node:net";
import { Plugin } from "@opencode/plugin/tui";

const { ORQUESTRA_SOCKET, ORQUESTRA_NODE_ID, ORQUESTRA_TOKEN } = process.env;

function send(event, onReply) {
	const socket = net.createConnection(ORQUESTRA_SOCKET);
	let buffer = "";
	socket.setEncoding("utf8");
	socket.on("connect", () => {
		socket.write(
			JSON.stringify({
				action: "hook",
				params: { agent: "opencode", event },
				callerNodeId: ORQUESTRA_NODE_ID,
				token: ORQUESTRA_TOKEN,
			}) + "\\n",
		);
	});
	socket.on("data", (chunk) => {
		buffer += chunk;
		if (!buffer.includes("\\n")) return;
		socket.end();
		try {
			onReply?.(JSON.parse(buffer.slice(0, buffer.indexOf("\\n"))).data?.output ?? null);
		} catch {}
	});
	socket.on("error", () => {});
}

export default Plugin.define({
	id: "orquestra.tui",
	setup(context) {
		if (!ORQUESTRA_SOCKET || !ORQUESTRA_NODE_ID) return;
		const { session } = context.data;
		const tools = new Map();
		let lastText = "";

		// O servidor é compartilhado: só interessa a conversa aberta neste terminal.
		const currentRoot = () => {
			const route = context.ui.router.current();
			return route.type === "session" ? (session.root(route.sessionID) ?? route.sessionID) : null;
		};

		return context.data.listen(({ details }) => {
			const data = details.data ?? {};
			const root = currentRoot();
			if (!root || !data.sessionID) return;
			if (data.sessionID !== root && session.root(data.sessionID) !== root) return;
			const main = data.sessionID === root;
			const notify = (name, extra) =>
				send({
					hook_event_name: name,
					session_id: root,
					cwd: details.location?.directory,
					...extra,
				});

			switch (details.type) {
				case "session.inbox.enqueued":
					if (main && data.item?.type === "user") {
						lastText = "";
						notify("UserPromptSubmit", { prompt: data.item.payload?.text ?? "" });
					}
					break;
				case "session.text.ended":
					if (main) lastText = data.text ?? "";
					break;
				case "session.tool.input.started":
					tools.set(data.id, { name: data.name, input: {} });
					break;
				case "session.tool.called":
					if (tools.has(data.id)) tools.get(data.id).input = data.input ?? {};
					break;
				case "session.tool.failed":
					tools.delete(data.id);
					break;
				case "session.tool.success": {
					const tool = tools.get(data.id);
					tools.delete(data.id);
					if (!tool) break;
					const { command, filePath, file_path, path, patchText } = tool.input;
					if (command) notify("PostToolUse", { tool_name: "Bash", tool_input: { command } });
					else if (patchText) {
						notify("PostToolUse", { tool_name: "apply_patch", tool_input: { command: patchText } });
					} else if (/edit|write|patch/.test(tool.name)) {
						const file = filePath ?? file_path ?? path;
						const { oldString, newString, content } = tool.input;
						notify("PostToolUse", {
							tool_name: "Edit",
							tool_input: {
								file_path: file,
								old_string: oldString?.slice(0, 20000),
								new_string: newString?.slice(0, 20000),
								content: content?.slice(0, 20000),
							},
						});
					}
					break;
				}
				case "permission.asked": {
					const shell = data.action === "shell" || data.action === "bash";
					send(
						{
							hook_event_name: "PermissionRequest",
							tool_name: shell ? "Bash" : data.action,
							tool_input: shell
								? { command: (data.resources ?? []).join("\\n") }
								: { ...(tools.get(data.source?.id)?.input ?? {}), resources: data.resources },
						},
						(output) => {
							const behavior = output?.hookSpecificOutput?.decision?.behavior;
							if (behavior !== "allow" && behavior !== "deny") return;
							context.client.permission
								.reply({
									sessionID: data.sessionID,
									requestID: data.id,
									decision: behavior === "allow" ? "once" : "reject",
								})
								.catch(() => {});
						},
					);
					break;
				}
				case "permission.replied":
				case "form.replied":
				case "form.cancelled":
					notify("PermissionResolved");
					break;
				case "form.created":
					notify("Notification");
					break;
				case "session.execution.succeeded":
					if (main) notify("Stop", { last_assistant_message: lastText });
					break;
				case "session.execution.failed":
					if (main) notify("StopFailure", { last_assistant_message: data.error?.message ?? "" });
					break;
				case "session.execution.interrupted":
					if (main) notify("Interrupt");
					break;
			}
		});
	},
});
`;

const SERVER = `import { Plugin } from "@opencode/plugin";

export default Plugin.define({ id: "orquestra.server", setup() {} });
`;

export const OPENCODE_PLUGIN_FILES: Record<string, string> = {
	"package.json": `${JSON.stringify(
		{
			name: OPENCODE_PLUGIN_NAME,
			version: "1.0.0",
			private: true,
			type: "module",
			exports: { ".": "./index.js", "./tui": "./tui.js" },
		},
		null,
		"\t",
	)}\n`,
	"index.js": SERVER,
	"tui.js": TUI,
};
