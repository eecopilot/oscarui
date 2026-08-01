import { camel, HEADER } from './util.mjs';
import { SWIFT_TYPE } from './renderer/swift-state.mjs';

// Params ride along as the route's associated values, which keeps them typed and
// gives each entry on the stack its own copy — pushing the same screen twice with
// different values behaves correctly.
function routeCase(ir) {
  const params = ir.params ?? [];
  if (!params.length) return `    case ${camel(ir.screen)}`;
  return `    case ${camel(ir.screen)}(${params.map(param => `${param.name}: ${SWIFT_TYPE[param.type]}`).join(', ')})`;
}

function destinationCase(ir) {
  const params = ir.params ?? [];
  const pattern = params.length ? `(${params.map(param => `let ${param.name}`).join(', ')})` : '';
  const args = [
    ...params.map(param => `${param.name}: ${param.name}`),
    `actions: ${ir.screen}ActionsImpl()`,
    'router: router',
  ];
  return [
    `                            case .${camel(ir.screen)}${pattern}:`,
    `                                ${ir.screen}View(${args.join(', ')})`,
    '                                    .padding(.top, 56)',
    '                                    .toolbar(.hidden, for: .navigationBar)',
  ];
}

export function emitAppSwift(screens, appName = 'OscarUI', config = {}) {
  const entry = screens.find(({ ir }) => ir.entry)?.ir ?? screens[0]?.ir;
  if (!entry) throw new Error('ios shell: at least one screen is required');
  const routes = screens.map(({ ir }) => ir);
  const animationsEnabled = config.navigation?.animation !== 'none';

  const lines = [
    `// ${HEADER}`,
    'import SwiftUI',
    'import Combine',
    '',
    'enum OscarRoute: Hashable {',
    ...routes.map(routeCase),
    '}',
    '',
    '@MainActor',
    'final class OscarRouter: ObservableObject {',
    '    @Published var path: [OscarRoute] = []',
    `    private let animationsEnabled = ${animationsEnabled ? 'true' : 'false'}`,
    '',
    '    func push(_ route: OscarRoute) {',
    '        update { path.append(route) }',
    '    }',
    '',
    '    func pop() {',
    '        update { if !path.isEmpty { path.removeLast() } }',
    '    }',
    '',
    '    private func update(_ change: () -> Void) {',
    '        if animationsEnabled {',
    '            change()',
    '            return',
    '        }',
    '        var transaction = Transaction(animation: nil)',
    '        transaction.disablesAnimations = true',
    '        withTransaction(transaction) { change() }',
    '    }',
    '}',
    '',
    '@main',
    `struct ${appName}: App {`,
    '    @StateObject private var router = OscarRouter()',
    '',
    '    var body: some Scene {',
    '        WindowGroup {',
    '            ZStack(alignment: .topLeading) {',
    '                NavigationStack(path: $router.path) {',
    `                    ${entry.screen}View(actions: ${entry.screen}ActionsImpl(), router: router)`,
    '                        .toolbar(.hidden, for: .navigationBar)',
    '                        .navigationDestination(for: OscarRoute.self) { route in',
    '                            switch route {',
    ...routes.flatMap(destinationCase),
    '                            }',
    '                        }',
    '                }',
    '',
    '                if !router.path.isEmpty {',
    '                    Button {',
    '                        router.pop()',
    '                    } label: {',
    '                        Text("‹")',
    '                            .font(Theme.Typography.title)',
    '                            .foregroundStyle(Theme.Colors.textPrimary)',
    '                            .frame(width: 48, height: 48)',
    '                    }',
    '                    .buttonStyle(.plain)',
    '                    .accessibilityLabel("Back")',
    '                    .padding(.leading, 8)',
    '                    .padding(.top, 8)',
    '                    .zIndex(1)',
    '                }',
    '            }',
    '        }',
    '    }',
    '}',
    '',
  ];

  return lines.join('\n');
}
