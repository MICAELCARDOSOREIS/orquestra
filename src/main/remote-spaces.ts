/**
 * Suporte seguro a Spaces remotos e isolados via SSH, Docker, Podman, tmux local
 * ou sandbox Docker efêmero.
 *
 * - Valida estritamente host/container/prefixo/imagem, porta, diretório e identityFile contra injeção de flags.
 * - Sempre constrói arrays de argumentos para `execFile` / `node-pty` (sem shell no host).
 * - Usa POSIX single-quoting ao montar comandos executados dentro do destino remoto.
 * - Sandbox Docker usa `--rm`, `--pull=never`, `--cap-drop=ALL` e nenhuma montagem do host.
 */

import { execFile as execFileCb } from "node:child_process";
import { promisify } from "node:util";
import type { RemoteSpaceConfig, RemoteSpaceKind } from "../shared/types.ts";

const execFile = promisify(execFileCb);

const SSH_HOST_RE = /^[a-zA-Z0-9._-]+(?:@[a-zA-Z0-9._:-]+)?$/;
const CONTAINER_RE = /^[a-zA-Z0-9][a-zA-Z0-9_.-]{0,127}$/;
const TMUX_PREFIX_RE = /^[a-zA-Z0-9][a-zA-Z0-9_-]{0,48}$/;
const DOCKER_IMAGE_RE =
	/^(?:[a-zA-Z0-9][a-zA-Z0-9.-]*(?::\d{1,5})?\/)?[a-zA-Z0-9][a-zA-Z0-9._/-]*(?::[a-zA-Z0-9._-]+)?(?:@sha256:[a-fA-F0-9]{64})?$/;
const UNSAFE_PATH_CHARS_RE = /[\x00-\x1f\x7f]/;

export interface RemoteSpawnSpec {
	readonly file: string;
	readonly args: string[];
}

export interface RemoteSpawnOptions {
	readonly sessionSuffix?: string;
	readonly cwd?: string;
	/** O servidor tmux do usuário não herda o ambiente do cliente; só as variáveis do Orquestra seguem. */
	readonly env?: Record<string, string>;
}

export type RemoteExecutor = (
	bin: string,
	args: string[],
	timeoutMs: number,
) => Promise<{ stdout: string; stderr: string }>;

async function defaultRemoteExecutor(
	bin: string,
	args: string[],
	timeoutMs: number,
): Promise<{ stdout: string; stderr: string }> {
	const res = await execFile(bin, args, {
		timeout: timeoutMs,
		maxBuffer: 256 * 1024,
		windowsHide: true,
	});
	return { stdout: String(res.stdout ?? ""), stderr: String(res.stderr ?? "") };
}

export function isValidRemoteKind(kind: unknown): kind is RemoteSpaceKind {
	return (
		kind === "ssh" ||
		kind === "docker" ||
		kind === "podman" ||
		kind === "tmux" ||
		kind === "sandbox"
	);
}

export function isValidRemoteHost(kind: RemoteSpaceKind, host: string): boolean {
	const trimmed = host.trim();
	if (!trimmed || trimmed.startsWith("-")) return false;
	if (kind === "ssh") return SSH_HOST_RE.test(trimmed) && !trimmed.includes("..");
	if (kind === "tmux") return TMUX_PREFIX_RE.test(trimmed);
	if (kind === "sandbox") {
		return (
			trimmed.length <= 256 &&
			!trimmed.includes("..") &&
			!trimmed.includes("//") &&
			DOCKER_IMAGE_RE.test(trimmed)
		);
	}
	return CONTAINER_RE.test(trimmed);
}

export function sanitizeTmuxSessionName(prefix: string, suffix?: string): string {
	const cleanPrefix = prefix.replace(/[^a-zA-Z0-9_-]/g, "").slice(0, 48) || "orquestra";
	if (!suffix) return cleanPrefix;
	const cleanSuffix = suffix.replace(/[^a-zA-Z0-9_-]/g, "").slice(0, 32);
	return cleanSuffix ? `${cleanPrefix}-${cleanSuffix}` : cleanPrefix;
}

