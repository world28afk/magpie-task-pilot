# Task Pilot · Magpie 任务路由与思考强度

在 OpenCode 的模型选择器搜索 **Task Pilot**，选中 `magpie/group/task-pilot`；其他客户端使用网关模型 ID `group/task-pilot`。之后正常发任务即可自动按分工切换模型，同时设置思考强度（Reasoning Effort）。直接选择某个具体模型即可跳过插件。

打开 **Magpie 侧栏 → 任务路由**（插件标签页，布局风格参照 Armor）：

- **分工与强度**：10 种任务分工（构思、调研、编辑、前端、后端、排错、测试、审核、文档、通用）。每行左边选择模型，右边直接选择思考强度。修改自动保存，约 1 秒生效。模型选择器支持搜索、按供应商分组、显示模型支持的强度档位数量，也支持输入自定义 `provider/model` 或 `group/id`。
- **规则预览**：输入一条任务本地模拟分类，不消耗任何模型额度，实时显示命中分工、依据、目标模型与思考强度。
- **路由设置**：自动选模 / 跟随计划切换 / 路由日志开关，以及状态统计、手动标签示例。支持「套用推荐强度」和「全部跟随客户端」。
- **右上角刷新**：重新扫描 Magpie 当前已安装供应商的模型（包含 `not shown` 未暴露模型），同步新模型的名称、分组与思考强度档位并写回配置，无需运行命令或重启 Magpie。刷新期间按钮会显示旋转状态，完成后给出提示。

页面由插件内置的本机轻量服务提供（默认 `127.0.0.1:3438`，可在插件选项用 `servicePort` 覆盖）。它只监听回环地址，接口通过页面内随机令牌校验；模型目录刷新复用 `setup.mjs refresh`，页面保存通过 Magpie CLI 写入插件选项。

## 思考强度

每个分工独立保存 `models[role]` 与 `efforts[role]`。思考强度支持：

`跟随客户端`、`none`、`minimal`、`low`、`medium`、`high`、`xhigh`、`max`、`ultra`、`persistent`

下拉列表按所选模型在 Magpie 模型目录中的**实际支持档位**生成（例如 Claude Opus 只有 low/medium/high，GPT-6.3 Astra 含 low 到 persistent）。更换模型时若当前强度超出新模型支持范围，会自动吸附到最接近的档位。

路由生效方式：

- 单模型 + 标准档位（low..max / none）：通过 Magpie 原生成员后缀（`provider/model:high`）交给网关按供应商协议精确转换，自动处理 Gemini 2.5/3、Anthropic 自适应思考等差异。
- 路由组目标或 `ultra` / `persistent` 档位：按请求协议写入 `reasoning` / `reasoning_effort` / `output_config` / `thinkingConfig` 字段，映射规则对齐 Magpie 网关。
- 模型不支持该档位时由 Magpie 自动适配到最接近档位。
- 选择「跟随客户端」时不改写思考强度，保留客户端自己发送的设置。

## 安装和同步目录

安装脚本需要 Node.js 20+ 和 PATH 中的 Magpie CLI。已用 Windows 版 Magpie 0.1.6743、Node.js 24.13.0 验证。运行时使用 Magpie 内置 JS 中间件、原生 `main` 插件入口和回环服务，无第三方依赖。插件页面打开后会从 Magpie 标签页跳转到本机服务页面。

在包含 `setup.mjs` 的目录执行。使用压缩包时先解压并进入 `package` 目录。安装后保留目录，Magpie 直接加载其中文件。

```powershell
node setup.mjs install
node setup.mjs preview '给登录接口补集成测试'
magpie group task-pilot
```

脚本从 `magpie models` 读取模型名称、供应商分组与支持的思考强度档位，按名称匹配初始分工与推荐强度，创建 `group/task-pilot` 入口，保留客户端默认模型。若当前是上一版创建了 `group/task-pilot-*` 分工组的配置，会自动把这些组里选中的模型迁移回页面配置并清理旧的独立分工组。

更换供应商或新增模型后，在原目录运行 `node setup.mjs refresh`，会刷新页面里的候选模型、名称与强度档位，保留已保存的分工和强度。脚本除了解析 `magpie models` 中已暴露的模型，还会读取每个供应商的 `not shown` 列表，把未暴露的模型（例如 Armor 下的 `armor/opendesign-deepseek-v4.1-flash`、`armor/opendesign-deepseek-v4.1-flash-1214`）一并加入候选目录。模型目录是快照，列表中的模型可能已下线或无额度。手动选择不在快照里的模型时页面会给出提示。若看不到入口，检查 `magpie models opencode`、客户端模型可见性和 `magpie plugin builtin` 中的 `middleware` 与 `groups` 开关。

## 角色与默认推荐

