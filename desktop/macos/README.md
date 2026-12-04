# macOS 分享接收组件

销售助手通过 macOS 分享扩展接收用户主动提供的聊天文件。扩展把文件送到本机工作台，成功后显示入箱结果。客户归属和批量分析仍在工作台里确认。

## 本机开发

使用 Xcode 命令行工具构建，输出目录需留有新的 `SalesCopilotReceiver.app` 位置。

```bash
pnpm dev --port 3000
```

另开终端，从项目根目录构建并打开应用。

```bash
copilot_macos_build=$(mktemp -d -t sales-copilot-macos)
bash desktop/macos/build.sh "$copilot_macos_build"
open "$copilot_macos_build/SalesCopilotReceiver.app"
```

构建默认使用本机临时签名。完成后可以在 macOS 的分享设置中启用「销售助手」。先用 Finder 或受控应用分享虚构聊天 ZIP。扩展里选择个人微信或企业微信及工作台端口，点「加入收件箱」。开发验收已在 macOS 系统分享面板完成。微信与企业微信客户端的菜单和实际分享包仍需用测试账号验证。

## 暂存与重试

工作台没启动时，扩展把用户此次分享的文件保存在自己的本机沙盒。退出分享窗口仍能保留待投递文件，下一次打开分享扩展可以看到并重试。已开始提交的文件保留所选来源。收到本机服务回执后清理待投递文件。

默认临时签名下，独立接收组件与分享扩展各用自己的目录。独立组件可以选择文件并重试它自己收到的文件。如果有同一开发团队的签名身份，可构建共享队列版本，使独立组件也显示扩展待投递的文件。

```bash
copilot_macos_signed=$(mktemp -d -t sales-copilot-macos-signed)
COPILOT_CODESIGN_IDENTITY="签名身份名称" \
COPILOT_APP_GROUP="TEAMID1234.com.example.salescopilot" \
bash desktop/macos/build.sh "$copilot_macos_signed"
```

受信签名和 App Group 需要由有权限的开发团队配置。本机暂无可用于验证共享队列的签名身份。[Apple App Group 说明](https://developer.apple.com/documentation/xcode/accessing-app-group-containers)
