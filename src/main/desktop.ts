import { app, BrowserWindow, dialog, ipcMain, Menu, Notification, Tray } from "electron";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import fs from "node:fs";
import path from "node:path";
import { changes, sanitizePreferences } from "../shared/preferences.ts";
import type { AppState, UpdateAction, UpdateStatus } from "../shared/types.ts";
import { runUpdate } from "./updates.ts";

const run = promisify(execFile);

export function compareSemverDesc(a: string, b: string): number {
	const pa = a.split(".").map((n) => Number.parseInt(n, 10) || 0);
	const pb = b.split(".").map((n) => Number.parseInt(n, 10) || 0);
	for (let i = 0; i < 3; i++) {
		const diff = (pb[i] ?? 0) - (pa[i] ?? 0);
		if (diff !== 0) return diff;
	}
	return 0;
}

export function desktop() {
	const file = path.join(app.getPath("userData"), "preferences.json");
	let prefs = sanitizePreferences(null);
	try {
		prefs = sanitizePreferences(JSON.parse(fs.readFileSync(file, "utf8")));
	} catch {
		/* primeira abertura */
	}
	let tray: Tray | undefined;
	let win: BrowserWindow | undefined;
	let exiting = false;
	let unread = 0;
	const reveal = () => {
		if (win && !win.isDestroyed()) {
			win.show();
			win.focus();
		}
	};
	const configureTray = () => {
		if (!prefs.tray) {
			tray?.destroy();
			tray = undefined;
			return;
		}
		if (tray) return;
		try {
			tray = new Tray(path.join(app.getAppPath(), "assets/icon.png"));
			tray.setToolTip("Orquestra");
			tray.on("click", reveal);
			tray.setContextMenu(
				Menu.buildFromTemplate([
					{ label: "Mostrar Orquestra", click: reveal },
					{ label: "Sair", click: () => app.quit() },
				]),
			);
		} catch {
			tray = undefined;
		}
	};
	app.on("before-quit", (e) => {
		if (exiting) return;
		if (
			prefs.confirmExit &&
			dialog.showMessageBoxSync({
				type: "question",
				buttons: ["Cancelar", "Sair"],
				defaultId: 0,
				cancelId: 0,
				message: prefs.persist
					? "Fechar o Orquestra? Os terminais persistentes continuam em segundo plano."
					: "Encerrar o Orquestra e seus terminais?",
			}) !== 1
		) {
			e.preventDefault();
			return;
		}
		exiting = true;
	});
	const options = { timeout: 8000, cwd: app.isPackaged ? app.getPath("home") : app.getAppPath(), env: { ...process.env, GIT_TERMINAL_PROMPT: "0" } };
	async function updates() {
		try {
			const { stdout } = await run("git", ["remote"], options);
			if (!stdout.split("\n").includes("origin"))
				return "Sem origem de atualizações. Configure o remoto origin do Orquestra.";
			const result = await run("git", ["ls-remote", "--tags", "--refs", "origin", "v*"], options);
			const latest = result.stdout
				.split("\n")
				.map((l) => l.split("refs/tags/v")[1])
				.filter((v): v is string => typeof v === "string" && /^\d+\.\d+\.\d+$/.test(v))
				.sort(compareSemverDesc)[0];
			return latest ? "Última versão publicada: v" + latest : "Nenhuma versão publicada.";
		} catch {
			return "Não foi possível verificar as versões do repositório.";
		}
	}
	const update = (action: UpdateAction): Promise<UpdateStatus> =>
		runUpdate(
			action,
			() => {
				app.quit();
				return exiting;
			},
			updates,
		);
	ipcMain.handle("desktop:update", (event, action: UpdateAction) => {
		if (event.sender !== win?.webContents || event.senderFrame !== event.sender.mainFrame) {
			throw Error("Janela inválida");
		}
		if (action !== "check" && action !== "download" && action !== "restart") throw Error("Ação inválida");
		return update(action);
	});
	ipcMain.handle("desktop:prefs", (event, value?: unknown) => {
		if (event.sender !== win?.webContents || event.senderFrame !== event.sender.mainFrame) {
			throw Error("Janela inválida");
		}
		if (value !== undefined) {
			const next = sanitizePreferences(value);
			fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
			const tmp = `${file}.tmp.${process.pid}.${Date.now()}`;
			try {
				fs.writeFileSync(tmp, JSON.stringify(next), { mode: 0o600 });
				fs.renameSync(tmp, file);
			} catch (err) {
				try {
					fs.unlinkSync(tmp);
				} catch {
					// ignora limpeza do temporário
				}
				throw err;
			}
			prefs = next;
			configureTray();
		}
		return prefs;
	});
	ipcMain.handle("desktop:info", async (event, action: string) => {
		if (event.sender !== win?.webContents || event.senderFrame !== event.sender.mainFrame) {
			throw Error("Janela inválida");
		}
		if (action === "about")
			return (
				"Orquestra " +
				app.getVersion() +
				" · Electron " +
				process.versions.electron +
				" · " +
				process.platform
			);
		if (action !== "git" && action !== "env") throw Error("Ação inválida");
		const tools = action === "git" ? ["git", "gh", "glab"] : ["ssh", "docker", "podman", "tmux", "adb"];
		return (
			await Promise.all(
				tools.map(async (name) => {
					try {
						const { stdout, stderr } = await run(
							name,
							[["ssh", "tmux"].includes(name) ? "-V" : "--version"],
							options,
						);
						return name + "  ·  " + (stdout || stderr).split("\n")[0];
					} catch {
						return name + "  ·  indisponível";
					}
				}),
			)
		).join("\n");
	});
	return {
		get restore() {
			return prefs.restore;
		},
		get persist() {
			return prefs.persist;
		},
		get exiting() {
			return exiting;
		},
		get notifiesFloors() {
			return prefs.floors;
		},
		attach(window: BrowserWindow) {
			win = window;
			configureTray();
			window.on("close", (event) => {
				if (exiting) return;
				if (tray) {
					event.preventDefault();
					window.hide();
				} else if (prefs.confirmExit) {
					event.preventDefault();
					setImmediate(() => app.quit());
				}
			});
			window.on("focus", () => {
				if (unread) {
					unread = 0;
					app.setBadgeCount(0);
					window.flashFrame(false);
				}
			});
			if (prefs.updates)
				void update("check").then(({ message, next }) => {
					const news = next === "download" || (message.startsWith("Última") && !message.endsWith("v" + app.getVersion()));
					if (news && Notification.isSupported()) new Notification({ title: "Orquestra", body: message }).show();
				});
		},
		notify(before: AppState, after: AppState) {
			if (!(prefs.turns || prefs.questions || prefs.floors || prefs.pullRequests)) return;
			for (const { key, body } of changes(before, after)) announce(key, body);
		},
		/** Aviso de um agente; com a janela em foco, a Central de agentes já basta. */
		notifyAgent(key: "turns" | "questions", body: string) {
			if (!win || win.isDestroyed() || win.isFocused()) return;
			announce(key, body);
		},
	};

	function announce(key: ReturnType<typeof changes>[number]["key"], body: string) {
		if (!prefs[key]) return;
		if (Notification.isSupported()) {
			const n = new Notification({ title: "Orquestra", body });
			n.on("click", reveal);
			n.show();
		}
		if (win && !win.isDestroyed() && !win.isFocused()) {
			unread++;
			if (prefs.badge) app.setBadgeCount(unread);
			if (prefs.flash) win.flashFrame(true);
		}
	}
}
