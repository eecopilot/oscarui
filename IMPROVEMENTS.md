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
  - [x] ~~text 节点绑定 state~~ —— **2026-07-30 复核:此缺口不成立,原记录有误。** `text: {bind: stateName}` 自 Phase 2(`18f9df0`)起就已端到端可用:schema `textBinding`、`compiler/validation/nodes.mjs` 校验必须指向标量 state/prop、两端渲染器分别产出 `Text(String(x))` 与 `x.toString()`(string/int/bool 均已实测 validate + build 通过)。真实缺口是下一条的文本插值,已在 `examples/todo/NOTES.md` 更正。
  - [x] text 文本插值(literal 与 state 混排,如 `Status: {status}`)—— **2026-07-30 完成。** `value` 支持 `{name}` / `{item.field}` 占位符,`{{`/`}}` 为字面花括号。参考实现 `compiler/renderer/interpolation.mjs`,编译模式两端产出 `"\(x)"` / `"${x}"`,Runtime Mode 的两个原生解释器各自实现同一套语义(契约由 `npm run interpolation:test` 锁住)。占位符按 `bind` 同规则校验(必须是已声明的标量 state/prop),花括号不配对、空 `{}`、引用非标量一律 validate 报错。同时覆盖 `listRow` 的 `title`/`subtitle`;`button.label` 与 `textField.placeholder` 暂仍为纯字面量。
    - 验证:两端 Compile + Runtime 四个宿主全部真实编译通过;Android 上 Compile 与 Runtime 截图**逐字节相同**(SHA-256 一致),iOS 差异 0.176% 仅来自状态栏时钟。
  - [x] 导航传参 + 屏幕入参声明(详情页无法知道点了哪一项)—— **2026-07-31 完成。** 屏幕用 `params` 声明只读标量入参,`push` 边用 `navigation.params` 传值。取值规则与组件 prop 完全一致(命中作用域里的名字就是引用,否则是字面量),所以只有一套规则要学:`item.field` 读触发该 action 的列表行,裸标识符读所在屏幕的 state/param——因此入参可以逐层转发。参考实现 `compiler/validation/params.mjs` + `navigationParamValue()`(`compiler/renderer/ir-utils.mjs`),两个原生解释器各自复刻同一套取值语义。
    - 校验(`npm run navparams:test` 锁住 11 条):漏传/多传/类型不符(字面量、state 引用、item 字段三种都查)、`item.` 用在非列表触发的 action 上、入参与 state 重名、入口屏声明入参、组件声明入参、`textField` 写只读入参——全部 validate 报错。
    - 传输:iOS 把入参做成 `OscarRoute` 的关联值;Android 编码进路由(Base64url JSON)。两端都随栈帧走,所以同一屏幕用不同入参 push 两次不会串,`pop` 回来入参还在。
    - 验证:两端 × Compile/Runtime 四个宿主全部真实编译通过;Android 两种模式实测点第二行(而非第一行,以排除"沿用旧写死默认值"的假阳性)后详情页显示 `Ship phase 4 hardening` / `Status: done`,转发到 EditTodo 显示 `Editing: Ship phase 4 hardening`,`pop` 回详情页入参保持不变。iOS Compile Mode 实测详情页渲染出入参值(该屏已无任何 state 默认值,值只可能来自路由)。
    - 已知边界:入参喂不进可变 state(`textField` 仍需自带 state),且只随栈驻留内存,进程被杀后不恢复。两条都记在 `examples/todo/NOTES.md`。
  - [x] 声明式列表/状态变更原语(append/remove/update/toggle)—— **2026-07-31 完成。** action 新增 `mutations`,五个动词:`set`/`toggle` 改标量 state,`append`/`remove`/`update` 改 list;`remove`/`update` 作用于**触发该 action 的那一行**。取值规则与导航传参完全一致(命中作用域里的名字就是引用,否则是字面量),两处共用 `compiler/validation/action-values.mjs` 的同一份实现,所以不会各自漂移。执行顺序:原生 `steps` → mutations(按序)→ navigation。参考实现 `compiler/validation/mutations.mjs` + 两端 `*-expressions.mjs` 的 `mutationLine()`,两个原生解释器各自复刻同一套语义。
    - 行身份:两端渲染器给每行一个合成 `id`(iOS `Identifiable`,Kotlin data class 字段),`remove`/`update` 靠它认人;`append` 取"当前最大 id + 1",不复用已删除的 id。因此 `id` 成了 list item 的保留字段名,validate 会拦。Runtime Mode 的两个解释器在装载 default 时同样注入 `id`,保证两模式认人方式一致。
    - 校验(`npm run mutations:test` 锁住 15 条):目标未声明/是只读入参/标量与 list 用错动词/`toggle` 用在非 bool 上、`append` 漏字段或多字段、字面量与 state 引用类型不符、`item.` 用在非列表触发的 action 上、`remove`/`update` 从别的列表或列表外触发、组件声明 mutations、list item 字段取名 `id`——全部 validate 报错。
    - 兼容性:`UI_SCHEMA_VERSION` 升到 2(constants.mjs + 两个解释器同步)。老解释器遇到带 mutations 的 bundle 会直接拒绝,而不是静默"点了没反应"。
    - 验证:两端 × Compile/Runtime 四个宿主全部真实编译通过;Android 上两个模式各跑一遍 append/set/update/remove,用 `uiautomator dump` 读文字确认(update 点第三行、remove 点第二行,以排除写死首行/索引错位的假阳性),`toggle` 在仓库自带 Dashboard 上实测双向生效。iOS 侧为编译验证。
  - [ ] 派生状态(count/filter 级别的 computed state)
  - [x] ~~声明式返回导航(`type: pop`)~~ —— **2026-07-31 复核:此缺口不成立,原记录有误(与 text 绑定那条同类)。** `navigation: {type: pop}` 自 Phase 2(`18f9df0`)起就已端到端可用:schema 的 navigation `oneOf` 第二分支、两端渲染器(`router.pop()` / `navigator.pop()`)、两个原生解释器都在。dogfood 当时没查 schema 就记成了缺口。已把 todo 例子里所有"返回"改成 `pop`(TodoDetail 的 Back to list、EditTodo 的 Save/Discard、Stats 的 Back to todos),Android 实测 pop 回到详情页且入参仍在。
  - [ ] 入参无法给可变 state 播种(来源:做完传参后新发现)。入参只读,`textField` 绑不上,所以"把当前标题预填进编辑框"仍不可表达;需要 state 的 default 支持表达式而不只是字面量。
  - [ ] **屏幕 state 不跨导航存活**(来源:做完 mutations 后实测发现)。加一行 → push → `pop` 回来,新加的行没了,列表回到 default;**两端、两个模式都一样**(Android 实测)。根因是 state 用 `@State` / `remember`,离开屏幕随 composition 销毁,不是 saveable 的。这条不是 mutations 引入的(textField 一直如此),但在列表能增删之后才成为用户可见的数据丢失。需要给 state 一个持久化层级(临时 / 随栈保存 / 跨进程),现在一级都没有。
  - [ ] 跨屏改不了别人的 state(来源:同上)。mutation 只能改本屏声明的 state,详情页因此改不动列表页的那一行。需要共享/提升状态的概念。
  - [ ] 字面量与引用无法强制区分(来源:同上)。`status: open` 是字面量只因为没有叫 `open` 的 state;将来加一个同名 state 会让它**静默变成引用**。歧义规则本就存在(组件 prop、导航传参共用),但 mutations 让字面量字符串常见得多。缺一个显式转义。
  - [x] `steps` 动词校验 —— **2026-08-01 完成。** `steps` 不参与 codegen(两端都只产出 `actions.<name>()`,两个解释器根本不读它),所以写错了不会编译失败,只会误导下一个读 IR 的人——越来越多是模型。动词因此收成 schema 闭集 `stepVerb`:`validate` / `call_api` / `load` / `persist` / `navigate` / `open_url` / `select` / `share` / `track` / `notify`,越界即报错。参考实现 `compiler/validation/steps.mjs`。
    - schema 管不到的是"这句交代与 action 本身对不对得上",所以另加语义校验:`navigate` 专指本 action 自己的 navigation 边(原生跳出 App 用 `open_url`),因此有边才能写、有边就得写;又因为边总在原生调用之后跑,`navigate` 必须是最后一步;同一动词不能重复。`steps` 仍可整个不写——不表态就没有假话,只有写出来的交代才必须完整。
    - 顺带修掉:ajv 的 enum 报错原文是 "must be equal to one of the allowed values",偏偏不告诉你允许哪些值。改成列出全部候选(`schemaErrorMessage()`),schema 里所有闭集枚举都受益。
    - 校验(`npm run steps:test` 锁住 7 条):越界动词、拼错动词、重复动词、`navigate` 无边、有边却不写 `navigate`、`navigate` 不在末位,以及"整个不写 steps 合法"。
    - 上线当场抓出两处真错:`forgotPassword` 声明了 `navigate` 却没有任何 navigation 边(原生实现只打一行日志——这句假话在 `src/`、`templates/default/`、parity fixture 三处都躺着),parity fixture 的 `selectProject` 有 push 边却只写了 `[select]`。另外 `save_token`/`save` 归入 `persist`,docs 里的 `submit` 归入 `call_api`。
  - [x] **顺带修掉的既存 bug:Kotlin 字符串字面量未转义 `$`**(2026-07-30 实测发现)。`value: "Total $showImage items"` 在 Android 上被 Kotlin 当成字符串模板,静默渲染成 "Total true items"(`$showImage` 解析到了生成的同名变量),iOS 则原样显示 `$showImage`——两端静默不一致且不报错、能编译通过。已新增 `escKotlin()` 并应用到全部由 IR 内容生成的 Kotlin 字面量(text、listRow 标题/副标题、button label、textField placeholder、image url、string state 默认值)。

