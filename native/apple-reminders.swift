import EventKit
import Foundation

private struct BridgeError: LocalizedError {
    let message: String
    var errorDescription: String? { message }
}

private struct Request: Decodable {
    let type: String
    let calendarIds: [String]?
    let requestAccess: Bool?
    let includeReadOnlyLists: Bool?
    let title: String?
    let reminder: ReminderWrite?
    let expected: ReminderExpected?
    let id: String?
    let externalId: String?
    let sourceId: String?
    let expectedTitle: String?
    let expectedReminders: [ReminderExpected]?
}

private struct ReminderWrite: Decodable {
    let id: String?
    let externalId: String?
    let calendarId: String
    let title: String
    let dueDate: String?
    let priority: String?
    let completed: Bool
}

private struct ReminderExpected: Decodable {
    let id: String
    let externalId: String?
    let legacySyncId: String?
    let createdAt: String?
    let updatedAt: String?
    let revision: String?
    let calendarId: String
    let title: String
    let dueDate: String?
    let priority: String?
    let completed: Bool

    func matches(_ reminder: EKReminder) -> Bool {
        (id == reminder.calendarItemIdentifier || (externalId != nil && externalId == reminder.calendarItemExternalIdentifier)) &&
        (externalId == nil || externalId == reminder.calendarItemExternalIdentifier) &&
        (createdAt == nil || createdAt == reminder.creationDate.map { timestampFormatter.string(from: $0) }) &&
        (updatedAt == nil || updatedAt == reminder.lastModifiedDate.map { timestampFormatter.string(from: $0) }) &&
        (revision == nil || revision == reminderRevision(reminder.lastModifiedDate)) &&
        legacySyncId?.lowercased() == syncIdentifier(reminder.notes) &&
        calendarId == reminder.calendar.calendarIdentifier && title == reminder.title &&
        dueDate == dueDay(reminder.dueDateComponents) && priority == priorityName(reminder.priority) &&
        completed == reminder.isCompleted
    }
}

private let markerPattern = #"\[obim-task:([0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12})\]"#
private let timestampFormatter: ISO8601DateFormatter = {
    let formatter = ISO8601DateFormatter()
    formatter.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
    formatter.timeZone = TimeZone(secondsFromGMT: 0)
    return formatter
}()

private func reminderRevision(_ date: Date?) -> String? {
    date.map { String($0.timeIntervalSinceReferenceDate.bitPattern) }
}

private func validateDeletionCatalog(expected: [(id: String, revision: String?)],
                                     actual: [(id: String, revision: String?)]) throws {
    let expectedIds = Set(expected.map { $0.id })
    let actualIds = Set(actual.map { $0.id })
    guard expectedIds.count == expected.count, actualIds.count == actual.count, expectedIds == actualIds else {
        throw BridgeError(message: "The Reminders list changed during deletion. Refresh and review its current reminders before trying again.")
    }
    let revisions = Dictionary(uniqueKeysWithValues: actual.map { ($0.id, $0.revision) })
    guard expected.allSatisfy({ item in
        guard let revision = item.revision, !revision.isEmpty, let actualRevision = revisions[item.id] ?? nil else { return false }
        return revision == actualRevision
    }) else {
        throw BridgeError(message: "A reminder changed or has no reliable modification information. The list was not deleted.")
    }
}

private func syncIdentifier(_ notes: String?) -> String? {
    guard let notes, let range = notes.range(of: markerPattern, options: .regularExpression) else { return nil }
    let marker = String(notes[range])
    let value = String(marker.dropFirst(11).dropLast())
    return UUID(uuidString: value)?.uuidString.lowercased()
}

private func removingLegacyMarkers(_ notes: String?) -> String? {
    guard let notes else { return nil }
    let cleaned = notes.replacingOccurrences(of: markerPattern, with: "", options: .regularExpression)
    return cleaned.isEmpty ? nil : cleaned
}

private func validateListRename(currentTitle: String, expectedTitle: String) throws {
    guard currentTitle == expectedTitle else {
        throw BridgeError(message: "This Reminders list was renamed during sync. Refresh and try again; its name was preserved.")
    }
}

