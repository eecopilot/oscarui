# 急需改进项跟踪

> 创建于 2026-07-27,基于 Phase 4 合并后(`be72b0f`)的项目现状评估。
> 阶段性功能规划仍在 [`ROADMAP.md`](ROADMAP.md) 维护;本文件只跟踪横切的短板,完成后可勾选或移入 ROADMAP 对应阶段。

## P0 — 验证核心主张(最优先)

这两条不解决,项目的两个核心卖点("生成真正可编译的原生 App"、"AI 只改 IR 就能写 App")就始终停留在未被证明的状态。

- [x] **CI 编译生成的原生代码**
  - 现状:CI 只有 ubuntu 上的 Node 侧检查,golden 测试只证明生成器输出稳定,不证明输出能编译。模板引入 Swift/Kotlin 语法错误时 CI 仍然全绿。
  - [x] Android:ubuntu job 上用 Gradle 编译生成的 Compose 宿主工程(Compile Mode + Runtime Mode)
  - [x] iOS:macOS runner 上用 `xcodebuild` 编译生成的 SwiftUI 宿主工程(Compile Mode + Runtime Mode)
  - [x] 验收标准:向模板人为注入一个语法错误,CI 必须变红(已本地验证:注入后 `compile:android` / `compile:ios` 均以退出码 1 失败)
- [x] **AI 一次通过率 eval**
  - 现状:AI authoring 是项目灵魂,但没有任何数据证明模型能可靠产出合法 IR。
  - [x] 建一组任务描述(10–20 个,覆盖表单/列表/导航/组件)—— 12 个任务在 `tests/ai-eval/tasks.yaml`
  - [x] 让模型从任务描述生成 `*.ui.yaml`,自动跑 `validate` + `build`,统计一次通过率 —— `npm run ai:eval`,生成器可插拔(默认 `claude -p`,可用 `--generator` 替换)
  - [x] 输出确定性报告(如 `.aic/ai-eval.md`),失败样本沉淀为 Phase 5 文档的反例素材
  - [x] 验收标准:能给出一个可复现的通过率数字,并随 DSL/文档改进可对比 —— 首次基线 2026-07-27:`claude -p --model sonnet` 一次通过 **11/12(92%)**;唯一失败是 image 节点契约(schema 要求 `url`),指向 Phase 5 需补的 AI reference 文档
- [x] **Dogfood 一个真实小 App**
  - 现状:例子只有 login/dashboard/showcase,IR 设计缺口只有做真实 App 才会暴露。
  - [x] 选一个真实场景的小 App(3–5 个页面,含网络请求、加载/错误态)—— Todo App(`examples/todo/`,4 页面 + 1 组件;网络维度因 IR 尚无异步语义未覆盖,已记入缺口)
  - [x] 过程中记录 IR 表达不了的需求清单,反哺 P1 节点补齐和 Phase 5 组件目录选型 —— 见 `examples/todo/NOTES.md`,8 项缺口已并入下方 P1
  - [x] 验收标准:App 在两端真机/模拟器可用,缺口清单进入 ROADMAP —— 2026-07-27 两端模拟器安装启动成功,截图确认渲染一致

## P1 — 能力补齐

- [ ] **Dogfood 发现的 IR 表达缺口**(来源:`examples/todo/NOTES.md`,按疼痛程度排序)
  - [ ] text 节点绑定 state(目前 state 无法渲染到 listRow/textField 之外的任何地方)
  - [ ] 导航传参 + 屏幕入参声明(详情页无法知道点了哪一项)
  - [ ] 声明式列表/状态变更原语(append/remove/update/toggle)
  - [ ] 派生状态(count/filter 级别的 computed state)
  - [ ] 声明式返回导航(`type: pop`)
  - [ ] `steps` 动词校验(目前任意字符串都通过 validate)

- [ ] **补齐真实 App 必需的 UI 节点**(现有约 10 种节点,第一周就会撞墙)
  - [ ] 控件:`toggle`、`picker`、`slider`、`checkbox`
  - [ ] 导航:Tab 导航、modal/sheet、alert/confirm 对话框
  - [ ] 状态:加载态、错误态、下拉刷新
  - [ ] 逻辑:`visibleWhen` 支持 `equals` 以外的条件(如 notEquals/isEmpty/组合条件)
- [ ] **dark mode / 无障碍 / 国际化进 ROADMAP**
  - 现状:三者在 ROADMAP 中一次都未出现,但与"原生品质"、"production"定位直接冲突。
  - [ ] token 系统支持明暗双色板,两端映射到系统 dark mode
  - [ ] 节点级 a11y 标签(VoiceOver/TalkBack)、动态字体
  - [ ] 文案抽离与多语言资源生成
  - [ ] 验收标准:至少作为独立阶段写入 ROADMAP,不再缺席
- [ ] **像素级视觉回归**
  - 现状:`snapshots:diff` 只比较截图元数据,错位/颜色/截断检测不到,"两端一致"靠人眼。
  - [ ] 引入像素 diff(可容忍阈值 + 忽略区域),替代或增强元数据比较
  - [ ] 与 `snapshots:accept` 基线机制打通

## P2 — 发布与合规

- [ ] **发出第一个真实版本**
  - 现状:npm 上 404,仓库无任何 git tag;release workflow 从未被触发过。
  - [ ] 打 tag 走一遍 release workflow,验证 CHANGELOG 提取
  - [ ] `npm publish`(或明确决定暂不发布并记录原因)
- [ ] **App Store 合规立场文档**(runtime 热更新)
  - [ ] 白纸黑字写清论证:bundle 是声明式数据而非可执行代码、action 全部为预注册原生实现、更新校验机制
  - [ ] 明确 Runtime Mode 的推荐使用边界(dev/debug vs production)
- [ ] **社区基础件**(不急,发布前补齐即可)
  - [ ] CONTRIBUTING.md
  - [ ] GitHub issue/PR 模板
