import { HEADER } from '../util.mjs';

export function emitRuntimeActionBridgeSwift(screens) {
  const lines = [`// ${HEADER}`, 'import Foundation', ''];
  for (const { ir } of screens) {
    lines.push(`protocol ${ir.screen}Actions {`);
    for (const action of ir.actions ?? []) lines.push(`    func ${action.name}()`);
    lines.push('}', '');
  }
  lines.push('final class RuntimeNativeActions {');
  for (const { ir } of screens) lines.push(`    private let ${lowerFirst(ir.screen)} = ${ir.screen}ActionsImpl()`);
  lines.push('', '    func invoke(screen: String, action: String) {', '        switch (screen, action) {');
  for (const { ir } of screens) {
    for (const action of ir.actions ?? []) {
      lines.push(`        case ("${ir.screen}", "${action.name}"):`);
      lines.push(`            ${lowerFirst(ir.screen)}.${action.name}()`);
    }
  }
  lines.push('        default:', '            print("OscarUI runtime: unknown native action \\(screen).\\(action)")', '        }', '    }', '}', '');
  return lines.join('\n');
}

export function emitRuntimeAppSwift(appName) {
  return `// ${HEADER}
import SwiftUI

@main
struct ${appName}: App {
    @StateObject private var store = RuntimeBundleStore()
    @StateObject private var router = RuntimeRouter()
    private let actions = RuntimeNativeActions()

    var body: some Scene {
        WindowGroup {
            ZStack(alignment: .topLeading) {
                NavigationStack(path: $router.path) {
                    RuntimeScreenView(
                        screenName: store.bundle.entryScreen,
                        params: [:],
                        bundle: store.bundle,
                        router: router,
                        actions: actions
                    )
                    .id(store.bundle.contentHash)
                    .toolbar(.hidden, for: .navigationBar)
                    .navigationDestination(for: RuntimeDestination.self) { destination in
                        RuntimeScreenView(
                            screenName: destination.screen,
                            params: destination.params,
                            bundle: store.bundle,
                            router: router,
                            actions: actions
                        )
                        .padding(.top, 56)
                        .toolbar(.hidden, for: .navigationBar)
                    }
                }

                if !router.path.isEmpty {
                    Button { router.pop(animated: store.bundle.navigationAnimationsEnabled) } label: {
                        Text("‹")
                            .font(RuntimeTokens(store.bundle.tokens).font("title"))
                            .foregroundStyle(RuntimeTokens(store.bundle.tokens).color("textPrimary"))
                            .frame(width: 48, height: 48)
                    }
                    .buttonStyle(.plain)
                    .accessibilityLabel("Back")
                    .padding(.leading, 8)
                    .padding(.top, 8)
                    .zIndex(1)
                }
            }
            .task { store.fetchRemoteUpdateIfConfigured() }
        }
    }
}
`;
}