private func priorityName(_ priority: Int) -> String? {
    switch priority {
    case 1...4: return "high"
    case 5: return "medium"
    case 6...9: return "low"
    default: return nil
    }
}

private func dayComponents(_ value: String) throws -> DateComponents {
    let parts = value.split(separator: "-", omittingEmptySubsequences: false)
    guard value.count == 10, parts.count == 3,
          let year = Int(parts[0]), let month = Int(parts[1]), let day = Int(parts[2]), year > 0 else {
        throw BridgeError(message: "The task due date is invalid.")
    }
    let calendar = Calendar(identifier: .gregorian)
    let components = DateComponents(calendar: calendar, year: year, month: month, day: day)
    guard let date = calendar.date(from: components),
          calendar.component(.year, from: date) == year,
          calendar.component(.month, from: date) == month,
          calendar.component(.day, from: date) == day else {
        throw BridgeError(message: "The task due date is invalid.")
    }
    return components
}

private func dueDay(_ components: DateComponents?) -> String? {
    guard let components, let year = components.year, let month = components.month, let day = components.day else { return nil }
    return String(format: "%04d-%02d-%02d", year, month, day)
}

private func changedDueDay(_ current: DateComponents?, _ day: String) throws -> DateComponents {
    let requested = try dayComponents(day)
    var result = current ?? requested
    result.year = requested.year
    result.month = requested.month
    result.day = requested.day
    return result
}

private func rescheduledDates(from oldDue: DateComponents, to newDue: DateComponents,
                              start: DateComponents?, alarms: [EKAlarm]?) throws -> (start: DateComponents?, alarms: [EKAlarm]?) {
    guard dueDay(oldDue) != dueDay(newDue) else { return (start, alarms) }
    var calendar = Calendar(identifier: .gregorian)
    calendar.timeZone = oldDue.timeZone ?? .current
    guard let oldDay = dueDay(oldDue), let newDay = dueDay(newDue),
          let oldDate = calendar.date(from: try dayComponents(oldDay)),
          let newDate = calendar.date(from: try dayComponents(newDay)),
          let days = calendar.dateComponents([.day], from: oldDate, to: newDate).day else {
        throw BridgeError(message: "The reminder’s notification dates could not be rescheduled safely.")
    }
    var nextStart = start
    if let start {
        var startCalendar = calendar
        startCalendar.timeZone = start.timeZone ?? calendar.timeZone
        if let date = startCalendar.date(from: start),
           let shifted = startCalendar.date(byAdding: .day, value: days, to: date) {
            let shiftedDay = startCalendar.dateComponents([.year, .month, .day], from: shifted)
            if let day = dueDay(shiftedDay) { nextStart = try changedDueDay(start, day) }
        }
    }
    let nextAlarms = try alarms?.map { alarm -> EKAlarm in
        guard alarm.structuredLocation == nil, let date = alarm.absoluteDate else { return alarm }
        guard alarm.type != .procedure else {
            throw BridgeError(message: "This reminder uses a legacy alert that Obim cannot reschedule safely. Change its due date in Apple Reminders.")
        }
        guard let shifted = calendar.date(byAdding: .day, value: days, to: date) else {
            throw BridgeError(message: "The reminder’s notification time could not be rescheduled safely.")
        }
        let copy = alarm.copy() as! EKAlarm
        copy.absoluteDate = shifted
        // EventKit's copy omits macOS alarm actions.
        if let email = alarm.emailAddress { copy.emailAddress = email }
        else if let sound = alarm.soundName { copy.soundName = sound }
        return copy
    }
    return (nextStart, nextAlarms)
}

private func listValue(_ calendar: EKCalendar) -> [String: Any] {
    ["id": calendar.calendarIdentifier, "title": calendar.title,
     "sourceId": calendar.source.sourceIdentifier, "sourceTitle": calendar.source.title,
     "writable": calendar.allowsContentModifications]
}

