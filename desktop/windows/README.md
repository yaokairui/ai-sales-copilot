# Windows 分享接收组件

接收 Windows 系统分享提供的 ZIP、TXT、Markdown 或 CSV。应用把文件暂存在当前用户的本机接收目录，销售选定个人微信或企业微信后提交到本机收件箱。保存的请求可以重试，收到入箱回执后清理暂存文件。

## 构建与验收

在 Windows 10 2004 或更新版本安装 .NET 10 SDK。在项目根目录打开 PowerShell。

```powershell
$env:DOTNET_GENERATE_ASPNET_CERTIFICATE = 'false'
dotnet build desktop/windows/SalesCopilot.Receiver.csproj --configuration Release
```

可以先直接运行构建产物，选取一份虚构聊天 ZIP 验证投递。测试系统分享入口时需要 MSIX。Windows SDK 开发终端里使用 `MakeAppx.exe`。安装项目的 Node 依赖后，在项目根目录执行。

```powershell
$copilotOutput = Join-Path $env:TEMP ('sales-copilot-windows-' + [guid]::NewGuid())
node desktop/windows/build-package.mjs --output $copilotOutput --arch x64
```

macOS 也可使用 .NET 10 和微软 MSIX SDK 的 `makemsix` 生成 Windows 包，沿用同一份清单。构建 SDK 时启用 `--pack`。如果 SDK 或 .NET 不在 PATH，可分别通过 `--packer` 和 `--dotnet` 指定可执行文件。

```bash
copilot_output=$(mktemp -d -t sales-copilot-msix)
node desktop/windows/build-package.mjs --output "$copilot_output/x64" --arch x64 --packer /path/to/makemsix
```

`--arch` 支持 `x64` 和 `arm64`。签名前可用 `--publisher` 设置与签名证书相同的发布者。[Microsoft MSIX SDK](https://github.com/microsoft/msix-packaging)

构建脚本生成未签名 MSIX。安装前由有权限的团队使用匹配发布者的受信任证书签名。Windows 上安装测试包后，在资源管理器分享虚构 ZIP，验证「销售助手」被系统列出并能投递到 `http://127.0.0.1:3000`。再分别用微信和企微的测试账号验证相同流程。[Microsoft Share Target 文档](https://learn.microsoft.com/en-us/windows/apps/develop/windows-integration/integrate-sharesheet-receive)

关闭本机工作台后再投递，文件仍保留在 `%LOCALAPPDATA%\SalesCopilot\Pending`。重新打开接收组件，确认端口并重试。首次发起提交后，文件的来源随待投递记录保存。

开发验收已包含 Windows 可执行文件的交叉编译，以及在本机服务上运行 C# 投递核心，验证断线时保留文件、成功后清理、重试来源和重复回执。已在 macOS 用微软 MSIX SDK 生成和解包 x64、ARM64 两种未签名 MSIX，核对了程序架构、分享声明、图标和包内文件哈希。签名、Windows 安装和系统分享激活仍待验证。