export function emitRuntimeRendererSwift() {
  return `// ${HEADER}
import CryptoKit
import Combine
import Foundation
import SwiftUI
import UIKit

typealias RuntimeJSON = [String: Any]

enum RuntimeBundleError: Error, LocalizedError {
    case invalid(String)

    var errorDescription: String? {
        switch self { case .invalid(let message): return message }
    }
}

struct RuntimeBundle {
    static let runtimeAPI = 1
    static let schemaVersion = 2

    let contentHash: String
    let manifest: RuntimeJSON
    let payload: RuntimeJSON

    init(data: Data) throws {
        guard let envelope = try JSONSerialization.jsonObject(with: data) as? RuntimeJSON,
              let contentHash = envelope["contentHash"] as? String,
              let content = envelope["content"] as? String else {
            throw RuntimeBundleError.invalid("runtime bundle envelope is invalid")
        }
        let digest = SHA256.hash(data: Data(content.utf8)).map { String(format: "%02x", $0) }.joined()
        guard contentHash == "sha256:\\(digest)" else {
            throw RuntimeBundleError.invalid("runtime bundle hash mismatch")
        }
        guard let decoded = try JSONSerialization.jsonObject(with: Data(content.utf8)) as? RuntimeJSON,
              let manifest = decoded["manifest"] as? RuntimeJSON,
              let payload = decoded["payload"] as? RuntimeJSON else {
            throw RuntimeBundleError.invalid("runtime bundle content is invalid")
        }
        guard manifest["format"] as? String == "oscarui.runtime.bundle",
              (manifest["bundleVersion"] as? NSNumber)?.intValue == 1,
              let compatibility = manifest["compatibility"] as? RuntimeJSON,
              ((compatibility["minRuntimeApi"] as? NSNumber)?.intValue ?? Int.max) <= Self.runtimeAPI,
              ((compatibility["maxRuntimeApi"] as? NSNumber)?.intValue ?? Int.min) >= Self.runtimeAPI,
              (compatibility["uiSchemaVersion"] as? NSNumber)?.intValue == Self.schemaVersion else {
            throw RuntimeBundleError.invalid("runtime bundle is incompatible with this renderer")
        }
        self.contentHash = contentHash
        self.manifest = manifest
        self.payload = payload
    }

    var entryScreen: String { manifest["entryScreen"] as? String ?? screens.first?["screen"] as? String ?? "" }
    var screens: [RuntimeJSON] { payload["screens"] as? [RuntimeJSON] ?? [] }
    var components: [RuntimeJSON] { payload["components"] as? [RuntimeJSON] ?? [] }
    var tokens: RuntimeJSON { payload["tokens"] as? RuntimeJSON ?? [:] }
    var appConfig: RuntimeJSON { payload["appConfig"] as? RuntimeJSON ?? [:] }
    var navigationAnimationsEnabled: Bool {
        ((appConfig["navigation"] as? RuntimeJSON)?["animation"] as? String ?? "platform") != "none"
    }
    func screen(_ name: String) -> RuntimeJSON? { screens.first { $0["screen"] as? String == name } }
    func component(_ name: String) -> RuntimeJSON? { components.first { $0["component"] as? String == name } }
}

@MainActor
final class RuntimeBundleStore: ObservableObject {
    @Published private(set) var bundle: RuntimeBundle
    private let loader = RuntimeBundleLoader()

    init() {
        do { bundle = try loader.loadInitial() }
        catch { fatalError("OscarUI runtime could not load a valid bundle: \\(error.localizedDescription)") }
    }

    func fetchRemoteUpdateIfConfigured() {
        guard let runtime = bundle.appConfig["runtime"] as? RuntimeJSON,
              runtime["allowRemoteUpdates"] as? Bool == true,
              let value = runtime["remoteBundleURL"] as? String,
              let url = URL(string: value), url.scheme == "https" else { return }
        let timeout = (runtime["requestTimeoutSeconds"] as? NSNumber)?.doubleValue ?? 15
        var request = URLRequest(url: url, cachePolicy: .reloadIgnoringLocalCacheData, timeoutInterval: timeout)
        request.setValue(bundle.contentHash, forHTTPHeaderField: "If-None-Match")
        Task {
            do {
                let (data, response) = try await URLSession.shared.data(for: request)
                guard (response as? HTTPURLResponse)?.statusCode != 304 else { return }
                let next = try RuntimeBundle(data: data)
                guard next.contentHash != bundle.contentHash else { return }
                try loader.activate(data: data)
                bundle = next
            } catch {
                print("OscarUI runtime update rejected: \\(error.localizedDescription)")
            }
        }
    }
}

struct RuntimeBundleLoader {
    private let fileManager = FileManager.default
    private var directory: URL {
        let base = fileManager.urls(for: .applicationSupportDirectory, in: .userDomainMask)[0]
        return base.appendingPathComponent("OscarUI/runtime", isDirectory: true)
    }
    private var current: URL { directory.appendingPathComponent("current.json") }
    private var lastGood: URL { directory.appendingPathComponent("last-good.json") }

    func loadInitial() throws -> RuntimeBundle {
        for url in [current, lastGood] where fileManager.fileExists(atPath: url.path) {
            if let data = try? Data(contentsOf: url), let bundle = try? RuntimeBundle(data: data) { return bundle }
        }
        guard let url = Bundle.main.url(forResource: "oscarui.runtime", withExtension: "json") else {
            throw RuntimeBundleError.invalid("bundled oscarui.runtime.json is missing")
        }
        return try RuntimeBundle(data: Data(contentsOf: url))
    }

    func activate(data: Data) throws {
        _ = try RuntimeBundle(data: data)
        try fileManager.createDirectory(at: directory, withIntermediateDirectories: true)
        if fileManager.fileExists(atPath: current.path) {
            try? fileManager.removeItem(at: lastGood)
            try fileManager.copyItem(at: current, to: lastGood)
        }
        try data.write(to: current, options: .atomic)
    }
}

// A pushed screen plus the params the navigation edge resolved for it. Carrying
// the values on the stack entry means pushing one screen twice with different
// params behaves correctly.
struct RuntimeDestination: Hashable {
    let screen: String
    let params: [String: RuntimeScalar]
}

@MainActor
final class RuntimeRouter: ObservableObject {
    @Published var path: [RuntimeDestination] = []
    func push(_ destination: RuntimeDestination, animated: Bool) { update(animated: animated) { path.append(destination) } }
    func pop(animated: Bool) { update(animated: animated) { if !path.isEmpty { path.removeLast() } } }

    private func update(animated: Bool, _ change: () -> Void) {
        if animated {
            change()
            return
        }
        var transaction = Transaction(animation: nil)
        transaction.disablesAnimations = true
        withTransaction(transaction) { change() }
    }
}

enum RuntimeScalar: Hashable {
    case string(String), bool(Bool), int(Int), double(Double)

    init(_ value: Any?) {
        if let value = value as? String { self = .string(value) }
        else if let value = value as? Bool { self = .bool(value) }
        else if let value = value as? NSNumber {
            let double = value.doubleValue
            self = double.rounded() == double ? .int(value.intValue) : .double(double)
        } else { self = .string("") }
    }

    var text: String {
        switch self {
        case .string(let value): return value
        case .bool(let value): return value ? "true" : "false"
        case .int(let value): return String(value)
        case .double(let value): return String(value)
        }
    }
    var truthy: Bool {
        switch self {
        case .string(let value): return !value.isEmpty
        case .bool(let value): return value
        case .int(let value): return value != 0
        case .double(let value): return value != 0
        }
    }
}

@MainActor
final class RuntimeScreenState: ObservableObject {
    @Published var values: [String: RuntimeScalar]
    // Mutations rewrite lists, so this is observable state rather than the
    // constant it used to be.
    @Published var lists: [String: [[String: RuntimeScalar]]]

    init(screen: RuntimeJSON, params: [String: RuntimeScalar]) {
        var scalarValues: [String: RuntimeScalar] = [:]
        var listValues: [String: [[String: RuntimeScalar]]] = [:]
        for state in screen["state"] as? [RuntimeJSON] ?? [] {
            guard let name = state["name"] as? String, let type = state["type"] as? String else { continue }
            if type == "list" {
                // Every row carries the same synthetic identity Compile Mode
                // assigns, because remove/update match the triggering row on it.
                listValues[name] = (state["default"] as? [RuntimeJSON] ?? []).enumerated().map { index, row in
                    var mapped = Dictionary(uniqueKeysWithValues: row.map { ($0.key, RuntimeScalar($0.value)) })
                    mapped["id"] = .int(index)
                    return mapped
                }
            } else {
                scalarValues[name] = RuntimeScalar(state["default"])
            }
        }
        // Params read exactly like state, and validation guarantees no param
        // shadows a state name, so seeding them here makes every binding, text
        // template, and condition resolve without a second lookup path.
        for (name, value) in params { scalarValues[name] = value }
        values = scalarValues
        lists = listValues
    }

    // Ids are never reused, so a row removed while another is appended cannot
    // hand its identity to the newcomer.
    func nextId(_ list: String) -> Int {
        let ids = (lists[list] ?? []).compactMap { row -> Int? in
            if case .int(let value) = row["id"] { return value }
            return nil
        }
        return (ids.max() ?? -1) + 1
    }

    func binding(_ name: String) -> Binding<String> {
        Binding(
            get: { self.values[name]?.text ?? "" },
            set: { self.values[name] = .string($0) }
        )
    }
}

struct RuntimeContext {
    var props: [String: RuntimeScalar] = [:]
    var actionProps: [String: String] = [:]
    var item: [String: RuntimeScalar] = [:]
}

struct RuntimeScreenView: View {
    let screenName: String
    let bundle: RuntimeBundle
    @ObservedObject var router: RuntimeRouter
    let actions: RuntimeNativeActions
    @StateObject private var state: RuntimeScreenState

    init(screenName: String, params: [String: RuntimeScalar], bundle: RuntimeBundle, router: RuntimeRouter, actions: RuntimeNativeActions) {
        self.screenName = screenName
        self.bundle = bundle
        self.router = router
        self.actions = actions
        _state = StateObject(wrappedValue: RuntimeScreenState(screen: bundle.screen(screenName) ?? [:], params: params))
    }

    var body: some View {
        let screen = bundle.screen(screenName) ?? [:]
        let layout = screen["layout"] as? RuntimeJSON ?? [:]
        GeometryReader { proxy in
            ZStack(alignment: (layout["contentPosition"] as? String) == "center" ? .center : .top) {
                RuntimeTokens(bundle.tokens).color("background").ignoresSafeArea()
                RuntimeNodeGroup(
                    nodes: screen["body"] as? [RuntimeJSON] ?? [],
                    screen: screen,
                    screenName: screenName,
                    bundle: bundle,
                    state: state,
                    router: router,
                    actions: actions,
                    context: RuntimeContext()
                )
                .frame(maxWidth: RuntimeTokens(bundle.tokens).contentWidth(layout["contentWidth"] as? String), alignment: .center)
            }
            .frame(width: proxy.size.width, height: proxy.size.height)
        }
        .background(RuntimeTokens(bundle.tokens).color("background"))
        .modifier(RuntimeSafeAreaModifier(enabled: layout["safeArea"] as? Bool ?? true))
    }
}

struct RuntimeSafeAreaModifier: ViewModifier {
    let enabled: Bool
    func body(content: Content) -> some View { enabled ? AnyView(content) : AnyView(content.ignoresSafeArea()) }
}

struct RuntimeNodeGroup: View {
    let nodes: [RuntimeJSON]
    let screen: RuntimeJSON
    let screenName: String
    let bundle: RuntimeBundle
    @ObservedObject var state: RuntimeScreenState
    @ObservedObject var router: RuntimeRouter
    let actions: RuntimeNativeActions
    let context: RuntimeContext

    var body: some View {
        if nodes.count == 1, let node = nodes.first {
            RuntimeNodeView(node: node, screen: screen, screenName: screenName, bundle: bundle, state: state, router: router, actions: actions, context: context)
        } else {
            VStack {
                ForEach(Array(nodes.enumerated()), id: \\.offset) { _, node in
                    RuntimeNodeView(node: node, screen: screen, screenName: screenName, bundle: bundle, state: state, router: router, actions: actions, context: context)
                }
            }
        }
    }
}

struct RuntimeNodeView: View {
    let node: RuntimeJSON
    let screen: RuntimeJSON
    let screenName: String
    let bundle: RuntimeBundle
    @ObservedObject var state: RuntimeScreenState
    @ObservedObject var router: RuntimeRouter
    let actions: RuntimeNativeActions
    let context: RuntimeContext

    private var tokens: RuntimeTokens { RuntimeTokens(bundle.tokens) }
    private var type: String { node["type"] as? String ?? "" }

    var body: some View {
        if isVisible { rendered }
    }

    private var isVisible: Bool {
        guard let condition = node["visibleWhen"] as? RuntimeJSON,
              let name = condition["state"] as? String else { return true }
        let actual = resolve(name)
        if condition.keys.contains("equals") { return actual == RuntimeScalar(condition["equals"]) }
        if condition.keys.contains("notEquals") { return actual != RuntimeScalar(condition["notEquals"]) }
        return actual.truthy
    }

    private func resolve(_ binding: String) -> RuntimeScalar {
        if binding.hasPrefix("item.") { return context.item[String(binding.dropFirst(5))] ?? .string("") }
        return context.props[binding] ?? state.values[binding] ?? .string("")
    }

    // Mirrors navigationParamValue in compiler/renderer/ir-utils.mjs: a value is
    // a literal unless it names something in scope. Navigation params and
    // mutation values both resolve this way.
    private func scopedValue(_ value: Any?) -> RuntimeScalar {
        if let name = value as? String {
            if name.hasPrefix("item.") { return context.item[String(name.dropFirst(5))] ?? .string("") }
            if let found = context.props[name] ?? state.values[name] { return found }
        }
        return RuntimeScalar(value)
    }

    // Mirrors actionLines in compiler/renderer/swift-expressions.mjs, including
    // the order: native steps, then these in declaration order, then navigation.
    private func applyMutations(_ declaration: RuntimeJSON) {
        for mutation in declaration["mutations"] as? [RuntimeJSON] ?? [] {
            switch mutation["type"] as? String {
            case "set":
                guard let name = mutation["state"] as? String else { continue }
                state.values[name] = scopedValue(mutation["value"])
            case "toggle":
                guard let name = mutation["state"] as? String else { continue }
                state.values[name] = .bool(!(state.values[name]?.truthy ?? false))
            case "append":
                guard let name = mutation["list"] as? String else { continue }
                var row: [String: RuntimeScalar] = ["id": .int(state.nextId(name))]
                for (field, value) in mutation["values"] as? RuntimeJSON ?? [:] { row[field] = scopedValue(value) }
                state.lists[name, default: []].append(row)
            case "remove":
                guard let name = mutation["list"] as? String, let identity = context.item["id"] else { continue }
                state.lists[name]?.removeAll { $0["id"] == identity }
            case "update":
                guard let name = mutation["list"] as? String, let identity = context.item["id"],
                      var rows = state.lists[name] else { continue }
                for index in rows.indices where rows[index]["id"] == identity {
                    for (field, value) in mutation["values"] as? RuntimeJSON ?? [:] { rows[index][field] = scopedValue(value) }
                }
                state.lists[name] = rows
            default:
                continue
            }
        }
    }

    private func perform(_ requested: String) {
        var action = requested
        var seen = Set<String>()
        while let mapped = context.actionProps[action], !seen.contains(action) {
            seen.insert(action); action = mapped
        }
        actions.invoke(screen: screenName, action: action)
        guard let declaration = (screen["actions"] as? [RuntimeJSON] ?? []).first(where: { $0["name"] as? String == action })
        else { return }
        applyMutations(declaration)
        guard let navigation = declaration["navigation"] as? RuntimeJSON,
              let kind = navigation["type"] as? String else { return }
        if kind == "push", let target = navigation["screen"] as? String {
            var params: [String: RuntimeScalar] = [:]
            for (name, value) in navigation["params"] as? RuntimeJSON ?? [:] { params[name] = scopedValue(value) }
            router.push(RuntimeDestination(screen: target, params: params), animated: bundle.navigationAnimationsEnabled)
        }
        if kind == "pop" { router.pop(animated: bundle.navigationAnimationsEnabled) }
    }

    @ViewBuilder private var rendered: some View {
        switch type {
        case "column":
            VStack(alignment: columnAlignment, spacing: tokens.spacing(node["spacing"] as? String ?? "normal")) {
                childViews(node["children"] as? [RuntimeJSON] ?? [], context: context)
            }
            .padding(tokens.spacing(node["padding"] as? String ?? "none"))
        case "row":
            HStack(alignment: rowAlignment, spacing: tokens.spacing(node["spacing"] as? String ?? "normal")) {
                childViews(node["children"] as? [RuntimeJSON] ?? [], context: context)
            }
            .padding(tokens.spacing(node["padding"] as? String ?? "none"))
        case "text":
            Text(node["bind"] is String ? resolve(node["bind"] as! String).text : interpolate(node["value"] as? String ?? ""))
                .font(tokens.font(node["role"] as? String ?? "body"))
                .foregroundStyle(tokens.color(node["color"] as? String ?? "textPrimary"))
        case "image":
            AsyncImage(url: URL(string: node["url"] as? String ?? "")) { image in image.resizable().scaledToFill() } placeholder: { Color.gray.opacity(0.2) }
                .frame(height: (node["height"] as? NSNumber).map { CGFloat($0.doubleValue) })
                .clipShape(RoundedRectangle(cornerRadius: tokens.radius(node["radius"] as? String ?? "none")))
        case "button":
            runtimeButton
        case "textField":
            runtimeTextField
        case "list":
            runtimeList
        case "listRow":
            runtimeListRow
        case "component":
            runtimeComponent
        case "spacer":
            Spacer()
        default:
            Text("Unsupported runtime node: \\(type)").foregroundStyle(.red)
        }
    }

    @ViewBuilder private func childViews(_ children: [RuntimeJSON], context: RuntimeContext) -> some View {
        ForEach(Array(children.enumerated()), id: \\.offset) { _, child in
            RuntimeNodeView(node: child, screen: screen, screenName: screenName, bundle: bundle, state: state, router: router, actions: actions, context: context)
        }
    }

    private var columnAlignment: HorizontalAlignment {
        switch node["align"] as? String { case "start": return .leading; case "end": return .trailing; default: return .center }
    }
    private var rowAlignment: VerticalAlignment {
        switch node["align"] as? String { case "start": return .top; case "end": return .bottom; default: return .center }
    }

    private var runtimeButton: some View {
        let role = node["role"] as? String ?? "primary"
        return Button { perform(node["action"] as? String ?? "") } label: {
            Text(node["label"] as? String ?? "")
                .font(tokens.font("body"))
                .frame(minWidth: tokens.size("buttonMinWidth"), minHeight: tokens.size("controlHeight"))
                .padding(.horizontal, tokens.spacing("normal"))
        }
        .buttonStyle(.plain)
        .foregroundStyle(role == "primary" ? tokens.color("onPrimary") : tokens.color("primary"))
        .background(role == "primary" ? tokens.color("primary") : tokens.color("fieldBackground"), in: RoundedRectangle(cornerRadius: tokens.radius("large")))
        .overlay(role == "secondary" ? RoundedRectangle(cornerRadius: tokens.radius("large")).stroke(tokens.color("border"), lineWidth: tokens.size("borderWidth")) : nil)
    }

    @ViewBuilder private var runtimeTextField: some View {
        let name = node["bind"] as? String ?? ""
        let placeholder = node["placeholder"] as? String ?? ""
        Group {
            if node["secure"] as? Bool == true { SecureField(placeholder, text: state.binding(name)) }
            else { TextField(placeholder, text: state.binding(name)) }
        }
        .font(tokens.font("body"))
        .foregroundStyle(tokens.color("textPrimary"))
        .padding(.horizontal, tokens.spacing("normal"))
        .frame(height: tokens.size("controlHeight"))
        .background(tokens.color("fieldBackground"), in: RoundedRectangle(cornerRadius: tokens.radius("normal")))
        .overlay(RoundedRectangle(cornerRadius: tokens.radius("normal")).stroke(tokens.color("border"), lineWidth: tokens.size("borderWidth")))
        .keyboardType(keyboardType)
    }

    private var keyboardType: UIKeyboardType {
        switch node["keyboard"] as? String { case "email": return .emailAddress; case "number": return .numberPad; case "phone": return .phonePad; default: return .default }
    }

    private var runtimeList: some View {
        let name = node["bind"] as? String ?? ""
        let items = state.lists[name] ?? []
        let template = node["itemTemplate"] as? [RuntimeJSON] ?? []
        return VStack(alignment: .leading, spacing: 0) {
            ForEach(Array(items.enumerated()), id: \\.offset) { index, item in
                childViews(template, context: RuntimeContext(props: context.props, actionProps: context.actionProps, item: item))
                if index < items.count - 1 { Divider().padding(.leading, tokens.spacing("normal")) }
            }
        }
        .background(tokens.color("listRowBackground"), in: RoundedRectangle(cornerRadius: tokens.radius("normal")))
        .clipShape(RoundedRectangle(cornerRadius: tokens.radius("normal")))
    }

    private var runtimeListRow: some View {
        Button { perform(node["action"] as? String ?? "") } label: {
            HStack(spacing: tokens.spacing("normal")) {
                VStack(alignment: .leading, spacing: tokens.spacing("tight")) {
                    Text(boundText(literal: "title", binding: "titleBind")).font(tokens.font("body")).foregroundStyle(tokens.color("textPrimary"))
                    if node["subtitle"] != nil || node["subtitleBind"] != nil {
                        Text(boundText(literal: "subtitle", binding: "subtitleBind")).font(tokens.font("caption")).foregroundStyle(tokens.color("textSecondary"))
                    }
                }
                Spacer()
                Image(systemName: "chevron.right").foregroundStyle(tokens.color("chevron"))
            }
            .padding(.horizontal, tokens.spacing("normal"))
            .padding(.vertical, tokens.spacing("tight"))
            .frame(maxWidth: .infinity, minHeight: tokens.size("listRowMinHeight"), alignment: .leading)
        }
        .buttonStyle(.plain)
        .background(tokens.color("listRowBackground"))
    }

    private func boundText(literal: String, binding: String) -> String {
        if let name = node[binding] as? String { return resolve(name).text }
        return interpolate(node[literal] as? String ?? "")
    }

    // Mirrors compiler/renderer/interpolation.mjs so Runtime Mode renders the
    // same text as Compile Mode: a "{name}" placeholder resolves, and a doubled
    // brace is a literal brace.
    private func interpolate(_ template: String) -> String {
        guard template.contains("{") || template.contains("}") else { return template }
        var output = ""
        var index = template.startIndex
        while index < template.endIndex {
            let character = template[index]
            let next = template.index(after: index)
            if character == "{" || character == "}", next < template.endIndex, template[next] == character {
                output.append(character)
                index = template.index(after: next)
                continue
            }
            if character == "{", next < template.endIndex, let end = template[next...].firstIndex(of: "}") {
                let name = String(template[next..<end])
                if !name.isEmpty { output.append(resolve(name).text) }
                index = template.index(after: end)
                continue
            }
            output.append(character)
            index = next
        }
        return output
    }

    @ViewBuilder private var runtimeComponent: some View {
        if let name = node["name"] as? String, let component = bundle.component(name) {
            let next = componentContext(component)
            RuntimeNodeGroup(nodes: component["body"] as? [RuntimeJSON] ?? [], screen: screen, screenName: screenName, bundle: bundle, state: state, router: router, actions: actions, context: next)
        }
    }

    private func componentContext(_ component: RuntimeJSON) -> RuntimeContext {
        let supplied = node["props"] as? RuntimeJSON ?? [:]
        var next = RuntimeContext(actionProps: context.actionProps, item: context.item)
        for definition in component["props"] as? [RuntimeJSON] ?? [] {
            guard let name = definition["name"] as? String, let type = definition["type"] as? String else { continue }
            let value = supplied[name]
            if type == "action" { next.actionProps[name] = value as? String ?? "" }
            else if let string = value as? String, string.hasPrefix("item.") || state.values[string] != nil || context.props[string] != nil {
                next.props[name] = resolve(string)
            } else { next.props[name] = RuntimeScalar(value) }
        }
        return next
    }
}

struct RuntimeTokens {
    let values: RuntimeJSON
    init(_ values: RuntimeJSON) { self.values = values }
    func number(_ group: String, _ name: String) -> CGFloat {
        CGFloat(((values[group] as? RuntimeJSON)?[name] as? NSNumber)?.doubleValue ?? 0)
    }
    func spacing(_ name: String) -> CGFloat { number("spacing", name) }
    func radius(_ name: String) -> CGFloat { number("radius", name) }
    func size(_ name: String) -> CGFloat { number("size", name) }
    func contentWidth(_ name: String?) -> CGFloat? {
        guard let name, name != "fill" else { return nil }
        return size("content" + name.prefix(1).uppercased() + name.dropFirst())
    }
    func color(_ name: String) -> Color {
        Color(hex: ((values["color"] as? RuntimeJSON)?[name] as? String) ?? "#000000")
    }
    func font(_ name: String) -> Font {
        let definition = (values["typography"] as? RuntimeJSON)?[name] as? RuntimeJSON ?? [:]
        let size = (definition["size"] as? NSNumber)?.doubleValue ?? 16
        let weight: Font.Weight
        switch definition["weight"] as? String { case "bold": weight = .bold; case "semibold": weight = .semibold; default: weight = .regular }
        return .system(size: size, weight: weight)
    }
}

extension Color {
    init(hex: String) {
        let raw = hex.trimmingCharacters(in: CharacterSet.alphanumerics.inverted)
        var value: UInt64 = 0
        Scanner(string: raw).scanHexInt64(&value)
        let red = Double((value >> 16) & 0xff) / 255
        let green = Double((value >> 8) & 0xff) / 255
        let blue = Double(value & 0xff) / 255
        self.init(red: red, green: green, blue: blue)
    }
}
`;
}

function lowerFirst(value) {
  return value.charAt(0).toLowerCase() + value.slice(1);
}
