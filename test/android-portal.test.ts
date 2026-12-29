import assert from "node:assert/strict";
import test from "node:test";
import {
	androidKey,
	androidLaunch,
	androidRotate,
	androidScreenshot,
	androidSnapshot,
	androidSwipe,
	androidTap,
	androidType,
	listAndroidDevices,
	parseAdbDevicesOutput,
	parseUiAutomatorXml,
	validateDeviceId,
	validatePackageName,
	type AndroidExecutor,
} from "../src/main/android-portal.ts";

test("parseAdbDevicesOutput extrai id, state, model, product e transportId", () => {
	const raw = [
		"List of devices attached",
		"* daemon started successfully",
		"emulator-5554\tdevice product:sdk_gphone64_x86_64 model:sdk_gphone64_x86_64 transport_id:1",
		"ABC12345\tunauthorized transport_id:2",
	].join("\n");

	const devices = parseAdbDevicesOutput(raw);
	assert.equal(devices.length, 2);
	assert.deepEqual(devices[0], {
		id: "emulator-5554",
		state: "device",
		product: "sdk_gphone64_x86_64",
		model: "sdk_gphone64_x86_64",
		transportId: "1",
	});
	assert.deepEqual(devices[1], {
		id: "ABC12345",
		state: "unauthorized",
		transportId: "2",
	});
});

test("parseUiAutomatorXml gera refs @e1..@eN com centro das bounds", () => {
	const xml = `<?xml version="1.0" encoding="UTF-8"?>
<hierarchy rotation="0">
  <node text="" content-desc="" resource-id="" class="android.widget.FrameLayout" bounds="[0,0][1080,2400]" clickable="false">
    <node text="Entrar" content-desc="Botão Entrar" resource-id="com.app:id/btn_login" class="android.widget.Button" bounds="[100,200][300,260]" clickable="true" />
    <node text="Configurações &amp; Mais" content-desc="" resource-id="com.app:id/cfg" class="android.widget.TextView" bounds="[0,300][200,360]" clickable="false" />
  </node>
</hierarchy>`;

	const elements = parseUiAutomatorXml(xml);
	assert.equal(elements.length, 2);
	assert.deepEqual(elements[0], {
		ref: "@e1",
		text: "Entrar",
		contentDesc: "Botão Entrar",
		resourceId: "com.app:id/btn_login",
		className: "android.widget.Button",
		bounds: "[100,200][300,260]",
		x: 200,
		y: 230,
		clickable: true,
	});
	assert.equal(elements[1]?.ref, "@e2");
	assert.equal(elements[1]?.text, "Configurações & Mais");
	assert.equal(elements[1]?.x, 100);
	assert.equal(elements[1]?.y, 330);
});

test("validações rejeitam deviceId e packageName maliciosos contra injeção de flags", async () => {
	assert.throws(() => validateDeviceId("-e"), /inválido/i);
	assert.throws(() => validateDeviceId("emu;rm -rf /"), /inválido/i);
	assert.throws(() => validatePackageName("-p"), /inválido/i);
	assert.throws(() => validatePackageName("com.app;whoami"), /inválido/i);

	const dummyExec: AndroidExecutor = async () => ({ stdout: Buffer.alloc(0), stderr: "" });
	await assert.rejects(() => androidTap("--evil", 10, 20, { executor: dummyExec }), /inválido/i);
	await assert.rejects(() => androidLaunch("emulator-5554", "pkg com espaco", { executor: dummyExec }), /inválido/i);
});

