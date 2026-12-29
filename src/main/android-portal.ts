/**
 * Wrapper seguro sobre `adb` para controle de dispositivos/emuladores Android
 * em portais do Orquestra. Usa sempre `execFile` sem shell e valida
 * `deviceId` e `packageName` contra injeção de flags.
 */

import { execFile as execFileCb } from "node:child_process";
import crypto from "node:crypto";
import { promisify } from "node:util";

const execFile = promisify(execFileCb);

const DEFAULT_ADB_BIN = "adb";
const DEVICE_ID_RE = /^[A-Za-z0-9._:-]+$/;
const PACKAGE_NAME_RE = /^[A-Za-z][A-Za-z0-9_]*(\.[A-Za-z0-9_]+)+$/;
const SAFE_KEYCODE_RE = /^(?:KEYCODE_[A-Z0-9_]+|\d+)$/;

const KEY_NAME_MAP: Record<string, string> = {
	home: "KEYCODE_HOME",
	back: "KEYCODE_BACK",
	enter: "KEYCODE_ENTER",
	return: "KEYCODE_ENTER",
	tab: "KEYCODE_TAB",
	space: "KEYCODE_SPACE",
	backspace: "KEYCODE_DEL",
	delete: "KEYCODE_FORWARD_DEL",
	del: "KEYCODE_DEL",
	escape: "KEYCODE_ESCAPE",
	esc: "KEYCODE_ESCAPE",
	menu: "KEYCODE_MENU",
	power: "KEYCODE_POWER",
	sleep: "KEYCODE_SLEEP",
	wakeup: "KEYCODE_WAKEUP",
	wake: "KEYCODE_WAKEUP",
	lock: "KEYCODE_POWER",
	up: "KEYCODE_DPAD_UP",
	down: "KEYCODE_DPAD_DOWN",
	left: "KEYCODE_DPAD_LEFT",
	right: "KEYCODE_DPAD_RIGHT",
	volumeup: "KEYCODE_VOLUME_UP",
	volumedown: "KEYCODE_VOLUME_DOWN",
	recent: "KEYCODE_APP_SWITCH",
	recents: "KEYCODE_APP_SWITCH",
};

export interface AndroidDeviceInfo {
	id: string;
	state: string;
	model?: string;
	product?: string;
	transportId?: string;
}

export interface AndroidSnapshotElement {
	ref: string;
	text: string;
	contentDesc: string;
	resourceId: string;
	className: string;
	bounds: string;
	x: number;
	y: number;
	clickable: boolean;
}

export interface AndroidExecResult {
	stdout: Buffer;
	stderr: string;
}

export type AndroidExecutor = (
	bin: string,
	args: string[],
	options?: { timeoutMs?: number },
) => Promise<AndroidExecResult>;

export interface AndroidPortalOptions {
	adbPath?: string;
	executor?: AndroidExecutor;
}

export async function defaultAndroidExecutor(
	bin: string,
	args: string[],
	options?: { timeoutMs?: number },
): Promise<AndroidExecResult> {
	const { stdout, stderr } = await execFile(bin, args, {
		encoding: "buffer",
		maxBuffer: 16 * 1024 * 1024,
		timeout: options?.timeoutMs ?? 20_000,
		windowsHide: true,
	});
	return {
		stdout: Buffer.isBuffer(stdout) ? stdout : Buffer.from(String(stdout)),
		stderr: Buffer.isBuffer(stderr) ? stderr.toString("utf8") : String(stderr ?? ""),
	};
}

export function validateDeviceId(deviceId: string): string {
	const trimmed = deviceId.trim();
	if (!trimmed || trimmed.startsWith("-") || !DEVICE_ID_RE.test(trimmed)) {
		throw new Error(`Identificador de dispositivo Android inválido: '${deviceId}'.`);
	}
	return trimmed;
}

export function validatePackageName(packageName: string): string {
	const trimmed = packageName.trim();
	if (!trimmed || trimmed.startsWith("-") || !PACKAGE_NAME_RE.test(trimmed)) {
		throw new Error(`Nome de pacote Android inválido: '${packageName}'.`);
	}
	return trimmed;
}

