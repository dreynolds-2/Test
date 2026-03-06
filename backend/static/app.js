'use strict';

// ── Config ────────────────────────────────────────────────────────────────────
const API = '';  // same origin — backend serves both API and static files
const SESSION_ID = 'pwa-' + Math.random().toString(36).slice(2, 10);

// ── Tab navigation ────────────────────────────────────────────────────────────
document.querySelectorAll('.tab').forEach(tab => {
  tab.addEventListener('click', () => {
    const view = tab.dataset.view;
    document.querySelectorAll('.tab').forEach(t => t.classList.remove('active'));
    document.querySelectorAll('.view').forEach(v => v.classList.remove('active'));
    tab.classList.add('active');
    document.getElementById('view-' + view).classList.add('active');
    if (view === 'tasks')     loadTasks();
    if (view === 'reminders') loadReminders();
    if (view === 'notes')     loadNotes();
  });
});

// ── Utilities ─────────────────────────────────────────────────────────────────
function el(id) { return document.getElementById(id); }
function closeModal(id) { el(id).classList.add('hidden'); }

function formatDateTime(isoStr) {
  if (!isoStr) return '';
  const d = new Date(isoStr.endsWith('Z') ? isoStr : isoStr + 'Z');
  return d.toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });
}

function showError(msg) {
  const b = document.createElement('div');
  b.className = 'bubble assistant';
  b.textContent = '⚠️ ' + msg;
  el('chat-messages').appendChild(b);
  scrollChat();
}

// ── Chat ──────────────────────────────────────────────────────────────────────
const chatMessages = el('chat-messages');

function scrollChat() {
  chatMessages.scrollTop = chatMessages.scrollHeight;
}

function addBubble(role, text) {
  const b = document.createElement('div');
  b.className = 'bubble ' + role;
  b.textContent = text;
  chatMessages.appendChild(b);
  scrollChat();
  return b;
}

function removeWelcome() {
  const w = chatMessages.querySelector('.welcome-card');
  if (w) w.remove();
}

// Stream a fetch SSE response; calls onTranscript and onChunk with deltas.
async function streamSSE(url, init, onTranscript, onChunk) {
  const resp = await fetch(url, init);
  if (!resp.ok) throw new Error('Server error ' + resp.status);
  const reader = resp.body.getReader();
  const decoder = new TextDecoder();
  let buf = '';

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    buf += decoder.decode(value, { stream: true });
    const lines = buf.split('\n');
    buf = lines.pop();
    for (const line of lines) {
      if (!line.startsWith('data: ')) continue;
      const payload = line.slice(6);
      if (payload === '[DONE]') return;
      try {
        const json = JSON.parse(payload);
        if (json.transcript) onTranscript(json.transcript);
        if (json.text)       onChunk(json.text);
      } catch { /* ignore malformed */ }
    }
  }
}

async function sendChatMessage(text) {
  removeWelcome();
  addBubble('user', text);
  const thinking = addBubble('thinking', 'Claude is thinking…');
  el('chat-input').disabled = true;
  el('btn-send').disabled = true;

  let replyBubble = null;
  let replyText = '';

  try {
    await streamSSE(
      API + '/api/chat',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ message: text, session_id: SESSION_ID })
      },
      t => {
        // transcript (not used for text chat, but handle gracefully)
      },
      chunk => {
        if (replyBubble === null) {
          thinking.remove();
          replyBubble = addBubble('assistant', '');
        }
        replyText += chunk;
        replyBubble.textContent = replyText;
        scrollChat();
      }
    );
  } catch (e) {
    thinking.remove();
    showError(e.message);
  }

  if (replyBubble === null) thinking.remove(); // no response
  el('chat-input').disabled = false;
  el('btn-send').disabled = false;
  el('chat-input').focus();
}

el('btn-send').addEventListener('click', () => {
  const text = el('chat-input').value.trim();
  if (!text) return;
  el('chat-input').value = '';
  sendChatMessage(text);
});