test("funções adb invocam executor com argumentos exatos sem shell", async () => {
	const calls: Array<{ bin: string; args: string[] }> = [];
	const executor: AndroidExecutor = async (bin, args) => {
		calls.push({ bin, args });
		if (args[0] === "devices") {
			return { stdout: Buffer.from("List of devices attached\nemulator-5554 device model:Pixel\n"), stderr: "" };
		}
		if (args.includes("cat")) {
			return {
				stdout: Buffer.from('<node text="OK" content-desc="" resource-id="" class="Button" bounds="[10,20][30,40]" clickable="true" />'),
				stderr: "",
			};
		}
		if (args.includes("screencap")) {
			return { stdout: Buffer.from("PNGDATA"), stderr: "" };
		}
		return { stdout: Buffer.alloc(0), stderr: "" };
	};

	const devices = await listAndroidDevices({ executor });
	assert.equal(devices[0]?.id, "emulator-5554");

	const snap = await androidSnapshot("emulator-5554", { executor });
	assert.equal(snap.elements[0]?.ref, "@e1");
	assert.equal(snap.elements[0]?.x, 20);
	assert.equal(snap.elements[0]?.y, 30);

	await androidTap("emulator-5554", 123, 456, { executor });
	await androidSwipe("emulator-5554", 10, 20, 30, 40, 300, { executor });
	await androidKey("emulator-5554", "home", { executor });
	await androidType("emulator-5554", "ola mundo", { executor });
	await androidType("emulator-5554", "a$(id)`whoami`\r\nb", { executor });
	const shot = await androidScreenshot("emulator-5554", { executor });
	assert.equal(Buffer.from(shot, "base64").toString("utf8"), "PNGDATA");

	assert.ok(calls.some((c) => c.args.join(" ") === "-s emulator-5554 shell input tap 123 456"));
	assert.ok(calls.some((c) => c.args.join(" ") === "-s emulator-5554 shell input keyevent KEYCODE_HOME"));
	assert.ok(calls.some((c) => c.args.join(" ") === "-s emulator-5554 shell input text ola%smundo"));
	assert.ok(
		calls.some((c) => c.args.join(" ") === "-s emulator-5554 shell input text a\\$\\(id\\)\\`whoami\\`%sb"),
	);
});

test("android-portal escapa metacaracteres extras, limpa XML temporário, lida com '>' em XML e suporta rotate", async () => {
	// XML contendo '>' literal dentro de atributo text
	const trickyXml = `<hierarchy><node text="2 > 1 &amp; OK" content-desc="" resource-id="id/gt" class="TextView" bounds="[0,0][100,40]" clickable="true" /></hierarchy>`;
	const parsed = parseUiAutomatorXml(trickyXml);
	assert.equal(parsed.length, 1);
	assert.equal(parsed[0]?.text, "2 > 1 & OK");
	assert.equal(parsed[0]?.x, 50);
	assert.equal(parsed[0]?.y, 20);

	const calls: string[][] = [];
	const executor: AndroidExecutor = async (_bin, args) => {
		calls.push(args);
		if (args.includes("cat")) {
			return { stdout: Buffer.from(trickyXml), stderr: "" };
		}
		if (args.includes("wm") && args.includes("size")) {
			return { stdout: Buffer.from("Physical size: 1080x2400\n"), stderr: "" };
		}
		if (args.includes("get") && args.includes("user_rotation")) {
			return { stdout: Buffer.from("1\n"), stderr: "" };
		}
		return { stdout: Buffer.alloc(0), stderr: "" };
	};

	await androidType("emulator-5554", "#*?[]~!{}\tfin", { executor });
	const typeCall = calls.find((c) => c.includes("text"));
	assert.ok(typeCall);
	assert.equal(typeCall.at(-1), "\\#\\*\\?\\[\\]\\~\\!\\{\\}%sfin");

	await androidSnapshot("emulator-5554", { executor });
	const dumpCall = calls.find((c) => c.includes("dump"));
	const rmCall = calls.find((c) => c.includes("rm"));
	assert.ok(dumpCall);
	assert.ok(rmCall);
	const remoteXmlPath = dumpCall.at(-1)!;
	assert.match(remoteXmlPath, /^\/sdcard\/orq-ui-[a-z0-9-]+\.xml$/);
	assert.deepEqual(rmCall, ["-s", "emulator-5554", "shell", "rm", "-f", remoteXmlPath]);

	const status = await androidRotate("emulator-5554", "status", { executor });
	assert.deepEqual(status, { rotation: 1, width: 1080, height: 2400 });

	const cw = await androidRotate("emulator-5554", undefined, { executor });
	assert.deepEqual(cw, { rotation: 2 });
	assert.ok(
		calls.some((c) => c.join(" ") === "-s emulator-5554 shell settings put system user_rotation 2"),
	);
});
