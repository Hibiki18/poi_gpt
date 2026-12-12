# poi GPT

在 [poi 浏览器](https://github.com/poooi/poi) 里用中文询问《舰队 Collection》网页版的任务、舰队和装备。插件连接 Codex CLI，能按需读取当前提督的资料，给出可用编成，也能在你确认后调整部分 poi 设置。

**[npm 安装](https://www.npmjs.com/package/poi-plugin-gpt)** · **[下载 v0.7.1 ZIP](https://github.com/Hibiki18/poi_gpt/releases/download/v0.7.1/poi-plugin-gpt-0.7.1.zip)** · [下载 tar.gz](https://github.com/Hibiki18/poi_gpt/releases/download/v0.7.1/poi-plugin-gpt-0.7.1.tar.gz) · [最新版本](https://github.com/Hibiki18/poi_gpt/releases/latest) · [使用指南](https://github.com/Hibiki18/poi_gpt/blob/main/docs/guide.md) · [开发与测试](https://github.com/Hibiki18/poi_gpt/blob/main/docs/development.md) · [反馈问题](https://github.com/Hibiki18/poi_gpt/issues)

| 提问与选择模型 | 查看查询进度 | 核对任务条件 |
| :---: | :---: | :---: |
| <img src="https://raw.githubusercontent.com/Hibiki18/poi_gpt/main/docs/images/panel.png" alt="聊天面板和母港状态入口" width="265"> | <img src="https://raw.githubusercontent.com/Hibiki18/poi_gpt/main/docs/images/wiki-dark.png" alt="查询 B214 的资料来源和实时状态" width="265"> | <img src="https://raw.githubusercontent.com/Hibiki18/poi_gpt/main/docs/images/planning.png" alt="在本地资料中查看任务规划" width="265"> |

截图使用模拟数据。可选模型和思考强度取决于你的 Codex 配置。

## 安装

适用于 **Windows 桌面版 poi**，最低版本为 [12.0.1](https://github.com/poooi/poi/releases/tag/v12.0.1)。基础查询无需安装其他 poi 插件。聊天需要可用的 Codex CLI 和模型服务。

### 1. 准备 Codex CLI

如果在命令提示符（CMD）中运行 `codex` 已能收到目标模型的回复，可以直接进入第 2 步。首次安装请参考 [Codex CLI 官方指南](https://developers.openai.com/codex/cli/)。已安装 Node.js 和 npm 的用户也可以在 CMD 中运行以下命令。

```bat
npm install -g @openai/codex
codex --version
```

使用 **ChatGPT 账号**时，运行 `codex login` 并按提示登录，再用 `codex login status` 检查登录状态。

#### 第三方模型接入 Codex

poi GPT 使用本机 Codex CLI 的模型配置。请按你持有的 API Key 选择对应的官方教程。修改前建议备份 `%USERPROFILE%\.codex\config.toml`。

| 模型 | 官方接入教程 | 配置提示 |
| --- | --- | --- |
| DeepSeek | [将 DeepSeek 接入 Codex](https://api-docs.deepseek.com/zh-cn/quick_start/agent_integrations/codex/) | 提供 Windows 配置脚本和手动配置步骤。 |
| 通义千问（Qwen） | [在 Codex 中使用阿里云百炼模型](https://help.aliyun.com/zh/model-studio/codex) | Token Plan 和按量计费各有配置示例。Coding Plan 示例要求旧版 Codex。 |
| Kimi | [Kimi 开放平台](https://platform.kimi.com/docs/guide/codex-kimi) · [Kimi Code](https://www.kimi.com/code/docs/third-party-tools/codex.html) | 按创建 API Key 的平台选择教程。 |
| MiniMax | [在 Codex 中使用 MiniMax](https://platform.minimax.cn/docs/m-plan/codex) | 可用配置向导或手动配置。想切换思考强度时，请查看教程中的模型目录设置。 |

配置后，在终端运行 `codex`，确认模型名称并发送一句「你好」。收到回复后，完全退出并重启 poi。如果只在当前终端临时设置了环境变量，请从同一终端启动 poi。请勿将 API Key 粘贴到聊天框。

### 2. 安装 poi GPT

#### 通过 poi 安装（推荐）

如果之前手动装过，请先完全退出 poi，把数据目录下的 `plugins-extra\node_modules\poi-plugin-gpt` 文件夹移到插件目录外备份，再重新打开 poi。手动版优先加载，同时保留两份会影响更新。

1. 在 poi 打开「设置 → 扩展程序」，找到「直接从 npm 服务器安装」。
2. 输入下面的包名，点击「安装」。无需在终端运行 `npm install`。

```text
poi-plugin-gpt
```

如需指定版本，可输入 `poi-plugin-gpt@0.7.1`。如果提示找不到包，镜像可能尚未同步。可在「设置 → 基本设置 → 插件 → npm 服务器」选择 `npmjs (US)` 后重试，或使用下面的离线包。

#### 通过 GitHub 离线安装

1. 完全退出 poi，包括系统托盘中的后台实例。
2. 在 [Releases](https://github.com/Hibiki18/poi_gpt/releases/latest) 的 **Assets** 下选择 `poi-plugin-gpt-版本号.zip` 或 `.tar.gz`。两者内容相同，下载一个即可。GitHub 自动生成的 `Source code` 需要自行构建，不能直接安装。
3. 按 `Win + R`，输入 `%APPDATA%\poi` 后回车。依次打开 `plugins-extra` 和 `node_modules`，缺少哪一层就新建哪一层。若使用自定义数据目录，请从对应的 poi 数据目录开始。
4. 解压安装包，把里面的 **整个 `poi-plugin-gpt` 文件夹** 放进 `node_modules`。打开该文件夹应直接看到 `package.json` 和 `index.js`。

```text
poi/
└── plugins-extra/
    └── node_modules/
        └── poi-plugin-gpt/
            ├── package.json
            ├── index.js
            ├── lib/
            │   └── panel.js
            └── src/
```

两种安装方式任选一种。已通过 poi 安装的用户，请先在「扩展程序」中删除 npm 版，再切换到离线包。

### 3. 启动并验证

打开「设置 → 扩展程序」，确认 **poi GPT** 已启用，点击插件图标。顶部显示「已连接」表示插件已连上 Codex CLI。先发送一句「只回复连接成功」，收到回复即可确认模型服务可用。

> [!IMPORTANT]
> 资料预览在 poi 内完成。发送消息后，你的问题、续聊所需的历史问答和按权限查询的资料可能交给 Codex 配置的模型服务。请勿输入账号密码、Cookie、令牌或带认证参数的链接。可在右上角「连接与权限」管理读取范围。

## 第一次使用

1. **刷新资料。** 在游戏里返回母港，再打开「任務」并翻到要查询的任务页。点击输入框左下角的母港状态，选择「poi · 游戏资料 → 任务规划」，先核对已接任务。
2. **提问。** 在聊天页输入任务编号和目标海域。按 `Enter` 发送，`Shift + Enter` 换行。下方的示例可以直接复制。
3. **核对依据。** 点击消息下方的查询进度，查看用了哪些资料、匹配到多少条记录，以及是否有查询失败。资料过期时，返回游戏刷新对应页面再追问。

> 帮我规划任务 B214 的 6-4 编成。先核对旗舰、编成限制和胜利条件，再按我的舰娘和空闲装备列出候选。请保留日文舰名，标明资料缺口。

| 想做什么 | 可以这样问 |
| --- | --- |
| 合并任务 | 哪些已接任务可以一起推进？按海域分组，列出还差的次数。 |
| 检查舰队 | 第一舰队里谁还要补给、入渠或恢复疲劳？ |
| 规划改修 | 今天有哪些闲置装备能改修？列出辅助舰和消耗，按日服时间计算。 |
| 调整通知 | 帮我把远征通知改为提前 60 秒，保留当前音量。 |

游戏资料只读。插件不会执行出击、接取任务或更改游戏编成。修改 poi 设置前会展示变更清单，确认后才应用。

## 常用操作

| 功能 | 入口和行为 |
| --- | --- |
| 模型和思考强度 | 点击输入框右下角的模型名，选择模型和可用档位，下一条消息生效。 |
| 独立窗口 | 点击右上角最右侧的向外箭头拆出，点击同一位置收回。切换时保留草稿和正在生成的回复。 |
| 历史会话 | 点击时钟图标搜索、继续或删除会话。要在重启后恢复，打开「连接与权限 → 会话与历史 → 会话持久化」。 |
| 查询其他插件 | 点击数据库图标选择已启用的插件。支持任务信息、航海日志、编成日记等 [15 个插件](https://github.com/Hibiki18/poi_gpt/blob/main/docs/guide.md#第三方插件)。 |
| 联网查询 | 任务 Wiki 和海域攻略默认开启，可分别关闭。说「不要联网」可跳过本轮 Wiki 查询，聊天仍会使用模型服务。 |
| 撤销设置修改 | 在「连接与权限」底部点击「撤销上次设置修改」，预览并确认。仅支持最近一次修改。 |

## 常见问题

| 现象 | 先检查这里 |
| --- | --- |
| 插件列表里找不到 poi GPT | 检查 poi 版本和安装结果。离线安装时对照上面的目录树，确认 `lib/panel.js` 存在。完全退出 poi 后再启动。 |
| 提示找不到 Codex | 按安装步骤检查 CLI。插件需要能找到原生 `codex.exe`。若使用自定义安装目录，请将该程序所在目录加入 Windows 的 `PATH`，再重启 poi。 |
| 已连接但没有回复 | 在终端运行 `codex` 并发送一条简单消息。核对登录、模型可用性、网络和用量，再到「连接与权限」重新连接。 |
| 任务、舰娘或装备为空 | 返回母港，打开对应游戏页面，再点资料页右上角的刷新按钮。空列表也可能表示资料尚未加载。 |
| 重启后没有聊天记录 | 持久化默认关闭。开启后还需返回母港确认提督。不同提督的记录分开保存。 |

## 更新和卸载

- **通过 poi 安装** — 打开「设置 → 扩展程序」，点击「检查更新」，再选择 poi GPT 的可用更新。卸载时点击该行的「删除」。
- **离线安装** — 完全退出 poi，把旧的 `poi-plugin-gpt` 文件夹移到插件目录外备份即可卸载。更新时放入新版，回退时移出新版并放回备份。

卸载会保留已保存的会话、航海日志和已确认的设置。如需清理，先在插件内按提督清空历史和内置日志，必要时撤销最近一次设置修改。

更多说明见 [数据、权限与第三方插件](https://github.com/Hibiki18/poi_gpt/blob/main/docs/guide.md) 和 [源码构建与测试](https://github.com/Hibiki18/poi_gpt/blob/main/docs/development.md)。反馈问题时请提供版本、复现步骤和脱敏后的报错。

本项目是面向《舰队 Collection》网页版的第三方插件，与游戏运营方、poi 和 OpenAI 无隶属关系。
