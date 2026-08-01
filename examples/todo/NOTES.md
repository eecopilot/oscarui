# Oscar Todo — Dogfood 记录

一个用 OscarUI 当前能力写出的 Todo App,4 个页面 + 1 个复用组件,用于暴露 IR 的真实表达缺口(IMPROVEMENTS.md P0-3)。

## 运行

在仓库根目录执行:

```sh
env OSCARUI_PROJECT_ROOT=$PWD/examples/todo npm run validate
env OSCARUI_PROJECT_ROOT=$PWD/examples/todo npm run build
env OSCARUI_PROJECT_ROOT=$PWD/examples/todo npm run dev:ios
env OSCARUI_PROJECT_ROOT=$PWD/examples/todo npm run dev:android
env OSCARUI_PROJECT_ROOT=$PWD/examples/todo npm run snapshots
```

`schema/` 是仓库 schema 的副本:`OSCARUI_PROJECT_ROOT` 模式和 `oscarui init` 一样要求项目内自带 schema。

页面:Todos(entry,列表 + 内联添加表单)→ TodoDetail(详情 + 标记完成)→ EditTodo(编辑表单);Todos → Stats(统计)。组件:TodoRow。

## 验证结果(2026-07-27)

- validate / build 一次通过
- 两端模拟器真实安装并启动成功(`dev:ios` / `dev:android`)
- 截图确认渲染正确、两端一致(自定义绿色 primary token 生效)

## 状态变更验证(2026-07-31,Android 模拟器实测)

Compile Mode 与 Runtime Mode 各跑一遍同样的操作序列,用 `uiautomator dump` 读文字而不是靠眼睛看像素:

- **append + set**:输入 "Ship mutations" → 点 Add todo → 列表多出第 4 行 `Ship mutations / open`,输入框回到 placeholder
- **update**:点**第三行**的 Done(不是第一行,以排除"写死改首行"的假阳性)→ 只有该行 `open` 变 `done`,另外两行不动
- **remove**:点**第二行**的 Delete(中间行,索引错位会立刻暴露)→ 只有该行消失,前面那次 update 的结果还在
- **toggle**:在仓库自带的 Dashboard 上点 Toggle notice → `No projects yet` 出现;再点一次 → 消失(双向,不是单向 set)

四个宿主(两端 × 两模式)全部真实编译通过。

## 做得好的地方

- token 换肤(primary 换成绿色)一处生效,两端一致
- 组件复用 + `for` 循环 + action prop 映射顺畅
- `visibleWhen` 条件渲染、list 默认数据、双端导航都符合预期
- 从零到两端可跑的 App 不到一小时,写的全部是声明式 YAML

## IR 表达缺口(按疼痛程度排序)

1. ~~**text 节点不能绑定 state**(最痛)~~ → **更正为:text 无法把字面量和 state 混排(插值)**。原记录说 `text` 只能显示静态 `value`,这是错的:`text: {bind: stateName}` 早就支持(schema `textBinding`,两端渲染器产出 `Text(String(x))` / `x.toString()`,string/int/bool 实测均通过)。写这份记录时没发现该字段,漏查了 schema。真实的限制是 `value` 与 `bind` 在 schema 里 `oneOf` 互斥——一个 text 节点要么整体静态、要么整体绑定,没法写 `Status: {status}`。后果不变:TodoDetail 的标题、Stats 的计数仍然只能手写死,但缺的是插值语法而非绑定能力。本例的 Stats / TodoDetail 已改用 `bind` 演示可用部分。
2. ~~**导航不能传参**~~ → **2026-07-31 已解决。** 屏幕用 `params` 声明只读入参,push 边用 `navigation.params` 传值:`openTodo` 传 `todoTitle: item.title` / `todoStatus: item.status`,TodoDetail 因此知道点的是哪一行;TodoDetail 又把自己的 `todoTitle` 继续转发给 EditTodo 的 `originalTitle`,证明入参可以逐层往下传。两端模拟器实测:点第二行(不是第一行,以排除"沿用旧写死默认值"的假阳性)后详情页显示 "Ship phase 4 hardening" / "Status: done"。遗留的两条边界已单独记在下面。
3. ~~**列表增删改在 IR 里不可表达**~~ → **2026-07-31 已解决。** action 上新增 `mutations`,五个动词:`set`/`toggle` 改标量 state,`append`/`remove`/`update` 改 list。`addTodo` 现在是 `append todos` + `set newTodoTitle ""`,TodoRow 的 Done/Delete 分别是 `update`/`remove`——后两者作用于"触发它的那一行",所以只能从 itemTemplate 里触发,validate 会盯着这条。取值规则和导航传参完全一致(命中作用域里的名字就是引用,否则是字面量),所以仍然只有一套规则要学。原生 `steps` 依然可以并存,执行顺序是 steps → mutations → navigation。
4. **没有派生状态**。"3 total / 1 done" 无法从 todos 计算,只能手写。需要 computed state(count/filter 级别即可)。做完 mutations 后这条更刺眼了:现在列表真的会变,而 Stats 页的数字仍然是写死的。
5. ~~**没有声明式返回**~~ → **2026-07-30 复核:此缺口不成立。** `navigation: {type: pop}` 自 Phase 2(`18f9df0`)起就已存在于 schema、两端渲染器和两个原生解释器里,写这份记录时漏查了。TodoDetail 的"Back to list"、EditTodo 的 Save/Discard、Stats 的"Back to todos"已全部改用 `pop`,栈不再越叠越深;Android 实测 pop 回到详情页后入参仍在。
6. **没有 checkbox/toggle 控件**,完成状态只能用文字表示(与 IMPROVEMENTS P1 已有条目一致)。
7. **textField 没有多行模式**,备注只能单行。
8. ~~**`steps` 动词完全不校验**~~ → **2026-08-01 已解决。** 动词收成 schema 闭集(`validate` / `call_api` / `load` / `persist` / `navigate` / `open_url` / `select` / `share` / `track` / `notify`),拼错直接报错并列出可选值;另加语义校验盯住"这句交代与 action 对不对得上":`navigate` 只能与本 action 的 navigation 边同时出现,且必须在末位。`steps` 仍可整个不写——不表态就没有假话。本例的 `save` 已归入 `persist`。