export function isValidRemotePort(port: unknown): port is number {
	return typeof port === "number" && Number.isInteger(port) && port >= 1 && port <= 65535;
}

export function isValidRemoteDir(dir: string): boolean {
	const trimmed = dir.trim();
	if (!trimmed || trimmed.startsWith("-")) return false;
	return !UNSAFE_PATH_CHARS_RE.test(trimmed);
}

export function isValidIdentityFile(filePath: string): boolean {
	const trimmed = filePath.trim();
	if (!trimmed || trimmed.startsWith("-")) return false;
	return !UNSAFE_PATH_CHARS_RE.test(trimmed);
}

export function posixSingleQuote(value: string): string {
	return `'${value.replace(/'/g, "'\\''")}'`;
}

export function sanitizeRemoteSpaceConfig(raw: unknown): RemoteSpaceConfig | undefined {
	if (!raw || typeof raw !== "object") return undefined;
	const rec = raw as Record<string, unknown>;
	if (!isValidRemoteKind(rec.kind)) return undefined;
	const host = typeof rec.host === "string" ? rec.host.trim() : "";
	if (!isValidRemoteHost(rec.kind, host)) return undefined;

	const port = isValidRemotePort(rec.port) ? rec.port : undefined;
	const remoteDir =
		typeof rec.remoteDir === "string" && isValidRemoteDir(rec.remoteDir)
			? rec.remoteDir.trim()
			: undefined;
	const identityFile =
		rec.kind === "ssh" &&
		typeof rec.identityFile === "string" &&
		isValidIdentityFile(rec.identityFile)
			? rec.identityFile.trim()
			: undefined;

	return {
		kind: rec.kind,
		host,
		...(port !== undefined ? { port } : {}),
		...(remoteDir ? { remoteDir } : {}),
		...(identityFile ? { identityFile } : {}),
	};
}

export function buildRemoteSpawnSpec(
	remote: RemoteSpaceConfig,
	command?: string,
	options?: RemoteSpawnOptions,
): RemoteSpawnSpec {
	const clean = sanitizeRemoteSpaceConfig(remote);
	if (!clean) {
		throw new Error(`Configuração remota inválida para '${remote.kind}:${remote.host}'.`);
	}
	const trimmedCmd = command?.trim() ?? "";

	if (clean.kind === "ssh") {
		const args = ["-tt"];
		if (clean.port) args.push("-p", String(clean.port));
		if (clean.identityFile) args.push("-i", clean.identityFile);
		args.push("--", clean.host);

		if (clean.remoteDir || trimmedCmd) {
			const parts: string[] = [];
			if (clean.remoteDir) {
				parts.push(`cd ${posixSingleQuote(clean.remoteDir)}`);
			}
			if (trimmedCmd) {
				parts.push(trimmedCmd);
			} else {
				parts.push('exec "${SHELL:-/bin/sh}" -l');
			}
			args.push(parts.join(" && "));
		}
		return { file: "ssh", args };
	}

	if (clean.kind === "tmux") {
		const sessionName = sanitizeTmuxSessionName(clean.host, options?.sessionSuffix);
		const args = ["new-session", "-A", "-s", sessionName];
		const startDir =
			clean.remoteDir ||
			(options?.cwd && isValidRemoteDir(options.cwd) ? options.cwd.trim() : undefined);
		if (startDir) {
			args.push("-c", startDir);
		}
		for (const [key, value] of Object.entries(options?.env ?? {})) {
			if (key.startsWith("ORQUESTRA_")) args.push("-e", `${key}=${value}`);
		}
		if (trimmedCmd) {
			args.push("sh", "-lc", trimmedCmd);
		}
		return { file: "tmux", args };
	}

	if (clean.kind === "sandbox") {
		// Sandbox Docker efêmero: sem pulls automáticos, sem montagens do host, sem privilégios extras
		// e com limites de memória, CPU e PIDs para proteger hosts com 11 GiB RAM.
		const args = [
			"run",
			"--rm",
			"-it",
			"--pull=never",
			"--security-opt=no-new-privileges:true",
			"--cap-drop=ALL",
			"--memory=2g",
			"--cpus=2",
			"--pids-limit=256",
		];
		if (clean.remoteDir) {
			args.push("-w", clean.remoteDir);
		}
		args.push(clean.host, "sh", "-lc", trimmedCmd || 'exec "${SHELL:-/bin/sh}" -l');
		return { file: "docker", args };
	}

	const args = ["exec", "-it"];
	if (clean.remoteDir) {
		args.push("-w", clean.remoteDir);
	}
	args.push(clean.host, "sh", "-lc");
	args.push(trimmedCmd || 'exec "${SHELL:-/bin/sh}" -l');
	return { file: clean.kind, args };
}