private func reminderValue(_ reminder: EKReminder) -> [String: Any] {
    var value: [String: Any] = ["id": reminder.calendarItemIdentifier,
                              "calendarId": reminder.calendar.calendarIdentifier,
                              "title": reminder.title ?? "", "completed": reminder.isCompleted]
    if let syncId = syncIdentifier(reminder.notes) { value["legacySyncId"] = syncId }
    if let externalId = reminder.calendarItemExternalIdentifier, !externalId.isEmpty { value["externalId"] = externalId }
    if let created = reminder.creationDate { value["createdAt"] = timestampFormatter.string(from: created) }
    if let updated = reminder.lastModifiedDate {
        value["updatedAt"] = timestampFormatter.string(from: updated)
        value["revision"] = reminderRevision(updated)
    }
    if let day = dueDay(reminder.dueDateComponents) { value["dueDate"] = day }
    if let priority = priorityName(reminder.priority) { value["priority"] = priority }
    return value
}

private func fetchReminders(_ store: EKEventStore, calendars: [EKCalendar]) async throws -> [EKReminder] {
    if calendars.isEmpty { return [] }
    let result: [EKReminder]? = await withCheckedContinuation { continuation in
        store.fetchReminders(matching: store.predicateForReminders(in: calendars)) { reminders in
            continuation.resume(returning: reminders)
        }
    }
    guard let result else { throw BridgeError(message: "Apple Reminders could not be read. Try syncing again.") }
    return result
}

private func authorize(_ store: EKEventStore, requestAccess: Bool) async throws {
    if EKEventStore.authorizationStatus(for: .reminder) == .notDetermined && requestAccess {
        let granted: Bool
        if #available(macOS 14.0, *) {
            granted = try await store.requestFullAccessToReminders()
        } else {
            granted = try await store.requestAccess(to: .reminder)
        }
        guard granted else { throw BridgeError(message: "Allow Obim to access Reminders in System Settings > Privacy & Security > Reminders, then connect again.") }
    }
    let status = EKEventStore.authorizationStatus(for: .reminder)
    if #available(macOS 14.0, *) {
        guard status == .fullAccess else { throw BridgeError(message: "Reminders access is unavailable. Connect in Obim’s Task Board settings and allow access in System Settings > Privacy & Security > Reminders.") }
    } else {
        guard status == .authorized else { throw BridgeError(message: "Allow Obim to access Reminders in System Settings > Privacy & Security > Reminders, then connect again.") }
    }
}

private func findReminder(_ store: EKEventStore, id: String?, externalId: String?, calendars: [EKCalendar]) async throws -> EKReminder? {
    if let id, let reminder = store.calendarItem(withIdentifier: id) as? EKReminder {
        if let externalId, externalId != reminder.calendarItemExternalIdentifier {
            throw BridgeError(message: "The linked reminder’s identity changed. Refresh before syncing it again.")
        }
        guard reminder.calendar.allowsContentModifications else { throw BridgeError(message: "The reminder’s list is read-only.") }
        return reminder
    }
    guard let externalId else { return nil }
    let matches = try await fetchReminders(store, calendars: calendars).filter { $0.calendarItemExternalIdentifier == externalId }
    guard matches.count <= 1 else { throw BridgeError(message: "More than one reminder has this Apple identifier. Refresh and resolve the duplicate before syncing.") }
    return matches.first
}

