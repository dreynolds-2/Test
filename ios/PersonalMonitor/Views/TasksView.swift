import SwiftUI

struct TasksView: View {
    @State private var tasks: [Task] = []
    @State private var showCompleted = false
    @State private var isLoading = false
    @State private var error: String?
    @State private var newTaskTitle = ""
    @State private var showingAdd = false

    var body: some View {
        NavigationStack {
            Group {
                if isLoading {
                    ProgressView("Loading tasks…")
                } else if tasks.isEmpty {
                    ContentUnavailableView("No Tasks", systemImage: "checkmark.circle",
                        description: Text("Use the + button or ask Claude to add tasks."))
                } else {
                    List {
                        ForEach(tasks) { task in
                            TaskRow(task: task) {
                                await completeTask(task)
                            }
                        }
                        .onDelete { idx in
                            Task { await deleteTasks(at: idx) }
                        }
                    }
                }
            }
            .navigationTitle("Tasks")
            .toolbar {
                ToolbarItem(placement: .topBarLeading) {
                    Toggle("Done", isOn: $showCompleted)
                        .toggleStyle(.button)
                        .onChange(of: showCompleted) { _, _ in
                            Task { await load() }
                        }
                }
                ToolbarItem(placement: .topBarTrailing) {
                    Button { showingAdd = true } label: { Image(systemName: "plus") }
                }
            }
            .alert("New Task", isPresented: $showingAdd) {
                TextField("Task title", text: $newTaskTitle)
                Button("Add") { Task { await addTask() } }
                Button("Cancel", role: .cancel) {}
            }
            .task { await load() }
            .refreshable { await load() }
            .overlay { if let e = error { Text(e).foregroundStyle(.red).padding() } }
        }
    }

    private func load() async {
        isLoading = true; error = nil
        do { tasks = try await TaskService.list(includeCompleted: showCompleted) }
        catch { self.error = error.localizedDescription }
        isLoading = false
    }

    private func addTask() async {
        guard !newTaskTitle.isEmpty else { return }
        do {
            let t = try await TaskService.create(title: newTaskTitle)
            tasks.insert(t, at: 0)
            newTaskTitle = ""
        } catch { self.error = error.localizedDescription }
    }

    private func completeTask(_ task: Task) async {
        do {
            let updated = try await TaskService.complete(id: task.id)
            if let i = tasks.firstIndex(where: { $0.id == task.id }) {
                if showCompleted { tasks[i] = updated }
                else { tasks.remove(at: i) }
            }
        } catch { self.error = error.localizedDescription }
    }

    private func deleteTasks(at offsets: IndexSet) async {
        let ids = offsets.map { tasks[$0].id }
        for id in ids {
            try? await TaskService.delete(id: id)
        }
        tasks.remove(atOffsets: offsets)
    }
}

struct TaskRow: View {
    let task: Task
    let onComplete: () async -> Void

    var priorityColor: Color {
        switch task.priority {
        case "high": return .red
        case "low": return .green
        default: return .orange
        }
    }

    var body: some View {
        HStack(spacing: 12) {
            Button {
                Task { await onComplete() }
            } label: {
                Image(systemName: task.isCompleted ? "checkmark.circle.fill" : "circle")
                    .foregroundStyle(task.isCompleted ? .green : .secondary)
                    .font(.title3)
            }
            .buttonStyle(.plain)

            VStack(alignment: .leading, spacing: 2) {
                Text(task.title)
                    .strikethrough(task.isCompleted)
                    .foregroundStyle(task.isCompleted ? .secondary : .primary)
                if !task.description.isEmpty {
                    Text(task.description)
                        .font(.caption)
                        .foregroundStyle(.secondary)
                        .lineLimit(2)
                }
                if let due = task.dueDate {
                    Label(due.prefix(10), systemImage: "calendar")
                        .font(.caption2)
                        .foregroundStyle(.secondary)
                }
            }

            Spacer()

            Circle()
                .fill(priorityColor)
                .frame(width: 8, height: 8)
        }
        .padding(.vertical, 4)
    }
}