以上 1–5、8 已作为新条目并入 IMPROVEMENTS.md P1。

## 导航传参暴露的新边界(2026-07-31)

把 2 做完以后,又撞到两条它自己解决不了的限制,单独记下来:

9. **入参喂不进可变 state**。入参是只读的,`textField` 绑不上。EditTodo 想把"当前标题"预填进输入框就做不到:`originalTitle` 只能当只读 caption 显示,输入框仍是自带 default 的 `editTitle` state。缺的是"用入参给 state 播种"(默认值可以是表达式,而不只是字面量)。
10. **能传的只有目标屏声明过的标量**。TodoDetail 的备注仍然写死,因为 `todos` 列表项只声明了 `title`/`status` 两个字段——传参传的是值不是引用,列表项里没有的字段,详情页也拿不到。真正的解法是让详情页按 id 去查数据,而这要等异步/数据源语义。

两条都不阻塞当前用法,已作为后续项写进 IMPROVEMENTS.md P1。

## 状态变更原语暴露的新边界(2026-07-31)

把 3 做完以后撞到的三条,都是"列表真的会变了"才暴露出来的:

11. **改完的 state 过不了导航**。在 Todos 里加一行,push 进详情页再 `pop` 回来,新加的那行没了——列表回到 default。**两端、两个模式都一样**,Android 上实测:Compile Mode 加 "Survives nav?" 后 push+pop,该行消失;Runtime Mode 加 "Runtime mode row" 后同样消失。原因是屏幕 state 用的是 `@State` / `remember`,离开屏幕就随 composition 一起销毁,不是 saveable 的。这条**不是 mutations 引入的**——textField 里的文字一直有同样问题——但在能增删列表之后它才变成用户看得见的数据丢失。真正的解法是 state 有持久化层级(临时 / 随栈保存 / 跨进程),现在一级都没有。
12. **跨屏改不了别人的 state**。mutation 只能改本屏声明的 state,所以详情页的"Mark as done"改不动 Todos 的列表——完成状态只能在列表页按行改。要跨屏就需要共享/提升状态,IR 里还没有这个概念。
13. **字面量和引用没法强制区分**。`status: open` 里的 `open` 是字面量,因为没有叫 `open` 的 state;哪天真加了一个同名 state,它会**静默变成引用**。这个歧义规则本来就存在(组件 prop、导航传参都是它),但 mutations 让字面量字符串(状态值、标签)变得常见得多,踩中的概率也就高了。缺的是一个显式转义(比如 `{literal: open}`)。

## 更正记录(2026-07-30 / 07-31)

复核第 1 条时发现它不成立:`text` 的 `bind` 字段自 Phase 2(`18f9df0`)就已端到端可用,是本记录漏查了 schema。已就地更正为真实缺口(文本插值),并把 `stats.ui.yaml` / `todoDetail.ui.yaml` 里能用 `bind` 表达的部分改成 `bind`,让例子不再传递"state 渲染不出来"的错误印象。仍然写死的只剩需要插值或派生状态的地方,并在 YAML 注释里标注了原因。

07-31 复核第 5 条时发现同类问题:`type: pop` 同样是 Phase 2 就有的能力,本记录和 IMPROVEMENTS.md 都把它当成了缺口。两处已更正,例子也改用 `pop`。

因此 dogfood 实际暴露的是 6 项缺口(1 和 5 都是误记),另加做完传参后新发现的 2 项。