private func execute(_ request: Request) async throws -> [String: Any] {
    let store = EKEventStore()
    try await authorize(store, requestAccess: request.type == "snapshot" && request.requestAccess == true)
    let allCalendars = store.calendars(for: .reminder)
    let calendars = allCalendars.filter { $0.allowsContentModifications }
    switch request.type {
    case "snapshot":
        let ids = Set(request.calendarIds ?? [])
        let listedCalendars = request.includeReadOnlyLists == true ? allCalendars : calendars
        let reminders = try await fetchReminders(store, calendars: listedCalendars.filter { ids.contains($0.calendarIdentifier) })
        var snapshot: [String: Any] = ["lists": listedCalendars.map(listValue), "reminders": reminders.map(reminderValue)]
        snapshot["sources"] = store.sources.map { ["id": $0.sourceIdentifier, "title": $0.title] }
        if let sourceId = store.defaultCalendarForNewReminders()?.source.sourceIdentifier { snapshot["defaultSourceId"] = sourceId }
        return ["success": true, "snapshot": snapshot]
    case "create-list":
        let source = request.sourceId.flatMap { sourceId in calendars.first(where: { $0.source.sourceIdentifier == sourceId })?.source }
            ?? (request.sourceId == nil ? store.defaultCalendarForNewReminders()?.source : nil)
        guard let title = request.title, !title.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty,
              let source else {
            throw BridgeError(message: "The selected Reminders account is unavailable. Choose a writable account or set a default list in Apple Reminders.")
        }
        let calendar = EKCalendar(for: .reminder, eventStore: store)
        let matching = calendars.filter { $0.source.sourceIdentifier == source.sourceIdentifier && $0.title == title }
        guard matching.count <= 1 else {
            throw BridgeError(message: "More than one Reminders list has this name. Choose an existing list in Obim’s settings.")
        }
        if let existing = matching.first { return ["success": true, "list": listValue(existing)] }
        calendar.title = title
        calendar.source = source
        try store.saveCalendar(calendar, commit: true)
        return ["success": true, "list": listValue(calendar)]
    case "rename-list":
        guard let id = request.id, let title = request.title, let expectedTitle = request.expectedTitle,
              !title.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty,
              let calendar = calendars.first(where: { $0.calendarIdentifier == id }) else {
            throw BridgeError(message: "The Reminders list is unavailable. Refresh before renaming it.")
        }
        try validateListRename(currentTitle: calendar.title, expectedTitle: expectedTitle)
        guard !calendars.contains(where: { $0.calendarIdentifier != id && $0.source.sourceIdentifier == calendar.source.sourceIdentifier && $0.title == title }) else {
            throw BridgeError(message: "A Reminders list with this name already exists in the account. Choose a different project name.")
        }
        if calendar.title != title {
            calendar.title = title
            try store.saveCalendar(calendar, commit: true)
        }
        return ["success": true, "list": listValue(calendar)]
    case "delete-list":
        guard let id = request.id, let sourceId = request.sourceId, let expectedTitle = request.expectedTitle,
              let expected = request.expectedReminders,
              store.sources.contains(where: { $0.sourceIdentifier == sourceId }) else {
            throw BridgeError(message: "The selected Reminders account is unavailable. Nothing was deleted.")
        }
        guard let calendar = allCalendars.first(where: { $0.calendarIdentifier == id }) else {
            guard !allCalendars.contains(where: { $0.source.sourceIdentifier == sourceId && $0.title == expectedTitle }) else {
                throw BridgeError(message: "This Reminders list has a changed identifier. Refresh and review it before deleting.")
            }
            return ["success": true]
        }
        guard calendar.allowsContentModifications, calendar.source.sourceIdentifier == sourceId,
              calendar.title == expectedTitle, expected.allSatisfy({ $0.calendarId == id }) else {
            throw BridgeError(message: "The Reminders list changed or is read-only. Nothing was deleted.")
        }
        let actual = try await fetchReminders(store, calendars: [calendar])
        try validateDeletionCatalog(expected: expected.map { ($0.id, $0.revision) },
                                    actual: actual.map { ($0.calendarItemIdentifier, reminderRevision($0.lastModifiedDate)) })
        let expectedById = Dictionary(uniqueKeysWithValues: expected.map { ($0.id, $0) })
        guard actual.allSatisfy({ expectedById[$0.calendarItemIdentifier]?.matches($0) == true }) else {
            throw BridgeError(message: "A reminder changed during deletion. The list was not deleted.")
        }
        try store.removeCalendar(calendar, commit: true)
        return ["success": true]
    case "upsert":
        guard let write = request.reminder,
              !write.title.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty,
              let calendar = calendars.first(where: { $0.calendarIdentifier == write.calendarId }) else {
            throw BridgeError(message: "The selected Reminders list is unavailable or the task is invalid. Choose a writable list again.")
        }
        let linked = write.id != nil || write.externalId != nil
        let existing = try await findReminder(store, id: write.id, externalId: write.externalId ?? request.expected?.externalId, calendars: calendars)
        if linked && existing == nil {
            throw BridgeError(message: "The linked reminder no longer exists. Refresh before syncing this task again.")
        }
        if linked {
            guard let expected = request.expected, let existing, expected.matches(existing) else {
                throw BridgeError(message: "This reminder changed during sync. Refresh and try again; its changes were preserved.")
            }
        } else if request.expected != nil {
            throw BridgeError(message: "A new reminder cannot replace an existing reminder snapshot.")
        }
        let reminder = existing ?? EKReminder(eventStore: store)
        reminder.calendar = calendar
        reminder.title = write.title
        if let day = write.dueDate {
            let oldDue = reminder.dueDateComponents
            let newDue = try changedDueDay(oldDue, day)
            let schedule = try oldDue.map {
                try rescheduledDates(from: $0, to: newDue, start: reminder.startDateComponents, alarms: reminder.alarms)
            }
            reminder.dueDateComponents = newDue
            if let schedule, dueDay(oldDue) != day {
                reminder.startDateComponents = schedule.start
                reminder.alarms = schedule.alarms
            }
            if existing == nil { reminder.startDateComponents = try dayComponents(day) }
        } else if reminder.dueDateComponents != nil {
            reminder.dueDateComponents = nil
        }
        if priorityName(reminder.priority) != write.priority {
            reminder.priority = ["high": 1, "medium": 5, "low": 9][write.priority ?? ""] ?? 0
        }
        if reminder.isCompleted != write.completed { reminder.isCompleted = write.completed }
        try store.save(reminder, commit: true)
        return ["success": true, "reminder": reminderValue(reminder)]
    case "delete":
        guard let id = request.id, let expected = request.expected else {
            throw BridgeError(message: "A current reminder snapshot is required before deletion.")
        }
        if let reminder = try await findReminder(store, id: id, externalId: request.externalId ?? expected.externalId, calendars: calendars) {
            if expected.revision == nil || reminderRevision(reminder.lastModifiedDate) == nil || !expected.matches(reminder) {
                throw BridgeError(message: "This reminder changed during sync and was not deleted. Refresh and try again.")
            }
            try store.remove(reminder, commit: true)
        }
        return ["success": true]
    case "remove-legacy-marker":
        guard let id = request.id, let expected = request.expected,
              let reminder = try await findReminder(store, id: id, externalId: expected.externalId, calendars: calendars),
              expected.matches(reminder) else {
            throw BridgeError(message: "This reminder changed before its old pairing marker could be removed. Refresh and try again.")
        }
        let cleaned = removingLegacyMarkers(reminder.notes)
        if cleaned != reminder.notes {
            reminder.notes = cleaned
            try store.save(reminder, commit: true)
        }
        return ["success": true, "reminder": reminderValue(reminder)]
    default:
        throw BridgeError(message: "The Reminders request is invalid.")
    }
}

