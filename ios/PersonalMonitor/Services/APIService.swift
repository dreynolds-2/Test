import Foundation
import AVFoundation

// Base URL — update to your Mac/server IP when running on a real device
let BASE_URL = ProcessInfo.processInfo.environment["API_BASE_URL"] ?? "http://localhost:8000"

enum APIError: Error, LocalizedError {
    case badResponse(Int)
    case decoding(Error)
    case network(Error)

    var errorDescription: String? {
        switch self {
        case .badResponse(let code): return "Server error \(code)"
        case .decoding(let e): return "Decode error: \(e.localizedDescription)"
        case .network(let e): return "Network error: \(e.localizedDescription)"
        }
    }
}

// MARK: - Generic helpers

private let decoder: JSONDecoder = {
    let d = JSONDecoder()
    d.keyDecodingStrategy = .convertFromSnakeCase
    return d
}()

private func get<T: Decodable>(_ path: String) async throws -> T {
    let url = URL(string: BASE_URL + path)!
    let (data, resp) = try await URLSession.shared.data(from: url)
    guard let http = resp as? HTTPURLResponse, http.statusCode < 300 else {
        throw APIError.badResponse((resp as? HTTPURLResponse)?.statusCode ?? -1)
    }
    do { return try JSONDecoder().decode(T.self, from: data) }
    catch { throw APIError.decoding(error) }
}

private func post<T: Decodable>(_ path: String, body: some Encodable, status: Int = 200) async throws -> T {
    var req = URLRequest(url: URL(string: BASE_URL + path)!)
    req.httpMethod = "POST"
    req.setValue("application/json", forHTTPHeaderField: "Content-Type")
    req.httpBody = try JSONEncoder().encode(body)
    let (data, resp) = try await URLSession.shared.data(for: req)
    guard let http = resp as? HTTPURLResponse, http.statusCode < 300 else {
        throw APIError.badResponse((resp as? HTTPURLResponse)?.statusCode ?? -1)
    }
    do { return try JSONDecoder().decode(T.self, from: data) }
    catch { throw APIError.decoding(error) }
}

private func delete(_ path: String) async throws {
    var req = URLRequest(url: URL(string: BASE_URL + path)!)
    req.httpMethod = "DELETE"
    let (_, resp) = try await URLSession.shared.data(for: req)
    guard let http = resp as? HTTPURLResponse, http.statusCode < 300 else {
        throw APIError.badResponse((resp as? HTTPURLResponse)?.statusCode ?? -1)
    }
}

private func patch<T: Decodable>(_ path: String) async throws -> T {
    var req = URLRequest(url: URL(string: BASE_URL + path)!)
    req.httpMethod = "PATCH"
    let (data, resp) = try await URLSession.shared.data(for: req)
    guard let http = resp as? HTTPURLResponse, http.statusCode < 300 else {
        throw APIError.badResponse((resp as? HTTPURLResponse)?.statusCode ?? -1)
    }
    do { return try JSONDecoder().decode(T.self, from: data) }
    catch { throw APIError.decoding(error) }
}

// MARK: - Tasks

struct TaskService {
    static func list(includeCompleted: Bool = false) async throws -> [Task] {
        try await get("/api/tasks?include_completed=\(includeCompleted)")
    }
    static func create(title: String, description: String = "", priority: String = "medium", dueDate: String? = nil) async throws -> Task {
        struct Body: Encodable { let title, description, priority: String; let due_date: String? }
        return try await post("/api/tasks", body: Body(title: title, description: description, priority: priority, due_date: dueDate), status: 201)
    }
    static func complete(id: Int) async throws -> Task {
        try await patch("/api/tasks/\(id)/complete")
    }
    static func delete(id: Int) async throws {
        try await delete("/api/tasks/\(id)")
    }
}

// MARK: - Reminders

struct ReminderService {
    static func list(upcomingOnly: Bool = true) async throws -> [Reminder] {
        try await get("/api/reminders?upcoming_only=\(upcomingOnly)")
    }
    static func create(title: String, body: String = "", remindAt: String, recurrence: String? = nil) async throws -> Reminder {
        struct Body: Encodable { let title, body, remind_at: String; let recurrence: String? }
        return try await post("/api/reminders", body: Body(title: title, body: body, remind_at: remindAt, recurrence: recurrence), status: 201)
    }
    static func delete(id: Int) async throws {
        try await delete("/api/reminders/\(id)")
    }
}