- [ ] **补齐真实 App 必需的 UI 节点**(现有约 10 种节点,第一周就会撞墙)
  - [ ] 控件:`toggle`、`picker`、`slider`、`checkbox`(这里指**节点**;action 上的 `toggle` mutation 动词已完成,是另一回事)
  - [ ] 导航:Tab 导航、modal/sheet、alert/confirm 对话框
  - [ ] 状态:加载态、错误态、下拉刷新
  - [x] ~~逻辑:`visibleWhen` 支持 `equals` 以外的条件(如 notEquals/isEmpty/组合条件)~~ —— **2026-07-31 复核:`notEquals` 已经有了**,同样自 Phase 2(`18f9df0`)起就在 schema、两端渲染器和两个解释器里(`condition` 的 `equals`/`notEquals` 互斥)。Stats 页现在同时用了两个分支作为活证据。仍然缺的是 `isEmpty` 和组合条件(and/or),已拆成下面一条。
  - [ ] 逻辑:`visibleWhen` 的 `isEmpty` 与组合条件(and/or)
- [ ] **dark mode / 无障碍 / 国际化进 ROADMAP**
  - 现状:三者在 ROADMAP 中一次都未出现,但与"原生品质"、"production"定位直接冲突。
  - [ ] token 系统支持明暗双色板,两端映射到系统 dark mode
  - [ ] 节点级 a11y 标签(VoiceOver/TalkBack)、动态字体
  - [ ] 文案抽离与多语言资源生成
  - [ ] 验收标准:至少作为独立阶段写入 ROADMAP,不再缺席
