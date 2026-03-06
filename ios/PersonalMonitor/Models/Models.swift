import Foundation

// MARK: - Task

struct Task: Identifiable, Codable {
    let id: Int
    var title: String
    var description: String
    var priority: String        // low | medium | high
    var completed: Int          // 0 or 1
    var dueDate: String?
    var createdAt: String
    var completedAt: String?

    enum CodingKeys: String, CodingKey {
        case id, title, description, priority, completed
        case dueDate = "due_date"
        case createdAt = "created_at"
        case completedAt = "completed_at"
    }

    var isCompleted: Bool { completed == 1 }
}

// MARK: - Reminder

struct Reminder: Identifiable, Codable {
    let id: Int
    var title: String
    var body: String
    var remindAt: String        // ISO 8601 UTC
    var recurrence: String?
    var fired: Int
    var taskId: Int?
    var createdAt: String

    enum CodingKeys: String, CodingKey {
        case id, title, body, recurrence, fired
        case remindAt = "remind_at"
        case taskId = "task_id"
        case createdAt = "created_at"
    }
}

// MARK: - Note

struct Note: Identifiable, Codable {
    let id: Int
    var content: String
    var tags: String
    var source: String
    var createdAt: String

    enum CodingKeys: String, CodingKey {
        case id, content, tags, source
        case createdAt = "created_at"
    }
}

// MARK: - Chat SSE chunk

struct ChatChunk {
    var transcript: String?
    var text: String?
}
