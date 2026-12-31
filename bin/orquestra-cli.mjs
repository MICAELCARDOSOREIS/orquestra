#!/usr/bin/env node
/**
 * CLI oficial do Orquestra (Node 24, zero dependências externas).
 * Comunica-se com o processo principal via Unix Domain Socket (NDJSON)
 * usando ORQUESTRA_SOCKET, ORQUESTRA_NODE_ID e ORQUESTRA_TOKEN.
 */

import fs from "node:fs";
import net from "node:net";
import { fromAntigravity, toAntigravity } from "./orquestra-agy-hook.mjs";
import path from "node:path";
import process from "node:process";
import { COMMAND_HELP, HELP_TEXT, parseArgv } from "./orquestra-cli-help.mjs";

const THREAD_NAMES = new Set(["blue", "purple", "pink", "red", "orange", "yellow", "green"]);

function toNum(val) {
	if (val === undefined || val === true) return undefined;
	const n = Number(val);
	return Number.isFinite(n) ? n : undefined;
}

function buildSchedule(flags) {
	if (flags.every !== undefined) {
		const num = toNum(flags.every);
		return { kind: "every", ...(num !== undefined ? { intervalSeconds: num } : { every: String(flags.every) }) };
	}
	if (typeof flags.daily === "string") {
		return { kind: "daily", time: flags.daily };
	}
	if (typeof flags.weeklyDays === "string" && typeof flags.weeklyTime === "string") {
		return {
			kind: "weekly",
			days: flags.weeklyDays.split(",").map((d) => d.trim()).filter(Boolean),
			time: flags.weeklyTime,
		};
	}
	if (typeof flags.once === "string") {
		return { kind: "once", at: flags.once };
	}
	return undefined;
}

