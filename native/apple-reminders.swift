import EventKit
import Foundation
import CryptoKit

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
    let notes: String?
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
    let notes: String?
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
        notesMatch(notes, reminder.notes) &&
        dueDate == dueDay(reminder.dueDateComponents) && priority == priorityName(reminder.priority) &&
        completed == reminder.isCompleted
    }
}

private func notesMatch(_ expected: String?, _ actual: String?) -> Bool {
    guard let expected else { return true }
    return expected.utf8.elementsEqual((actual ?? "").utf8)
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

private func removingLegacyMarkers(_ notes: String?) throws -> String? {
    guard let notes else { return nil }
    let matches = try NSRegularExpression(pattern: markerPattern).matches(in: notes, range: NSRange(notes.startIndex..., in: notes))
    if matches.isEmpty { return notes }
    guard matches.count == 1, let range = Range(matches[0].range, in: notes) else {
        throw BridgeError(message: "These notes contain ambiguous old Obim markers. Review them in Apple Reminders; their text was preserved.")
    }
    let prefix = notes[..<range.lowerBound]
    let suffix = notes[range.upperBound...]
    guard (prefix.isEmpty || prefix.hasSuffix("\n\n") || prefix.hasSuffix("\r\n\r\n")),
          suffix.allSatisfy({ $0.isWhitespace }) else {
        throw BridgeError(message: "The old Obim marker is mixed with authored note text. Review it in Apple Reminders; no text was removed.")
    }
    let cleaned = String(prefix) + String(suffix)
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
                              "title": reminder.title ?? "", "notes": reminder.notes ?? "", "completed": reminder.isCompleted]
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

private func watchEventData(_ type: String, error: String? = nil) throws -> Data {
    var event: [String: Any] = ["type": type]
    if let error { event["error"] = error }
    var data = try JSONSerialization.data(withJSONObject: event, options: [.sortedKeys])
    data.append(0x0a)
    return data
}

private func watchChanges() async throws {
    let store = EKEventStore()
    try await authorize(store, requestAccess: false)
    let observer = NotificationCenter.default.addObserver(forName: .EKEventStoreChanged, object: store, queue: .main) { _ in
        if let data = try? watchEventData("changed") { FileHandle.standardOutput.write(data) }
    }
    let input = DispatchSource.makeReadSource(fileDescriptor: FileHandle.standardInput.fileDescriptor, queue: .main)
    defer {
        NotificationCenter.default.removeObserver(observer)
        input.setEventHandler {}
        input.cancel()
        withExtendedLifetime(store) {}
    }
    FileHandle.standardOutput.write(try watchEventData("ready"))
    await withCheckedContinuation { (continuation: CheckedContinuation<Void, Never>) in
        input.setEventHandler {
            if FileHandle.standardInput.availableData.isEmpty {
                input.cancel()
                continuation.resume()
            }
        }
        input.resume()
    }
}

private func findReminder(_ store: EKEventStore, id: String?, externalId: String?, calendars: [EKCalendar]) async throws -> EKReminder? {
    if let id, let reminder = store.calendarItem(withIdentifier: id) as? EKReminder {
        if let externalId, externalId != reminder.calendarItemExternalIdentifier {
            throw BridgeError(message: "The linked reminder’s identity changed. Refresh before syncing it again.")
        }
        guard reminder.calendar.allowsContentModifications,
              calendars.contains(where: { $0.calendarIdentifier == reminder.calendar.calendarIdentifier }) else {
            throw BridgeError(message: "The reminder moved outside the writable sync scope. Refresh before syncing it again.")
        }
        return reminder
    }
    guard let externalId else { return nil }
    let matches = try await fetchReminders(store, calendars: calendars).filter { $0.calendarItemExternalIdentifier == externalId }
    guard matches.count <= 1 else { throw BridgeError(message: "More than one reminder has this Apple identifier. Refresh and resolve the duplicate before syncing.") }
    return matches.first
}

private func execute(_ request: Request, calendarScope: String? = nil) async throws -> [String: Any] {
    let store = EKEventStore()
    try await authorize(store, requestAccess: request.type == "snapshot" && request.requestAccess == true)
    let allCalendars = store.calendars(for: .reminder).filter { calendarScope == nil || $0.calendarIdentifier == calendarScope }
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
              write.notes?.contains("\0") != true,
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
        if existing == nil || reminder.calendar.calendarIdentifier != calendar.calendarIdentifier { reminder.calendar = calendar }
        reminder.title = write.title
        if let notes = write.notes, !notesMatch(notes, reminder.notes) {
            reminder.notes = notes.isEmpty ? nil : notes
        }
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
        let cleaned = try removingLegacyMarkers(reminder.notes)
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
    let watchReady = try watchEventData("ready")
    let watchError = try watchEventData("error", error: "Line one\nLine two")
    precondition(watchReady == Data("{\"type\":\"ready\"}\n".utf8))
    precondition(watchError.filter { $0 == 0x0a }.count == 1)
    let decodedWatchError = try JSONSerialization.jsonObject(with: watchError) as? [String: String]
    precondition(decodedWatchError == ["type":"error", "error":"Line one\nLine two"])
    precondition(notesMatch(nil, "Keep") && notesMatch("", nil) && notesMatch("", ""))
    precondition(!notesMatch("", "Keep") && !notesMatch("Before", "After"))
    precondition(!notesMatch("é", "e\u{301}"))
    let multilineNotes = "# Zażółć 📝\r\n\t- [ ] Keep trailing spaces  \n"
    precondition(notesMatch(multilineNotes, multilineNotes) && !notesMatch(multilineNotes, multilineNotes.trimmingCharacters(in: .whitespacesAndNewlines)))
    let nullsEqual = try jsonEqual(NSNull(), NSNull())
    let stringsEqual = try jsonEqual("section-id", "section-id")
    let scalarMismatch = try jsonEqual("section-id", NSNull())
    precondition(nullsEqual && stringsEqual && !scalarMismatch)
    precondition(ObimReminderMetadataSelfTest())
    let sibling: [String: Any] = ["id":"sibling", "title":"Keep", "sectionId":NSNull(), "tags":["safe"]]
    let saved: [String: Any] = ["id":"resolved", "externalId":"server", "calendarId":"root", "title":"Task", "completed":false, "sectionId":NSNull(), "tags":["work"]]
    let readback: [String: Any] = ["sections":[], "reminders":[sibling, saved]]
    let write: [String: Any] = ["reminder":saved]
    let omittedNotes = try JSONDecoder().decode(ReminderWrite.self, from: jsonData(saved))
    precondition(omittedNotes.notes == nil)
    var savedWithNotes = saved; savedWithNotes["notes"] = multilineNotes
    let decodedNotes = try JSONDecoder().decode(ReminderWrite.self, from: jsonData(savedWithNotes))
    precondition(decodedNotes.notes == multilineNotes)
    var clearedNotes = saved; clearedNotes["notes"] = ""
    let decodedClear = try JSONDecoder().decode(ReminderWrite.self, from: jsonData(clearedNotes))
    precondition(decodedClear.notes == "")
    let notesReadback: [String: Any] = ["sections":[], "reminders":[sibling, savedWithNotes]]
    let omittedNotesReady = try sectionReadbackReady(type: "section-upsert", raw: write, before: readback, after: notesReadback, section: nil, target: saved, removed: [])
    let exactNotesReady = try sectionReadbackReady(type: "section-upsert", raw: ["reminder":savedWithNotes], before: readback, after: notesReadback, section: nil, target: saved, removed: [])
    let changedNotesReady = try sectionReadbackReady(type: "section-upsert", raw: ["reminder":clearedNotes], before: readback, after: notesReadback, section: nil, target: saved, removed: [])
    precondition(omittedNotesReady && exactNotesReady && !changedNotesReady)
    let upsertReady = try sectionReadbackReady(type: "section-upsert", raw: write, before: readback, after: readback, section: nil, target: saved, removed: [])
    precondition(upsertReady)
    var changed = saved; changed["title"] = "Concurrent edit"
    let changedReadback: [String: Any] = ["sections":[], "reminders":[sibling, changed]]
    let changedReady = try sectionReadbackReady(type: "section-upsert", raw: write, before: readback, after: changedReadback, section: nil, target: saved, removed: [])
    precondition(!changedReady)
    var caseVariant = saved; caseVariant["tags"] = ["Work"]
    let caseReady = try sectionReadbackReady(type: "section-upsert", raw: write, before: readback, after: ["sections":[], "reminders":[sibling, caseVariant]], section: nil, target: saved, removed: [])
    precondition(caseReady)
    let deletionReady = try sectionReadbackReady(type: "section-delete", raw: ["id":"old-id"], before: readback, after: ["sections":[], "reminders":[sibling]], section: nil, target: nil, removed: ["resolved"])
    let lostSiblingReady = try sectionReadbackReady(type: "section-delete", raw: ["id":"old-id"], before: readback, after: ["sections":[], "reminders":[]], section: nil, target: nil, removed: ["resolved"])
    precondition(deletionReady && !lostSiblingReady)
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
    let marker = "[obim-task:" + uuid + "]"
    let legacyCases: [(String, String?)] = [
        (paired, notes + "\n\n"), (marker, nil), (marker + " \t\r\n", " \t\r\n"),
        (notes + "\r\n\r\n" + marker + "\r\n \t", notes + "\r\n\r\n\r\n \t"),
        ("[obim-task:invalid] " + notes, "[obim-task:invalid] " + notes), (notes, notes)
    ]
    for (original, expected) in legacyCases {
        let cleaned = try removingLegacyMarkers(original)
        precondition(cleaned == expected)
    }
    for ambiguous in [paired + "\n" + marker, "Authored example " + marker, paired + "\nMore authored text", "\n" + marker] {
        do {
            _ = try removingLegacyMarkers(ambiguous)
            preconditionFailure("Ambiguous authored marker text was removed")
        } catch {}
    }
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

private struct SectionContext {
    let store: EKEventStore
    let calendar: EKCalendar
    let reminders: [EKReminder]
    let metadata: [String: Any]
    let snapshot: [String: Any]
}

private func jsonData(_ value: Any) throws -> Data {
    try JSONSerialization.data(withJSONObject: value, options: [.sortedKeys, .fragmentsAllowed])
}
private func jsonEqual(_ a: Any, _ b: Any) throws -> Bool { try jsonData(a) == jsonData(b) }
private func bridgeMetadata(_ result: [AnyHashable: Any]) throws -> [String: Any] {
    guard result["success"] as? Bool == true else {
        throw BridgeError(message: result["error"] as? String ?? "Native sections and tags are unavailable.")
    }
    return result as? [String: Any] ?? [:]
}
private func sectionContext(_ raw: [String: Any]) async throws -> SectionContext {
    guard let calendarId = raw["calendarId"] as? String, let sourceId = raw["sourceId"] as? String else {
        throw BridgeError(message: "Select one Apple list and account before syncing sections.")
    }
    let store = EKEventStore()
    try await authorize(store, requestAccess: raw["type"] as? String == "section-snapshot" && raw["requestAccess"] as? Bool == true)
    guard let calendar = store.calendar(withIdentifier: calendarId), calendar.allowsContentModifications,
          calendar.source.sourceIdentifier == sourceId else {
        throw BridgeError(message: "The selected Reminders list is unavailable, read-only or in another account. No projects were removed.")
    }
    let reminders = try await fetchReminders(store, calendars: [calendar])
    let result = try bridgeMetadata(ObimReadReminderMetadata(calendar, reminders))
    guard let metadata = result["metadata"] as? [String: Any], let sections = metadata["sections"] as? [[String: Any]],
          let rows = metadata["reminders"] as? [[String: Any]], rows.count == reminders.count,
          Set(rows.compactMap { $0["id"] as? String }).count == reminders.count else {
        throw BridgeError(message: "Apple did not return a complete native metadata snapshot. Nothing was synced.")
    }
    let byId = Dictionary(uniqueKeysWithValues: rows.compactMap { row -> (String, [String: Any])? in
        guard let id = row["id"] as? String else { return nil }; return (id, row)
    })
    let values = try reminders.map { reminder -> [String: Any] in
        guard let row = byId[reminder.calendarItemIdentifier], row["sectionId"] != nil, row["tags"] is [String] else {
            throw BridgeError(message: "A reminder's section or tags are unreadable. Nothing was synced.")
        }
        return reminderValue(reminder).merging(row.filter { ["id", "sectionId", "tags"].contains($0.key) }) { _, value in value }
    }.sorted { ($0["id"] as? String ?? "") < ($1["id"] as? String ?? "") }
    var snapshot: [String: Any] = ["list": listValue(calendar), "sections": sections, "reminders": values]
    snapshot["metadataRevision"] = SHA256.hash(data: try jsonData(["snapshot":snapshot,"nativeMetadata":metadata])).map { String(format: "%02x", $0) }.joined()
    return SectionContext(store: store, calendar: calendar, reminders: reminders, metadata: metadata, snapshot: snapshot)
}
private func validNativeTags(_ value: Any?) -> [String]? {
    guard let tags = value as? [String], tags.count <= 128,
          tags.allSatisfy({ !$0.isEmpty && $0.count <= 500 && !$0.contains("#") && $0.rangeOfCharacter(from: .whitespacesAndNewlines) == nil && $0.rangeOfCharacter(from: .controlCharacters) == nil }),
          Set(tags.map { $0.lowercased() }).count == tags.count else { return nil }
    return tags
}
private func sectionRows(_ context: SectionContext) -> [[String: Any]] { context.snapshot["sections"] as? [[String: Any]] ?? [] }
private func sectionReminder(_ raw: [String: Any], _ context: SectionContext) throws -> EKReminder {
    let expected = try JSONDecoder().decode(ReminderExpected.self, from: jsonData(raw))
    guard raw["revision"] as? String != nil, let tags = validNativeTags(raw["tags"]), let sid = raw["sectionId"],
          let reminder = context.reminders.first(where: { $0.calendarItemIdentifier == expected.id || (expected.externalId != nil && $0.calendarItemExternalIdentifier == expected.externalId) }),
          expected.calendarId == context.calendar.calendarIdentifier, expected.matches(reminder),
          let row = (context.metadata["reminders"] as? [[String: Any]])?.first(where: { $0["id"] as? String == reminder.calendarItemIdentifier }),
          try jsonEqual(row["sectionId"] ?? NSNull(), sid), try jsonEqual((row["tags"] as? [String] ?? []).sorted(), tags.sorted()) else {
        throw BridgeError(message: "A reminder, its section or its tags changed. Refresh before retrying; its changes were preserved.")
    }
    return reminder
}
private func metadataMutation(_ mutation: [String: Any], _ context: SectionContext) throws -> [String: Any] {
    var value = mutation; value["expectedMetadata"] = context.metadata
    return try bridgeMetadata(ObimWriteReminderMetadata(context.calendar, context.reminders, value))
}
private func sectionReadbackReady(type: String, raw: [String: Any], before: [String: Any], after: [String: Any],
                                  section: [String: Any]?, target: [String: Any]?, removed: Set<String>) throws -> Bool {
    let oldRows = before["reminders"] as? [[String: Any]] ?? []
    let rows = after["reminders"] as? [[String: Any]] ?? []
    let targetId = target?["id"] as? String
    var expectedIds = Set(oldRows.compactMap { $0["id"] as? String }).subtracting(removed)
    if let targetId { expectedIds.insert(targetId) }
    guard Set(rows.compactMap { $0["id"] as? String }) == expectedIds, rows.count == expectedIds.count else { return false }
    // Apple may refresh modification timestamps while committing native metadata.
    for old in oldRows where !removed.contains(old["id"] as? String ?? "") && old["id"] as? String != targetId {
        guard let saved = rows.first(where: { $0["id"] as? String == old["id"] as? String }),
              try jsonEqual(old.filter { !["revision", "updatedAt"].contains($0.key) }, saved.filter { !["revision", "updatedAt"].contains($0.key) }) else { return false }
    }
    var expectedSections = before["sections"] as? [[String: Any]] ?? []
    if type == "create-section" || type == "rename-section" {
        guard let section, let id = section["id"] as? String, section["title"] as? String == raw["title"] as? String else { return false }
        expectedSections.removeAll { $0["id"] as? String == id }; expectedSections.append(section)
    } else if type == "delete-section" {
        expectedSections.removeAll { $0["id"] as? String == raw["id"] as? String }
    }
    let sortRows: ([[String: Any]]) -> [[String: Any]] = { $0.sorted { ($0["id"] as? String ?? "") < ($1["id"] as? String ?? "") } }
    guard try jsonEqual(sortRows(expectedSections), sortRows(after["sections"] as? [[String: Any]] ?? [])) else { return false }
    if type == "section-upsert" {
        guard let targetId, let saved = rows.first(where: { $0["id"] as? String == targetId }), let write = raw["reminder"] as? [String: Any],
              target?["externalId"] == nil || target?["externalId"] as? String == saved["externalId"] as? String else { return false }
        for key in ["calendarId", "title", "completed", "dueDate", "priority", "sectionId"] {
            guard try jsonEqual(saved[key] ?? NSNull(), write[key] ?? NSNull()) else { return false }
        }
        if let notes = write["notes"] {
            guard try jsonEqual(saved["notes"] ?? NSNull(), notes) else { return false }
        }
        guard (saved["tags"] as? [String] ?? []).map({ $0.lowercased() }).sorted() == (write["tags"] as? [String] ?? []).map({ $0.lowercased() }).sorted() else { return false }
    }
    return true
}
private func executeSections(_ raw: [String: Any]) async throws -> [String: Any] {
    let type = raw["type"] as? String ?? ""
    if type == "create-section-list" {
        guard let sourceId = raw["sourceId"] as? String, let title = raw["title"] as? String,
              !title.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty, title.count <= 4096 else {
            throw BridgeError(message: "Choose an account and a nonempty name for the new section list.")
        }
        let store = EKEventStore(); try await authorize(store, requestAccess: false)
        guard let source = store.sources.first(where: { $0.sourceIdentifier == sourceId }),
              !store.calendars(for: .reminder).contains(where: { $0.source.sourceIdentifier == sourceId && $0.title == title }) else {
            throw BridgeError(message: "That list name already exists or the account is unavailable. Select an existing list explicitly or choose a different name.")
        }
        let calendar = EKCalendar(for: .reminder, eventStore: store); calendar.source = source; calendar.title = title
        try store.saveCalendar(calendar, commit: true)
        return ["success": true, "list": listValue(calendar)]
    }
    let before = try await sectionContext(raw)
    if type == "section-snapshot" { return ["success": true, "sectionSnapshot": before.snapshot] }
    guard let revision = raw["expectedMetadataRevision"] as? String, revision == before.snapshot["metadataRevision"] as? String,
          let expectedSections = raw["expectedSections"] as? [[String: Any]],
          try jsonEqual(expectedSections.sorted { ($0["id"] as? String ?? "") < ($1["id"] as? String ?? "") }, sectionRows(before)) else {
        throw BridgeError(message: "The selected list, sections or reminders changed. Refresh before retrying.")
    }
    if type == "delete-section" && !(raw["id"] is String) { throw BridgeError(message: "Inbox is permanent and cannot be deleted.") }
    var preflight = raw; preflight["expectedMetadata"] = before.metadata
    _ = try bridgeMetadata(ObimPreflightReminderMetadata(before.calendar, before.reminders, preflight))
    var result: [String: Any] = [:]
    var targetReminder: [String: Any]?
    var removedReminderIds = Set<String>()
    let id = raw["id"] as? String
    let title = raw["title"] as? String
    if type == "create-section" || type == "rename-section" {
        guard let title, !title.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty, title.count <= 4096, title.trimmingCharacters(in: .whitespacesAndNewlines).caseInsensitiveCompare("Inbox") != .orderedSame,
              !sectionRows(before).contains(where: { $0["id"] as? String != id && ($0["title"] as? String)?.caseInsensitiveCompare(title) == .orderedSame }) else {
            throw BridgeError(message: "Use a distinct, nonempty project section name.")
        }
        if type == "rename-section" {
            guard let id, let section = sectionRows(before).first(where: { $0["id"] as? String == id }),
                  section["title"] as? String == raw["expectedTitle"] as? String else {
                throw BridgeError(message: "The section changed before renaming. Refresh and review it.")
            }
        }
        result = try metadataMutation(["type":type,"id":id as Any? ?? NSNull(),"title":title], before)
    } else if type == "section-upsert" {
        guard var write = raw["reminder"] as? [String: Any], write["calendarId"] as? String == before.calendar.calendarIdentifier,
              let tags = validNativeTags(write["tags"]), let sid = write["sectionId"],
              sid is NSNull || sectionRows(before).contains(where: { $0["id"] as? String == sid as? String }) else {
            throw BridgeError(message: "The task tags or destination section are invalid.")
        }
        if write["id"] != nil || write["externalId"] != nil {
            guard let expected = raw["expected"] as? [String: Any] else { throw BridgeError(message: "Read the current reminder before changing it.") }
            let resolved = try sectionReminder(expected, before)
            guard write["id"] as? String == expected["id"] as? String ||
                  (write["externalId"] as? String != nil && write["externalId"] as? String == resolved.calendarItemExternalIdentifier) else {
                throw BridgeError(message: "The task write does not match its expected Apple identity.")
            }
            write["id"] = resolved.calendarItemIdentifier
            write["externalId"] = resolved.calendarItemExternalIdentifier
        } else if raw["expected"] != nil { throw BridgeError(message: "A new reminder cannot replace an existing metadata snapshot.") }
        write.removeValue(forKey: "tags"); write.removeValue(forKey: "sectionId")
        var publicRequest: [String: Any] = ["type":"upsert","reminder":write]
        if let expected = raw["expected"] { publicRequest["expected"] = expected }
        let publicResult = try await execute(JSONDecoder().decode(Request.self, from: jsonData(publicRequest)), calendarScope: before.calendar.calendarIdentifier)
        guard let reminder = publicResult["reminder"] as? [String: Any], let rid = reminder["id"] as? String else {
            throw BridgeError(message: "The reminder write outcome is unknown. Review the interrupted operation before retrying.")
        }
        targetReminder = reminder
        let afterPublic = try await sectionContext(raw)
        guard try jsonEqual(sectionRows(before), sectionRows(afterPublic)) else { throw BridgeError(message: "Sections changed during the task write. Review before retrying.") }
        let created = write["id"] == nil && write["externalId"] == nil
        if created {
            guard let row = (afterPublic.metadata["reminders"] as? [[String: Any]])?.first(where: { $0["id"] as? String == rid }),
                  row["sectionId"] is NSNull, (row["tags"] as? [String]) == [] else {
                throw BridgeError(message: "The new reminder gained Apple metadata during creation. Review the interrupted creation before retrying.")
            }
        }
        if let old = (before.metadata["reminders"] as? [[String: Any]])?.first(where: { $0["id"] as? String == rid }),
           let current = (afterPublic.metadata["reminders"] as? [[String: Any]])?.first(where: { $0["id"] as? String == rid }),
           try !jsonEqual(old.filter { ["id", "sectionId", "tags"].contains($0.key) }, current.filter { ["id", "sectionId", "tags"].contains($0.key) }) { throw BridgeError(message: "Tags or section changed during the task write. Review before retrying.") }
        result = try metadataMutation(["type":type,"id":rid,"sectionId":sid,"tags":tags], afterPublic)
    } else if type == "section-delete" {
        guard let expected = raw["expected"] as? [String: Any], let id else { throw BridgeError(message: "Read the reminder before deleting it.") }
        let reminder = try sectionReminder(expected, before)
        guard reminder.calendarItemIdentifier == id || reminder.calendarItemExternalIdentifier == raw["externalId"] as? String else { throw BridgeError(message: "The reminder identity changed before deletion.") }
        removedReminderIds.insert(reminder.calendarItemIdentifier)
        result = try metadataMutation(["type":type,"id":reminder.calendarItemIdentifier], before)
    } else if type == "delete-section" {
        guard raw["id"] is NSNull || id != nil, let expected = raw["expectedReminders"] as? [[String: Any]] else { throw BridgeError(message: "Read the section before deleting it.") }
        if let id {
            guard let section = sectionRows(before).first(where: { $0["id"] as? String == id }), section["title"] as? String == raw["expectedTitle"] as? String else { throw BridgeError(message: "The section changed before deletion.") }
        }
        let actual = (before.snapshot["reminders"] as? [[String: Any]] ?? []).filter { row in
            if let id { return row["sectionId"] as? String == id }; return row["sectionId"] is NSNull
        }
        try validateDeletionCatalog(expected: expected.map { ($0["id"] as? String ?? "", $0["revision"] as? String) }, actual: actual.map { ($0["id"] as? String ?? "", $0["revision"] as? String) })
        for reminder in expected { _ = try sectionReminder(reminder, before) }
        removedReminderIds = Set(actual.compactMap { $0["id"] as? String })
        result = try metadataMutation(["type":type,"id":id as Any? ?? NSNull(),"reminderIds":actual.compactMap { $0["id"] as? String }], before)
    } else { throw BridgeError(message: "Unsupported native section operation.") }
    var after = try await sectionContext(raw)
    for _ in 0..<20 {
        let rows = after.snapshot["reminders"] as? [[String: Any]] ?? []
        let section = result["section"] as? [String: Any]
        let ready = try sectionReadbackReady(type: type, raw: raw, before: before.snapshot, after: after.snapshot,
                                             section: section, target: targetReminder, removed: removedReminderIds)
        if ready {
            var response: [String: Any] = ["success":true,"sectionSnapshot":after.snapshot]
            if let section { response["section"] = section }
            if let rid = targetReminder?["id"] as? String { response["reminder"] = rows.first { $0["id"] as? String == rid } }
            return response
        }
        try await Task.sleep(nanoseconds: 50_000_000)
        after = try await sectionContext(raw)
    }
    throw BridgeError(message: "The native metadata write could not be verified. Review its outcome before retrying; no automatic duplicate was created.")
}

@main private struct RemindersBridge {
    static func main() async {
        if CommandLine.arguments.contains("--watch-changes") {
            do {
                try await watchChanges()
            } catch {
                if let output = try? watchEventData("error", error: error.localizedDescription) {
                    FileHandle.standardOutput.write(output)
                }
            }
            return
        }
        do {
            if CommandLine.arguments.contains("--self-test") {
                try selfTest()
                print("Apple Reminders helper checks passed.")
                return
            }
            let data = FileHandle.standardInput.readData(ofLength: 1024 * 1024 + 1)
            guard data.count <= 1024 * 1024 else { throw BridgeError(message: "The Reminders request is too large.") }
            let raw = try JSONSerialization.jsonObject(with: data) as? [String: Any]
            let response: [String: Any]
            if let raw, let type = raw["type"] as? String,
               ["create-section-list", "section-snapshot", "create-section", "rename-section", "delete-section", "section-upsert", "section-delete"].contains(type) {
                response = try await executeSections(raw)
            } else {
                let request = try JSONDecoder().decode(Request.self, from: data)
                response = try await execute(request)
            }
            let output = try JSONSerialization.data(withJSONObject: response, options: [.sortedKeys])
            FileHandle.standardOutput.write(output)
        } catch {
            let response: [String: Any] = ["success": false, "error": error.localizedDescription]
            if let output = try? JSONSerialization.data(withJSONObject: response) { FileHandle.standardOutput.write(output) }
        }
    }
}
