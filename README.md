# Task Pilot · Magpie 多模型任务路由与思考强度

Task Pilot 是 Magpie 的任务路由插件。它让同一个客户端入口 `group/task-pilot` 根据当前任务自动切换到不同模型与思考强度（reasoning effort），把构思、调研、编辑、前端、后端、排错、测试、审核、文档和通用任务分配给更合适的模型。

它面向已经使用 Magpie 网关的编程场景：客户端（例如 OpenCode）只需要选择一次入口模型，之后照常发任务；在 Magpie 的插件标签页里可以随时调整每种任务使用的模型和强度。

- 入口模型：OpenCode 中显示为 `magpie/group/task-pilot`，其他客户端使用 `group/task-pilot`。
- 适用 Magpie：`>= 0.1.6743`（实际验证版本 0.1.6743）。
- 运行时依赖：无第三方 npm 依赖，使用 Magpie 内置中间件、插件页面、插件宿主和 Node/Bun 标准库。
- 当前版本：`1.3.0`。

---

## 目录

- [参考项目与设计来源](#参考项目与设计来源)
- [核心特性](#核心特性)
- [工作原理](#工作原理)
- [角色分工与默认推荐](#角色分工与默认推荐)
- [安装、升级与卸载](#安装升级与卸载)
- [使用说明](#使用说明)
- [双模型复核（可选）](#双模型复核可选)
- [配置项说明](#配置项说明)
- [适用平台与客户端](#适用平台与客户端)
- [常见问题](#常见问题)
- [项目结构](#项目结构)
- [开发与测试](#开发与测试)
- [已知限制](#已知限制)

---

## 参考项目与设计来源

Task Pilot 的职责划分和交互方式参考了以下开源项目与文档，但不复制它们的运行时代码：

### oh-my-claudecode（OMC）

- 项目：<https://github.com/Yeachan-Heo/oh-my-claudecode>
- 借鉴内容：
  - 多种专职角色分工：架构/规划、执行、测试、审核等。
  - 按任务复杂度为不同角色配置不同档位的推理强度。
  - 用阶段化的规划、执行、验证、审核流水线组织工作，而不是让一个模型处理所有环节。
  - 文档中的模型 × 角色搭配思路。
- 本插件的差异：Task Pilot 不启动多代理进程，也不替代客户端 Agent 的编排。它利用客户端原本就会发送的计划更新和对话历史，在 Magpie 网关层改变下一次请求使用的模型和思考强度。

### oh-my-openagent（OmO）

- 项目：<https://github.com/code-yeongyu/oh-my-openagent>
- 借鉴内容：
  - 按任务类别（category）映射模型，而不是只配一个全局模型。
  - 不同类别可以指向不同的模型或模型链，必要时使用更便宜/更快的模型处理简单环节。
  - 执行模型与审核模型分开的复核思路。
- 本插件的差异：类别、回退组和复核组都通过 Magpie 原生能力承接；插件自身只负责识别任务、选择角色与设置思考强度。

### magpie-armor

- 项目：<https://github.com/hg552/magpie-armor>
- 借鉴内容：
  - 插件标签页的视觉与交互布局：顶部状态栏、页内标签、双栏设置区、搜索型浮动模型选择器。
  - 页面与插件本机服务分离的模式：Magpie 标签页先加载引导页，再跳转到插件自己的回环服务页面；通过页面内令牌校验接口请求。
- 本插件的差异：Task Pilot 只提供任务路由和思考强度配置，不修改提示词内容，也不做请求重写重试。

### Magpie 插件接口

- 文档：<https://usemagpie.ai/docs/plugins#middleware>
- 使用的能力：
  - 网关 JS 中间件 `onRequest` 与 `ctx.options`。
  - 插件页面 `magpie.page`、`magpie.page.service`、页面桥接与 `magpie.options`。
  - 插件宿主入口（`main`）运行本机页面服务。
  - Magpie 原生路由组（`group/*`）、成员思考强度后缀和 `review` 复核。

---

## 核心特性

- **10 种任务分工**：构思与架构、代码调研、编辑与重构、前端开发、后端开发、排错与修复、测试与验证、代码审核、文档编写、通用任务。
- **每个分工独立配置模型与思考强度**：可选模型和强度档位来自 Magpie 当前模型目录，包含 Armor 等供应商下未暴露的 `not shown` 模型。
- **模型选择器**：支持搜索、按供应商分组、查看支持的强度档位数量，也可以直接输入自定义 `provider/model` 或 `group/id`。
- **本地规则预览**：输入一条任务即可看到命中的分工、依据、目标模型与思考强度，不发起任何模型请求，不消耗额度。
- **自动保存与热生效**：页面修改自动写回插件选项，无需重启 Magpie 或客户端；网关中间件在约 1–2 秒内读取新配置。
- **右上角刷新**：重新扫描 Magpie 当前已安装供应商的全部可见模型以及 `not shown` 未暴露模型，更新名称、分组和思考强度档位；不需要执行命令行或重启 Magpie。
- **标签强制指定**：在消息开头写 `[前端]`、`[review]` 等标签可直接指定本轮任务分工，优先级高于自动分类和计划步骤。
- **跟随计划切换**：可选读取 OpenCode / Codex 等客户端的待办计划（`update_plan`、`TodoWrite`、`todo_write`），按当前唯一进行中的步骤自动切换模型和强度。
- **多协议支持**：Chat Completions、Responses、Anthropic Messages、Gemini `generateContent`。
- **可选双模型复核**：通过 Magpie 原生 `review` 组让第二个模型复核最终答复。
- **完整回退**：单模型和路由组都可以作为分工目标；角色留空或无效时依次回退到通用模型和入口组。

---

## 工作原理

### 整体架构

```text
OpenCode / 其他客户端
        │  请求模型 = group/task-pilot
        ▼
Magpie 网关 ──► Task Pilot 中间件（router.mjs / page/engine.js）
        │               │
        │               ├─ 识别任务角色（标签 / 计划步骤 / 中英文规则）
        │               ├─ 选择该角色的模型与思考强度
        │               └─ 改写本次请求的 model / 思考强度字段
        ▼
Magpie 路由 / 供应商 / 实际模型

Magpie 侧栏「任务路由」标签页
        │  引导页跳转（携带主题）
        ▼
Task Pilot 本机服务（127.0.0.1:3438，仅回环）
        ├─ 提供页面（page/ui.html + app.js + engine.js + style.css）
        ├─ GET/POST /api/options：读写 plugins.json 中本插件的选项
        └─ POST /api/refresh：重新扫描 Magpie 模型目录并写回选项
```

### 请求路由流程

1. **只接管入口模型**
   中间件只处理 `body.model === "group/task-pilot"` 且客户端原本选择的也是该入口的请求。直接选择具体模型、或前面已有中间件改写模型时，Task Pilot 不介入。关闭「自动选模」时入口组按 Magpie 自身顺序路由。

2. **提取本轮用户消息**
   从请求消息中向前查找最新有效用户文本，跳过工具返回、助手回复和单独的「继续 / continue / 下一步」等续写消息。最多读取一条用户消息开头的 8192 个 UTF-16 码元，并清理 `<system-reminder>`、`<environment_context>` 等注入块。支持：
   - Chat Completions：`messages[].content` 字符串或文本片段数组；
   - Responses：`input` 字符串或消息数组；
   - Anthropic Messages：`messages[].content` 文本块；
   - Gemini：`contents[].parts[].text`。

3. **决定角色**
   按以下优先级：
   1. 用户文本开头的中文/英文标签，例如 `[前端]`、`[review]`；
   2. 若开启「跟随计划切换」，读取同轮最近一次 `update_plan`、`TodoWrite` 或 `todo_write` 中唯一标记为 `in_progress` 的步骤并分类；带 `previous_response_id` 的增量请求不采用计划步骤；
   3. 本地规则对用户文本分句匹配（先匹配到的分句优先；同一分句优先识别审核、排错、规划、测试等动作）；
   4. 没有匹配时归为 `general`。

   规则匹配会忽略代码块和「不要 / 不用做…」等否定片段。多义需求可在消息开头加标签覆盖。

4. **选择模型与强度**
   读取 `options.models[role]` 与 `options.efforts[role]`。角色未配置或模型 ID 无效时使用 `options.models.general` 与 `options.efforts.general`；通用也未配置时保持入口模型不变。

5. **应用模型与思考强度**
   见下一节。

### 思考强度如何生效

每个角色独立保存 `models[role]` 和 `efforts[role]`。可选强度：

`跟随客户端`、`none`、`minimal`、`low`、`medium`、`high`、`xhigh`、`max`、`ultra`、`persistent`

页面下拉框按所选模型在 Magpie 模型目录中的实际档位生成；切换模型时，如果当前档位不在新模型支持范围内，会自动吸附到最接近的档位。

实际下发规则：

| 目标类型 / 档位 | 做法 |
| --- | --- |
| 单模型 + `none` / `minimal` / `low` / `medium` / `high` / `xhigh` / `max` | 使用 Magpie 原生成员思考强度后缀，例如 `provider/model:high`、`provider/model:none`。由 Magpie 按供应商协议精确转换，自动处理 Gemini 2.5/3、Anthropic adaptive thinking 等差异。 |
| 路由组目标（`group/*`） | 按请求协议写入对应字段（见下表），保留组自身的路由逻辑。 |
| `ultra` / `persistent` | 按协议写入对应字段，并遵循 Magpie 的映射：`ultra` 在没有该档位的 API 上作为 `max`；`persistent` 在 Responses 中写为 `disabled`，在 Chat / Anthropic / Gemini 上映射为最强档位或等效值。 |
| 空值（跟随客户端） | 不改写任何思考强度字段，保留客户端发送的设置。 |

按协议的字段写入：

| 客户端协议 | 写入位置 | 特殊行为 |
| --- | --- | --- |
| Chat Completions | `reasoning_effort`；若已有 `reasoning.effort` 同步改写 | `persistent` 映射为 `max` |
| Responses | `reasoning.effort` | `persistent` → `disabled`；`ultra` → `max` |
| Anthropic Messages | `output_config.effort`，必要时启用 `thinking` 预算 | `none` 写入 `thinking.type = "disabled"`；已有 `adaptive` 思考时不改预算 |
| Gemini | `generationConfig.thinkingConfig` | `none` 写入 `thinkingBudget = 0`；其他档位写入 `thinkingLevel`；`ultra` / `persistent` 映射为 `high` |

模型不支持请求的档位时，由 Magpie 网关自动适配到最接近的档位。若某个模型没有可用的强度元数据，页面会提供标准档位列表供手动选择。

### 模型目录与刷新原理

- `magpie models` 只列出各供应商已经暴露（exposed）的模型。
- 对于有未暴露模型的供应商，`magpie provider <id>` 会输出 `not shown` 列表。`setup.mjs` 和本机服务的刷新逻辑会解析该列表，再通过 `magpie model name`、`magpie model efforts` 读取这些模型的显示名和思考强度档位，加入候选目录。例如 Armor 下的：
  - `armor/opendesign-deepseek-v4.1-flash`
  - `armor/opendesign-deepseek-v4.1-flash-1214`
- 候选目录以快照形式保存在插件选项 `catalog` 中，每项包含 `id`、`name`、`group`、`levels`。刷新时：
  1. 等待页面尚未完成的保存；
  2. 重新读取 `magpie models` 和供应商列表；
  3. 复用已有隐藏模型的缓存元数据，只为新出现的隐藏模型查询名称和档位；
  4. 保留用户已有的 `models`、`efforts` 及其他选项（如 `servicePort`），只更新目录；
  5. 将新选项原子写回 `plugins.json` 中 Task Pilot 的条目。
- 点击右上角刷新按钮即可执行上述流程，不需要在终端执行 `node setup.mjs refresh`，也不需要重启 Magpie。
- 说明：Magpie CLI 对很长的 `not shown` 列表会截断并显示 `… N more`。Task Pilot 只能加入 CLI 实际打印出的 ID；被截断的部分需要先在 Magpie 中暴露或指定，或等待 Magpie CLI 提供完整列表。

### 本机服务与安全边界

- 页面服务由插件宿主入口 `host.mjs` 启动，只监听 `127.0.0.1`，默认端口 `3438`；可在插件选项中设置 `servicePort` 更换端口（Magpie 页面服务代理会读取该选项；修改后需要重启一次 Magpie 或重载插件宿主，让服务在新端口启动）。
- Magpie 桌面窗口的插件标签页加载 `page/index.html` 引导页，读取窗口主题和服务地址后跳转到本机服务页面。`magpie web` 场景下，Magpie 会把服务代理到自身地址下的 `_magpie/service/` 路径，页面使用相对地址访问自己的 API。
- 页面脚本使用从安装路径派生的 `x-task-pilot-token` 请求头调用本机服务；服务对 `/api/*` 校验该令牌，并仅在跨域响应头中对回环来源或携带令牌的沙箱 `null` 来源开放读取权限。
- 页面只能读写 Task Pilot 自己的插件选项并触发本插件的模型目录刷新；不会读取账号、密钥或聊天内容，也不会发起任何模型请求。刷新时会调用 Magpie CLI 读取本机模型目录，不访问外部网络。
- 页面以沙箱 iframe 运行，使用 Magpie 主题变量；桌面端与浏览器端都可以使用。

---

## 角色分工与默认推荐

每种角色都有中文/英文标签，可在消息开头显式指定。

| 角色 | 标签 | 说明与示例 | 初始模型偏好（按名称匹配） | 推荐强度 |
| --- | --- | --- | --- | --- |
| 构思与架构 | `[plan]` / `[构思]` | 需求拆解、技术选型、架构与方案对比，如“对比两种缓存方案” | Claude Opus | high |
| 代码调研 | `[explore]` / `[调研]` | 源码阅读、定位实现、梳理调用链，如“梳理鉴权调用链” | DeepSeek Flash / Gemini Flash 等快速模型 | low |
| 编辑与重构 | `[edit]` / `[编辑]` | 小范围修改、重命名、代码整理与重构，如“重命名变量” | DeepSeek Flash / 快速模型 | low |
| 前端开发 | `[frontend]` / `[前端]` | 页面布局、组件交互、样式与动效，如“调整移动端页面布局” | Gemini | medium |
| 后端开发 | `[backend]` / `[后端]` | API、数据库、鉴权、缓存与业务逻辑，如“实现订单查询接口” | Codex / GPT | high |
| 排错与修复 | `[debug]` / `[排错]` | 报错排查、根因定位、复杂 Bug 修复，如“排查服务端报错” | Codex / GPT | high |
| 测试与验证 | `[test]` / `[测试]` | 单元测试、集成测试、回归验证，如“给接口补回归测试” | Claude Sonnet / 通用代码模型 | medium |
| 代码审核 | `[review]` / `[审核]` | 代码走查、质量与安全评审、遗漏检查，如“审查这次前端改动” | Claude Opus | high |
| 文档编写 | `[docs]` / `[文档]` | README、接口说明、变更日志与注释，如“更新接口文档” | Claude Sonnet / 通用代码模型 | low |
| 通用任务 | `[general]` / `[通用]` | 未命中专门分工的请求 | Codex / GPT | medium |

补充：

- 支持中文标签别名：`[构思]`、`[调研]`、`[编辑]`、`[前端]`、`[后端]`、`[排错]`、`[测试]`、`[审核]`、`[文档]`、`[通用]`；英文标签为 `[plan]`、`[explore]`、`[edit]`、`[frontend]`、`[backend]`、`[debug]`、`[test]`、`[review]`、`[docs]`、`[general]`。标签会原样传给模型。
- 初始模型偏好是安装时按模型名称匹配的默认值，不代表对所有供应商的质量跑分，建议在页面按实际效果调整。
- 角色模型可填写任意单模型 `provider/model` 或路由组 `group/<id>`（但不能填写入口 `group/task-pilot` 或以 `magpie/` 开头）。填写 `group/<id>` 可以复用 Magpie 路由组的故障转移、权重、规则或复核配置。
- 角色留空或 ID 无效时，使用 `general` 的模型与强度；`general` 也为空时保持入口模型不变。
- 页面提供「套用推荐强度」与「全部跟随客户端」按钮，分别把推荐表写入各角色或清空全部强度设置。

---

## 安装、升级与卸载

### 环境要求

- Magpie `>= 0.1.6743`，且内置 `middleware`、`groups` 插件已启用。
- 安装/命令行刷新脚本需要 Node.js `>= 20`，并且 `magpie`（Windows 为 `magpie.com` 或 `magpie.exe`）在 `PATH` 中；也可通过环境变量 `TASK_PILOT_MAGPIE` 或 `MAGPIE_CLI` 指定 Magpie CLI 路径。
- 浏览器测试额外需要 Python、Playwright 和 Chromium。
- 已实际验证：Windows、Magpie 0.1.6743、Node.js 24.13.0。macOS / Linux 使用相同的 Node 标准库和回环 HTTP 实现，但尚未在实机完成验证。

### 安装

在本目录（`setup.mjs` 所在目录）执行。使用压缩包时先解压并进入 `package` 目录。

```powershell
node setup.mjs install
```

安装脚本会：

1. 检查当前目录是否已作为 Magpie 插件安装；未安装则执行 `magpie plugin add <当前目录>`。
2. 验证中间件 `onRequest` 已加载。
3. 从 `magpie models` 与供应商 `not shown` 列表读取模型、名称、分组和思考强度档位。
4. 按名称匹配初始分工和推荐强度。
5. 如果路由入口 `group/task-pilot` 不存在，则创建 `group/task-pilot`，使用自动匹配出的已暴露模型作为成员，采用 `routing=order`、`stays=turn`、`context=smallest`。
6. 保存插件选项（首次安装时 `enabled=true`、`followPlan=false`、`log=false`）。

安装后保留插件目录，Magpie 直接加载其中文件。如果入口已存在或同名组冲突，脚本会停止并保留已有配置，不会覆盖。

也可以手动安装后执行初始化：

```powershell
magpie plugin add "$PWD"
node setup.mjs install
```

### 升级与手动刷新

更新插件文件后，运行 `node setup.mjs refresh`（或重新执行 `node setup.mjs install`）可重新扫描模型目录，保留已有的模型分工、强度和其他选项。

如果从早期版本（1.1 之前或 1.1 的独立分工组方案）升级，初始化脚本会把旧的 `group/task-pilot-*` 分工组中选中的模型迁移回页面配置，并清理没有复核规则的旧独立分工组。升级到带本机服务的 1.3 版本后，需要重新打开一次任务路由标签页或重启一次 Magpie 来加载新页面；之后模型刷新都可在页面右上角完成。

### 卸载

1. 在客户端切换回其他模型（不要继续使用 `group/task-pilot`）。
2. 在插件目录执行：

```powershell
magpie plugin rm "$PWD"
```

3. 可选：清理不再使用的路由组。

```powershell
magpie group rm task-pilot
magpie group rm pilot-backend-review   # 仅当创建过双模型复核组时
```

插件移除后本机页面服务随插件宿主停止，不会留下常驻进程。

---

## 使用说明

### 在客户端中选择入口

- OpenCode：在模型选择器搜索 `Task Pilot`，选择 **`magpie/group/task-pilot`**（“Routing groups”分组下）。
- 其他客户端：使用网关模型 ID **`group/task-pilot`**。
- 直接选择某个具体模型即可绕过 Task Pilot。

### 任务路由页面

打开 **Magpie → 侧栏「任务路由」**（插件标签页），页面分为三个页内标签：

1. **分工与强度**
   - 10 行角色配置，每行左边是模型选择器，右边是思考强度下拉框。
   - 点击模型区域打开浮动选择器：可按模型 ID、显示名或供应商搜索，按供应商分组展示；右侧标签显示档位数量或“路由组”。
   - 可输入完整 `provider/model` 或 `group/id` 作为自定义模型；选择器也会显示不在上次同步目录中的已保存模型（带提示）。
   - 更换模型时，若当前强度不在新模型支持范围内会自动吸附到最近档位并提示。
   - 修改后自动保存（约 1–2 秒后网关生效），右上角显示保存状态。
2. **规则预览**
   - 输入任务文本，或点击示例标签（构思架构、前端页面、后端接口、排错定位、补充测试、代码审核、标签覆盖）。
   - 实时显示命中分工、命中依据、目标模型与思考强度；只做本地计算，不发起模型请求。
3. **路由设置**
   - **自动选模**：总开关；关闭后入口组按 Magpie 原有顺序路由。
   - **跟随计划切换**：读取 Agent 计划中唯一进行中的步骤，在同轮内切换模型和强度。
   - **路由日志**：在 Magpie 日志中记录 `[task-pilot] 角色 -> 目标模型:强度`。
   - 当前状态统计（已配分工、指定强度、候选模型、参与模型数量）和手动标签示例。

页面右上角按钮：

- **刷新按钮**：重新扫描 Magpie 模型目录（包括 `not shown` 未暴露模型），完成后提示「模型目录已刷新」，候选数徽标同步更新。刷新前会等待当前编辑保存完成。
- 窗口顶部状态胶囊显示「自动路由中 / 已暂停」。

### 强制指定分工

在消息开头加标签，优先级高于自动分类与计划步骤：

```text
[构思] 帮我设计一个高并发订单系统
[前端] 重写登录页面并适配移动端
[后端] 实现用户权限管理接口
[排错] 排查服务端偶发崩溃的根因
[测试] 给订单接口补一组集成测试
[审核] 检查这次前端和后端改动
[文档] 更新接口文档
[通用] 解释一下这段代码
```

英文标签同样可用：`[plan]`、`[explore]`、`[edit]`、`[frontend]`、`[backend]`、`[debug]`、`[test]`、`[review]`、`[docs]`、`[general]`。

### 跟随计划切换

开启「跟随计划切换」后，当 Agent 在对话中更新待办计划（例如 `TodoWrite` / `todo_write` / `update_plan`）并恰好有一个步骤标记为 `in_progress` 时，下一次请求会优先按该步骤的文本分类，切换到对应模型和强度。例如：

```text
用户：开发一个带登录的前端页面
  ↓
步骤 1：设计页面结构（in_progress） → 前端模型 / medium
步骤 2：实现登录表单（in_progress） → 前端模型 / medium
步骤 3：为表单补充测试（in_progress） → 测试模型 / medium
```

注意：

- 只有客户端把计划历史发回网关时路由才能看到计划步骤。
- 带 `previous_response_id` 的 Responses 增量请求不会采用计划步骤，避免使用过期的服务端会话状态。
- 计划中没有 `in_progress` 步骤或有多个 `in_progress` 步骤时不切换；如果没有匹配到专门角色则回退到当前用户任务分类。
- 这是请求级切换，不负责并行调度多个 Agent。

### 路由日志

开启「路由日志」后，中间件在 Magpie 日志中记录每次命中的`角色`、目标`模型`和`强度`，例如：

```text
[task-pilot] frontend -> group/pilot-frontend (medium)
[task-pilot] test -> armor/opendesign-deepseek-v4.1-flash-1214 (high)
[task-pilot] review -> group/pilot-backend-review (high)
```

日志不记录对话内容；关闭后不输出。

---

## 双模型复核（可选）

除了在 Magpie 路由页手动编辑分组外，也可以使用安装脚本快速为某个分工配置“执行模型 + 审核模型”：

```powershell
node setup.mjs pair backend
node setup.mjs pair backend agy-app/claude-opus-5-5
```

行为：

- 使用当前 `models[role]` 作为执行模型；审核模型取 `models.review` 或第二个命令行参数。两者必须是 Magpie 当前已暴露目录中的不同单模型（不能是 `group/*`），不能对 `review` 角色本身执行 `pair`。
- 创建或使用 `group/pilot-<role>-review` 组，组选项为 `routing=order`、`stays=turn`、`review=<审核模型>`、`context=smallest`，并把 `models[role]` 指向这个组。
- 复核由 Magpie 原生 `review` 功能执行（以 Magpie 0.1.6743 行为为准）：
  - 支持 Chat、Messages、Responses 协议的组；
  - 通常在本轮已有至少 3 次工具结果后检查最终答复；
  - 审核模型输出 `APPROVE` 即交付；要求 `REDO` 时由审核模型接手重新回答；
  - 审核模型不可用或判定不明确时 fail-open，原答复仍交付；
  - 复核会增加调用与等待时间，审核期间最终答复会被缓冲。
- 组已存在时脚本不会覆盖；取消复核时，在页面把该角色改回单模型即可，之后可执行 `magpie group rm pilot-backend-review`。

---

## 配置项说明

插件选项保存在 `plugins.json` 中，由页面自动读写。通常不需要手动编辑，但了解字段有助于排查。

| 字段 | 类型 | 默认 | 说明 |
| --- | --- | --- | --- |
| `enabled` | boolean | `true` | 自动选模开关；`false` 时中间件不改写请求 |
| `followPlan` | boolean | `false` | 是否读取待办计划中的当前步骤切换角色 |
| `log` | boolean | `false` | 是否在 Magpie 日志记录角色、目标模型和强度 |
| `models` | object | 初始化生成 | 角色到模型 ID 的映射，键为 `plan`、`explore`、`edit`、`frontend`、`backend`、`debug`、`test`、`review`、`docs`、`general` |
| `efforts` | object | 初始化生成 | 角色到思考强度的映射；空字符串表示跟随客户端 |
| `catalog` | array | 初始化生成 | 模型目录快照，每项 `{id, name, group, levels}`，由刷新维护 |
| `servicePort` | number（可选） | 未设置，使用 3438 | 覆盖本机服务端口；设置后需重启一次 Magpie 或重载插件宿主生效 |

命令行调试与查看：

```powershell
magpie plugin options task-pilot                 # 查看当前选项
magpie group task-pilot                          # 查看入口组及成员
node setup.mjs preview "给订单接口补一组集成测试"   # 查看某条任务的路由结果（不调用模型）
```

---

## 适用平台与客户端

### Magpie

- 最低版本：**0.1.6743**（需要网关 JS 中间件、插件页面、`magpie.page.service`、原生 `main` 插件入口和 `review` 路由组能力）。
- 需要在 Magpie 中启用 `middleware` 与 `groups` 内置插件（默认开启）。
- 插件页面既支持 Magpie 桌面窗口，也支持 `magpie web`（浏览器访问；服务通过 Magpie 代理路径访问）。

### 操作系统

- 已实际验证：**Windows**（`magpie.com` / `magpie.exe`，Node.js 24.13.0，Magpie 0.1.6743）。
- 代码使用 Node/Bun 标准库、跨平台路径 API 和 `127.0.0.1` 回环网络；macOS / Linux 预期可用，但当前没有实机验证记录，首次使用请在对应平台跑一遍测试。
- 浏览器测试当前使用 Chromium（Playwright）；桌面窗口 WebView 的页面行为和浏览器内核相关，但页面服务逻辑与浏览器无关。

### 客户端协议

网关中间件在请求进入后按客户端原始 API 识别并改写，支持：

- OpenAI Chat Completions
- OpenAI Responses
- Anthropic Messages
- Gemini `generateContent`

只要客户端把请求发到 Magpie 并选择 `group/task-pilot` 即可使用；OpenCode 是最常用的客户端，但不仅限于 OpenCode。

### 运行时组件

- 中间件：在 Magpie 网关进程内执行，无额外网络调用。
- 页面服务：运行在 Magpie 插件宿主（Bun），只监听 `127.0.0.1`；默认端口 `3438`。
- 安装/CLI 脚本：需要 Node.js 20+ 与 Magpie CLI。
- 无第三方 npm 依赖。

---

## 常见问题

### 看不到 `group/task-pilot` 入口

1. 检查 `magpie models opencode`（或其他客户端）里是否有 `group/task-pilot`。
2. 检查 `magpie plugin list` 中 task-pilot 处于开启状态，且中间件 `onRequest` 已加载。
3. 检查 `magpie plugin builtin` 中 `middleware` 与 `groups` 已开启。
4. 检查客户端的模型可见范围（`magpie visible <agent>`），必要时运行 `magpie visible <agent> all` 或在 Magpie 的 Agents 页面勾选入口组。
5. 客户端可能缓存了模型列表，切换或重启客户端模型选择器。

### 找不到某个模型（例如 Armor 里的 DeepSeek）

1. 在「任务路由」页面点击右上角刷新按钮。
2. 刷新逻辑会读取每个供应商的 `not shown` 列表，并加入 `armor/opendesign-deepseek-v4.1-flash` 这类未暴露模型。
3. 如果仍找不到：
   - 该模型可能不在 Magpie 的供应商缓存中，先在 Magpie 里刷新对应供应商的模型列表；
   - `not shown` 列表很长时 Magpie CLI 会截断（`… N more`），被截断的模型不会出现在候选中，可先在 Magpie 的供应商编辑器中暴露该模型，再点击刷新；
   - 也可以直接在模型选择器搜索框输入完整 `provider/model` 回车作为自定义模型。

### 刷新失败或提示服务未响应

- 刷新失败时 Toast 会显示具体原因。常见原因是 Magpie CLI 不在插件宿主的环境变量 `PATH` 中：设置环境变量 `MAGPIE_CLI` 指向 Magpie CLI 可执行文件路径后重启 Magpie，或把 Magpie 安装目录加入 `PATH`。
- 页面显示「正在等待 Task Pilot 本地服务启动」或 Magpie Web 提示服务未响应：页面会自动重试；确认没有其他程序占用默认端口 `3438`。可在插件选项中设置 `servicePort` 更换端口，然后重启一次 Magpie 或重载插件宿主。
- 保存失败：确认 `plugins.json` 可写，并且当前页面没有被旧版本页面缓存；升级到 1.3 后首次使用请重新打开标签页或重启一次 Magpie 加载新页面。

### 为什么刷新/保存后需要等一两秒

中间件在网关中按请求读取插件选项；页面保存后，Magpie 网关会在下一次请求前重新读取 `plugins.json`。通常约 1–2 秒内生效，无需重启客户端。当前请求已经在处理中时，新配置从后续请求开始生效。

### 思考强度没有变化

- 在页面对应角色选择了「跟随客户端」时，不改写思考强度，这是预期行为。
- 单模型只支持 Magpie 模型目录中的档位；如果模型没有返回档位元数据，页面使用标准档位列表，超出模型支持范围时由 Magpie 适配到最近档位。
- 目标角色模型未配置而回退到通用模型时，强度也会使用通用角色的强度。
- 如果选择了 `group/*` 目标，组内成员自身的固定强度策略可能覆盖请求字段，请检查该路由组的配置。

### 自动分类不符合预期

- 在消息开头加入标签（如 `[前端]`、`[审核]`）可立即覆盖自动分类。
- 规则是本地确定性的关键词/正则匹配，适合常见中英文编程表达，不调用分类模型；遇到特殊说法直接使用标签或在页面中调整角色。
- 开启「跟随计划切换」时，Agent 的当前待办步骤会优先于用户原始任务；不想要时可关闭该开关。

### 跨模型使用有什么代价

- 不同模型的上下文窗口不同，切换后可能被 Magpie 或供应商截断/压缩；建议入口组保持包含所需模型且 `context=smallest`（脚本默认如此）。
- 切换模型通常会使供应商侧提示词缓存失效，增加 token 成本与延迟。
- 会话历史会发送给被选中的模型供应商；页面刷新只读取本机模型目录，不会把数据发送到外部。

### 升级后旧的分工组还在

运行 `node setup.mjs install` 会迁移并清理旧版 `group/task-pilot-*` 独立分工组（跳过带复核规则的组）。如仍有残留，可用 `magpie groups` 查看并手动 `magpie group rm <id>`。

---

## 项目结构

```text
task-pilot/
├── package.json          # 插件元数据、中间件入口、页面配置与 main 入口
├── host.mjs              # Magpie 插件宿主入口：启动本机页面服务
├── service.mjs           # 回环 HTTP 服务：静态页面、选项读写、目录刷新
├── router.mjs            # Magpie 网关中间件 onRequest 入口
├── setup.mjs             # 安装、刷新、预览、双模型复核配置脚本
├── page/
│   ├── index.html        # Magpie 标签页引导页
│   ├── boot.js           # 读取主题并跳转到本机服务页面
│   ├── ui.html           # 任务路由页面结构
│   ├── app.js            # 页面交互、保存、刷新与预览
│   ├── engine.js         # 任务分类、计划步骤与思考强度决策（页面/CLI/中间件共用）
│   ├── style.css         # Magpie 主题变量与 Armor 风格布局
│   └── icon.svg          # 插件标签页图标
├── test/
│   ├── router.test.mjs   # 单元测试
│   ├── gateway.mjs       # 真实 Magpie 网关 + 模拟供应商集成测试
│   └── page.py           # Playwright 浏览器与页面服务测试
└── README.md
```

`page/engine.js` 是页面（经典脚本）、网关中间件（通过 `router.mjs` 导入）、CLI 脚本（`setup.mjs`）共用的核心逻辑文件。

---

## 开发与测试

### 运行测试

```powershell
npm test                 # 单元测试：分类、计划、强度映射、目录解析
npm run smoke            # 真实 Magpie 网关 + 回环模拟供应商集成测试
python test/page.py      # 需要 Python Playwright 与 Chromium
```

测试说明：

- `npm test` 不需要启动 Magpie，覆盖：
  - 10 种角色的中英文规则与标签覆盖；
  - 工具结果、助手文本、系统块过滤；
  - 计划步骤切换、`previous_response_id` 限制；
  - 角色模型/强度选择与回退；
  - 四种协议的思考强度字段映射；
  - `magpie models`/供应商 `not shown` 输出解析与默认强度推荐。
- `npm run smoke` 使用临时用户目录启动真实 Magpie 网关和本地模拟供应商，不接触真实账号与密钥；验证上游实际收到的模型和强度，覆盖 Chat、Responses、Anthropic Messages、Gemini、流式响应、双模型复核、跟随计划，以及 `ultra` / `persistent` 档位。
- `python test/page.py` 启动隔离的 Magpie Web、模拟供应商和插件本机服务，验证：动态新增未暴露模型后点击刷新可发现、模型选择器、强度下拉、预览、设置开关、保存后重新加载、`servicePort` 保留以及窄屏布局。要求 Python 3、`playwright` 与 Chromium。

### 手动验证

```powershell
# 预览某条任务会命中哪个角色、模型和强度
node setup.mjs preview "帮我想几个方案来提升搜索体验"

# 查看插件选项与入口组
magpie plugin options task-pilot
magpie group task-pilot

# 查看插件加载与中间件状态
magpie plugin list --json
```

### 开发提示

- 网关中间件会按 `router.mjs` 及其导入文件的修改时间重新加载；修改 `page/engine.js` 后，如果希望网关立即刷新，可重新保存插件选项或重启 Magpie。修改页面文件后刷新页面即可，页面服务直接读取磁盘文件。
- `npm test` 中的解析函数是纯函数，改动 `setup.mjs` 的目录解析逻辑时优先补单元测试，再用 `npm run smoke` 和 `python test/page.py` 验证真实链路。
- 提交前确认 `node --check` 通过 `router.mjs`、`setup.mjs`、`host.mjs`、`service.mjs`、`page/app.js`、`page/boot.js`、`page/engine.js`。

---

## 已知限制

- 任务识别是规则匹配，不是模型分类；复杂或含糊的任务建议使用开头标签。
- 插件只做请求级路由，不负责把大任务拆解成多个并行子任务；拆解与并发由客户端 Agent 完成。
- 只拦截入口模型 `group/task-pilot`；客户端直接选其他具体模型或其他组时不介入。
- 对仅携带 `previous_response_id` 或没有历史内容的增量请求，无法始终识别原始任务，可能回退到通用模型或保持入口默认路由；依赖供应商私有会话状态时请直接选择固定模型。
- 模型目录是刷新时的快照，供应商之后下线模型、额度耗尽或修改档位时，页面不会自动感知，需要再次点击刷新；运行时可用的处理以 Magpie 网关的错误与回退为准。
- 页面刷新依赖 Magpie CLI 可执行文件；安装与命令行测试依赖 Node.js 20+。
- macOS / Linux 尚未在当前仓库实测；使用前请根据[开发与测试](#开发与测试)运行验证。
- 双模型复核的具体检查时机与缓冲行为由 Magpie 的 `review` 实现决定，版本升级后应以当前 Magpie 行为为准。

---

## 参考链接

- [oh-my-claudecode](https://github.com/Yeachan-Heo/oh-my-claudecode)
- [oh-my-openagent](https://github.com/code-yeongyu/oh-my-openagent)
- [magpie-armor](https://github.com/hg552/magpie-armor)
- [Magpie 插件文档（Middleware）](https://usemagpie.ai/docs/plugins#middleware)
- [Task Pilot GitHub 仓库](https://github.com/world28afk/magpie-task-pilot)