private func selfTest() throws {
    precondition(timestampFormatter.string(from: Date(timeIntervalSince1970: 0.125)) == "1970-01-01T00:00:00.125Z")
    let revisionDate = Date(timeIntervalSinceReferenceDate: 800_000_000.000001)
    let laterRevisionDate = Date(timeIntervalSinceReferenceDate: 800_000_000.000002)
    precondition(reminderRevision(revisionDate) != reminderRevision(laterRevisionDate))
    try validateDeletionCatalog(expected: [("one", reminderRevision(revisionDate))],
                                actual: [("one", reminderRevision(revisionDate))])
    try validateDeletionCatalog(expected: [], actual: [])
    for actual in [[("one", reminderRevision(laterRevisionDate))], [("new", reminderRevision(revisionDate))],
                   [("one", nil)], [("one", reminderRevision(revisionDate)), ("two", reminderRevision(revisionDate))]] {
        do {
            try validateDeletionCatalog(expected: [("one", reminderRevision(revisionDate))], actual: actual)
            preconditionFailure("Changed or unknown deletion catalog was accepted")
        } catch {}
    }
    let uuid = "f53ccb87-e037-4f8f-a327-322e3c275d38"
    let notes = "Keep my note and URL: https://example.com"
    let paired = notes + "\n\n[obim-task:" + uuid + "]"
    precondition(paired.hasPrefix(notes))
    precondition(syncIdentifier(paired) == uuid)
    precondition(syncIdentifier("[obim-task:------------------------------------]\n" + paired) == uuid)
    precondition(removingLegacyMarkers(paired) == notes + "\n\n")
    precondition(removingLegacyMarkers("[obim-task:" + uuid + "]") == nil)
    precondition(removingLegacyMarkers("[obim-task:invalid] " + notes) == "[obim-task:invalid] " + notes)
    precondition(removingLegacyMarkers(notes) == notes)
    try validateListRename(currentTitle: "Research", expectedTitle: "Research")
    do {
        try validateListRename(currentTitle: "Renamed on iPhone", expectedTitle: "Research")
        preconditionFailure("Stale list rename accepted")
    } catch {}
    precondition(priorityName(4) == "high" && priorityName(5) == "medium" && priorityName(6) == "low")
    var timed = try dayComponents("2026-11-03")
    timed.hour = 9
    timed.minute = 45
    timed.timeZone = TimeZone(identifier: "Europe/Warsaw")
    let moved = try changedDueDay(timed, "2026-11-04")
    precondition(dueDay(moved) == "2026-11-04" && moved.hour == 9 && moved.minute == 45 && moved.timeZone == timed.timeZone)
    var due = try dayComponents("2026-03-28")
    due.timeZone = TimeZone(identifier: "Europe/Warsaw")
    due.hour = 9
    due.minute = 45
    var calendar = Calendar(identifier: .gregorian)
    calendar.timeZone = due.timeZone!
    let alarmDate = calendar.date(from: due)!
    let absolute = EKAlarm(absoluteDate: alarmDate)
    absolute.soundName = "Glass"
    let early = EKAlarm(absoluteDate: calendar.date(byAdding: .day, value: -1, to: alarmDate)!)
    early.emailAddress = "reminder@example.com"
    let relative = EKAlarm(relativeOffset: -900)
    let location = EKAlarm(absoluteDate: alarmDate)
    location.structuredLocation = EKStructuredLocation(title: "Office")
    location.proximity = .enter
    let alarms = [absolute, early, relative, location]
    let newDue = try changedDueDay(due, "2026-03-29")
    let schedule = try rescheduledDates(from: due, to: newDue, start: due, alarms: alarms)
    precondition(dueDay(schedule.start) == "2026-03-29" && schedule.start?.hour == 9 && schedule.start?.minute == 45)
    let nextAlarm = schedule.alarms![0]
    let nextTime = calendar.dateComponents([.year, .month, .day, .hour, .minute], from: nextAlarm.absoluteDate!)
    precondition(nextTime.day == 29 && nextTime.hour == 9 && nextTime.minute == 45)
    precondition(nextAlarm.absoluteDate!.timeIntervalSince(alarmDate) == 23 * 3600)
    precondition(nextAlarm.soundName == "Glass" && absolute.absoluteDate == alarmDate)
    precondition(calendar.component(.day, from: schedule.alarms![1].absoluteDate!) == 28)
    precondition(schedule.alarms![1].emailAddress == early.emailAddress)
    precondition(schedule.alarms![2] === relative && relative.absoluteDate == nil && relative.relativeOffset == -900)
    precondition(schedule.alarms![3] === location && location.absoluteDate == alarmDate)
    let unchanged = try rescheduledDates(from: due, to: due, start: due, alarms: alarms)
    precondition(unchanged.start == due && unchanged.alarms![0] === absolute && unchanged.alarms![1] === early)
    do {
        _ = try dayComponents("2026-02-30")
        preconditionFailure("Invalid date accepted")
    } catch {}
}

@main private struct RemindersBridge {
    static func main() async {
        do {
            if CommandLine.arguments.contains("--self-test") {
                try selfTest()
                print("Apple Reminders helper checks passed.")
                return
            }
            let data = FileHandle.standardInput.readData(ofLength: 1024 * 1024 + 1)
            guard data.count <= 1024 * 1024 else { throw BridgeError(message: "The Reminders request is too large.") }
            let request = try JSONDecoder().decode(Request.self, from: data)
            let response = try await execute(request)
            let output = try JSONSerialization.data(withJSONObject: response, options: [.sortedKeys])
            FileHandle.standardOutput.write(output)
        } catch {
            let response: [String: Any] = ["success": false, "error": error.localizedDescription]
            if let output = try? JSONSerialization.data(withJSONObject: response) { FileHandle.standardOutput.write(output) }
        }
    }
}