el('chat-input').addEventListener('keydown', e => {
  if (e.key === 'Enter' && !e.shiftKey) {
    e.preventDefault();
    el('btn-send').click();
  }
});

el('btn-clear-session').addEventListener('click', async () => {
  await fetch(API + '/api/session/' + SESSION_ID, { method: 'DELETE' }).catch(() => {});
  chatMessages.innerHTML = '';
  const w = document.createElement('div');
  w.className = 'welcome-card';
  w.innerHTML = `
    <div class="welcome-icon">🎙️</div>
    <h2>Personal Activity Monitor</h2>
    <ul>
      <li>🗒️ "Add task: call the dentist tomorrow"</li>
      <li>🔔 "Remind me to take meds at 8pm"</li>
      <li>📝 "Note: great coffee shop on Oak St"</li>
      <li>🎤 Tap the mic to speak, or type below</li>
    </ul>`;
  chatMessages.appendChild(w);
});

// ── Voice recording ───────────────────────────────────────────────────────────
let mediaRecorder = null;
let audioChunks = [];
const micBtn = el('btn-mic');

micBtn.addEventListener('click', async () => {
  if (mediaRecorder && mediaRecorder.state === 'recording') {
    mediaRecorder.stop();
    return;
  }

  try {
    const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    const mimeType = MediaRecorder.isTypeSupported('audio/webm;codecs=opus')
      ? 'audio/webm;codecs=opus'
      : MediaRecorder.isTypeSupported('audio/mp4') ? 'audio/mp4' : '';

    mediaRecorder = new MediaRecorder(stream, mimeType ? { mimeType } : {});
    audioChunks = [];

    mediaRecorder.ondataavailable = e => {
      if (e.data.size > 0) audioChunks.push(e.data);
    };

    mediaRecorder.onstop = async () => {
      stream.getTracks().forEach(t => t.stop());
      micBtn.classList.remove('recording');
      micBtn.textContent = '🎤';

      const blob = new Blob(audioChunks, { type: mediaRecorder.mimeType || 'audio/webm' });
      const ext = (mediaRecorder.mimeType || '').includes('mp4') ? 'm4a' : 'webm';
      await sendAudio(blob, 'voice.' + ext);
    };

    mediaRecorder.start();
    micBtn.classList.add('recording');
    micBtn.textContent = '⏹';
  } catch (e) {
    showError('Mic access denied: ' + e.message);
  }
});

async function sendAudio(blob, filename) {
  removeWelcome();
  const thinking = addBubble('thinking', 'Transcribing…');
  el('chat-input').disabled = true;

  const form = new FormData();
  form.append('audio', blob, filename);

  let replyBubble = null;
  let replyText = '';

  try {
    await streamSSE(
      API + '/api/voice?session_id=' + SESSION_ID,
      { method: 'POST', body: form },
      transcript => {
        thinking.textContent = '🎤 "' + transcript + '"';
        el('chat-transcript').textContent = '"' + transcript + '"';
        addBubble('user', '🎤 ' + transcript);
      },
      chunk => {
        if (replyBubble === null) {
          thinking.remove();
          replyBubble = addBubble('assistant', '');
        }
        replyText += chunk;
        replyBubble.textContent = replyText;
        scrollChat();
      }
    );
  } catch (e) {
    thinking.remove();
    showError(e.message);
  }

  if (replyBubble === null) thinking.remove();
  el('chat-input').disabled = false;
}

// ── Tasks ─────────────────────────────────────────────────────────────────────
async function loadTasks() {
  const done = el('show-completed').checked;
  const list = el('tasks-list');
  list.innerHTML = '<div class="empty-state"><div class="empty-icon">⏳</div>Loading…</div>';
  try {
    const tasks = await fetch(API + '/api/tasks?include_completed=' + done).then(r => r.json());
    renderTasks(tasks);
  } catch (e) {
    list.innerHTML = '<div class="empty-state">Error loading tasks</div>';
  }
}

