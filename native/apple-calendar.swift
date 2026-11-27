import EventKit
import Foundation
import AppKit
import CryptoKit

private struct BridgeError: LocalizedError {
    let message: String
    let outcome: String?
    init(message: String, outcome: String? = nil) { self.message = message; self.outcome = outcome }
    var errorDescription: String? { message }
}

private struct EventInterval: Codable {
    let allDay: Bool
    let start: String?
    let end: String?
    let timeZone: String?
    let startDay: String?
    let endDayExclusive: String?
}

private struct CreateInput: Decodable {
    let calendarId: String
    let title: String
    let interval: EventInterval
}

private struct Reference: Codable, Equatable {
    let id: String
    let calendarId: String
    let sourceId: String
    let eventIdentifier: String
    let itemIdentifier: String
    let original: String
    let lookupStart: String
    let displayTimeZone: String
}

private struct EventPatch: Decodable {
    let title: String?
    let interval: EventInterval?
    let calendarId: String?
}

private struct Request: Decodable {
    let type: String
    let start: String?
    let end: String?
    var id: String? = nil
    var calendarIds: [String]? = nil
    var day: String? = nil
    var time: String? = nil
    var timeZone: String? = nil
    var input: CreateInput? = nil
    var reference: Reference? = nil
    var expectedRevision: String? = nil
    var patch: EventPatch? = nil
}

private let timestampFormatter: ISO8601DateFormatter = {
    let formatter = ISO8601DateFormatter()
    formatter.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
    formatter.timeZone = TimeZone(secondsFromGMT: 0)
    return formatter
}()

private func instant(_ value: String?) throws -> Date {
    guard let value, value.utf8.count == 24,
          value.range(of: #"^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$"#, options: .regularExpression) != nil else {
        throw BridgeError(message: "The Calendar date range is invalid.")
    }
    guard let date = timestampFormatter.date(from: value), timestampFormatter.string(from: date) == value else {
        throw BridgeError(message: "The Calendar date range is invalid.")
    }
    return date
}

private func dateRange(_ request: Request) throws -> (Date, Date) {
    let start = try instant(request.start)
    let end = try instant(request.end)
    guard end > start, end.timeIntervalSince(start) <= 62 * 24 * 60 * 60 else {
        throw BridgeError(message: "Calendar requests must cover at most 62 days.")
    }
    return (start, end)
}

private func day(_ date: Date, in timeZone: TimeZone) -> String {
    var calendar = Calendar(identifier: .gregorian)
    calendar.timeZone = timeZone
    let parts = calendar.dateComponents([.year, .month, .day], from: date)
    return String(format: "%04d-%02d-%02d", parts.year!, parts.month!, parts.day!)
}

private func allDayInterval(start: Date, end: Date, timeZone: TimeZone) throws -> (start: Date, end: Date) {
    var calendar = Calendar(identifier: .gregorian)
    calendar.timeZone = timeZone
    let firstDay = calendar.startOfDay(for: start)
    let lastDay = calendar.startOfDay(for: end)
    if end == lastDay && lastDay > firstDay { return (firstDay, lastDay) }
    // TN3130: macOS 13+ returns 23:59:59 on the final day; older SDKs returned next-day midnight.
    guard let exclusiveEnd = calendar.date(byAdding: .day, value: 1, to: lastDay) else {
        throw BridgeError(message: "Calendar returned an all-day event with invalid dates.")
    }
    return (firstDay, exclusiveEnd)
}

private func zone(_ identifier: String?) throws -> TimeZone {
    guard let identifier, identifier.utf16.count <= 256,
          TimeZone.knownTimeZoneIdentifiers.contains(identifier) || ["UTC", "GMT"].contains(identifier),
          let value = TimeZone(identifier: identifier) else {
        throw BridgeError(message: "Choose a supported named time zone.")
    }
    return value
}

private func civilDay(_ value: String?, timeZone: TimeZone) throws -> Date {
    guard let value, value.count == 10 else { throw BridgeError(message: "Enter a real calendar date.") }
    _ = try instant(value + "T12:00:00.000Z")
    let fields = value.split(separator: "-").compactMap { Int($0) }
    guard fields.count == 3 else { throw BridgeError(message: "Enter a real calendar date.") }
    var calendar = Calendar(identifier: .gregorian)
    calendar.timeZone = timeZone
    guard let date = calendar.date(from: DateComponents(year: fields[0], month: fields[1], day: fields[2])),
          day(date, in: timeZone) == value else { throw BridgeError(message: "This date does not exist in the selected time zone.") }
    return calendar.startOfDay(for: date)
}