export function buildTmuxKillArgs(
	remote: RemoteSpaceConfig,
	sessionSuffix?: string,
): string[] | null {
	const clean = sanitizeRemoteSpaceConfig(remote);
	if (!clean || clean.kind !== "tmux") return null;
	const sessionName = sanitizeTmuxSessionName(clean.host, sessionSuffix);
	return ["kill-session", "-t", sessionName];
}

export async function killTmuxSession(
	remote: RemoteSpaceConfig,
	sessionSuffix?: string,
	executor: RemoteExecutor = defaultRemoteExecutor,
): Promise<boolean> {
	const args = buildTmuxKillArgs(remote, sessionSuffix);
	if (!args) return false;
	try {
		await executor("tmux", args, 5_000);
		return true;
	} catch {
		return false;
	}
}

export async function testRemoteConnection(
	remote: RemoteSpaceConfig,
	executor: RemoteExecutor = defaultRemoteExecutor,
): Promise<{ ok: boolean; message?: string; error?: string }> {
	const clean = sanitizeRemoteSpaceConfig(remote);
	if (!clean) {
		return {
			ok: false,
			error: "Configuração remota inválida (verifique tipo, host/container/imagem e porta).",
		};
	}

	try {
		if (clean.kind === "ssh") {
			const args = [
				"-o",
				"BatchMode=yes",
				"-o",
				"ConnectTimeout=5",
				...(clean.port ? ["-p", String(clean.port)] : []),
				...(clean.identityFile ? ["-i", clean.identityFile] : []),
				"--",
				clean.host,
				clean.remoteDir
					? `cd ${posixSingleQuote(clean.remoteDir)} && echo ORQUESTRA_OK`
					: "echo ORQUESTRA_OK",
			];
			const res = await executor("ssh", args, 8_000);
			if (res.stdout.includes("ORQUESTRA_OK")) {
				return { ok: true, message: `Conexão SSH OK com ${clean.host}.` };
			}
			return { ok: false, error: res.stderr.trim() || "Resposta inesperada do host SSH." };
		}

		if (clean.kind === "tmux") {
			const res = await executor("tmux", ["-V"], 5_000);
			const version = res.stdout.trim();
			if (version.toLowerCase().includes("tmux")) {
				return { ok: true, message: `tmux local disponível (${version}). Prefixo: ${clean.host}.` };
			}
			return { ok: false, error: res.stderr.trim() || "Não foi possível confirmar o tmux local." };
		}

		if (clean.kind === "sandbox") {
			const res = await executor(
				"docker",
				["image", "inspect", "--format", "{{.Id}}", clean.host],
				8_000,
			);
			if (res.stdout.trim()) {
				return {
					ok: true,
					message: `Imagem Docker local '${clean.host}' disponível para sandbox efêmero.`,
				};
			}
			return {
				ok: false,
				error:
					res.stderr.trim() ||
					`Imagem local '${clean.host}' não encontrada (pull automático desativado).`,
			};
		}

		const args = [
			"exec",
			...(clean.remoteDir ? ["-w", clean.remoteDir] : []),
			clean.host,
			"sh",
			"-lc",
			"echo ORQUESTRA_OK",
		];
		const res = await executor(clean.kind, args, 8_000);
		if (res.stdout.includes("ORQUESTRA_OK")) {
			return { ok: true, message: `Container ${clean.kind} '${clean.host}' acessível.` };
		}
		return { ok: false, error: res.stderr.trim() || `Resposta inesperada do ${clean.kind}.` };
	} catch (err) {
		return {
			ok: false,
			error: err instanceof Error ? err.message : String(err),
		};
	}
}
