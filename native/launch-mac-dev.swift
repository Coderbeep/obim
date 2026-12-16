import AppKit

// Launch Services gives Obim Dev its own permission identity. Directly spawning
// Electron can attribute EventKit requests to the editor hosting the terminal.
let directory = URL(fileURLWithPath: CommandLine.arguments[0]).deletingLastPathComponent()
let configuration = NSWorkspace.OpenConfiguration()
configuration.createsNewApplicationInstance = true
configuration.activates = false
configuration.environment = ProcessInfo.processInfo.environment
let entry = URL(fileURLWithPath: CommandLine.arguments[1]).standardizedFileURL.path
configuration.arguments = [entry] + CommandLine.arguments.dropFirst(2)

// Keep Electron Vite's wait, Ctrl-C and main-process restart behavior scoped
// to this instance, even when another checkout is running.
var instance: NSRunningApplication?
var observation: NSKeyValueObservation?
var stopping = false
let signals = [SIGINT, SIGTERM, SIGHUP].map { number in
    signal(number, SIG_IGN)
    let source = DispatchSource.makeSignalSource(signal: number, queue: .main)
    source.setEventHandler {
        stopping = true
        instance?.terminate()
    }
    source.resume()
    return source
}
NSWorkspace.shared.openApplication(at: directory.appendingPathComponent("Obim Dev.app"), configuration: configuration) { app, error in
    guard let app else {
        fputs("Could not launch Obim Dev. \(error?.localizedDescription ?? "")\n", stderr)
        exit(1)
    }
    instance = app
    observation = app.observe(\.isTerminated, options: [.initial, .new]) { app, _ in
        if app.isTerminated { exit(0) }
    }
    if stopping { app.terminate() }
}
RunLoop.main.run()