// MARK: - Notes

struct NoteService {
    static func list(limit: Int = 50) async throws -> [Note] {
        try await get("/api/notes?limit=\(limit)")
    }
    static func create(content: String, tags: String = "") async throws -> Note {
        struct Body: Encodable { let content, tags: String }
        return try await post("/api/notes", body: Body(content: content, tags: tags), status: 201)
    }
    static func delete(id: Int) async throws {
        try await delete("/api/notes/\(id)")
    }
}

// MARK: - Chat (SSE streaming)

struct ChatService {
    /// Streams text chunks from the assistant. Yields each delta string.
    static func sendText(
        _ message: String,
        sessionId: String = "default",
        onTranscript: @escaping (String) -> Void,
        onChunk: @escaping (String) -> Void
    ) async throws {
        var req = URLRequest(url: URL(string: BASE_URL + "/api/chat")!)
        req.httpMethod = "POST"
        req.setValue("application/json", forHTTPHeaderField: "Content-Type")
        struct Body: Encodable { let message, session_id: String }
        req.httpBody = try JSONEncoder().encode(Body(message: message, session_id: sessionId))
        try await streamSSE(req: req, onTranscript: onTranscript, onChunk: onChunk)
    }

    /// Uploads audio, gets transcript + streamed reply.
    static func sendAudio(
        _ audioURL: URL,
        sessionId: String = "default",
        onTranscript: @escaping (String) -> Void,
        onChunk: @escaping (String) -> Void
    ) async throws {
        let audioData = try Data(contentsOf: audioURL)
        let boundary = "Boundary-\(UUID().uuidString)"
        var req = URLRequest(url: URL(string: BASE_URL + "/api/voice?session_id=\(sessionId)")!)
        req.httpMethod = "POST"
        req.setValue("multipart/form-data; boundary=\(boundary)", forHTTPHeaderField: "Content-Type")

        var body = Data()
        body.append("--\(boundary)\r\n".data(using: .utf8)!)
        body.append("Content-Disposition: form-data; name=\"audio\"; filename=\"\(audioURL.lastPathComponent)\"\r\n".data(using: .utf8)!)
        body.append("Content-Type: audio/m4a\r\n\r\n".data(using: .utf8)!)
        body.append(audioData)
        body.append("\r\n--\(boundary)--\r\n".data(using: .utf8)!)
        req.httpBody = body

        try await streamSSE(req: req, onTranscript: onTranscript, onChunk: onChunk)
    }

    private static func streamSSE(
        req: URLRequest,
        onTranscript: @escaping (String) -> Void,
        onChunk: @escaping (String) -> Void
    ) async throws {
        let (bytes, resp) = try await URLSession.shared.bytes(for: req)
        guard let http = resp as? HTTPURLResponse, http.statusCode < 300 else {
            throw APIError.badResponse((resp as? HTTPURLResponse)?.statusCode ?? -1)
        }
        for try await line in bytes.lines {
            guard line.hasPrefix("data: ") else { continue }
            let payload = String(line.dropFirst(6))
            guard payload != "[DONE]" else { break }
            guard let data = payload.data(using: .utf8),
                  let json = try? JSONSerialization.jsonObject(with: data) as? [String: String]
            else { continue }
            if let t = json["transcript"] { onTranscript(t) }
            if let c = json["text"] { onChunk(c) }
        }
    }
}

// MARK: - Voice Recorder

@MainActor
class VoiceRecorder: NSObject, ObservableObject, AVAudioRecorderDelegate {
    @Published var isRecording = false
    @Published var recordingURL: URL?

    private var recorder: AVAudioRecorder?

    func start() {
        let session = AVAudioSession.sharedInstance()
        try? session.setCategory(.playAndRecord, mode: .default)
        try? session.setActive(true)

        let url = FileManager.default.temporaryDirectory
            .appendingPathComponent("voice_\(Date().timeIntervalSince1970).m4a")
        let settings: [String: Any] = [
            AVFormatIDKey: Int(kAudioFormatMPEG4AAC),
            AVSampleRateKey: 44100,
            AVNumberOfChannelsKey: 1,
            AVEncoderAudioQualityKey: AVAudioQuality.high.rawValue
        ]
        recorder = try? AVAudioRecorder(url: url, settings: settings)
        recorder?.delegate = self
        recorder?.record()
        isRecording = true
        recordingURL = url
    }

    func stop() {
        recorder?.stop()
        isRecording = false
    }
}
