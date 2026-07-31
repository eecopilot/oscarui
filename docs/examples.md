# OscarUI examples

These snippets are designed to be copied into `src/screens/*.ui.yaml`, `src/components/*.ui.yaml`, or `src/app.config.yaml`.

## Form state

```yaml
state:
  - name: email
    type: string

body:
  - type: textField
    bind: email
    placeholder: Email
    keyboard: email
  - type: button
    label: Continue
    action: submit

actions:
  - name: submit
    steps: [validate, submit]
```

## Native navigation

```yaml
actions:
  - name: openDashboard
    steps: [navigate]
    navigation:
      type: push
      screen: Dashboard
  - name: goBack
    steps: [navigate]
    navigation:
      type: pop
```

Configure platform transitions in `src/app.config.yaml`:

```yaml
navigation:
  animation: none # none | platform
```

## Passing values to the screen you push

A screen declares what it needs; every `push` edge that opens it must supply
exactly that. Params are read-only scalars — readable through `bind`, text
interpolation, and `visibleWhen`, but never a `textField` target.

```yaml
# src/screens/todoDetail.ui.yaml
screen: TodoDetail
params:
  - name: todoTitle
    type: string
  - name: todoStatus
    type: string

body:
  - type: text
    role: title
    bind: todoTitle
  - type: text
    value: "Status: {todoStatus}"
```

Each value is a literal unless it names something in scope — the same rule
component props follow:

```yaml
# src/screens/todos.ui.yaml
actions:
  # `item.field` reads the row that triggered the action, so this action must
  # only be reachable from inside a list itemTemplate.
  - name: openTodo
    steps: [navigate]
    navigation:
      type: push
      screen: TodoDetail
      params:
        todoTitle: item.title # list item field
        todoStatus: item.status
  - name: openArchive
    steps: [navigate]
    navigation:
      type: push
      screen: TodoDetail
      params:
        todoTitle: archivedTitle # a state name in scope resolves to its value
        todoStatus: archived # anything else is a literal
```

A screen's own params are in scope too, so a value can be forwarded further down
the stack. The entry screen cannot declare params, because no edge reaches it.

Two limits worth knowing: params cannot seed mutable state (a `textField` still
needs its own `state`), and Compile Mode passes them through the native back
stack, so they survive `pop` but not a process restart.

## Lists and item binding

```yaml
state:
  - name: projects
    type: list
    item:
      fields:
        - name: title
          type: string
    default:
      - title: iOS app
      - title: Android app

body:
  - type: list
    bind: projects
    itemTemplate:
      - type: listRow
        titleBind: item.title
        action: selectProject
```

## Reusable components

Component definition:

```yaml
component: ProjectRow

props:
  - name: title
    type: string
  - name: onSelect
    type: action

body:
  - type: listRow
    titleBind: title
    action: onSelect
```

Component use inside a list:

```yaml
- use: ProjectRow
  for: project in projects
  title: project.title
  onSelect: selectProject
```

## Conditional rendering

```yaml
- type: text
  value: No projects yet
  visibleWhen:
    state: isEmpty
    equals: true
```

## Text interpolation

A `text` value may mix literal text with `{placeholder}` references to scalar
state or props, so one node can render both:

```yaml
state:
  - name: userName
    type: string
    default: Ada
  - name: unreadCount
    type: int
    default: 3

body:
  - type: text
    value: "Hi {userName}, you have {unreadCount} unread"
```

Rules:

- A placeholder names scalar state or a scalar prop. Inside a list
  `itemTemplate` it may also be `{item.field}`.
- `int` and `bool` render the same way `bind` renders them (`3`, `true`).
- Write `{{` and `}}` for literal braces: `"{{draft}}"` renders `{draft}`.
- An unmatched `{` or `}`, an empty `{}`, or a placeholder naming something
  undeclared or non-scalar is a validation error — `validate` fails rather than
  emitting the brace literally.
- Interpolation also works in `listRow` `title` and `subtitle`. `button.label`
  and `textField.placeholder` are literal-only for now.

`bind` remains available as the shorthand for a whole-value binding —
`bind: userName` is equivalent to `value: "{userName}"`.

## Native application configuration

```yaml
app:
  name: ExampleApp
  displayName: Example App
  bundleId: dev.example.ExampleApp
  applicationId: dev.example.app
  versionName: "1.2.0"
  versionCode: 12

orientation:
  phone: portrait
  tablet: all

assets:
  appIcon: src/assets/app-icon.png
  launchImage: src/assets/launch.png
```

Both asset paths must point to PNG files inside `src/assets/`; the app icon must be 1024x1024. OscarUI copies them into the generated Xcode asset catalog and Android resources.

## Hand-written native actions

An action declared in IR becomes a Swift and Kotlin interface method. Implement platform behavior outside generated output:

```swift
// src/native/ios/LoginActionsImpl.swift
final class LoginActionsImpl: LoginActions {
    func login() {
        // Native Swift implementation
    }
}
```

```kotlin
// src/native/android/LoginActionsImpl.kt
class LoginActionsImpl : LoginActions {
    override fun login() {
        // Native Kotlin implementation
    }
}
```