function buildRequest(positionals, flags) {
	const [action, sub, ...rest] = positionals;
	const baseParams = {};
	if (typeof flags.workspace === "string") baseParams.workspaceId = flags.workspace;

	switch (action) {
		case "debug":
			return { action: "debug", params: baseParams };

		case "list":
			return {
				action: "list",
				params: {
					...baseParams,
					...(typeof flags.floor === "string" ? { floorId: flags.floor } : {}),
				},
			};

		case "ask": {
			if (typeof flags.batch === "string") {
				const parsedBatch = JSON.parse(flags.batch);
				return {
					action: "ask",
					params: {
						...baseParams,
						batch: parsedBatch,
						raw: Boolean(flags.raw),
						noWait: Boolean(flags["no-wait"]),
						silent: Boolean(flags.silent),
						...(toNum(flags.timeout) !== undefined ? { timeoutMs: toNum(flags.timeout) } : {}),
					},
				};
			}
			const target = sub;
			const prompt = rest.join(" ");
			return {
				action: "ask",
				params: {
					...baseParams,
					target,
					prompt,
					raw: Boolean(flags.raw),
					noWait: Boolean(flags["no-wait"]),
					silent: Boolean(flags.silent),
					...(toNum(flags.timeout) !== undefined ? { timeoutMs: toNum(flags.timeout) } : {}),
				},
			};
		}

		case "delegate":
			return {
				action: "delegate",
				params: {
					name: sub,
					prompt: rest.join(" "),
					...(typeof flags.as === "string" ? { responsibility: flags.as } : {}),
					...(typeof flags.files === "string"
						? { files: flags.files.split(",").map((f) => f.trim()).filter(Boolean) }
						: {}),
					...(typeof flags.preset === "string" ? { preset: flags.preset } : {}),
				},
			};

		case "task":
			return {
				action: "task",
				subaction: sub ?? "list",
				params: {
					...(rest[0] ? { taskId: rest[0] } : {}),
					...(flags.all ? { all: true } : {}),
					...(toNum(flags.timeout) !== undefined ? { timeoutMs: toNum(flags.timeout) } : {}),
				},
			};

		case "files":
			return {
				action: "files",
				subaction: sub ?? "list",
				params: {
					...(rest[0] ? { path: path.resolve(rest.join(" ")) } : {}),
					timeoutMs: toNum(flags.timeout) ?? 90_000,
				},
			};

		case "board":
			return {
				action: "board",
				subaction: sub ?? "show",
				params: rest.length ? { content: rest.join(" ") } : {},
			};

		case "restore":
			return { action: "restore", subaction: sub ?? "list", params: rest[0] ? { point: rest[0] } : {} };

		case "reply":
			return { action: "reply", params: { taskId: sub, message: rest.join(" ") } };

		case "check":
			return {
				action: "check",
				params: {
					...baseParams,
					target: sub,
					...(toNum(flags.lines) !== undefined ? { lines: toNum(flags.lines) } : {}),
				},
			};

		case "say": {
			const message = [sub, ...rest].filter(Boolean).join(" ");
			return {
				action: "say",
				params: {
					...baseParams,
					message,
					...(typeof flags.target === "string" ? { target: flags.target } : {}),
					...(typeof flags.thread === "string" ? { thread: flags.thread } : {}),
					...(flags.progress ? { progress: true } : {}),
					...(typeof flags.file === "string" ? { file: flags.file } : {}),
					...(typeof flags.question === "string" ? { question: flags.question } : {}),
					...(Array.isArray(flags._options) ? { options: flags._options } : {}),
					...(Array.isArray(flags._attachments) ? { attachments: flags._attachments } : {}),
				},
			};
		}

		case "recall": {
			const recallSub = sub === "list" || sub === "attachment" ? sub : undefined;
			const positionalThread =
				!recallSub && typeof sub === "string" && THREAD_NAMES.has(sub.toLowerCase())
					? sub.toLowerCase()
					: undefined;
			const thread = typeof flags.thread === "string" ? flags.thread : positionalThread;
			const lastVal =
				typeof flags.last === "string"
					? ["day", "week", "month"].includes(flags.last.toLowerCase())
						? flags.last.toLowerCase()
						: toNum(flags.last)
					: undefined;
			return {
				action: "recall",
				subaction: recallSub,
				params: {
					...baseParams,
					...(recallSub === "attachment" && rest[0] ? { attachment: rest[0] } : {}),
					...(typeof flags.target === "string" ? { target: flags.target } : {}),
					...(thread ? { thread } : {}),
					...(toNum(flags.turns) !== undefined ? { turns: toNum(flags.turns) } : {}),
					...(lastVal !== undefined ? { last: lastVal } : {}),
					...(typeof flags.from === "string" ? { from: flags.from } : {}),
					...(typeof flags.to === "string" ? { to: flags.to } : {}),
					...(flags.all ? { all: true } : {}),
				},
			};
		}

		case "status":
			return { action: "status", params: { state: sub } };

		case "notify": {
			const message = [sub, ...rest].filter(Boolean).join(" ");
			return {
				action: "notify",
				params: {
					message,
					...(typeof flags.title === "string" ? { title: flags.title } : {}),
				},
			};
		}

		case "recruit":
			return {
				action: "recruit",
				params: {
					...baseParams,
					...(sub ? { name: sub } : {}),
					...(typeof flags.preset === "string" ? { preset: flags.preset } : {}),
					...(typeof flags.command === "string" ? { command: flags.command } : {}),
					...(typeof flags.role === "string" ? { roleId: flags.role } : {}),
					...(typeof flags.account === "string" ? { account: flags.account } : {}),
					...(typeof flags.dir === "string" ? { dir: flags.dir } : {}),
					...(typeof flags.band === "string" ? { band: flags.band } : {}),
					...(typeof flags.space === "string" ? { space: flags.space } : {}),
					...(typeof flags.floor === "string" ? { floorId: flags.floor } : {}),
					...(typeof flags.replace === "string" ? { replace: flags.replace } : {}),
					...(typeof flags.icon === "string" ? { icon: flags.icon } : {}),
					...(typeof flags.color === "string" ? { color: flags.color } : {}),
					...(typeof flags.accent === "string" ? { accent: flags.accent } : {}),
					...(flags.maestro !== undefined ? { maestro: flags.maestro } : {}),
					...(flags["no-connect"] ? { connectToCaller: false } : {}),
				},
			};

		case "dismiss":
			return { action: "dismiss", params: { ...baseParams, target: sub } };

		case "connect": {
			const hasTwo = rest.length >= 1;
			return {
				action: "connect",
				params: {
					...baseParams,
					...(hasTwo ? { from: sub, to: rest[0] } : { to: sub }),
					...(typeof flags.band === "string" ? { bandName: flags.band } : {}),
					...(flags.disconnect ? { disconnect: true } : {}),
				},
			};
		}

		case "band": {
			if (sub === "create") {
				return {
					action: "band",
					subaction: "create",
					params: {
						...baseParams,
						name: rest[0],
						members: rest.slice(1),
						withoutMe: Boolean(flags["without-me"]),
						...(typeof flags.floor === "string" ? { floorId: flags.floor } : {}),
						...(typeof flags.icon === "string" ? { icon: flags.icon } : {}),
						...(typeof flags.color === "string" ? { color: flags.color } : {}),
					},
				};
			}
			if (sub === "add" || sub === "remove") {
				return {
					action: "band",
					subaction: sub,
					params: { ...baseParams, target: rest[0], member: rest[1] },
				};
			}
			return {
				action: "band",
				subaction: sub,
				params: { ...baseParams, ...(rest[0] ? { target: rest[0] } : {}) },
			};
		}

		case "arrange": {
			const kindFlag = flags.agent
				? "terminal"
				: flags.note
					? "note"
					: flags.portal
						? "portal"
						: flags.files
							? "files"
							: flags.text
								? "text"
								: undefined;
			return {
				action: "arrange",
				params: {
					...baseParams,
					...(sub ? { target: sub } : {}),
					...(flags.map ? { map: true } : {}),
					...(flags.connector ? { connector: true } : {}),
					...(kindFlag ? { kind: kindFlag } : {}),
					...(typeof flags.name === "string" ? { name: flags.name } : {}),
					...(toNum(flags.x) !== undefined ? { x: toNum(flags.x) } : {}),
					...(toNum(flags.y) !== undefined ? { y: toNum(flags.y) } : {}),
					...(typeof flags.at === "string" ? { at: flags.at } : {}),
					...(toNum(flags.width) !== undefined ? { width: toNum(flags.width) } : {}),
					...(toNum(flags.height) !== undefined ? { height: toNum(flags.height) } : {}),
					...(typeof flags.size === "string" ? { size: flags.size } : {}),
					...(typeof flags["right-of"] === "string" ? { rightOf: flags["right-of"] } : {}),
					...(typeof flags["left-of"] === "string" ? { leftOf: flags["left-of"] } : {}),
					...(typeof flags.above === "string" ? { above: flags.above } : {}),
					...(typeof flags.below === "string" ? { below: flags.below } : {}),
					...(typeof flags.icon === "string" ? { icon: flags.icon } : {}),
					...(typeof flags.color === "string" ? { color: flags.color } : {}),
					...(typeof flags.accent === "string" ? { accent: flags.accent } : {}),
					...(typeof flags.stack === "string" ? { stackName: flags.stack } : {}),
					...(typeof flags.floor === "string" ? { floorId: flags.floor } : {}),
				},
			};
		}

		case "note": {
			if (sub === "create") {
				// Padrão Maestri: `note create [content] [--name "Name"] [--stack [Fichário]] [--color C]`
				const content = rest.join(" ");
				return {
					action: "note",
					subaction: "create",
					params: {
						...baseParams,
						...(typeof flags.name === "string" ? { name: flags.name } : {}),
						content,
						locked: Boolean(flags.locked),
						...(typeof flags.stack === "string"
							? { stackName: flags.stack }
							: flags.stack === true
								? { stack: true }
								: {}),
						...(typeof flags.color === "string" ? { color: flags.color } : {}),
						...(typeof flags.accent === "string" ? { accent: flags.accent } : {}),
						...(flags["no-connect"] ? { connectToCaller: false } : {}),
					},
				};
			}
			if (sub === "import") {
				return {
					action: "note",
					subaction: "import",
					params: {
						...baseParams,
						file: rest[0],
						copy: Boolean(flags.copy),
						...(typeof flags.name === "string" ? { name: flags.name } : {}),
						...(flags["no-connect"] ? { connectToCaller: false } : {}),
					},
				};
			}
			if (sub === "stack") {
				return {
					action: "note",
					subaction: "stack",
					params: { ...baseParams, target: rest[0], stackName: rest[1] },
				};
			}
			if (sub === "read") {
				return {
					action: "note",
					subaction: "read",
					params: {
						...baseParams,
						target: rest[0],
						...(toNum(rest[1]) !== undefined ? { startLine: toNum(rest[1]) } : {}),
						...(toNum(rest[2]) !== undefined ? { lineCount: toNum(rest[2]) } : {}),
					},
				};
			}
			if (sub === "write") {
				return {
					action: "note",
					subaction: "write",
					params: { ...baseParams, target: rest[0], content: rest.slice(1).join(" ") },
				};
			}
			if (sub === "edit") {
				return {
					action: "note",
					subaction: "edit",
					params: {
						...baseParams,
						target: rest[0],
						oldText: rest[1],
						newText: rest[2],
						replaceAll: Boolean(flags.all),
					},
				};
			}
			return {
				action: "note",
				subaction: sub,
				params: {
					...baseParams,
					target: rest[0],
					...(flags.stack
						? {
								stack: true,
								...(typeof flags.stack === "string" ? { stackName: flags.stack } : {}),
							}
						: {}),
				},
			};
		}

		case "app": {
			if (sub === "check" || sub === "list") {
				return { action: "app", subaction: sub, params: baseParams };
			}
			if (sub === "start") {
				const command = rest.join(" ").trim();
				return {
					action: "app",
					subaction: "start",
					params: {
						...baseParams,
						...(command ? { command } : {}),
						...(typeof flags.name === "string" ? { name: flags.name } : {}),
						...(typeof flags.target === "string" ? { target: flags.target } : {}),
						...(toNum(flags.width) !== undefined ? { width: toNum(flags.width) } : {}),
						...(toNum(flags.height) !== undefined ? { height: toNum(flags.height) } : {}),
						...(flags.isolated ? { isolatedProfile: true } : {}),
					},
				};
			}
			if (sub === "screenshot") {
				return {
					action: "app",
					subaction: "screenshot",
					params: {
						...baseParams,
						target: rest[0],
						...(typeof flags.out === "string" ? { out: flags.out } : {}),
					},
				};
			}
			if (sub === "type") {
				return {
					action: "app",
					subaction: "type",
					params: {
						...baseParams,
						target: rest[0],
						text: rest.slice(1).join(" "),
					},
				};
			}
			if (sub === "key") {
				return {
					action: "app",
					subaction: "key",
					params: {
						...baseParams,
						target: rest[0],
						key: rest[1],
					},
				};
			}
			if (sub === "click") {
				const button = flags.right ? "right" : flags.middle ? "middle" : "left";
				return {
					action: "app",
					subaction: "click",
					params: {
						...baseParams,
						target: rest[0],
						x: toNum(rest[1]),
						y: toNum(rest[2]),
						button,
						...(flags.double ? { double: true } : {}),
					},
				};
			}
			if (sub === "move") {
				return {
					action: "app",
					subaction: "move",
					params: {
						...baseParams,
						target: rest[0],
						x: toNum(rest[1]),
						y: toNum(rest[2]),
					},
				};
			}
			if (sub === "drag") {
				const button = flags.right ? "right" : flags.middle ? "middle" : "left";
				return {
					action: "app",
					subaction: "drag",
					params: {
						...baseParams,
						target: rest[0],
						x1: toNum(rest[1]),
						y1: toNum(rest[2]),
						x2: toNum(rest[3]),
						y2: toNum(rest[4]),
						button,
						...(toNum(flags.steps) !== undefined ? { steps: toNum(flags.steps) } : {}),
					},
				};
			}
			if (sub === "resize") {
				return {
					action: "app",
					subaction: "resize",
					params: {
						...baseParams,
						target: rest[0],
						width: toNum(rest[1]),
						height: toNum(rest[2]),
					},
				};
			}
			if (sub === "scroll") {
				return {
					action: "app",
					subaction: "scroll",
					params: {
						...baseParams,
						target: rest[0],
						dy: toNum(rest[1]),
						...(toNum(flags.x) !== undefined ? { x: toNum(flags.x) } : {}),
						...(toNum(flags.y) !== undefined ? { y: toNum(flags.y) } : {}),
					},
				};
			}
			if (sub === "wait") {
				return {
					action: "app",
					subaction: "wait",
					params: {
						...baseParams,
						target: rest[0],
						...(typeof flags.state === "string" ? { state: flags.state } : {}),
						...(toNum(flags.timeout) !== undefined ? { timeoutMs: toNum(flags.timeout) } : {}),
					},
				};
			}
			return {
				action: "app",
				subaction: sub ?? "list",
				params: { ...baseParams, ...(rest[0] ? { target: rest[0] } : {}) },
			};
		}

		case "niri": {
			return {
				action: "niri",
				subaction: sub ?? "windows",
				params: {
					...baseParams,
					...(rest.length > 0 ? { target: rest.join(" ") } : {}),
				},
			};
		}

		case "portal": {
			if (sub === "devices") {
				return { action: "portal", subaction: "devices", params: {} };
			}
			if (sub === "create") {
				const isSimulator = typeof flags.simulator === "string";
				const url = isSimulator
					? (typeof flags.url === "string" ? flags.url : undefined)
					: rest[0];
				const positionalName = isSimulator ? rest[0] : rest[1];
				const resolvedName = typeof flags.name === "string" ? flags.name : positionalName;
				return {
					action: "portal",
					subaction: "create",
					params: {
						...baseParams,
						...(url ? { url } : {}),
						...(isSimulator ? { simulator: flags.simulator } : {}),
						...(resolvedName ? { name: resolvedName } : {}),
						...(typeof flags.size === "string" ? { size: flags.size } : {}),
						...(typeof flags.stack === "string"
							? { stackName: flags.stack }
							: flags.stack === true
								? { stack: true }
								: {}),
						...(typeof flags.color === "string" ? { color: flags.color } : {}),
						...(typeof flags.accent === "string" ? { accent: flags.accent } : {}),
						...(typeof flags.partition === "string" ? { partition: flags.partition } : {}),
						...(typeof flags.proxy === "string" ? { proxy: flags.proxy } : {}),
						...(typeof flags["proxy-bypass"] === "string" ? { proxyBypass: flags["proxy-bypass"] } : {}),
						...(typeof flags["proxy-only"] === "string" ? { proxyOnly: flags["proxy-only"] } : {}),
						...(flags["proxy-allow-direct"] ? { proxyAllowDirect: true } : {}),
						...(typeof flags["proxy-user"] === "string"
							? { proxyUser: flags["proxy-user"] }
							: typeof flags["proxy-username"] === "string"
								? { proxyUser: flags["proxy-username"] }
								: {}),
						...(typeof flags["proxy-password-env"] === "string"
							? { proxyPasswordEnv: flags["proxy-password-env"] }
							: {}),
						...(flags["proxy-password-stdin"] ? { proxyPasswordStdin: true } : {}),
						...(typeof flags.ua === "string" ? { userAgent: flags.ua } : {}),
						...(flags["no-connect"] ? { connectToCaller: false } : {}),
					},
				};
			}
			if (sub === "navigate") {
				return {
					action: "portal",
					subaction: "navigate",
					params: { ...baseParams, target: rest[0], url: rest[1] },
				};
			}
			if (sub === "duplicate") {
				const resolvedName = typeof flags.name === "string" ? flags.name : rest[1];
				return {
					action: "portal",
					subaction: "duplicate",
					params: {
						...baseParams,
						target: rest[0],
						...(resolvedName ? { name: resolvedName } : {}),
						...(typeof flags.stack === "string"
							? { stackName: flags.stack }
							: flags.stack === true
								? { stack: true }
								: {}),
					},
				};
			}
			if (sub === "stack") {
				return {
					action: "portal",
					subaction: "stack",
					params: { ...baseParams, target: rest[0], stackName: rest[1] },
				};
			}
			if (sub === "edit") {
				return {
					action: "portal",
					subaction: "edit",
					params: {
						...baseParams,
						target: rest[0],
						...(typeof flags.url === "string" ? { url: flags.url } : {}),
						...(flags["no-proxy"] ? { noProxy: true } : {}),
						...(typeof flags.proxy === "string" ? { proxy: flags.proxy } : {}),
						...(typeof flags["proxy-bypass"] === "string" ? { proxyBypass: flags["proxy-bypass"] } : {}),
						...(typeof flags["proxy-only"] === "string" ? { proxyOnly: flags["proxy-only"] } : {}),
						...(flags["no-proxy-allow-direct"]
							? { noProxyAllowDirect: true }
							: flags["proxy-allow-direct"]
								? { proxyAllowDirect: true }
								: {}),
						...(typeof flags["proxy-user"] === "string"
							? { proxyUser: flags["proxy-user"] }
							: typeof flags["proxy-username"] === "string"
								? { proxyUser: flags["proxy-username"] }
								: {}),
						...(flags["no-proxy-password"] ? { noProxyPassword: true } : {}),
						...(typeof flags["proxy-password-env"] === "string"
							? { proxyPasswordEnv: flags["proxy-password-env"] }
							: {}),
						...(flags["proxy-password-stdin"] ? { proxyPasswordStdin: true } : {}),
						...(typeof flags.simulator === "string" ? { simulator: flags.simulator } : {}),
						...(typeof flags.ua === "string" ? { userAgent: flags.ua } : {}),
						...(typeof flags.name === "string" ? { name: flags.name } : {}),
					},
				};
			}
			if (sub === "check" && rest.length <= 1 && typeof flags.selector !== "string") {
				return {
					action: "portal",
					subaction: "screenshot",
					params: {
						...baseParams,
						target: rest[0],
						saveCapture: true,
					},
				};
			}
			return {
				action: "portal",
				subaction: sub,
				params: {
					...baseParams,
					...(rest[0] ? { target: rest[0] } : {}),
					...(rest.length > 1 ? { args: rest.slice(1) } : {}),
					...(flags.stack
						? {
								stack: true,
								...(typeof flags.stack === "string" ? { stackName: flags.stack } : {}),
							}
						: {}),
					...(typeof flags.selector === "string" ? { selector: flags.selector } : {}),
					...(typeof flags.value === "string" ? { value: flags.value } : {}),
					...(typeof flags.script === "string" ? { script: flags.script } : {}),
					...(typeof flags.ms === "string" ? { ms: toNum(flags.ms) } : {}),
					...(typeof flags.ua === "string" ? { userAgent: flags.ua } : {}),
				},
			};
		}

		case "space": {
			const buildRemote = () => {
				if (typeof flags.ssh === "string") {
					return {
						kind: "ssh",
						host: flags.ssh,
						...(toNum(flags.port) !== undefined ? { port: toNum(flags.port) } : {}),
						...(typeof flags.dir === "string" ? { remoteDir: flags.dir } : {}),
						...(typeof flags.key === "string" ? { identityFile: flags.key } : {}),
					};
				}
				if (typeof flags.docker === "string") {
					return {
						kind: "docker",
						host: flags.docker,
						...(typeof flags.dir === "string" ? { remoteDir: flags.dir } : {}),
					};
				}
				if (typeof flags.podman === "string") {
					return {
						kind: "podman",
						host: flags.podman,
						...(typeof flags.dir === "string" ? { remoteDir: flags.dir } : {}),
					};
				}
				if (typeof flags.tmux === "string") {
					return {
						kind: "tmux",
						host: flags.tmux,
						...(typeof flags.dir === "string" ? { remoteDir: flags.dir } : {}),
					};
				}
				if (typeof flags.sandbox === "string") {
					return {
						kind: "sandbox",
						host: flags.sandbox,
						...(typeof flags.dir === "string" ? { remoteDir: flags.dir } : {}),
					};
				}
				if (flags.local) return null;
				return undefined;
			};

			if (sub === "create") {
				const remote = buildRemote();
				return {
					action: "space",
					subaction: "create",
					params: {
						name: rest[0],
						...(typeof flags.color === "string" ? { color: flags.color } : {}),
						...(typeof flags.icon === "string" ? { icon: flags.icon } : {}),
						...(remote !== undefined && remote !== null ? { remote } : {}),
					},
				};
			}
			if (sub === "edit") {
				const remote = buildRemote();
				return {
					action: "space",
					subaction: "edit",
					params: {
						target: rest[0],
						...(typeof flags.name === "string" ? { name: flags.name } : {}),
						...(typeof flags.color === "string" ? { color: flags.color } : {}),
						...(typeof flags.icon === "string" ? { icon: flags.icon } : {}),
						...(remote !== undefined ? { remote } : {}),
					},
				};
			}
			if (sub === "move") {
				const toIndex = toNum(flags.to) ?? toNum(rest[1]);
				return {
					action: "space",
					subaction: "move",
					params: {
						target: rest[0],
						...(toIndex !== undefined ? { index: toIndex } : {}),
						...(flags.left ? { direction: "left" } : {}),
						...(flags.right ? { direction: "right" } : {}),
					},
				};
			}
			return { action: "space", subaction: sub, params: { ...(rest[0] ? { target: rest[0] } : {}) } };
		}

		case "workspace": {
			if (sub === "create") {
				return {
					action: "workspace",
					subaction: "create",
					params: {
						name: rest[0],
						rootDir: typeof flags.dir === "string" ? flags.dir : rest[1],
						...(typeof flags.space === "string" ? { spaceId: flags.space } : {}),
						...(typeof flags.color === "string" ? { folderColor: flags.color } : {}),
						...(typeof flags.from === "string" ? { from: flags.from } : {}),
						...(typeof flags.group === "string" ? { group: flags.group } : {}),
						...(typeof flags.folder === "string" ? { folder: flags.folder } : {}),
						activate: Boolean(flags.activate),
					},
				};
			}
			if (sub === "rename") {
				return { action: "workspace", subaction: "rename", params: { target: rest[0], name: rest[1] } };
			}
			if (sub === "move") {
				return {
					action: "workspace",
					subaction: "move",
					params: {
						target: rest[0],
						...(typeof flags.group === "string" ? { group: flags.group } : {}),
						...(typeof flags.folder === "string" ? { folder: flags.folder } : {}),
						...(flags.root ? { root: true } : {}),
						...(typeof flags.space === "string" ? { spaceId: flags.space } : {}),
						...(flags.pin ? { pin: true } : {}),
						...(flags.unpin ? { unpin: true } : {}),
					},
				};
			}
			return {
				action: "workspace",
				subaction: sub,
				params: { ...(rest[0] ? { target: rest[0] } : {}) },
			};
		}

		case "floor": {
			if (sub === "list") {
				return { action: "floor", subaction: "list", params: { ...baseParams, ...(flags.all ? { all: true } : {}) } };
			}
			if (sub === "create") {
				const prRef =
					typeof flags.pr === "string"
						? flags.pr
						: typeof flags["pull-request"] === "string"
							? flags["pull-request"]
							: undefined;
				return {
					action: "floor",
					subaction: "create",
					params: {
						...baseParams,
						...(rest[0] ? { name: rest[0] } : {}),
						...(typeof flags.branch === "string" ? { branch: flags.branch } : {}),
						...(prRef ? { pr: prRef } : {}),
						...(typeof flags.partitura === "string" ? { partitura: flags.partitura } : {}),
						existingBranch: Boolean(flags["existing-branch"]),
						noGit: Boolean(flags["no-git"]),
						copyMode: Boolean(flags["copy-mode"] || flags.copy),
						...(flags["copy-ground"] ? { copyGround: true } : {}),
						...(typeof flags.from === "string" ? { from: flags.from } : {}),
						...(typeof flags.dir === "string" ? { dirPath: flags.dir } : {}),
						activate: Boolean(flags.activate),
					},
				};
			}
			if (sub === "checks") {
				return {
					action: "floor",
					subaction: "checks",
					params: { ...baseParams, ...(rest[0] ? { target: rest[0] } : {}) },
				};
			}
			if (sub === "unload") {
				return {
					action: "floor",
					subaction: "unload",
					params: {
						...baseParams,
						...(rest[0] ? { target: rest[0] } : {}),
						...(flags["keep-unloaded"] ? { keepUnloaded: true } : {}),
					},
				};
			}
			if (sub === "set-dir") {
				return {
					action: "floor",
					subaction: "set-dir",
					params: { ...baseParams, target: rest[0], dirPath: rest[1] },
				};
			}
			if (sub === "status") {
				// Padrão Maestri: `floor status "Text" [--floor "Name"] [--state ...] [--progress ...]`
				const explicitText = typeof flags.text === "string" ? flags.text : undefined;
				const statusText = explicitText ?? (rest.length > 0 ? rest.join(" ") : undefined);
				const targetFloor =
					typeof flags.floor === "string"
						? flags.floor
						: explicitText !== undefined && rest[0]
							? rest[0]
							: undefined;
				return {
					action: "floor",
					subaction: "status",
					params: {
						...baseParams,
						...(targetFloor ? { floor: targetFloor } : {}),
						...(typeof flags.state === "string" ? { statusState: flags.state } : {}),
						...(statusText !== undefined ? { statusText } : {}),
						...(typeof flags.progress === "string" ? { progress: flags.progress } : {}),
						...(flags.clear ? { clear: true } : {}),
						...(flags.activate ? { activate: true } : {}),
					},
				};
			}
			if (sub === "land") {
				return {
					action: "floor",
					subaction: "land",
					params: {
						...baseParams,
						target: rest[0],
						...(typeof flags.into === "string" ? { intoBranch: flags.into } : {}),
						deleteBranch: Boolean(flags["delete-branch"]),
						keepFloor: Boolean(flags["keep-floor"]),
					},
				};
			}
			if (sub === "delete") {
				return {
					action: "floor",
					subaction: "delete",
					params: {
						...baseParams,
						target: rest[0],
						keepBranch: Boolean(flags["keep-branch"]),
						keepFolder: Boolean(flags["keep-folder"]),
						force: Boolean(flags.force),
					},
				};
			}
			return {
				action: "floor",
				subaction: sub,
				params: { ...baseParams, ...(rest[0] ? { target: rest[0] } : {}), ...(flags.activate ? { activate: true } : {}) },
			};
		}

		case "routine": {
			if (sub === "create") {
				const maxRuns = toNum(flags.count) ?? toNum(flags["max-runs"]);
				const targetTerminal =
					typeof flags.terminal === "string"
						? flags.terminal
						: typeof flags.target === "string"
							? flags.target
							: undefined;
				return {
					action: "routine",
					subaction: "create",
					params: {
						...baseParams,
						name: rest[0],
						command: typeof flags.command === "string" ? flags.command : rest[1],
						schedule: buildSchedule(flags),
						...(typeof flags.id === "string" ? { id: flags.id } : {}),
						...(targetTerminal ? { terminal: targetTerminal } : {}),
						...(typeof flags["pre-run"] === "string" ? { preRun: flags["pre-run"] } : {}),
						...(typeof flags.until === "string" ? { until: flags.until } : {}),
						reminder: Boolean(flags.reminder),
						...(flags["no-notify"] ? { noNotify: true } : flags.notify ? { notify: true } : {}),
						skipIfBusy: !flags["no-skip-if-busy"],
						enabled: !flags.disabled,
						...(maxRuns !== undefined ? { count: maxRuns } : {}),
					},
				};
			}
			if (sub === "edit") {
				const sched = buildSchedule(flags);
				const maxRuns = toNum(flags.count) ?? toNum(flags["max-runs"]);
				const targetTerminal =
					typeof flags.terminal === "string"
						? flags.terminal
						: typeof flags.target === "string"
							? flags.target
							: undefined;
				return {
					action: "routine",
					subaction: "edit",
					params: {
						...baseParams,
						target: rest[0],
						...(typeof flags.name === "string" ? { name: flags.name } : {}),
						...(typeof flags.command === "string" ? { command: flags.command } : {}),
						...(sched ? { schedule: sched } : {}),
						...(targetTerminal ? { terminal: targetTerminal } : {}),
						...(maxRuns !== undefined ? { count: maxRuns } : {}),
						...(typeof flags.until === "string" ? { until: flags.until } : {}),
						...(typeof flags["pre-run"] === "string" ? { preRun: flags["pre-run"] } : {}),
						...(flags["no-notify"] ? { noNotify: true } : flags.notify ? { notify: true } : {}),
						...(flags.reminder ? { reminder: true } : {}),
						...(flags["no-skip-if-busy"] ? { skipIfBusy: false } : {}),
					},
				};
			}
			return {
				action: "routine",
				subaction: sub,
				params: { ...baseParams, ...(rest[0] ? { target: rest[0] } : {}) },
			};
		}

		case "partitura": {
			if (sub === "create") {
				return {
					action: "partitura",
					subaction: "create",
					params: {
						...baseParams,
						name: rest[0],
						...(typeof flags.description === "string" ? { description: flags.description } : {}),
						...(typeof flags.scope === "string" ? { scope: flags.scope } : {}),
						...(typeof flags.floor === "string" ? { floorId: flags.floor } : {}),
						...(typeof flags.icon === "string" ? { icon: flags.icon } : {}),
						...(typeof flags.color === "string" ? { color: flags.color } : {}),
						...(flags["without-me"] ? { withoutMe: true } : {}),
						...(typeof flags.commands === "string"
							? { commands: flags.commands }
							: flags["no-commands"]
								? { commands: false }
								: {}),
						...(typeof flags["note-text"] === "string"
							? { noteText: flags["note-text"] }
							: flags["no-note-text"]
								? { noteText: false }
								: {}),
						...(typeof flags["chat-history"] === "string" ? { chatHistory: flags["chat-history"] } : {}),
					},
				};
			}
			if (sub === "update") {
				return {
					action: "partitura",
					subaction: "update",
					params: {
						...baseParams,
						target: rest[0],
						...(typeof flags.name === "string" ? { name: flags.name } : {}),
						...(typeof flags.description === "string" ? { description: flags.description } : {}),
						...(typeof flags.scope === "string" ? { scope: flags.scope } : {}),
						...(typeof flags.icon === "string" ? { icon: flags.icon } : {}),
						...(typeof flags.color === "string" ? { color: flags.color } : {}),
						...(flags.snapshot ? { snapshot: true } : {}),
						...(flags["without-me"] ? { withoutMe: true } : {}),
					},
				};
			}
			if (sub === "insert") {
				return {
					action: "partitura",
					subaction: "insert",
					params: {
						...baseParams,
						target: rest[0],
						...(typeof flags.floor === "string" ? { floorId: flags.floor } : {}),
						...(toNum(flags["offset-x"]) !== undefined ? { offsetX: toNum(flags["offset-x"]) } : {}),
						...(toNum(flags["offset-y"]) !== undefined ? { offsetY: toNum(flags["offset-y"]) } : {}),
					},
				};
			}
			return {
				action: "partitura",
				subaction: sub,
				params: {
					...baseParams,
					...(rest[0] ? { target: rest[0] } : {}),
					...(typeof flags.scope === "string" ? { scope: flags.scope } : {}),
				},
			};
		}

		case "preset": {
			if (sub === "create" || sub === "set") {
				return {
					action: "preset",
					subaction: sub,
					params: {
						...(sub === "create" ? { id: rest[0] } : { target: rest[0] }),
						...(typeof flags.name === "string" ? { name: flags.name } : {}),
						...(typeof flags.label === "string" ? { label: flags.label } : {}),
						...(typeof flags.command === "string" ? { command: flags.command } : {}),
						...(typeof flags.color === "string" ? { color: flags.color } : {}),
						...(typeof flags.accent === "string" ? { accent: flags.accent } : {}),
						...(typeof flags.description === "string" ? { description: flags.description } : {}),
						...(flags.maestro !== undefined ? { maestro: flags.maestro } : {}),
						...(flags.chat !== undefined ? { chat: flags.chat } : {}),
						...(flags["quick-start"] !== undefined ? { quickStart: flags["quick-start"] } : {}),
						...(typeof flags.account === "string" ? { account: flags.account } : {}),
					},
				};
			}
			return { action: "preset", subaction: sub, params: { ...(rest[0] ? { target: rest[0] } : {}) } };
		}

		case "role": {
			if (sub === "create") {
				return {
					action: "role",
					subaction: "create",
					params: {
						...baseParams,
						name: rest[0],
						prompt: rest.slice(1).join(" "),
						...(typeof flags.id === "string" ? { id: flags.id } : {}),
						...(typeof flags.scope === "string" ? { scope: flags.scope } : {}),
					},
				};
			}
			if (sub === "write") {
				return { action: "role", subaction: "write", params: { target: rest[0], prompt: rest.slice(1).join(" ") } };
			}
			if (sub === "edit") {
				return {
					action: "role",
					subaction: "edit",
					params: {
						...baseParams,
						target: rest[0],
						...(rest[1] !== undefined ? { oldText: rest[1] } : {}),
						...(rest[2] !== undefined ? { newText: rest[2] } : {}),
						...(typeof flags.scope === "string" ? { scope: flags.scope } : {}),
					},
				};
			}
			if (sub === "assign") {
				// Padrão Maestri: `role assign <targetNode|me> <role | --none>`
				return {
					action: "role",
					subaction: "assign",
					params: {
						...baseParams,
						targetNode: rest[0] ?? "me",
						...(flags.none ? { none: true } : { role: rest[1] }),
					},
				};
			}
			if (sub === "delete") {
				return {
					action: "role",
					subaction: "delete",
					params: {
						target: rest[0],
						force: Boolean(flags.force),
					},
				};
			}
			return { action: "role", subaction: sub, params: { ...(rest[0] ? { target: rest[0] } : {}) } };
		}

		default:
			return { action: action ?? "", subaction: sub, params: baseParams };
	}
}