private func validatedInterval(_ value: EventInterval) throws -> (start: Date, end: Date, timeZone: TimeZone?) {
    let start: Date
    let end: Date
    let timeZone: TimeZone?
    if value.allDay {
        guard value.start == nil, value.end == nil, value.timeZone == nil else {
            throw BridgeError(message: "All-day events need date-only boundaries.")
        }
        start = try civilDay(value.startDay, timeZone: .current)
        end = try civilDay(value.endDayExclusive, timeZone: .current)
        let count = try civilDay(value.endDayExclusive, timeZone: TimeZone(secondsFromGMT: 0)!).timeIntervalSince(
            civilDay(value.startDay, timeZone: TimeZone(secondsFromGMT: 0)!))
        guard count > 0, count <= 366 * 24 * 60 * 60 else { throw BridgeError(message: "Choose an event duration of at most 366 days.") }
        timeZone = nil
    } else {
        guard value.startDay == nil, value.endDayExclusive == nil else {
            throw BridgeError(message: "Timed events need exact start and end instants.")
        }
        start = try instant(value.start)
        end = try instant(value.end)
        timeZone = try zone(value.timeZone)
        guard end.timeIntervalSince(start) <= 366 * 24 * 60 * 60 else { throw BridgeError(message: "Choose an event duration of at most 366 days.") }
    }
    guard end > start else { throw BridgeError(message: "The event must end after it starts.") }
    return (start, end, timeZone)
}

private func validTitle(_ value: String) throws {
    guard !value.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty, value.utf16.count <= 16384 else {
        throw BridgeError(message: "Enter an event title of at most 16384 characters.")
    }
}

private func decodeRequest(_ data: Data) throws -> Request {
    guard let raw = try JSONSerialization.jsonObject(with: data) as? [String: Any], let type = raw["type"] as? String else {
        throw BridgeError(message: "The Calendar request is invalid.")
    }
    let allowed: [String]
    switch type {
    case "status", "connect", "calendars": allowed = ["type"]
    case "events": allowed = raw.keys.contains("calendarIds") ? ["type", "start", "end", "calendarIds"] : ["type", "start", "end"]
    case "detail": allowed = ["type", "id", "start"]
    case "resolve-wall-time": allowed = ["type", "day", "time", "timeZone"]
    case "create": allowed = ["type", "input"]
    case "update": allowed = ["type", "reference", "expectedRevision", "patch"]
    case "delete": allowed = ["type", "reference", "expectedRevision"]
    default: throw BridgeError(message: "The Calendar request is invalid.")
    }
    guard Set(raw.keys) == Set(allowed) else { throw BridgeError(message: "The Calendar request fields are invalid.") }
    let request = try JSONDecoder().decode(Request.self, from: data)
    if raw.keys.contains("calendarIds") {
        guard let ids = request.calendarIds, ids.count <= 500, Set(ids).count == ids.count,
              ids.allSatisfy({ !$0.isEmpty && $0.utf16.count <= 4096 }) else {
            throw BridgeError(message: "The visible calendar selection is invalid.")
        }
    }
    func intervalKeys(_ raw: Any?) throws {
        guard let fields = raw as? [String: Any], let allDay = fields["allDay"] as? Bool,
              Set(fields.keys) == Set(allDay ? ["allDay", "startDay", "endDayExclusive"] : ["allDay", "start", "end", "timeZone"]) else {
            throw BridgeError(message: "The event interval fields are invalid.")
        }
    }
    if type == "create" {
        guard let input = request.input, let fields = raw["input"] as? [String: Any],
              Set(fields.keys) == Set(["calendarId", "title", "interval"]),
              !input.calendarId.isEmpty, input.calendarId.utf16.count <= 4096 else { throw BridgeError(message: "The event input is invalid.") }
        try intervalKeys(fields["interval"])
        try validTitle(input.title)
        _ = try validatedInterval(input.interval)
    }
    if type == "update" || type == "delete" {
        guard let expected = request.reference, let fields = raw["reference"] as? [String: Any],
              Set(fields.keys) == Set(["id", "calendarId", "sourceId", "eventIdentifier", "itemIdentifier", "original", "lookupStart", "displayTimeZone"]),
              [expected.id, expected.calendarId, expected.sourceId, expected.eventIdentifier, expected.itemIdentifier].allSatisfy({ !$0.isEmpty && $0.utf16.count <= 4096 }),
              UInt64(expected.original) != nil, !expected.displayTimeZone.isEmpty, expected.displayTimeZone.utf16.count <= 256,
              let revision = request.expectedRevision,
              revision.range(of: #"^[a-f0-9]{64}$"#, options: .regularExpression) != nil else {
            throw BridgeError(message: "The event edit reference is invalid.")
        }
        _ = try instant(expected.lookupStart)
        if type == "update" {
            guard let patch = request.patch, let fields = raw["patch"] as? [String: Any], !fields.isEmpty,
                  Set(fields.keys).isSubset(of: Set(["title", "interval", "calendarId"])) else { throw BridgeError(message: "The event patch is invalid.") }
            if fields.keys.contains("calendarId") {
                guard let calendarId = patch.calendarId, !calendarId.isEmpty, calendarId.utf16.count <= 4096 else {
                    throw BridgeError(message: "The destination calendar is invalid.")
                }
            }
            if let title = patch.title { try validTitle(title) }
            if let interval = patch.interval { try intervalKeys(fields["interval"]); _ = try validatedInterval(interval) }
            guard patch.title != nil || patch.interval != nil || patch.calendarId != nil else { throw BridgeError(message: "The event patch is empty.") }
        }
    }
    return request
}