- [ ] **像素级视觉回归**(baseline 回归与跨端比较均已是真像素,忽略区域与逐屏覆盖仍缺)
  - 现状(2026-08-01 更新):原记录"只比较截图元数据"把两条独立的路径混为一谈了,2026-07-30 拆开,两条现在都已是真像素比较。
    - baseline 回归:`compiler/png-diff.mjs` 做 zlib inflate + Paeth 反滤波真解码 PNG,`visual:review` 用它比 `snapshots/baseline/`,`pixelDiffRatio > 0.001` 判定变更、`> 0.05` 或画布尺寸不一致判定高风险。这条路两张图必然同尺寸,所以逐像素比较成立。
    - **iOS↔Android 跨端一致性**:两端截图尺寸本来就不同,逐像素比较不成立,改用 `comparePngGrid()` 的归一化网格比较(见下一条)。
  - [x] 引入像素 diff(可容忍阈值),与 baseline 基线比较 —— `compiler/png-diff.mjs` + `visual:review`
  - [x] 与 `snapshots:accept` 基线机制打通 —— `acceptVisualBaselines` 写 `snapshots/baseline/`,`reviewVisualBaselines` 读同一目录
  - [x] 让 `snapshots:diff` 的跨端比较也走真像素比较 —— **2026-08-01 完成。** 原记录写的是"改走 `comparePngFiles`",但实测下来这条不成立:iOS 截 1206×2622、Android 截 1080×2400,`comparePngFiles` 遇到画布不一致会直接返回 `sameCanvas:false / pixelDiffRatio:1`,**每一对都是 100% 差异**,比原来的元数据还少信息。跨端要的不是逐像素相等,而是分辨率无关的比较。
    - 实现:`comparePngGrid()`(`compiler/png-diff.mjs`)把两张图各自面积平均到同一张 24×48 网格再比,问的是"同样的内容在不在同样的位置、同样的颜色"。除了差异比例,还按横向色带排序输出最热的几条——截断和错位会自己指出位置,这正是原来"错位/颜色/截断检测不到"缺的那一半。宽高比只报告不校正:归一化会把两张图拉伸到同一网格,形状差太多时数字就不可信,超过 5% 会在报告里明说。
    - 不设阈值、不拦截:Material 与 Cupertino 本来就该长得不一样,没有哪个阈值能分开"平台差异"和"bug"。退出码仍然只在找不到配对时为 1。顺带删掉了 PNG 字节数差——压缩后的体积说明不了任何内容问题。
    - 校验(`npm run pngdiff:test` 锁住 13 条):**同一场景按两端真实截图尺寸(1206×2622 vs 1080×2400)渲染必须读作 0% 差异**,而色带下移、改色、内容截断都必须被抓到且最热色带指向正确区域;同时钉住 `comparePngFiles` 在跨画布时返回 100%(即这个函数存在的理由),以及本方法的下限——每格源像素少于约 10 个时边界量化会产生假差异,截图尺寸远在这个下限之上,但写成断言而不是藏着。fixture 由代码现场生成(含一个最小 PNG 编码器),不依赖 gitignore 掉的 `.aic/snapshots`。
    - 用真实截图验证:同端 Android compile↔runtime 0.0%、iOS 0.1% 且最热带落在顶部 2–4%——正是状态栏时钟,与文本插值那次记录的现象独立吻合;跨端 Login 11.5%,最热带同样是状态栏。
  - [ ] 忽略区域(ignore regions):目前完全没有,动态内容只能靠全局阈值容忍
  - [ ] **截图未等待应用就绪**(2026-07-30 实测发现):`snapshots:runtime` 在 Android 上截到了启动闪屏,导致 `snapshots:runtime-parity` 报出 7.1% 的假差异;手动重截后同一对比是 0.000%(逐字节相同)。需要在截图前等待首帧/窗口就绪,否则像素 diff 的数字随机不可信。
  - [ ] 截图只覆盖入口屏:`snapshots` 截的是当前显示的屏幕,非入口屏(如 Dashboard)完全不在比对范围内,需要能按屏幕导航后逐屏截图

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