| 角色 | 任务示例 | 初始模型偏好 | 推荐强度 |
| --- | --- | --- | --- |
| `[plan]` 构思与架构 | 对比两种缓存方案 | Claude Opus | high |
| `[explore]` 代码调研 | 梳理鉴权调用链 | DeepSeek Flash | low |
| `[edit]` 编辑与重构 | 重命名变量 | DeepSeek Flash | low |
| `[frontend]` 前端开发 | 调整移动端页面布局 | Gemini | medium |
| `[backend]` 后端开发 | 实现订单查询接口 | Codex / GPT | high |
| `[debug]` 排错与修复 | 排查服务端报错 | Codex / GPT | high |
| `[test]` 测试与验证 | 给接口补回归测试 | Claude Sonnet | medium |
| `[review]` 代码审核 | 审查这次前端改动 | Claude Opus | high |
| `[docs]` 文档编写 | 更新接口文档 | Claude Sonnet | low |
| `[general]` 通用任务 | 没有明确分类的请求 | Codex / GPT | medium |

这些是可修改的初值。角色留空或 ID 无效时沿用通用模型及其强度，通用也为空时交回入口组。模型不可用时的处理由 Magpie 负责。

### 决策顺序

1. 只接管入口组。关闭「自动选模」后入口组按 Magpie 自身顺序工作。
2. 从本次请求向前查找最新有效用户文本，跳过工具返回、助手答复和单独「继续」。最多读一条文本开头 8192 个 UTF-16 码元。支持 Chat Completions、Responses、Anthropic Messages 和 Gemini generateContent。
3. 文本开头标签固定本轮分工：`[plan]`、`[explore]`、`[edit]`、`[frontend]`、`[backend]`、`[debug]`、`[test]`、`[review]`、`[docs]`、`[general]`，或中文 `[构思]`、`[调研]`、`[编辑]`、`[前端]`、`[后端]`、`[排错]`、`[测试]`、`[审核]`、`[文档]`、`[通用]`。标签会原样传给模型。
4. 开启「跟随计划切换」后，优先读取同轮最近一次 `update_plan`、`TodoWrite` 或 `todo_write` 中唯一标为 `in_progress` 的步骤。例如前端步骤结束后 Agent 把「给表单写测试」标为进行中，下一次请求切到测试模型及测试强度。没有明确步骤、步骤已完成或请求带 `previous_response_id` 时继续按用户任务判断。
5. 本地中英文规则按分句匹配第一项明确任务，同一分句优先识别审核、排错、规划、测试等动作。多义需求可用标签纠正。「路由日志」只把分工、目标模型与强度写进 Magpie 日志。

插件对每次请求选一个目标。复杂任务拆解、工具执行与并发调度由客户端 Agent 负责；只有客户端把计划和历史发回网关时路由才看得到。跨模型可能影响缓存命中与上下文容量，也会让不同供应商收到客户端发送的会话内容。

## 可选的双模型复核

在原生分组或命令行中可配置第二个模型复核最终答复。例如运行 `node setup.mjs pair backend`，会创建 `group/pilot-backend-review` 并把后端分工指向它；也可用 `node setup.mjs pair backend agy-app/claude-opus-5-5` 显式指定复核模型。两者必须是目录中不同的单模型，组 ID 已存在时不会覆盖。

复核由 Magpie 原生 `review` 路由组功能执行。0.1.6743 版支持 Chat、Messages 和 Responses，通常在本轮已有至少 3 次工具结果后检查最终答复。审核通过就交付，要求重做时由审核模型接手；审核模型不可用或判定不明确时原答复仍交付。复核会增加调用与等待，审核期间最终答复会被缓冲。默认不创建复核组。

取消时在页面把对应分工改回单模型即可；之后可执行 `magpie group rm pilot-backend-review`。卸载整个插件前先切换到其他模型，在原目录运行 `magpie plugin rm "$PWD"`，再按需移除不再使用的组。

## 验证

```powershell
npm test
npm run smoke
python test/page.py
```

- `npm test`：分类规则、计划步骤、模型与强度组合、协议字段映射、目录解析与默认强度推荐。
- `npm run smoke`：用临时用户目录启动真实 Magpie 网关和回环模拟供应商，校验上游实际收到的模型和思考强度，包括四种协议、流式返回、双模型复核、计划切换，以及 `ultra`/`persistent` 档位。
- `python test/page.py`：要求 Python Playwright 和 Chromium，启动隔离 Magpie Web、回环模拟供应商和插件本机服务，验证右上角刷新能发现新出现的未暴露模型、模型选择器、思考强度下拉、规则预览、开关保存、重新加载、窄屏布局。

后两条均不使用真实模型账号。

## 设计来源

- [oh-my-claudecode](https://github.com/Yeachan-Heo/oh-my-claudecode)：规划、执行、验证、审核分工，以及按难度分配思考强度。插件利用客户端已发出的计划步骤在同轮内切换角色。
- [oh-my-openagent](https://github.com/code-yeongyu/oh-my-openagent)：类别模型映射与多模型能力搭配，通过 Magpie 原生 `review` 组承接复核。
- [magpie-armor](https://github.com/hg552/magpie-armor)：插件标签页视觉与交互布局（顶部状态栏、页内标签、双栏设置、浮动模型选择器）。
- [Magpie 插件接口](https://usemagpie.ai/docs/plugins#middleware)：`onRequest`、`ctx.options`、`magpie.page`、`magpie.options.get/set`。`page/engine.js` 由页面、网关中间件与 CLI 共用。开发中若只修改该文件，请同时更新 `router.mjs` 的修改时间或重新保存插件配置以触发网关重载。
