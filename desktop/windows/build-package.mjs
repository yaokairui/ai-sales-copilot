import { spawn } from "node:child_process";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { basename, dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import sharp from "sharp";

const source = dirname(fileURLToPath(import.meta.url));
const unsignedTestOid = "OID.2.25.311729368913984317654407730594956997722=1";

function run(command, args, env = process.env) {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, { stdio: "inherit", env });
    child.once("error", (cause) => reject(new Error(`无法运行 ${command}。请检查工具路径。`, { cause })));
    child.once("exit", (code, signal) => {
      if (code === 0) resolve();
      else reject(new Error(`${basename(command)} 执行失败（${signal ?? code}）。`));
    });
  });
}

const escapePublisher = (value) => value.replace(/[&"<>]/g, (character) => ({
  "&": "&amp;", '"': "&quot;", "<": "&lt;", ">": "&gt;",
})[character]);

async function build() {
  const { values } = parseArgs({ options: {
    output: { type: "string" },
    arch: { type: "string", default: "x64" },
    publisher: { type: "string", default: "CN=AI Sales Copilot" },
    "unsigned-test": { type: "boolean", default: false },
    dotnet: { type: "string", default: "dotnet" },
    packer: { type: "string", default: process.platform === "win32" ? "MakeAppx.exe" : "makemsix" },
  } });
  if (!values.output) throw new Error("请指定一个新的 --output 目录。");
  if (!["x64", "arm64"].includes(values.arch)) throw new Error("--arch 只能是 x64 或 arm64。");
  if (!values.publisher.trim() || /[\u0000-\u001f]/u.test(values.publisher)) {
    throw new Error("--publisher 必须是有效的 Windows 包发布者。");
  }
  const tool = basename(values.packer).toLowerCase().replace(/\.exe$/u, "");
  if (!["makeappx", "makemsix"].includes(tool)) throw new Error("--packer 必须指向 MakeAppx 或 makemsix。");

  const output = resolve(values.output);
  await mkdir(dirname(output), { recursive: true });
  await mkdir(output).catch((cause) => {
    if (cause.code === "EEXIST") throw new Error("输出目录已存在，请指定新目录。", { cause });
    throw cause;
  });
  const layout = join(output, "package-layout");
  const artifacts = join(output, "artifacts");
  await run(values.dotnet, ["publish", join(source, "SalesCopilot.Receiver.csproj"), "--configuration", "Release",
    "--runtime", `win-${values.arch}`, "--self-contained", "--output", layout, "--artifacts-path", artifacts], {
    ...process.env,
    DOTNET_GENERATE_ASPNET_CERTIFICATE: "false",
    DOTNET_CLI_TELEMETRY_OPTOUT: "1",
  });

  const unsignedTest = values["unsigned-test"];
  const publisher = unsignedTest ? `${values.publisher.trim()}, ${unsignedTestOid}` : values.publisher.trim();
  const manifestTemplate = await readFile(join(source, "AppxManifest.xml"), "utf8");
  const manifest = (unsignedTest ? manifestTemplate.replaceAll("销售助手", "销售助手（测试）") : manifestTemplate)
    .replace('ProcessorArchitecture="x64"', `ProcessorArchitecture="${values.arch}"`)
    .replace('Publisher="CN=AI Sales Copilot"', () => `Publisher="${escapePublisher(publisher)}"`);
  await writeFile(join(layout, "AppxManifest.xml"), manifest);
  const assets = join(layout, "Assets");
  await mkdir(assets);
  const icon = join(source, "../../src/app/icon.png");
  await Promise.all([
    ["StoreLogo.png", 50], ["Square150x150Logo.png", 150], ["Square44x44Logo.png", 44],
  ].map(([filename, size]) => sharp(icon).resize(size, size).png().toFile(join(assets, filename))));

  const packageFile = join(output, `SalesCopilotReceiver${unsignedTest ? "-test" : ""}-${values.arch}.msix`);
  const flags = tool === "makeappx" ? ["/d", "/p"] : ["-d", "-p"];
  await run(values.packer, ["pack", flags[0], layout, flags[1], packageFile]);
  console.log(packageFile);
}

build().catch((error) => {
  console.error(error.message);
  process.exitCode = 1;
});