async function readStdinUtf8() {
	const chunks = [];
	for await (const chunk of process.stdin) {
		chunks.push(typeof chunk === "string" ? Buffer.from(chunk, "utf8") : chunk);
	}
	return Buffer.concat(chunks).toString("utf8");
}

function resolveSocketTimeoutMs(req) {
	const requested = toNum(req?.params?.timeoutMs);
	if (requested !== undefined && requested > 0) {
		return Math.max(65_000, Math.round(requested) + 15_000);
	}
	if ((req?.action === "ask" && !req?.params?.noWait) || req?.subaction === "wait") {
		return 75_000;
	}
	return 65_000;
}

/** `timeoutMs` nulo espera sem limite, até o servidor responder ou fechar a conexão. */
function sendRequest(socketPath, payload, timeoutMs = resolveSocketTimeoutMs(payload)) {
	return new Promise((resolve, reject) => {
		const socket = net.createConnection(socketPath);
		let buffer = "";
		socket.setEncoding("utf8");

		const timer =
			timeoutMs === null
				? undefined
				: setTimeout(() => {
						socket.destroy();
						reject(new Error("Tempo esgotado aguardando resposta do Orquestra."));
					}, timeoutMs);
		timer?.unref();

		socket.on("connect", () => {
			socket.write(`${JSON.stringify(payload)}\n`);
		});

		socket.on("data", (chunk) => {
			buffer += chunk;
			const nl = buffer.indexOf("\n");
			if (nl !== -1) {
				clearTimeout(timer);
				const line = buffer.slice(0, nl);
				socket.end();
				try {
					resolve(JSON.parse(line));
				} catch {
					reject(new Error("Resposta IPC inválida do servidor."));
				}
			}
		});

		socket.on("error", (err) => {
			clearTimeout(timer);
			reject(err);
		});
		socket.on("close", () => reject(new Error("O Orquestra encerrou a conexão.")));
	});
}

