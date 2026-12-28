/**
 * Suporte seguro a Spaces remotos via SSH, Docker ou Podman.
 *
 * - Valida estritamente host/container, porta, diretório e identityFile contra injeção de flags.
 * - Sempre constrói arrays de argumentos para `execFile` / `node-pty` (sem shell no host).
 * - Usa POSIX single-quoting ao montar comandos executados dentro do destino remoto.
 */

import { execFile as execFileCb } from "node:child_process";
import { promisify } from "node:util";
import type { RemoteSpaceConfig, RemoteSpaceKind } from "../shared/types.ts";

const execFile = promisify(execFileCb);

const SSH_HOST_RE = /^[a-zA-Z0-9._-]+(?:@[a-zA-Z0-9._:-]+)?$/;
const CONTAINER_RE = /^[a-zA-Z0-9][a-zA-Z0-9_.-]{0,127}$/;
const UNSAFE_PATH_CHARS_RE = /[\x00-\x1f\x7f]/;

export interface RemoteSpawnSpec {
	readonly file: string;
	readonly args: string[];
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
	return kind === "ssh" || kind === "docker" || kind === "podman";
}

export function isValidRemoteHost(kind: RemoteSpaceKind, host: string): boolean {
	const trimmed = host.trim();
	if (!trimmed || trimmed.startsWith("-")) return false;
	if (kind === "ssh") return SSH_HOST_RE.test(trimmed) && !trimmed.includes("..");
	return CONTAINER_RE.test(trimmed);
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

	const args = ["exec", "-it"];
	if (clean.remoteDir) {
		args.push("-w", clean.remoteDir);
	}
	args.push(clean.host, "sh", "-lc");
	args.push(trimmedCmd || 'exec "${SHELL:-/bin/sh}" -l');
	return { file: clean.kind, args };
}

export async function testRemoteConnection(
	remote: RemoteSpaceConfig,
	executor: RemoteExecutor = defaultRemoteExecutor,
): Promise<{ ok: boolean; message?: string; error?: string }> {
	const clean = sanitizeRemoteSpaceConfig(remote);
	if (!clean) {
		return { ok: false, error: "Configuração remota inválida (verifique tipo, host/container e porta)." };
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
