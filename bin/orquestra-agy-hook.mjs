/** Traduz os hooks do Antigravity para o formato que o Orquestra usa com os demais agentes. */

import fs from "node:fs";

const TRANSCRIPT_TAIL = 1024 * 1024;

/** Devolve `null` quando o aviso não interessa. */
export function fromAntigravity(event) {
	const child = Boolean(event.rootConversationId) && event.conversationId !== event.rootConversationId;
	const base = {
		session_id: event.conversationId,
		cwd: event.cwd,
		...(child ? { agent_id: event.conversationId } : {}),
	};
	switch (event.hookEventName) {
		case "SessionStart":
			return child ? null : { ...base, hook_event_name: "SessionStart", source: "startup" };
		case "PreInvocation":
			// Dispara a cada chamada ao modelo; só a primeira (0, que pode vir omitido) abre o turno.
			if (child || event.invocationNum) return null;
			return { ...base, hook_event_name: "UserPromptSubmit", prompt: event.lastUserInput ?? "" };
		case "PreToolUse":
		case "PostToolUse": {
			const tool = toTool(event.toolCall);
			if (!tool) return null;
			const failed = event.hookEventName === "PostToolUse" && event.error;
			return { ...base, hook_event_name: failed ? "PostToolUseFailure" : event.hookEventName, ...tool };
		}
		case "Stop": {
			if (child) return null;
			const reason = event.terminationReason ?? "";
			const name = reason === "USER_CANCELED" ? "Interrupt" : event.error || /ERROR|^MAX_/.test(reason) ? "StopFailure" : "Stop";
			return {
				...base,
				hook_event_name: name,
				last_assistant_message: event.error || lastMessage(event.transcriptPath),
				...(event.fullyIdle === false ? { background_tasks: [{}] } : {}),
			};
		}
		default:
			return null;
	}
}

function toTool(call) {
	const args = call?.args ?? {};
	if (args.CommandLine) return { tool_name: "Bash", tool_input: { command: args.CommandLine } };
	const file = args.Path ?? args.TargetFile ?? args.FilePath ?? args.AbsolutePath ?? args.NotebookPath;
	if (typeof file !== "string") return null;
	return {
		tool_name: "Edit",
		tool_input: {
			file_path: file,
			old_string: args.Target ?? args.TargetContent,
			new_string: args.Replacement ?? args.ReplacementContent,
			content: args.Content ?? args.CodeContent,
		},
	};
}

/** O aviso de fim não traz a resposta: ela é a última mensagem do modelo na transcrição. */
function lastMessage(file) {
	let fd;
	try {
		fd = fs.openSync(file, "r");
		const { size } = fs.fstatSync(fd);
		const buffer = Buffer.alloc(Math.min(size, TRANSCRIPT_TAIL));
		fs.readSync(fd, buffer, 0, buffer.length, size - buffer.length);
		for (const line of buffer.toString("utf8").split("\n").reverse()) {
			if (!line.includes('"PLANNER_RESPONSE"')) continue;
			try {
				const { type, content } = JSON.parse(line);
				if (type === "PLANNER_RESPONSE" && content) return content;
			} catch {
				// Linha cortada no começo do trecho lido.
			}
		}
	} catch {
		// Sem transcrição, o pedido termina sem mensagem.
	} finally {
		if (fd !== undefined) fs.closeSync(fd);
	}
	return "";
}

/** O Antigravity exige um JSON na saída; vazio mantém as permissões normais dele. */
export function toAntigravity(output) {
	const decision = output?.hookSpecificOutput;
	return decision?.permissionDecision === "deny"
		? { decision: "deny", reason: decision.permissionDecisionReason }
		: {};
}