/**
 * Uso interno, chamado pelos hooks dos agentes: repassa o aviso e, em pedidos de permissão,
 * espera a decisão do usuário. Qualquer falha termina em silêncio e o agente segue normalmente.
 */
async function runHook(agent) {
	const { ORQUESTRA_SOCKET: socketPath, ORQUESTRA_NODE_ID, ORQUESTRA_TOKEN } = process.env;
	let output = null;
	let event = null;
	try {
		const raw = JSON.parse(await readStdinUtf8());
		event = agent === "antigravity" ? fromAntigravity(raw) : raw;
		if (!event || !socketPath || !ORQUESTRA_NODE_ID) return;
		const res = await sendRequest(
			socketPath,
			{
				action: "hook",
				params: { agent, event: compactHookEvent(event) },
				callerNodeId: ORQUESTRA_NODE_ID,
				token: ORQUESTRA_TOKEN,
			},
			["PermissionRequest", "PreToolUse"].includes(event.hook_event_name) ? null : 8_000,
		);
		output = res.ok ? res.data?.output : null;
	} catch {
		// O agente não pode falhar por causa do Orquestra.
		keepMissedTurn(agent, event);
	} finally {
		if (agent === "antigravity") output = toAntigravity(output);
		if (output) process.stdout.write(`${JSON.stringify(output)}\n`);
	}
}

