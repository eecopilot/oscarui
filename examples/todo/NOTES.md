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

## 做得好的地方

- token 换肤(primary 换成绿色)一处生效,两端一致
- 组件复用 + `for` 循环 + action prop 映射顺畅
- `visibleWhen` 条件渲染、list 默认数据、双端导航都符合预期
- 从零到两端可跑的 App 不到一小时,写的全部是声明式 YAML

## IR 表达缺口(按疼痛程度排序)

1. ~~**text 节点不能绑定 state**(最痛)~~ → **更正为:text 无法把字面量和 state 混排(插值)**。原记录说 `text` 只能显示静态 `value`,这是错的:`text: {bind: stateName}` 早就支持(schema `textBinding`,两端渲染器产出 `Text(String(x))` / `x.toString()`,string/int/bool 实测均通过)。写这份记录时没发现该字段,漏查了 schema。真实的限制是 `value` 与 `bind` 在 schema 里 `oneOf` 互斥——一个 text 节点要么整体静态、要么整体绑定,没法写 `Status: {status}`。后果不变:TodoDetail 的标题、Stats 的计数仍然只能手写死,但缺的是插值语法而非绑定能力。本例的 Stats / TodoDetail 已改用 `bind` 演示可用部分。
2. **导航不能传参**。点某一行 todo,TodoDetail 无法知道点的是哪一条;详情页只能是静态占位。需要 route params(如 `navigation: {screen: TodoDetail, params: {id: todo.id}}`)+ 屏幕入参声明。
3. **列表增删改在 IR 里不可表达**。"把 newTodoTitle 追加进 todos"只能藏在原生 action 的 `steps: [save]` 黑盒里,预览/Runtime Mode 都看不到效果。需要最小的声明式 state 变更原语(append/remove/update/toggle)。
4. **没有派生状态**。"3 total / 1 done" 无法从 todos 计算,只能手写。需要 computed state(count/filter 级别即可)。
5. **没有声明式返回**。导航只有 `push`,"Back to list"只能再 push 一层,栈越叠越深。需要 `type: pop`(或 back)。
6. **没有 checkbox/toggle 控件**,完成状态只能用文字表示(与 IMPROVEMENTS P1 已有条目一致)。
7. **textField 没有多行模式**,备注只能单行。
8. **`steps` 动词完全不校验**。`steps: [validate, save]` 里写任何字符串都通过 validate,拼错也不会被发现;要么给出受控词表,要么校验与原生实现的对应关系。

以上 1–5、8 已作为新条目并入 IMPROVEMENTS.md P1。

## 更正记录(2026-07-30)

复核第 1 条时发现它不成立:`text` 的 `bind` 字段自 Phase 2(`18f9df0`)就已端到端可用,是本记录漏查了 schema。已就地更正为真实缺口(文本插值),并把 `stats.ui.yaml` / `todoDetail.ui.yaml` 里能用 `bind` 表达的部分改成 `bind`,让例子不再传递"state 渲染不出来"的错误印象。仍然写死的只剩需要插值或派生状态的地方,并在 YAML 注释里标注了原因。

因此 dogfood 实际暴露的是 7 项缺口,不是 8 项。
