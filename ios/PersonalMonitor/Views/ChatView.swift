import SwiftUI
import AVFoundation

struct ChatView: View {
    @StateObject private var recorder = VoiceRecorder()
    @State private var messageText = ""
    @State private var conversation: [(role: String, text: String)] = []
    @State private var isThinking = false
    @State private var transcript = ""
    @State private var error: String?
    @State private var sessionId = "ios-\(UUID().uuidString.prefix(8))"

    var body: some View {
        NavigationStack {
            VStack(spacing: 0) {
                // Conversation
                ScrollViewReader { proxy in
                    ScrollView {
                        LazyVStack(alignment: .leading, spacing: 12) {
                            if conversation.isEmpty {
                                WelcomeCard()
                            }
                            ForEach(Array(conversation.enumerated()), id: \.offset) { i, msg in
                                BubbleView(role: msg.role, text: msg.text)
                                    .id(i)
                            }
                            if isThinking {
                                ThinkingIndicator()
                            }
                        }
                        .padding()
                    }
                    .onChange(of: conversation.count) { _, _ in
                        if let last = conversation.indices.last {
                            withAnimation { proxy.scrollTo(last, anchor: .bottom) }
                        }
                    }
                }

                if !transcript.isEmpty {
                    Text(""\(transcript)"")
                        .font(.caption)
                        .foregroundStyle(.secondary)
                        .padding(.horizontal)
                        .frame(maxWidth: .infinity, alignment: .leading)
                }

                if let e = error {
                    Text(e).foregroundStyle(.red).font(.caption).padding(.horizontal)
                }

                Divider()

                // Input bar
                HStack(spacing: 8) {
                    // Mic button
                    Button {
                        if recorder.isRecording { stopAndSendAudio() }
                        else { recorder.start() }
                    } label: {
                        Image(systemName: recorder.isRecording ? "stop.circle.fill" : "mic.circle.fill")
                            .font(.title2)
                            .foregroundStyle(recorder.isRecording ? .red : .blue)
                            .symbolEffect(.pulse, isActive: recorder.isRecording)
                    }

                    TextField("Message Claude…", text: $messageText, axis: .vertical)
                        .textFieldStyle(.roundedBorder)
                        .lineLimit(1...5)
                        .onSubmit { sendText() }

                    Button(action: sendText) {
                        Image(systemName: "arrow.up.circle.fill")
                            .font(.title2)
                            .foregroundStyle(messageText.isEmpty ? .secondary : .blue)
                    }
                    .disabled(messageText.isEmpty || isThinking)
                }
                .padding()
            }
            .navigationTitle("Claude Assistant")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .topBarTrailing) {
                    Button("Clear") { conversation = []; transcript = "" }
                }
            }
        }
    }

    // MARK: - Actions

    private func sendText() {
        let msg = messageText.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !msg.isEmpty, !isThinking else { return }
        messageText = ""
        conversation.append((role: "user", text: msg))
        isThinking = true; error = nil
        Task { await streamResponse(from: { onT, onC in
            try await ChatService.sendText(msg, sessionId: sessionId, onTranscript: onT, onChunk: onC)
        }) }
    }

    private func stopAndSendAudio() {
        recorder.stop()
        guard let url = recorder.recordingURL else { return }
        isThinking = true; error = nil; transcript = ""
        Task { await streamResponse(from: { onT, onC in
            try await ChatService.sendAudio(url, sessionId: sessionId, onTranscript: onT, onChunk: onC)
        }) }
    }

    private func streamResponse(from sender: @escaping (@escaping (String)->Void, @escaping (String)->Void) async throws -> Void) async {
        var reply = ""
        var replyIndex: Int? = nil

        do {
            try await sender(
                { t in
                    DispatchQueue.main.async { self.transcript = t }
                    DispatchQueue.main.async { self.conversation.append((role: "user", text: "🎤 \(t)")) }
                },
                { chunk in
                    DispatchQueue.main.async {
                        reply += chunk
                        if let idx = replyIndex {
                            self.conversation[idx] = (role: "assistant", text: reply)
                        } else {
                            self.conversation.append((role: "assistant", text: reply))
                            replyIndex = self.conversation.count - 1
                        }
                    }
                }
            )
        } catch {
            DispatchQueue.main.async { self.error = error.localizedDescription }
        }
        DispatchQueue.main.async { self.isThinking = false }
    }
}

// MARK: - Sub-views

struct BubbleView: View {
    let role: String
    let text: String

    var isUser: Bool { role == "user" }

    var body: some View {
        HStack {
            if isUser { Spacer(minLength: 48) }
            Text(text)
                .padding(12)
                .background(isUser ? Color.blue : Color(.systemGray5))
                .foregroundStyle(isUser ? .white : .primary)
                .clipShape(RoundedRectangle(cornerRadius: 16))
            if !isUser { Spacer(minLength: 48) }
        }
    }
}

struct ThinkingIndicator: View {
    @State private var dots = 0
    let timer = Timer.publish(every: 0.4, on: .main, in: .common).autoconnect()

    var body: some View {
        Text("Claude is thinking" + String(repeating: ".", count: dots + 1))
            .font(.caption)
            .foregroundStyle(.secondary)
            .onReceive(timer) { _ in dots = (dots + 1) % 3 }
    }
}

struct WelcomeCard: View {
    var body: some View {
        VStack(spacing: 12) {
            Image(systemName: "waveform.circle.fill")
                .font(.system(size: 56))
                .foregroundStyle(.blue)
            Text("Personal Activity Monitor")
                .font(.headline)
            VStack(alignment: .leading, spacing: 8) {
                Label("\"Add task: call the dentist tomorrow\"", systemImage: "checkmark.circle")
                Label("\"Remind me to take meds at 8pm\"", systemImage: "bell")
                Label("\"Note: great coffee shop on Oak St\"", systemImage: "note.text")
                Label("Tap the mic to speak, or type a message", systemImage: "mic")
            }
            .font(.callout)
            .foregroundStyle(.secondary)
        }
        .padding(24)
        .frame(maxWidth: .infinity)
        .background(Color(.systemGray6))
        .clipShape(RoundedRectangle(cornerRadius: 16))
    }
}