const TURN_EVENTS = ["SessionStart", "UserPromptSubmit", "Stop", "StopFailure", "Interrupt"];

/** Sessão persistente com o Orquestra fechado: o aviso fica em disco até a próxima abertura. */
function keepMissedTurn(agent, event) {
	const file = process.env.ORQUESTRA_TURNS_FILE;
	if (!file || !TURN_EVENTS.includes(event?.hook_event_name)) return;
	try {
		if (fs.statSync(file, { throwIfNoEntry: false })?.size > 4 * 1024 * 1024) return;
		const { hook_event_name, prompt_id, turn_id, source, last_assistant_message: text, background_tasks } = event;
		const kept = {
			hook_event_name,
			prompt_id,
			turn_id,
			source,
			...(typeof text === "string" ? { last_assistant_message: text.slice(-60_000) } : {}),
			...(Array.isArray(background_tasks) && background_tasks.length ? { background_tasks: [{}] } : {}),
		};
		fs.appendFileSync(file, `${JSON.stringify({ at: Date.now(), agent, event: kept })}\n`, { mode: 0o600 });
	} catch {
		// Sem a pasta do perfil, não há onde guardar.
	}
}

/** Resultado das ferramentas pode ser enorme: só segue o que o histórico usa. */
function compactHookEvent(event) {
	if (event.hook_event_name === "PreToolUse") {
		const { command, file_path, notebook_path } = event.tool_input ?? {};
		if (!command && !file_path && !notebook_path) return event;
		// De um patch, só importa quais arquivos ele altera.
		const text =
			event.tool_name === "apply_patch"
				? String(command).split("\n").filter((line) => line.startsWith("*** ")).join("\n")
				: command;
		return { ...event, tool_input: { command: text, file_path, notebook_path } };
	}
	if (event.hook_event_name !== "PostToolUse") return event;
	const { command, file_path, notebook_path, old_string, new_string, new_source, content } =
		event.tool_input ?? {};
	const { bashEditDiff, structuredPatch } = event.tool_response ?? {};
	const hunks = Array.isArray(structuredPatch) ? structuredPatch.slice(0, 200) : [];
	const clip = (text) => (typeof text === "string" ? text.slice(0, 20_000) : undefined);
	// Com o patch pronto, o texto completo do arquivo não acrescenta nada.
	const text = hunks.length
		? {}
		: {
				old_string: clip(old_string),
				new_string: clip(new_string),
				new_source: clip(new_source),
				content: clip(content),
			};
	return {
		hook_event_name: event.hook_event_name,
		cwd: event.cwd,
		prompt_id: event.prompt_id,
		turn_id: event.turn_id,
		agent_id: event.agent_id,
		tool_name: event.tool_name,
		tool_input:
			command || file_path || notebook_path
				? { command, file_path, notebook_path, ...text }
				: event.tool_input,
		tool_response: {
			...(hunks.length ? { structuredPatch: hunks } : {}),
			...(bashEditDiff ? { bashEditDiff: { changedFiles: bashEditDiff.changedFiles } } : {}),
		},
	};
}

