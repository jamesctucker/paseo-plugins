import EventKit
import Foundation

// Use one macOS app identity for consent and reads. Never accept arbitrary CLI options.
let arguments = Array(CommandLine.arguments.dropFirst())
let store = EKEventStore()

func report() {
    let status = EKEventStore.authorizationStatus(for: .reminder)
    let name: String
    switch status {
    case .fullAccess: name = "full-access"
    case .notDetermined: name = "not-determined"
    case .restricted: name = "restricted"
    case .writeOnly: name = "write-only"
    default: name = "denied"
    }
    print(#"{"authorized":\#(status == .fullAccess),"status":"\#(name)"}"#)
}

if arguments == ["authorize"] && EKEventStore.authorizationStatus(for: .reminder) == .notDetermined {
    store.requestFullAccessToReminders { _, _ in
        report()
        exit(0)
    }
    RunLoop.main.run()
} else if arguments == ["status"] || arguments == ["authorize"] {
    report()
} else {
    guard arguments == ["list"] || (arguments.count == 3 && arguments.prefix(2) == ["list", "--list-id"] &&
        !arguments[2].isEmpty && !arguments[2].hasPrefix("-")) else { exit(64) }
    guard EKEventStore.authorizationStatus(for: .reminder) == .fullAccess else { exit(77) }
    let paths = ["/opt/homebrew/bin/remindctl", "/usr/local/bin/remindctl"]
    guard let binary = paths.first(where: FileManager.default.isExecutableFile) else { exit(69) }
    let task = Process()
    task.executableURL = URL(fileURLWithPath: binary)
    task.arguments = arguments + ["--json", "--no-input"]
    try task.run()
    task.waitUntilExit()
    exit(task.terminationStatus)
}