export function resolveAndroidKeycode(keycodeOrName: string | number): string {
	if (typeof keycodeOrName === "number") {
		if (!Number.isInteger(keycodeOrName) || keycodeOrName < 0) {
			throw new Error(`Keycode Android inválido: '${keycodeOrName}'.`);
		}
		return String(keycodeOrName);
	}
	const trimmed = keycodeOrName.trim();
	const mapped = KEY_NAME_MAP[trimmed.toLowerCase()];
	if (mapped) return mapped;
	if (SAFE_KEYCODE_RE.test(trimmed)) return trimmed;
	throw new Error(`Tecla/keycode Android inválido: '${keycodeOrName}'.`);
}

function unescapeXmlAttr(value: string): string {
	return value
		.replaceAll("&quot;", '"')
		.replaceAll("&apos;", "'")
		.replaceAll("&lt;", "<")
		.replaceAll("&gt;", ">")
		.replaceAll("&amp;", "&");
}

function getXmlAttr(attrs: string, name: string): string {
	const match = new RegExp(`(?:^|\\s)${name}="([^"]*)"`).exec(attrs);
	return match ? unescapeXmlAttr(match[1] ?? "") : "";
}

function parseBoundsCenter(bounds: string): { x: number; y: number } {
	const match = /^\[(\d+),(\d+)\]\[(\d+),(\d+)\]$/.exec(bounds.trim());
	if (!match) return { x: 0, y: 0 };
	const x1 = Number(match[1]);
	const y1 = Number(match[2]);
	const x2 = Number(match[3]);
	const y2 = Number(match[4]);
	return { x: Math.round((x1 + x2) / 2), y: Math.round((y1 + y2) / 2) };
}

export function parseAdbDevicesOutput(raw: string): AndroidDeviceInfo[] {
	const devices: AndroidDeviceInfo[] = [];
	for (const line of raw.split(/\r?\n/)) {
		const trimmed = line.trim();
		if (!trimmed || trimmed.startsWith("List of devices") || trimmed.startsWith("*")) {
			continue;
		}
		const parts = trimmed.split(/\s+/);
		const id = parts[0];
		const state = parts[1];
		if (!id || !state) continue;

		const info: AndroidDeviceInfo = { id, state };
		for (const token of parts.slice(2)) {
			if (token.startsWith("model:")) info.model = token.slice(6);
			else if (token.startsWith("product:")) info.product = token.slice(8);
			else if (token.startsWith("transport_id:")) info.transportId = token.slice(13);
		}
		devices.push(info);
	}
	return devices;
}