async function main() {
	if (process.argv[2] === "hook") return runHook(process.argv[3]);
	const { positionals, flags } = parseArgv(process.argv.slice(2));
	if (flags.help || positionals.length === 0 || positionals[0] === "help") {
		const topic =
			positionals[0] === "help"
				? positionals[1]?.toLowerCase()
				: positionals[0]?.toLowerCase();
		if (topic && Object.hasOwn(COMMAND_HELP, topic)) {
			process.stdout.write(`${COMMAND_HELP[topic]}\n`);
		} else {
			process.stdout.write(HELP_TEXT);
		}
		process.exit(0);
	}

	const socketPath =
		(typeof flags.socket === "string" ? flags.socket : undefined) ?? process.env.ORQUESTRA_SOCKET;
	if (!socketPath) {
		process.stderr.write(
			"Erro: variável ORQUESTRA_SOCKET não definida (ou informe --socket <caminho>).\n",
		);
		process.exit(1);
	}

	const callerNodeId =
		(typeof flags.node === "string" ? flags.node : undefined) ?? process.env.ORQUESTRA_NODE_ID;
	const callerToken =
		(typeof flags.token === "string" ? flags.token : undefined) ?? process.env.ORQUESTRA_TOKEN;

	let req;
	try {
		req = buildRequest(positionals, flags);
	} catch (err) {
		const msg = err instanceof Error ? err.message : String(err);
		process.stderr.write(`Erro ao montar requisição: ${msg}\n`);
		process.exit(1);
	}
	if (callerNodeId) req.callerNodeId = callerNodeId;
	if (callerToken) req.token = callerToken;

	// Resolve --proxy-password-env no processo da CLI (nunca ler process.env no Electron).
	if (typeof req.params?.proxyPasswordEnv === "string") {
		const varName = req.params.proxyPasswordEnv;
		delete req.params.proxyPasswordEnv;
		if (!/^[A-Z_][A-Z0-9_]*$/i.test(varName)) {
			process.stderr.write(`Erro: nome de variável '--proxy-password-env' inválido: '${varName}'.\n`);
			process.exit(1);
		}
		const secret = process.env[varName];
		if (!secret) {
			process.stderr.write(`Erro: variável de ambiente '${varName}' não está definida.\n`);
			process.exit(1);
		}
		req.params.proxyPassword = secret;
	}

	if (req.params?.proxyPasswordStdin) {
		delete req.params.proxyPasswordStdin;
		const secret = (await readStdinUtf8()).replace(/\r?\n$/, "");
		if (secret) req.params.proxyPassword = secret;
	}

	// Suporte a pipe em `cat resposta.md | orquestra say`
	if (
		req.action === "say" &&
		!req.params?.message &&
		!req.params?.file &&
		!req.params?.question &&
		!process.stdin.isTTY
	) {
		const piped = (await readStdinUtf8()).trimEnd();
		if (piped) {
			req.params.message = piped;
		}
	}

	// Pedidos e respostas longos: `cat pedido.md | orquestra ask Beta -` e o mesmo em `reply`.
	const stdinField = { ask: "prompt", delegate: "prompt", reply: "message", board: "content" }[req.action];
	if (stdinField && req.params?.[stdinField] === "-") {
		req.params[stdinField] = (await readStdinUtf8()).trimEnd();
	}

	try {
		const res = await sendRequest(socketPath, req);
		if (flags.json) {
			process.stdout.write(`${JSON.stringify(res, null, 2)}\n`);
		} else if (res.ok) {
			process.stdout.write(`${JSON.stringify(res.data ?? { ok: true }, null, 2)}\n`);
		} else {
			process.stderr.write(`Erro: ${res.error ?? "falha desconhecida"}\n`);
		}
		process.exit(res.ok ? 0 : 1);
	} catch (err) {
		const msg = err instanceof Error ? err.message : String(err);
		process.stderr.write(`Erro de conexão com o Orquestra (${socketPath}): ${msg}\n`);
		process.exit(1);
	}
}

void main();