function renderTasks(tasks) {
  const list = el('tasks-list');
  if (!tasks.length) {
    list.innerHTML = '<div class="empty-state"><div class="empty-icon">✅</div>No tasks — ask Claude to add one!</div>';
    return;
  }
  list.innerHTML = '';
  tasks.forEach(t => {
    const card = document.createElement('div');
    card.className = 'card';
    card.innerHTML = `
      <button class="circle-btn ${t.completed ? 'done' : ''}" data-id="${t.id}" title="Complete">${t.completed ? '✓' : ''}</button>
      <div class="card-body">
        <div class="card-title ${t.completed ? 'done' : ''}">${escHtml(t.title)}</div>
        ${t.description ? `<div class="card-meta">${escHtml(t.description)}</div>` : ''}
        ${t.due_date ? `<div class="card-meta">📅 ${formatDateTime(t.due_date)}</div>` : ''}
      </div>
      <div class="priority-dot priority-${t.priority}" title="${t.priority} priority"></div>
      <button class="delete-btn" data-id="${t.id}" title="Delete">×</button>
    `;
    card.querySelector('.circle-btn').addEventListener('click', () => completeTask(t.id));
    card.querySelector('.delete-btn').addEventListener('click', () => deleteTask(t.id, card));
    list.appendChild(card);
  });
}

async function completeTask(id) {
  await fetch(API + '/api/tasks/' + id + '/complete', { method: 'PATCH' });
  loadTasks();
}

async function deleteTask(id, card) {
  card.style.opacity = '.4';
  await fetch(API + '/api/tasks/' + id, { method: 'DELETE' });
  loadTasks();
}

el('show-completed').addEventListener('change', loadTasks);

el('btn-add-task').addEventListener('click', () => {
  el('modal-add-task').classList.remove('hidden');
  el('new-task-title').focus();
});

el('btn-save-task').addEventListener('click', async () => {
  const title = el('new-task-title').value.trim();
  if (!title) return;
  el('btn-save-task').disabled = true;
  await fetch(API + '/api/tasks', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      title,
      description: el('new-task-desc').value.trim(),
      priority: el('new-task-priority').value,
      due_date: el('new-task-due').value
        ? new Date(el('new-task-due').value).toISOString() : null
    })
  });
  el('new-task-title').value = '';
  el('new-task-desc').value = '';
  el('new-task-due').value = '';
  el('btn-save-task').disabled = false;
  closeModal('modal-add-task');
  loadTasks();
});

// ── Reminders ─────────────────────────────────────────────────────────────────
async function loadReminders() {
  const list = el('reminders-list');
  list.innerHTML = '<div class="empty-state"><div class="empty-icon">⏳</div>Loading…</div>';
  try {
    const reminders = await fetch(API + '/api/reminders').then(r => r.json());
    renderReminders(reminders);
  } catch {
    list.innerHTML = '<div class="empty-state">Error loading reminders</div>';
  }
}

function renderReminders(reminders) {
  const list = el('reminders-list');
  if (!reminders.length) {
    list.innerHTML = '<div class="empty-state"><div class="empty-icon">🔔</div>No reminders — ask Claude to set one!</div>';
    return;
  }
  list.innerHTML = '';
  reminders.forEach(r => {
    const card = document.createElement('div');
    card.className = 'card';
    card.innerHTML = `
      <span style="font-size:22px;flex-shrink:0">🔔</span>
      <div class="card-body">
        <div class="card-title">${escHtml(r.title)}</div>
        ${r.body ? `<div class="card-meta">${escHtml(r.body)}</div>` : ''}
        <div class="card-meta">⏰ ${formatDateTime(r.remind_at)}${r.recurrence ? ' · ' + r.recurrence : ''}</div>
      </div>
      <button class="delete-btn" data-id="${r.id}" title="Delete">×</button>
    `;
    card.querySelector('.delete-btn').addEventListener('click', () => deleteReminder(r.id, card));
    list.appendChild(card);
  });
}

async function deleteReminder(id, card) {
  card.style.opacity = '.4';
  await fetch(API + '/api/reminders/' + id, { method: 'DELETE' });
  loadReminders();
}