export function parseUiAutomatorXml(xml: string): AndroidSnapshotElement[] {
	const elements: AndroidSnapshotElement[] = [];
	// Respeita aspas nos atributos para não truncar nós cujo text/content-desc contenha '>'.
	const nodeRe = /<node\s+((?:[^>"']|"[^"]*"|'[^']*')*?)\/?\s*>/g;
	let match: RegExpExecArray | null;
	let index = 1;

	while ((match = nodeRe.exec(xml)) !== null) {
		const attrs = match[1] ?? "";
		const text = getXmlAttr(attrs, "text");
		const contentDesc = getXmlAttr(attrs, "content-desc");
		const resourceId = getXmlAttr(attrs, "resource-id");
		const className = getXmlAttr(attrs, "class");
		const bounds = getXmlAttr(attrs, "bounds");
		const clickable = getXmlAttr(attrs, "clickable") === "true";

		if (!text && !contentDesc && !resourceId && !clickable) continue;
		const center = parseBoundsCenter(bounds);
		elements.push({
			ref: `@e${index++}`,
			text,
			contentDesc,
			resourceId,
			className,
			bounds,
			x: center.x,
			y: center.y,
			clickable,
		});
	}

	return elements;
}

function escapeAdbInputText(text: string): string {
	return text
		.replace(/[\r\n\t]+/g, " ")
		.replaceAll("\\", "\\\\")
		.replaceAll(" ", "%s")
		.replaceAll("$", "\\$")
		.replaceAll("`", "\\`")
		.replaceAll("&", "\\&")
		.replaceAll("(", "\\(")
		.replaceAll(")", "\\)")
		.replaceAll("<", "\\<")
		.replaceAll(">", "\\>")
		.replaceAll("|", "\\|")
		.replaceAll(";", "\\;")
		.replaceAll('"', '\\"')
		.replaceAll("'", "\\'")
		.replaceAll("#", "\\#")
		.replaceAll("*", "\\*")
		.replaceAll("?", "\\?")
		.replaceAll("[", "\\[")
		.replaceAll("]", "\\]")
		.replaceAll("~", "\\~")
		.replaceAll("!", "\\!")
		.replaceAll("{", "\\{")
		.replaceAll("}", "\\}");
}

function resolveExec(opts?: AndroidPortalOptions): { bin: string; run: AndroidExecutor } {
	return {
		bin: opts?.adbPath ?? DEFAULT_ADB_BIN,
		run: opts?.executor ?? defaultAndroidExecutor,
	};
}

export async function listAndroidDevices(opts?: AndroidPortalOptions): Promise<AndroidDeviceInfo[]> {
	const { bin, run } = resolveExec(opts);
	const res = await run(bin, ["devices", "-l"]);
	return parseAdbDevicesOutput(res.stdout.toString("utf8"));
}

export async function androidSnapshot(
	deviceId: string,
	opts?: AndroidPortalOptions,
): Promise<{ xml: string; elements: AndroidSnapshotElement[] }> {
	const id = validateDeviceId(deviceId);
	const { bin, run } = resolveExec(opts);
	const remotePath = `/sdcard/orq-ui-${Date.now().toString(36)}-${crypto.randomBytes(4).toString("hex")}.xml`;
	try {
		await run(bin, ["-s", id, "shell", "uiautomator", "dump", remotePath]);
		const res = await run(bin, ["-s", id, "shell", "cat", remotePath]);
		const xml = res.stdout.toString("utf8");
		return { xml, elements: parseUiAutomatorXml(xml) };
	} finally {
		await run(bin, ["-s", id, "shell", "rm", "-f", remotePath]).catch(() => {});
	}
}

export async function androidTap(
	deviceId: string,
	x: number,
	y: number,
	opts?: AndroidPortalOptions,
): Promise<void> {
	const id = validateDeviceId(deviceId);
	const { bin, run } = resolveExec(opts);
	const tx = Math.max(0, Math.round(x));
	const ty = Math.max(0, Math.round(y));
	await run(bin, ["-s", id, "shell", "input", "tap", String(tx), String(ty)]);
}

export async function androidSwipe(
	deviceId: string,
	x1: number,
	y1: number,
	x2: number,
	y2: number,
	ms = 250,
	opts?: AndroidPortalOptions,
): Promise<void> {
	const id = validateDeviceId(deviceId);
	const { bin, run } = resolveExec(opts);
	const duration = Math.max(50, Math.round(ms));
	await run(bin, [
		"-s",
		id,
		"shell",
		"input",
		"swipe",
		String(Math.max(0, Math.round(x1))),
		String(Math.max(0, Math.round(y1))),
		String(Math.max(0, Math.round(x2))),
		String(Math.max(0, Math.round(y2))),
		String(duration),
	]);
}

export async function androidKey(
	deviceId: string,
	keycodeOrName: string | number,
	opts?: AndroidPortalOptions,
): Promise<void> {
	const id = validateDeviceId(deviceId);
	const key = resolveAndroidKeycode(keycodeOrName);
	const { bin, run } = resolveExec(opts);
	await run(bin, ["-s", id, "shell", "input", "keyevent", key]);
}

export async function androidHome(
	deviceId: string,
	opts?: AndroidPortalOptions,
): Promise<void> {
	await androidKey(deviceId, "KEYCODE_HOME", opts);
}

export async function androidLock(
	deviceId: string,
	opts?: AndroidPortalOptions,
): Promise<void> {
	await androidKey(deviceId, "KEYCODE_POWER", opts);
}

export async function androidType(
	deviceId: string,
	text: string,
	opts?: AndroidPortalOptions,
): Promise<void> {
	const id = validateDeviceId(deviceId);
	const { bin, run } = resolveExec(opts);
	await run(bin, ["-s", id, "shell", "input", "text", escapeAdbInputText(text)]);
}

export async function androidLaunch(
	deviceId: string,
	packageName: string,
	opts?: AndroidPortalOptions,
): Promise<void> {
	const id = validateDeviceId(deviceId);
	const pkg = validatePackageName(packageName);
	const { bin, run } = resolveExec(opts);
	await run(bin, ["-s", id, "shell", "monkey", "-p", pkg, "-c", "android.intent.category.LAUNCHER", "1"]);
}

export async function androidTerminate(
	deviceId: string,
	packageName: string,
	opts?: AndroidPortalOptions,
): Promise<void> {
	const id = validateDeviceId(deviceId);
	const pkg = validatePackageName(packageName);
	const { bin, run } = resolveExec(opts);
	await run(bin, ["-s", id, "shell", "am", "force-stop", pkg]);
}

export async function androidRotate(
	deviceId: string,
	orientation?: "portrait" | "landscape" | "status" | string,
	opts?: AndroidPortalOptions,
): Promise<{ rotation: number; width?: number; height?: number }> {
	const id = validateDeviceId(deviceId);
	const { bin, run } = resolveExec(opts);
	const lower = (orientation ?? "").trim().toLowerCase();

	if (lower === "status") {
		const [sizeRes, rotRes] = await Promise.all([
			run(bin, ["-s", id, "shell", "wm", "size"]).catch(() => ({ stdout: Buffer.alloc(0), stderr: "" })),
			run(bin, ["-s", id, "shell", "settings", "get", "system", "user_rotation"]).catch(() => ({
				stdout: Buffer.from("0"),
				stderr: "",
			})),
		]);
		const sizeText = sizeRes.stdout.toString("utf8");
		const sizeMatch = /(\d+)\s*x\s*(\d+)/.exec(sizeText);
		const rotNum = Number.parseInt(rotRes.stdout.toString("utf8").trim(), 10);
		return {
			rotation: Number.isInteger(rotNum) && rotNum >= 0 && rotNum <= 3 ? rotNum : 0,
			...(sizeMatch ? { width: Number(sizeMatch[1]), height: Number(sizeMatch[2]) } : {}),
		};
	}

	let nextRotation: number;
	if (!lower || lower === "next" || lower === "cw") {
		const rotRes = await run(bin, ["-s", id, "shell", "settings", "get", "system", "user_rotation"]).catch(() => ({
			stdout: Buffer.from("0"),
			stderr: "",
		}));
		const current = Number.parseInt(rotRes.stdout.toString("utf8").trim(), 10);
		nextRotation = Number.isInteger(current) && current >= 0 && current <= 3 ? (current + 1) % 4 : 1;
	} else if (lower === "landscape" || lower === "90" || lower === "1") {
		nextRotation = 1;
	} else if (lower === "180" || lower === "2") {
		nextRotation = 2;
	} else if (lower === "270" || lower === "3") {
		nextRotation = 3;
	} else {
		nextRotation = 0;
	}

	await run(bin, ["-s", id, "shell", "settings", "put", "system", "accelerometer_rotation", "0"]);
	await run(bin, ["-s", id, "shell", "settings", "put", "system", "user_rotation", String(nextRotation)]);
	return { rotation: nextRotation };
}

export async function androidScreenshot(
	deviceId: string,
	opts?: AndroidPortalOptions,
): Promise<string> {
	const id = validateDeviceId(deviceId);
	const { bin, run } = resolveExec(opts);
	const res = await run(bin, ["-s", id, "exec-out", "screencap", "-p"]);
	return res.stdout.toString("base64");
}

export async function androidShutdown(
	deviceId: string,
	opts?: AndroidPortalOptions,
): Promise<void> {
	const id = validateDeviceId(deviceId);
	const { bin, run } = resolveExec(opts);
	await run(bin, ["-s", id, "emu", "kill"]);
}
