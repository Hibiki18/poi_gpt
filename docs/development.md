# 开发与发布

想直接使用插件，请查看 [安装教程](../README.md#安装)。本页介绍从源码构建、验证、发布 npm 包和制作离线包的流程。

## 从源码构建

在 Windows 上安装 Node.js 24、npm 和 Git。在 PowerShell 中运行以下命令。

```powershell
git clone https://github.com/Hibiki18/poi_gpt.git
cd poi_gpt
npm.cmd ci
npm.cmd test
```

`npm.cmd test` 会先构建面板再运行单元测试。单独构建请用 `npm.cmd run build`。构建产物为 `lib/panel.js`，运行时的 React 和品牌图标由 poi 提供。不要将开发用的 `node_modules` 复制到插件目录。

## 连接 poi 开发环境

面板测试和打包需要 poi 12.0.1 的 `resources/app.asar`。脚本会尝试常见的 Windows 安装位置。找不到时，在当前 PowerShell 窗口设置 `POI_HOME` 为含 `poi.exe` 的文件夹，或设置 `POI_ASAR` 为归档文件的完整路径。两者同时设置时优先使用 `POI_ASAR`。

```powershell
$env:POI_HOME = Read-Host '请输入 poi.exe 所在文件夹的完整路径'
npm.cmd run check:poi
npm.cmd run package
```

| 命令 | 用途及依赖 |
| --- | --- |
| `npm.cmd run check:poi` | 从 poi 读取加载器，使用模拟配置、Redux 和 jsdom 验证导入、启停、数据更新和再次启用。 |
| `npm.cmd run check:ui` | 使用 Edge 和模拟数据检查面板交互、深浅主题和窄窗口，输出离线预览及截图到 `artifacts/<版本号>/`。 |
| `npm.cmd run check:window` | 使用完整的 Windows 版 poi 运行时和原版窗口组件，验证拆出、关闭重开、收回、草稿与正在生成的回复。 |
| `npm.cmd run check:encryption` | 使用隔离的 Electron 运行时和模拟数据，验证会话与内置日志的加密保存、重启恢复及清空。 |
| `npm.cmd run check:codex` | 需要 Codex CLI。使用临时配置和回环模拟服务检查模型、工具调用、续聊及流式输出。 |
| `npm.cmd run check:plugins` | 适配回归测试需要全部 15 个插件。可将 `POI_PLUGIN_DIR` 指向其 `node_modules` 目录。只核对清单和静态表，用模拟资料执行查询。 |
| `npm.cmd run check:quest` | 联网访问公开 Wiki，核对 B214 和 6-4 分歧表，使用模拟提督和库存。 |
| `npm.cmd run refresh:data` | 联网刷新 `src/reference-data.js`。此命令会更改源码，发布前要检查数据差异、来源及许可声明，并重新执行测试。 |

## 插件结构

- 依照 [poi 的插件元数据说明](https://dev.poi.moe/docs/plugin/meta-fields)，包名为 `poi-plugin-gpt`。插件 ID 与包名相同，名称为 **poi GPT**。`package.json` 的 `main` 指向 [index.js](../index.js)。
- [插件生命周期](https://dev.poi.moe/docs/plugin/life-cycle)对应入口中的 `pluginDidLoad`、`reactClass` 和 `pluginWillUnload`。插件启用时创建会话，标签页和独立窗口共用该会话。停用时释放事件监听、查询和 Codex 连接。入口保留 CommonJS 静态命名导出，以便宿主动态导入。
- 针对 poi 12.0.1 的实现细节请查阅 [插件发现与加载](https://github.com/poooi/poi/blob/v12.0.1/views/services/plugin-manager/index.ts)、[元数据解析](https://github.com/poooi/poi/blob/v12.0.1/views/services/plugin-manager/read-plugin.tsx) 和 [生命周期实现](https://github.com/poooi/poi/blob/v12.0.1/views/services/plugin-manager/lifecycle.ts)。该版本支持图标数组，插件沿用宿主提供的 Font Awesome 品牌图标。
- [Codex 桥接层](../src/codex.js)通过标准输入输出与 [Codex App Server](https://developers.openai.com/codex/app-server/) 通信。使用临时线程和受限的 `poi` 工具集合。版本兼容性依赖动态工具和历史消息接口。回归测试覆盖 Codex CLI 0.177.1、0.177.3。

## 本地部署与回退

以下操作会更改 Windows 默认 poi 数据目录中的插件文件。使用自定义数据目录时，请按 [手动安装步骤](../README.md#安装) 操作。

| 命令 | 作用 |
| --- | --- |
| `npm.cmd run deploy` | 构建并安装到 `plugins-extra/node_modules`。更新时备份旧版，输出备份编号。 |
| `npm.cmd run remove:poi` | 将现有插件移入备份目录，保留用户数据。 |
| `node tools/deploy.cjs --restore <备份编号>` | 从 `poi-plugin-gpt/deploy-backups` 恢复指定版本。 |

## 发布到 npm

按 [poi 插件发布指南](https://dev.poi.moe/docs/guides/publishing) 使用 `poi-plugin-` 前缀，保持 `package.json`、锁文件与 GitHub Release 版本一致。poi 安装时跳过脚本，`npm pack` 会通过 `prepack` 提前构建 `lib/panel.js`。从项目根目录运行以下命令，使用空目录模拟安装。

```powershell
npm.cmd test
if ($LASTEXITCODE -ne 0) { throw '测试失败' }
$pkg = Get-Content -Raw -Encoding UTF8 package.json | ConvertFrom-Json
$dir = New-Item -ItemType Directory -Path (Join-Path 'artifacts' ([guid]::NewGuid().ToString())) -Force
npm.cmd pack --pack-destination $dir.FullName
if ($LASTEXITCODE -ne 0) { throw '打包失败' }
$file = Join-Path $dir.FullName "$($pkg.name)-$($pkg.version).tgz"
npm.cmd install --prefix $dir.FullName --ignore-scripts --no-audit --no-fund $file
if ($LASTEXITCODE -ne 0) { throw '安装失败' }
node tools/check-poi.cjs --npm (Join-Path $dir.FullName "node_modules/$($pkg.name)")
if ($LASTEXITCODE -ne 0) { throw '插件加载验证失败' }
npm.cmd publish $file --dry-run --access public --tag latest
```

所有检查通过后，确认清单只含 `package.json`、`README.md`、`index.js`、`lib/panel.js` 和 `src/*.js`。维护者可用 `npm.cmd whoami` 核对账号，在同一窗口执行 `npm.cmd publish $file --access public --tag latest` 发布刚核验的稳定版。按 npm 的提示完成身份验证。预发布版本请改用 `--tag beta`。发布后用 `npm.cmd view poi-plugin-gpt dist-tags` 核对版本。

## 制作 GitHub Release

1. 保持 `package.json` 与锁文件中的版本一致，更新 README 下载链接，运行测试。
2. 执行 `npm.cmd run package`。脚本使用 Windows 自带的 `tar.exe` 生成 [poi 发布指南](https://dev.poi.moe/docs/guides/publishing) 建议的 `.tar.gz` 和便于 Windows 解压的 `.zip`，以及各自的 SHA-256 校验文件。
3. 脚本会解压两种格式，逐文件校验并调用 poi 加载器。两者顶层都是 `poi-plugin-gpt/`，只包括插件运行所需文件。发布时将两个安装包和两个校验文件附在同一版本的 Release 下。
4. GitHub 自动生成的源码压缩包不含编译后的面板。手动解压时请选择 Release 附件中的离线包。npm 的 `.tgz` 内部使用 `package/` 目录，交给安装器处理。

如果需要核对下载的文件，可在下载目录中运行 `Get-FileHash -Algorithm SHA256 -LiteralPath .\poi-plugin-gpt-0.7.1.zip`，与同名 `.sha256` 文件的首列比较。