private func jsonObject<T: Encodable>(_ value: T) throws -> Any {
    try JSONSerialization.jsonObject(with: JSONEncoder().encode(value))
}

private func wallTimes(day value: String, time: String, timeZone identifier: String) throws -> [String] {
    let timeZone = try zone(identifier)
    let firstDay = try civilDay(value, timeZone: timeZone)
    guard time.range(of: #"^([01]\d|2[0-3]):[0-5]\d$"#, options: .regularExpression) != nil else {
        throw BridgeError(message: "Enter a time in HH:mm format.")
    }
    var calendar = Calendar(identifier: .gregorian)
    calendar.timeZone = timeZone
    let clock = time.split(separator: ":").compactMap { Int($0) }
    var parts = calendar.dateComponents([.year, .month, .day], from: firstDay)
    parts.hour = clock[0]; parts.minute = clock[1]; parts.second = 0
    let matches = [Calendar.RepeatedTimePolicy.first, .last].compactMap {
        calendar.nextDate(after: firstDay.addingTimeInterval(-1), matching: parts,
                          matchingPolicy: .strict, repeatedTimePolicy: $0, direction: .forward)
    }.filter { day($0, in: timeZone) == value }
    return Set(matches.map { timestampFormatter.string(from: $0) }).sorted()
}

private func occurrenceId(calendarId: String, eventId: String, original: String) throws -> String {
    let data = try JSONSerialization.data(withJSONObject: [calendarId, eventId, original])
    return data.base64EncodedString()
}

private func displayText(_ value: String, limit: Int = 16384) -> String {
    String(decoding: value.utf16.prefix(limit), as: UTF16.self)
}

private func permission() -> String {
    let status = EKEventStore.authorizationStatus(for: .event)
    if status == .notDetermined { return "notDetermined" }
    if status == .denied { return "denied" }
    if status == .restricted { return "restricted" }
    if #available(macOS 14.0, *) {
        if status == .fullAccess { return "authorized" }
        if status == .writeOnly { return "writeOnly" }
    } else if status == .authorized {
        return "authorized"
    }
    return "restricted"
}

private func calendarColor(_ calendar: EKCalendar) -> String {
    guard let rgb = calendar.color?.usingColorSpace(.sRGB) else { return "#808080" }
    return String(format: "#%02X%02X%02X",
                  max(0, min(255, Int((rgb.redComponent * 255).rounded()))),
                  max(0, min(255, Int((rgb.greenComponent * 255).rounded()))),
                  max(0, min(255, Int((rgb.blueComponent * 255).rounded()))))
}

private func eventData(_ event: EKEvent, timeZone: TimeZone) throws -> [String: Any] {
    guard let start = event.startDate, let end = event.endDate, end >= start,
          let calendar = event.calendar else {
        throw BridgeError(message: "Calendar returned an event with invalid dates. Try refreshing.")
    }
    let original = event.occurrenceDate ?? start
    let interval = event.isAllDay ? try allDayInterval(start: start, end: end, timeZone: timeZone) : (start: start, end: end)
    let identityDate = event.isAllDay ? day(original, in: timeZone) : timestampFormatter.string(from: original)
    let id = try occurrenceId(calendarId: calendar.calendarIdentifier,
                              eventId: event.eventIdentifier ?? event.calendarItemIdentifier,
                              original: identityDate)
    guard id.utf8.count <= 4096, calendar.calendarIdentifier.utf8.count <= 4096 else {
        throw BridgeError(message: "Calendar returned an event identity that is too large to display safely.")
    }
    var result: [String: Any] = [
        "id": id,
        "title": displayText(event.title ?? ""),
        "calendarId": calendar.calendarIdentifier,
        "calendarName": displayText(calendar.title, limit: 4096),
        "color": calendarColor(calendar),
        "start": timestampFormatter.string(from: interval.start),
        "end": timestampFormatter.string(from: interval.end),
        "allDay": event.isAllDay,
        "readOnly": !calendar.allowsContentModifications || event.hasAttendees || event.organizer != nil || event.hasRecurrenceRules || event.isDetached,
        "location": displayText(event.location ?? ""),
    ]
    if event.isAllDay {
        result["startDay"] = day(interval.start, in: timeZone)
        result["endDayExclusive"] = day(interval.end, in: timeZone)
    }
    return result
}

private func reference(_ event: EKEvent) throws -> Reference {
    let data = try eventData(event, timeZone: .current)
    guard let calendar = event.calendar, let source = calendar.source,
          let identifier = event.eventIdentifier, !identifier.isEmpty,
          let start = event.startDate else { throw BridgeError(message: "This event has no reliable native identity.") }
    return Reference(id: data["id"] as! String, calendarId: calendar.calendarIdentifier,
                     sourceId: source.sourceIdentifier, eventIdentifier: identifier,
                     itemIdentifier: event.calendarItemIdentifier,
                     original: String((event.occurrenceDate ?? start).timeIntervalSinceReferenceDate.bitPattern),
                     lookupStart: timestampFormatter.string(from: start), displayTimeZone: TimeZone.current.identifier)
}

