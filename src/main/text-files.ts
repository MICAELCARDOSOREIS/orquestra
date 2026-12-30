/** Leitura e gravação de arquivos de texto pelo editor do card de Arquivos. */

import crypto from "node:crypto";
import fs from "node:fs/promises";
import type { IpcMain, IpcMainInvokeEvent } from "electron";
import type { TextFile, TextFileSaved } from "../shared/types.ts";
import { assertInsideAllowedRoots } from "./fs-git.ts";

const MAX_BYTES = 1024 * 1024;

const versionOf = (data: Buffer): string => crypto.createHash("sha256").update(data).digest("hex");

export async function readTextFile(filePath: string, roots: string[]): Promise<TextFile> {
	try {
		const file = await assertInsideAllowedRoots(filePath, roots);
		const stat = await fs.stat(file);
		if (!stat.isFile()) return { ok: false, error: "Não é um arquivo." };
		if (stat.size > MAX_BYTES) return { ok: false, error: "O editor abre arquivos de até 1 MiB." };
		const data = await fs.readFile(file);
		const content = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(data);
		if (content.includes("\0")) return { ok: false, error: "Arquivo binário." };
		return { ok: true, content, version: versionOf(data) };
	} catch (err) {
		return { ok: false, error: err instanceof TypeError ? "O arquivo não está em UTF-8." : message(err) };
	}
}

/** `version` é a lida ao abrir: se um agente mudou o arquivo nesse meio-tempo, nada é gravado. */
export async function writeTextFile(
	filePath: string,
	content: string,
	version: string,
	roots: string[],
): Promise<TextFileSaved> {
	try {
		const file = await assertInsideAllowedRoots(filePath, roots);
		const data = Buffer.from(content, "utf8");
		if (data.length > MAX_BYTES) return { ok: false, error: "O editor grava arquivos de até 1 MiB." };
		if (versionOf(await fs.readFile(file)) !== version) {
			return { ok: false, conflict: true, error: "O arquivo mudou no disco depois que você o abriu." };
		}
		await fs.writeFile(file, data);
		return { ok: true, version: versionOf(data) };
	} catch (err) {
		return { ok: false, error: message(err) };
	}
}

const message = (err: unknown): string => (err instanceof Error ? err.message : String(err));

export function registerTextFiles(
	ipcMain: IpcMain,
	assertSender: (ev: IpcMainInvokeEvent) => void,
	getRoots: () => string[],
): void {
	ipcMain.handle("files:read-text", (ev, filePath: unknown) => {
		assertSender(ev);
		return readTextFile(String(filePath), getRoots());
	});
	ipcMain.handle("files:write-text", (ev, filePath: unknown, content: unknown, version: unknown) => {
		assertSender(ev);
		if (typeof content !== "string") return { ok: false, error: "Conteúdo inválido." };
		return writeTextFile(String(filePath), content, String(version), getRoots());
	});
}
