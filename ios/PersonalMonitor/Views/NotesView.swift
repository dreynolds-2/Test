import SwiftUI

struct NotesView: View {
    @State private var notes: [Note] = []
    @State private var isLoading = false
    @State private var error: String?
    @State private var searchText = ""

    var filtered: [Note] {
        guard !searchText.isEmpty else { return notes }
        return notes.filter {
            $0.content.localizedCaseInsensitiveContains(searchText) ||
            $0.tags.localizedCaseInsensitiveContains(searchText)
        }
    }

    var body: some View {
        NavigationStack {
            Group {
                if isLoading {
                    ProgressView("Loading notes…")
                } else if filtered.isEmpty {
                    ContentUnavailableView("No Notes", systemImage: "note.text",
                        description: Text("Dictate notes to Claude using the mic tab."))
                } else {
                    List {
                        ForEach(filtered) { note in
                            NoteRow(note: note)
                        }
                        .onDelete { idx in
                            Task { await deleteNotes(at: idx) }
                        }
                    }
                }
            }
            .navigationTitle("Notes")
            .searchable(text: $searchText, prompt: "Search notes")
            .task { await load() }
            .refreshable { await load() }
            .overlay { if let e = error { Text(e).foregroundStyle(.red).padding() } }
        }
    }

    private func load() async {
        isLoading = true; error = nil
        do { notes = try await NoteService.list() }
        catch { self.error = error.localizedDescription }
        isLoading = false
    }

    private func deleteNotes(at offsets: IndexSet) async {
        // Map against filtered if search is active
        let toDelete = offsets.map { filtered[$0] }
        for note in toDelete { try? await NoteService.delete(id: note.id) }
        notes.removeAll { note in toDelete.contains(where: { $0.id == note.id }) }
    }
}

struct NoteRow: View {
    let note: Note

    var formattedDate: String {
        guard let d = ISO8601DateFormatter().date(from: note.createdAt) else { return note.createdAt }
        let df = DateFormatter()
        df.dateStyle = .short; df.timeStyle = .short
        return df.string(from: d)
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 6) {
            HStack {
                Image(systemName: note.source == "voice" ? "mic.fill" : "square.and.pencil")
                    .foregroundStyle(.purple)
                    .font(.caption)
                Spacer()
                Text(formattedDate)
                    .font(.caption2)
                    .foregroundStyle(.secondary)
            }
            Text(note.content)
                .lineLimit(4)
            if !note.tags.isEmpty {
                HStack {
                    ForEach(note.tags.split(separator: ",").map(String.init), id: \.self) { tag in
                        Text("#\(tag.trimmingCharacters(in: .whitespaces))")
                            .font(.caption2)
                            .foregroundStyle(.blue)
                    }
                }
            }
        }
        .padding(.vertical, 4)
    }
}