private func eventRevision(_ event: EKEvent) throws -> String? {
    guard let modified = event.lastModifiedDate else { return nil }
    var data = try eventData(event, timeZone: .current)
    data["reference"] = try jsonObject(reference(event))
    data["modified"] = String(modified.timeIntervalSinceReferenceDate.bitPattern)
    data["rawStart"] = String(event.startDate.timeIntervalSinceReferenceDate.bitPattern)
    data["rawEnd"] = String(event.endDate.timeIntervalSinceReferenceDate.bitPattern)
    data["nativeTimeZone"] = event.timeZone?.identifier ?? NSNull()
    data["recurring"] = event.hasRecurrenceRules || event.isDetached
    data["organizer"] = event.organizer != nil
    let bytes = try JSONSerialization.data(withJSONObject: data, options: [.sortedKeys])
    return SHA256.hash(data: bytes).map { String(format: "%02x", $0) }.joined()
}

private func editableInterval(_ event: EKEvent) throws -> EventInterval? {
    guard let start = event.startDate, let end = event.endDate else { return nil }
    let interval: EventInterval
    if event.isAllDay {
        let normalized = try allDayInterval(start: start, end: end, timeZone: .current)
        interval = EventInterval(allDay: true, start: nil, end: nil, timeZone: nil,
                                 startDay: day(normalized.start, in: .current), endDayExclusive: day(normalized.end, in: .current))
    } else {
        guard let timeZone = event.timeZone, (try? zone(timeZone.identifier)) != nil else { return nil }
        interval = EventInterval(allDay: false, start: timestampFormatter.string(from: start),
                                 end: timestampFormatter.string(from: end), timeZone: timeZone.identifier,
                                 startDay: nil, endDayExclusive: nil)
    }
    return (try? validatedInterval(interval)) == nil ? nil : interval
}

private func readOnlyReason(_ event: EKEvent) throws -> String? {
    guard let calendar = event.calendar, calendar.allowsContentModifications,
          !calendar.isSubscribed, calendar.type != .birthday else { return "This calendar is read-only." }
    if event.hasAttendees || event.organizer != nil { return "Edit invitations in Apple Calendar." }
    if event.hasRecurrenceRules || event.isDetached { return "Edit recurring events in Apple Calendar." }
    if event.lastModifiedDate == nil { return "This provider has no reliable edit revision. Edit in Apple Calendar." }
    if (event.title ?? "").utf16.count > 16384 { return "This event title is too long to edit here." }
    if try editableInterval(event) == nil { return "This event's time zone or interval cannot be edited here." }
    return nil
}

private func detailData(_ event: EKEvent) throws -> [String: Any] {
    let reason = try readOnlyReason(event)
    let interval = try editableInterval(event)
    return ["event": try eventData(event, timeZone: .current), "reference": try jsonObject(reference(event)),
            "revision": try eventRevision(event) ?? NSNull(),
            "interval": try interval.map { try jsonObject($0) } ?? NSNull(),
            "canEdit": reason == nil, "readOnlyReason": reason ?? NSNull()]
}

private func findEvent(_ store: EKEventStore, id: String, start: Date, calendar: EKCalendar? = nil) throws -> EKEvent {
    guard !id.isEmpty, id.utf16.count <= 4096 else { throw BridgeError(message: "The event reference is invalid.") }
    let predicate = store.predicateForEvents(withStart: start.addingTimeInterval(-86400),
                                            end: start.addingTimeInterval(86400), calendars: calendar.map { [$0] })
    var found: EKEvent?
    var duplicate = false
    var visited = 0
    var tooMany = false
    store.enumerateEvents(matching: predicate) { event, stop in
        visited += 1
        if visited > 10_000 { tooMany = true; stop.pointee = true; return }
        guard let data = try? eventData(event, timeZone: .current), data["id"] as? String == id else { return }
        if found != nil { duplicate = true; stop.pointee = true } else { found = event }
    }
    guard !tooMany else { throw BridgeError(message: "Too many events to identify this event safely.") }
    guard !duplicate, let result = found, result.status != .canceled else {
        throw BridgeError(message: "This event changed, moved or was removed. Reload its details before editing.")
    }
    return result
}

private func exactTarget(_ store: EKEventStore, reference expected: Reference, revision: String) throws -> EKEvent {
    guard expected.displayTimeZone == TimeZone.current.identifier,
          let calendar = store.calendar(withIdentifier: expected.calendarId),
          calendar.source.sourceIdentifier == expected.sourceId else {
        throw BridgeError(message: "The calendar or display time zone changed. Reload this event.")
    }
    let event = try findEvent(store, id: expected.id, start: instant(expected.lookupStart), calendar: calendar)
    guard event.refresh(), try reference(event) == expected,
          try eventRevision(event) == revision else {
        throw BridgeError(message: "This event changed since editing began. Reload it to review the latest version.")
    }
    if let reason = try readOnlyReason(event) { throw BridgeError(message: reason) }
    return event
}