el('btn-add-reminder').addEventListener('click', () => {
  // Default to 1 hour from now
  const d = new Date(Date.now() + 3600_000);
  el('new-reminder-at').value = d.toISOString().slice(0, 16);
  el('modal-add-reminder').classList.remove('hidden');
  el('new-reminder-title').focus();
});

el('btn-save-reminder').addEventListener('click', async () => {
  const title = el('new-reminder-title').value.trim();
  const at = el('new-reminder-at').value;
  if (!title || !at) return;
  el('btn-save-reminder').disabled = true;
  await fetch(API + '/api/reminders', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      title,
      body: el('new-reminder-body').value.trim(),
      remind_at: new Date(at).toISOString(),
      recurrence: el('new-reminder-recurrence').value || null
    })
  });
  el('new-reminder-title').value = '';
  el('new-reminder-body').value = '';
  el('btn-save-reminder').disabled = false;
  closeModal('modal-add-reminder');
  loadReminders();
});

// ── Notes ─────────────────────────────────────────────────────────────────────
let allNotes = [];

async function loadNotes() {
  const list = el('notes-list');
  list.innerHTML = '<div class="empty-state"><div class="empty-icon">⏳</div>Loading…</div>';
  try {
    allNotes = await fetch(API + '/api/notes').then(r => r.json());
    renderNotes(allNotes);
  } catch {
    list.innerHTML = '<div class="empty-state">Error loading notes</div>';
  }
}

function renderNotes(notes) {
  const list = el('notes-list');
  if (!notes.length) {
    list.innerHTML = '<div class="empty-state"><div class="empty-icon">📝</div>No notes yet — dictate one to Claude!</div>';
    return;
  }
  list.innerHTML = '';
  notes.forEach(n => {
    const card = document.createElement('div');
    card.className = 'card';
    const tags = n.tags ? n.tags.split(',').map(t => t.trim()).filter(Boolean) : [];
    card.innerHTML = `
      <span style="font-size:20px;flex-shrink:0">${n.source === 'voice' ? '🎤' : '📝'}</span>
      <div class="card-body">
        <div class="card-title">${escHtml(n.content)}</div>
        <div class="card-meta">${formatDateTime(n.created_at)}</div>
        ${tags.length ? `<div class="card-tags">${tags.map(t => `<span class="tag">#${escHtml(t)}</span>`).join('')}</div>` : ''}
      </div>
      <button class="delete-btn" data-id="${n.id}" title="Delete">×</button>
    `;
    card.querySelector('.delete-btn').addEventListener('click', () => deleteNote(n.id, card));
    list.appendChild(card);
  });
}

async function deleteNote(id, card) {
  card.style.opacity = '.4';
  await fetch(API + '/api/notes/' + id, { method: 'DELETE' });
  allNotes = allNotes.filter(n => n.id !== id);
  renderNotes(allNotes);
}

el('notes-search').addEventListener('input', e => {
  const q = e.target.value.toLowerCase();
  renderNotes(q ? allNotes.filter(n =>
    n.content.toLowerCase().includes(q) || n.tags.toLowerCase().includes(q)
  ) : allNotes);
});

// ── Due reminder notifications (SSE) ─────────────────────────────────────────
function listenDueReminders() {
  const es = new EventSource(API + '/api/reminders/due/stream');
  es.onmessage = e => {
    try {
      const r = JSON.parse(e.data);
      if (Notification.permission === 'granted') {
        new Notification(r.title, { body: r.body || '' });
      } else {
        addBubble('assistant', '🔔 Reminder: ' + r.title + (r.body ? ' — ' + r.body : ''));
        scrollChat();
      }
    } catch { /* ignore */ }
  };
}

if ('Notification' in window) {
  Notification.requestPermission().finally(listenDueReminders);
} else {
  listenDueReminders();
}

// ── Service worker (PWA) ──────────────────────────────────────────────────────
if ('serviceWorker' in navigator) {
  navigator.serviceWorker.register('/static/sw.js').catch(() => {});
}

// ── Helpers ───────────────────────────────────────────────────────────────────
function escHtml(str) {
  return String(str)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;')
    .replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}
