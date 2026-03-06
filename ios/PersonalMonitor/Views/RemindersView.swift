import SwiftUI

struct RemindersView: View {
    @State private var reminders: [Reminder] = []
    @State private var isLoading = false
    @State private var error: String?
    @State private var showingAdd = false

    // New reminder fields
    @State private var newTitle = ""
    @State private var newBody = ""
    @State private var newDate = Date().addingTimeInterval(3600)
    @State private var newRecurrence: String? = nil

    var body: some View {
        NavigationStack {
            Group {
                if isLoading {
                    ProgressView("Loading reminders…")
                } else if reminders.isEmpty {
                    ContentUnavailableView("No Reminders", systemImage: "bell.slash",
                        description: Text("Ask Claude to set a reminder or tap +."))
                } else {
                    List {
                        ForEach(reminders) { reminder in
                            ReminderRow(reminder: reminder)
                        }
                        .onDelete { idx in
                            Task { await deleteReminders(at: idx) }
                        }
                    }
                }
            }
            .navigationTitle("Reminders")
            .toolbar {
                ToolbarItem(placement: .topBarTrailing) {
                    Button { showingAdd = true } label: { Image(systemName: "plus") }
                }
            }
            .sheet(isPresented: $showingAdd) {
                AddReminderSheet(
                    title: $newTitle,
                    body: $newBody,
                    date: $newDate,
                    recurrence: $newRecurrence,
                    onSave: { Task { await addReminder(); showingAdd = false } },
                    onCancel: { showingAdd = false }
                )
            }
            .task { await load() }
            .refreshable { await load() }
            .overlay { if let e = error { Text(e).foregroundStyle(.red).padding() } }
        }
    }

    private func load() async {
        isLoading = true; error = nil
        do { reminders = try await ReminderService.list() }
        catch { self.error = error.localizedDescription }
        isLoading = false
    }

    private func addReminder() async {
        guard !newTitle.isEmpty else { return }
        let iso = ISO8601DateFormatter().string(from: newDate)
        do {
            let r = try await ReminderService.create(
                title: newTitle, body: newBody, remindAt: iso, recurrence: newRecurrence)
            reminders.insert(r, at: 0)
            newTitle = ""; newBody = ""
        } catch { self.error = error.localizedDescription }
    }

    private func deleteReminders(at offsets: IndexSet) async {
        let ids = offsets.map { reminders[$0].id }
        for id in ids { try? await ReminderService.delete(id: id) }
        reminders.remove(atOffsets: offsets)
    }
}

struct ReminderRow: View {
    let reminder: Reminder

    var formattedDate: String {
        let f = ISO8601DateFormatter()
        if let d = f.date(from: reminder.remindAt) {
            let df = DateFormatter()
            df.dateStyle = .medium; df.timeStyle = .short
            return df.string(from: d)
        }
        return reminder.remindAt
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 4) {
            HStack {
                Image(systemName: "bell.fill").foregroundStyle(.orange)
                Text(reminder.title).fontWeight(.medium)
                Spacer()
                if let rec = reminder.recurrence {
                    Label(rec, systemImage: "repeat").font(.caption2).foregroundStyle(.secondary)
                }
            }
            if !reminder.body.isEmpty {
                Text(reminder.body).font(.caption).foregroundStyle(.secondary).lineLimit(2)
            }
            Label(formattedDate, systemImage: "clock")
                .font(.caption)
                .foregroundStyle(.blue)
        }
        .padding(.vertical, 4)
    }
}

struct AddReminderSheet: View {
    @Binding var title: String
    @Binding var body: String
    @Binding var date: Date
    @Binding var recurrence: String?
    let onSave: () -> Void
    let onCancel: () -> Void

    var body: some View {
        NavigationStack {
            Form {
                Section("Reminder") {
                    TextField("Title", text: $title)
                    TextField("Details (optional)", text: $body)
                }
                Section("When") {
                    DatePicker("Date & Time", selection: $date, displayedComponents: [.date, .hourAndMinute])
                }
                Section("Repeat") {
                    Picker("Recurrence", selection: $recurrence) {
                        Text("None").tag(Optional<String>.none)
                        Text("Daily").tag(Optional<String>.some("daily"))
                        Text("Weekly").tag(Optional<String>.some("weekly"))
                        Text("Monthly").tag(Optional<String>.some("monthly"))
                    }
                }
            }
            .navigationTitle("New Reminder")
            .toolbar {
                ToolbarItem(placement: .topBarLeading) { Button("Cancel", action: onCancel) }
                ToolbarItem(placement: .topBarTrailing) {
                    Button("Save", action: onSave).disabled(title.isEmpty)
                }
            }
        }
    }
}