private func applyInterval(_ interval: EventInterval, to event: EKEvent) throws {
    let resolved = try validatedInterval(interval)
    let changingAllDay = event.isAllDay != interval.allDay
    if changingAllDay { event.isAllDay = interval.allDay }
    if changingAllDay || !interval.allDay { event.timeZone = resolved.timeZone }
    event.startDate = resolved.start
    event.endDate = resolved.end
    if interval.allDay {
        // Modern EventKit interprets the assigned end as the final included date.
        if let nativeEnd = event.endDate, nativeEnd > resolved.end {
            event.endDate = resolved.end.addingTimeInterval(-1)
        }
        let actual = try editableInterval(event)
        guard actual?.startDay == interval.startDay, actual?.endDayExclusive == interval.endDayExclusive else {
            throw BridgeError(message: "Calendar could not set the requested all-day dates.")
        }
    }
}

private func verifySaved(_ store: EKEventStore, event: EKEvent, calendarId: String, title: String, interval: EventInterval) throws -> [String: Any] {
    let intended = try validatedInterval(interval)
    guard let identifier = event.eventIdentifier, let saved = store.event(withIdentifier: identifier),
          saved.calendar?.calendarIdentifier == calendarId,
          saved.title == title, saved.isAllDay == interval.allDay,
          let actual = try editableInterval(saved) else {
        throw BridgeError(message: "The event may have been saved, but its result could not be verified. Refresh before trying again.")
    }
    if interval.allDay {
        guard actual.startDay == interval.startDay, actual.endDayExclusive == interval.endDayExclusive else {
            throw BridgeError(message: "The all-day dates may have changed while saving. Refresh before trying again.")
        }
    } else {
        guard saved.startDate == intended.start, saved.endDate == intended.end,
              saved.timeZone?.identifier == intended.timeZone?.identifier else {
            throw BridgeError(message: "The event time may have changed while saving. Refresh before trying again.")
        }
    }
    return try eventData(saved, timeZone: .current)
}

private func mutate(_ request: Request) throws -> [String: Any] {
    var dispatched = false
    do {
        guard permission() == "authorized" else { throw BridgeError(message: "Calendar full access is required before saving events.") }
        let store = EKEventStore()
        if request.type == "create" {
            guard let input = request.input else { throw BridgeError(message: "The event input is missing.") }
            try validTitle(input.title)
            _ = try validatedInterval(input.interval)
            guard let calendar = store.calendar(withIdentifier: input.calendarId), calendar.allowsContentModifications,
                  !calendar.isSubscribed, calendar.type != .birthday else {
                throw BridgeError(message: "Choose an available writable calendar. No event was created.")
            }
            let event = EKEvent(eventStore: store)
            event.calendar = calendar
            event.title = input.title
            try applyInterval(input.interval, to: event)
            dispatched = true
            try store.save(event, span: .thisEvent, commit: true)
            let saved = try verifySaved(store, event: event, calendarId: input.calendarId, title: input.title, interval: input.interval)
            guard permission() == "authorized" else { throw BridgeError(message: "Calendar access changed after saving. Check the event before retrying.") }
            return ["success": true, "status": "authorized", "event": saved]
        }
        guard let expected = request.reference, let revision = request.expectedRevision,
              revision.range(of: #"^[a-f0-9]{64}$"#, options: .regularExpression) != nil else {
            throw BridgeError(message: "The event edit reference is invalid.")
        }
        let event = try exactTarget(store, reference: expected, revision: revision)
        if request.type == "delete" {
            let identifier = event.eventIdentifier!
            dispatched = true
            try store.remove(event, span: .thisEvent, commit: true)
            guard store.event(withIdentifier: identifier) == nil else {
                throw BridgeError(message: "The deletion could not be verified. Refresh before trying again.")
            }
            return ["success": true, "status": permission(), "deleted": true]
        }
        guard let patch = request.patch, patch.title != nil || patch.interval != nil || patch.calendarId != nil,
              let currentInterval = try editableInterval(event) else { throw BridgeError(message: "The event patch is invalid.") }
        if let calendarId = patch.calendarId, calendarId != expected.calendarId {
            guard let destination = store.calendar(withIdentifier: calendarId),
                  destination.source?.sourceIdentifier == expected.sourceId,
                  destination.allowedEntityTypes.contains(.event), destination.allowsContentModifications,
                  !destination.isSubscribed, destination.type != .birthday else {
                throw BridgeError(message: "Choose an available writable calendar in the same account.")
            }
            event.calendar = destination
        }
        if let title = patch.title { try validTitle(title); event.title = title }
        if let interval = patch.interval { try applyInterval(interval, to: event) }
        let title = event.title ?? ""
        let calendarId = patch.calendarId ?? expected.calendarId
        dispatched = true
        try store.save(event, span: .thisEvent, commit: true)
        let saved = try verifySaved(store, event: event, calendarId: calendarId, title: title, interval: patch.interval ?? currentInterval)
        guard permission() == "authorized" else { throw BridgeError(message: "Calendar access changed after saving. Check the event before retrying.") }
        return ["success": true, "status": "authorized", "event": saved]
    } catch {
        throw BridgeError(message: error.localizedDescription, outcome: dispatched ? "unknown" : "not-written")
    }
}

