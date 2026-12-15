# Workspace Sidebar · 工作区侧栏

在 Paseo 中按 **项目 → 工作区 → Agent 会话** 浏览任务。多台主机分组显示，工作区和会话可以分别命名。支持 Paseo 0.20.0 及以上版本。

<p>
  <img src="assets/screenshots/zh-CN/desktop.png" width="319" alt="桌面端深色侧栏">
  <img src="assets/screenshots/zh-CN/mobile.png" width="290" alt="移动端浅色侧栏">
</p>

## 安装与启用

先在目标主机开启 Paseo 插件功能。插件代码会在客户端和守护进程上运行，安装前请确认来源可信。

### 从本地目录安装

在仓库根目录运行以下命令。Paseo 直接加载 TypeScript 入口，使用插件时无需安装开发依赖。

```sh
paseo plugin install "$PWD"
paseo plugin ls paseo-workspace-sidebar
```

### 从 Git 安装

仓库推送到 GitHub 后，可用以下命令安装。使用其他仓库时，请替换所有者和仓库名。

```sh
paseo plugin install git:wxblue/paseo-workspace-sidebar
```

打开 **设置 → 侧边栏 → 侧边栏视图**，选择 **工作区与会话**。支持切换接口的客户端也可在插件详情页点击「使用此侧栏」。要切回原来的视图，可在侧边栏设置中重新选择。

## 使用

- **查找会话**。在顶部输入项目名、分支名或会话标题。点筛选按钮可组合主机、项目、提供方和状态条件。
- **浏览层级**。点工作区或会话名称打开对应内容。点主机行、项目行或工作区箭头折叠。即使只有一条会话，工作区仍单独占一行。子会话与同一工作区的其他会话并列。
- **查看状态**。图标右下角标记待确认、失败、运行中、后台等待或未读。折叠后，上级显示最需要关注的状态。空闲时隐藏角标。
- **区分主机**。主机行默认使用蓝色背景。右键点击或长按主机行可单独选色，偏好保存在当前设备。选择「蓝色（默认）」即可还原。
- **常用操作**。点击项目、工作区或会话右侧的「…」，可在按钮旁打开上下文菜单。点击菜单外部或按 Esc 关闭。桌面端悬停可直接置顶、重命名或归档。工作区有标题时显示为 `feature/checkout (支付重试)`，清空标题后只显示分支名。没有分支时使用目录名。

<img src="assets/screenshots/zh-CN/host-color.png" width="480" alt="主机背景颜色">

## AI 重命名

悬停时点击星芒，或打开「… → AI 重命名」。会话使用自己的消息。工作区有多条会话时，先选择作为依据的会话。仅有一条时自动采用。生成后直接保存到选中的目标。

<img src="assets/screenshots/zh-CN/ai-rename.png" width="480" alt="选择生成工作区标题的会话">

插件读取所选会话的时间线，跳过工具输出、助手回复、空消息和简单确认，按时间顺序发送最近 10 条有效用户消息，合计最多 3,000 个字符。标题与对话语言一致，最长 40 个字符。请求使用主机的元数据生成配置，未指定时从可用模型中选择。消息可能发送至相应提供方。生成超时、没有有效消息或保存前检测到标题已变更时，会保留现有标题。

重命名请求由提供当前侧栏的插件主机处理。工作区通过 Paseo SDK 保存标题，会话通过主机上的 `paseo agent update` 修改名称。遇到主机不匹配提示时，请从目标主机提供的插件执行操作。若会话改名失败，请检查守护进程能否执行 `paseo`。

## 开发与验证

推荐 Node.js 22.16 或更高版本、npm 和 Git。锁文件使用 npm 官方源。以下命令在仓库根目录执行。

```sh
npm ci --ignore-scripts
npm run typecheck
npm test
npm pack --dry-run --ignore-scripts
```

修改本地目录安装的代码后，运行 `paseo plugin reload paseo-workspace-sidebar`。通过 `paseo plugin ls paseo-workspace-sidebar` 核对路径与运行状态。

### 浏览器集成测试

确保命令行可执行 `paseo` 和 `git`。CI 使用 Paseo CLI 0.21.3。首次运行需安装 Chromium。

```sh
npx playwright install chromium
npm run test:e2e
```

测试会在临时目录启动两个仅监听本机的 Paseo 守护进程，创建示例项目和会话，并用本地测试提供方回答对话与标题请求。测试结束后停止临时进程并清理目录。截图输出至 `test-results/<语言>/`，检查后再复制到 `assets/screenshots/<语言>/`。

- `SIDEBAR_LOCALE` 默认是 `en-US`，设置为 `zh-CN` 可生成中文截图。
- `SIDEBAR_BROWSER` 可设为本机 Chromium 或 Edge 可执行文件的绝对路径，替代 Playwright 下载的浏览器。

## 版本与许可

查看[更新日志](CHANGELOG.md)和 [MIT 许可证](LICENSE)。