private func execute(_ request: Request) async throws -> [String: Any] {
    if ["create", "update", "delete"].contains(request.type) { return try mutate(request) }
    if request.type == "resolve-wall-time" {
        guard let day = request.day, let time = request.time, let timeZone = request.timeZone else {
            throw BridgeError(message: "The local date, time and time zone are required.")
        }
        return ["success": true, "status": permission(), "times": try wallTimes(day: day, time: time, timeZone: timeZone)]
    }
    guard ["status", "connect", "events", "calendars", "detail"].contains(request.type) else {
        throw BridgeError(message: "The Calendar request is invalid.")
    }
    let range = request.type == "events" ? try dateRange(request) : nil
    if request.type == "connect", ["notDetermined", "writeOnly"].contains(permission()) {
        let store = EKEventStore()
        if #available(macOS 14.0, *) {
            _ = try await store.requestFullAccessToEvents()
        } else {
            _ = try await store.requestAccess(to: .event)
        }
    }
    let status = permission()
    if request.type == "calendars" {
        guard status == "authorized" else { return ["success": true, "status": status, "calendars": []] }
        let store = EKEventStore()
        let calendars = store.calendars(for: .event)
        guard calendars.count <= 500 else { throw BridgeError(message: "Too many calendars to display safely.") }
        var response: [String: Any] = ["success": true, "status": status,
            "calendars": calendars.map { calendar -> [String: Any] in
                ["id": calendar.calendarIdentifier, "title": displayText(calendar.title, limit: 4096),
                 "sourceId": calendar.source.sourceIdentifier, "sourceTitle": displayText(calendar.source.title, limit: 4096),
                 "color": calendarColor(calendar), "readOnly": !calendar.allowsContentModifications || calendar.isSubscribed || calendar.type == .birthday]
            }]
        if let preferred = store.defaultCalendarForNewEvents, preferred.allowsContentModifications {
            response["defaultCalendarId"] = preferred.calendarIdentifier
        }
        return response
    }
    if request.type == "detail" {
        guard status == "authorized" else { throw BridgeError(message: "Calendar full access is required to open event details.") }
        guard let id = request.id else { throw BridgeError(message: "The event reference is missing.") }
        let store = EKEventStore()
        let event = try findEvent(store, id: id, start: instant(request.start))
        return ["success": true, "status": status, "detail": try detailData(event)]
    }
    guard let (start, end) = range else { return ["success": true, "status": status] }
    guard status == "authorized" else { return ["success": true, "status": status, "events": []] }
    let store = EKEventStore()
    let calendars = request.calendarIds.map { requested in
        let ids = Set(requested)
        return store.calendars(for: .event).filter { ids.contains($0.calendarIdentifier) }
    }
    if calendars?.isEmpty == true { return ["success": true, "status": permission(), "events": []] }
    let predicate = store.predicateForEvents(withStart: start, end: end, calendars: calendars)
    var events: [EKEvent] = []
    var tooMany = false
    store.enumerateEvents(matching: predicate) { event, stop in
        guard event.status != .canceled,
              let eventStart = event.startDate, let eventEnd = event.endDate,
              eventStart < end, eventEnd > start || eventStart == eventEnd && eventStart >= start else { return }
        if events.count == 10_000 {
            tooMany = true
            stop.pointee = true
        } else {
            events.append(event)
        }
    }
    guard !tooMany else { throw BridgeError(message: "This Calendar range has too many events. Choose a shorter range.") }
    // EventKit expands recurrence; no renderer-side recurrence rule is returned.
    let timeZone = TimeZone.current
    let output = try events.map { try eventData($0, timeZone: timeZone) }.sorted {
        let left = $0["start"] as! String
        let right = $1["start"] as! String
        return left == right ? ($0["id"] as! String) < ($1["id"] as! String) : left < right
    }
    let finalStatus = permission()
    return ["success": true, "status": finalStatus, "events": finalStatus == "authorized" ? output : []]
}

private func watchData(_ type: String, error: String? = nil) throws -> Data {
    var event: [String: Any] = ["type": type]
    if let error { event["error"] = error }
    var data = try JSONSerialization.data(withJSONObject: event, options: [.sortedKeys])
    data.append(0x0a)
    return data
}

private func watchChanges() async throws {
    guard permission() == "authorized" else {
        throw BridgeError(message: "Calendar access is unavailable. Connect Calendar or check its permission in System Settings.")
    }
    let store = EKEventStore()
    let observer = NotificationCenter.default.addObserver(forName: .EKEventStoreChanged, object: store, queue: .main) { _ in
        if let data = try? watchData("changed") { FileHandle.standardOutput.write(data) }
    }
    let input = DispatchSource.makeReadSource(fileDescriptor: FileHandle.standardInput.fileDescriptor, queue: .main)
    defer {
        NotificationCenter.default.removeObserver(observer)
        input.setEventHandler {}
        input.cancel()
        withExtendedLifetime(store) {}
    }
    FileHandle.standardOutput.write(try watchData("ready"))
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

private func selfTest() throws {
    let selection = #"{"type":"events","start":"2026-03-28T23:00:00.000Z","end":"2026-03-29T22:00:00.000Z","calendarIds":["work"]}"#
    let selected = try decodeRequest(Data(selection.utf8))
    precondition(selected.calendarIds == ["work"])
    let invalidSelection = selection.replacingOccurrences(of: #"["work"]"#, with: "null")
    precondition((try? decodeRequest(Data(invalidSelection.utf8))) == nil)
    let request = try JSONDecoder().decode(Request.self, from: Data(#"{"type":"events","start":"2026-03-28T23:00:00.000Z","end":"2026-03-29T22:00:00.000Z"}"#.utf8))
    let (start, end) = try dateRange(request)
    let zone = TimeZone(identifier: "Europe/Warsaw")!
    precondition(end.timeIntervalSince(start) == 23 * 60 * 60)
    precondition(day(start, in: zone) == "2026-03-29")
    precondition(day(end, in: zone) == "2026-03-30")
    let foldStart = try instant("2026-10-24T22:00:00.000Z")
    let foldEnd = try instant("2026-10-25T23:00:00.000Z")
    precondition(foldEnd.timeIntervalSince(foldStart) == 25 * 60 * 60)
    precondition(day(foldStart, in: zone) == "2026-10-25")
    precondition(day(foldEnd, in: zone) == "2026-10-26")
    let allDayFixtures: [(String, String, String, Double)] = [
        ("2026-06-17T22:00:00.000Z", "2026-06-18T21:59:59.000Z", "2026-06-18T22:00:00.000Z", 24),
        ("2026-06-17T22:00:00.000Z", "2026-06-18T22:00:00.000Z", "2026-06-18T22:00:00.000Z", 24),
        ("2026-03-28T23:00:00.000Z", "2026-03-29T21:59:59.000Z", "2026-03-29T22:00:00.000Z", 23),
        ("2026-10-24T22:00:00.000Z", "2026-10-25T22:59:59.000Z", "2026-10-25T23:00:00.000Z", 25),
        ("2026-03-27T23:00:00.000Z", "2026-03-30T21:59:59.000Z", "2026-03-30T22:00:00.000Z", 71),
        ("2026-12-30T23:00:00.000Z", "2026-12-31T22:59:59.000Z", "2026-12-31T23:00:00.000Z", 24),
        ("2026-06-17T22:00:00.000Z", "2026-06-17T22:00:00.000Z", "2026-06-18T22:00:00.000Z", 24),
    ]
    for (rawStart, rawEnd, expectedEnd, hours) in allDayFixtures {
        let interval = try allDayInterval(start: instant(rawStart), end: instant(rawEnd), timeZone: zone)
        precondition(timestampFormatter.string(from: interval.start) == rawStart)
        precondition(timestampFormatter.string(from: interval.end) == expectedEnd)
        precondition(day(interval.end, in: zone) > day(interval.start, in: zone))
        precondition(interval.end.timeIntervalSince(interval.start) == hours * 60 * 60)
    }
    let leapDay = try instant("2028-02-29T00:00:00.000Z")
    let march = try instant("2028-03-01T00:00:00.000Z")
    precondition(leapDay < march)
    for malformed in ["2026-02-30T00:00:00.000Z", "2026-01-01T00:00:00.000+01:00", "2026-01-01T00:00:00Z"] {
        do { _ = try instant(malformed); preconditionFailure("Invalid instant accepted") }
        catch is BridgeError {}
    }
    let first = try occurrenceId(calendarId: "calendar", eventId: "series", original: "2026-03-29")
    let second = try occurrenceId(calendarId: "calendar", eventId: "series", original: "2026-03-30")
    precondition(first != second)
    precondition(displayText(String(repeating: "📝", count: 16384)).utf16.count == 16384)
    let invalid = Request(type: "events", start: "2026-01-01T00:00:00.000Z", end: "2026-04-01T00:00:00.000Z")
    do { _ = try dateRange(invalid); preconditionFailure("Oversized range accepted") }
    catch is BridgeError {}
    let newline = try watchData("error", error: "Line one\nLine two")
    precondition(newline.filter { $0 == 0x0a }.count == 1)
    let gap = try wallTimes(day: "2026-03-29", time: "02:30", timeZone: "Europe/Warsaw")
    let fold = try wallTimes(day: "2026-10-25", time: "02:30", timeZone: "Europe/Warsaw")
    precondition(gap.isEmpty)
    precondition(fold == ["2026-10-25T00:30:00.000Z", "2026-10-25T01:30:00.000Z"])
    let ordinary = try wallTimes(day: "2026-11-10", time: "09:15", timeZone: "Asia/Kathmandu")
    precondition(ordinary == ["2026-11-10T03:30:00.000Z"])
    let allDay = EventInterval(allDay: true, start: nil, end: nil, timeZone: nil, startDay: "2026-03-29", endDayExclusive: "2026-03-30")
    let allDayDates = try validatedInterval(allDay)
    precondition(allDayDates.end > allDayDates.start)
    let timed = EventInterval(allDay: false, start: "2026-03-29T07:30:00.000Z", end: "2026-03-29T08:45:00.000Z",
                              timeZone: "Europe/Warsaw", startDay: nil, endDayExclusive: nil)
    let syntheticStore = EKEventStore()
    let syntheticEvent = EKEvent(eventStore: syntheticStore)
    syntheticEvent.title = "Conversion check"
    try applyInterval(timed, to: syntheticEvent)
    try applyInterval(allDay, to: syntheticEvent)
    let converted = try editableInterval(syntheticEvent)
    precondition(syntheticEvent.isAllDay && syntheticEvent.timeZone == nil)
    precondition(converted?.startDay == allDay.startDay && converted?.endDayExclusive == allDay.endDayExclusive)
    try applyInterval(timed, to: syntheticEvent)
    let restored = try editableInterval(syntheticEvent)
    precondition(!syntheticEvent.isAllDay && syntheticEvent.title == "Conversion check")
    precondition(restored?.start == timed.start && restored?.end == timed.end && restored?.timeZone == timed.timeZone)
    let safeCreate = Data(#"{"type":"create","input":{"calendarId":"synthetic","title":"Synthetic","interval":{"allDay":false,"start":"2026-11-10T08:00:00.000Z","end":"2026-11-10T09:00:00.000Z","timeZone":"Europe/Warsaw"}}}"#.utf8)
    _ = try decodeRequest(safeCreate)
    let updatePrefix = #"{"type":"update","reference":{"id":"occurrence","calendarId":"source-calendar","sourceId":"account","eventIdentifier":"event","itemIdentifier":"item","original":"123","lookupStart":"2026-11-10T08:00:00.000Z","displayTimeZone":"Europe/Warsaw"},"expectedRevision":"\#(String(repeating: "a", count: 64))","patch":"#
    let move = try decodeRequest(Data((updatePrefix + #"{"calendarId":"destination"}}"#).utf8))
    precondition(move.patch?.calendarId == "destination")
    for invalid in [
        #"{"type":"connect","requestAccess":true}"#,
        #"{"type":"create","attemptId":"must-be-resolved-by-main"}"#,
        #"{"type":"create","input":{"calendarId":"synthetic","title":"Synthetic","notes":"never","interval":{"allDay":true,"startDay":"2026-11-10","endDayExclusive":"2026-11-11"}}}"#,
        #"{"type":"create","input":{"calendarId":"synthetic","title":"Synthetic","interval":{"allDay":true,"startDay":"2026-11-10","endDayExclusive":"2026-11-10"}}}"#,
        #"{"type":"create","input":{"calendarId":"synthetic","title":"Synthetic","interval":{"allDay":false,"start":"2026-11-10T08:00:00.000Z","end":"2026-11-10T09:00:00.000Z","timeZone":"GMT+0530"}}}"#,
        updatePrefix + #"{"title":"Synthetic","calendarId":null}}"#,
        updatePrefix + #"{"calendarId":""}}"#,
        updatePrefix + #"{"calendarId":"\#(String(repeating: "a", count: 4097))"}}"#,
    ] {
        do { _ = try decodeRequest(Data(invalid.utf8)); preconditionFailure("Unsafe request accepted") }
        catch {}
    }
    print("Apple Calendar helper checks passed.")
}

@main private struct CalendarBridge {
    static func main() async {
        if CommandLine.arguments.contains("--self-test") {
            do { try selfTest() } catch { fatalError(error.localizedDescription) }
            return
        }
        if CommandLine.arguments.contains("--watch-changes") {
            do { try await watchChanges() }
            catch {
                if let output = try? watchData("error", error: error.localizedDescription) { FileHandle.standardOutput.write(output) }
            }
            return
        }
        var mutation = false
        var executedMutation = false
        do {
            let data = FileHandle.standardInput.readData(ofLength: 64 * 1024 + 1)
            guard data.count <= 64 * 1024 else { throw BridgeError(message: "The Calendar request is too large.") }
            if let raw = try? JSONSerialization.jsonObject(with: data) as? [String: Any], let type = raw["type"] as? String {
                mutation = ["create", "update", "delete"].contains(type)
            }
            let request = try decodeRequest(data)
            executedMutation = mutation
            let output = try JSONSerialization.data(withJSONObject: await execute(request), options: [.sortedKeys])
            FileHandle.standardOutput.write(output)
        } catch {
            var response: [String: Any] = ["success": false, "error": displayText(error.localizedDescription, limit: 4096)]
            if let outcome = (error as? BridgeError)?.outcome { response["outcome"] = outcome }
            else if mutation { response["outcome"] = executedMutation ? "unknown" : "not-written" }
            if let output = try? JSONSerialization.data(withJSONObject: response) {
                FileHandle.standardOutput.write(output)
            }
        }
    }
}
