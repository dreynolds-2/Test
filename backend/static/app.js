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
    if (view === 'ting')      loadTing();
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

// ── Ting sensor dashboard ─────────────────────────────────────────────────────

async function loadTing(forceRefresh = false) {
  const dash = el('ting-dashboard');
  dash.innerHTML = '<div class="empty-state"><div class="empty-icon">⏳</div>Loading sensor data…</div>';
  try {
    const url = forceRefresh ? API + '/api/ting/refresh' : API + '/api/ting';
    const method = forceRefresh ? 'POST' : 'GET';
    const data = await fetch(url, { method }).then(r => r.json());
    renderTing(data);
  } catch (e) {
    dash.innerHTML = `<div class="empty-state"><div class="empty-icon">⚠️</div>Could not load Ting data: ${escHtml(e.message)}</div>`;
  }
}

function renderTing(d) {
  const dash = el('ting-dashboard');
  dash.innerHTML = '';

  // ── Demo notice ──────────────────────────────────────────────────────────
  if (d.demo) {
    const notice = document.createElement('div');
    notice.innerHTML = `<span class="ting-demo-badge">Demo data</span>
      <p style="font-size:12px;color:var(--gray6);margin-top:4px">
        Set <code>TING_EMAIL</code> &amp; <code>TING_PASSWORD</code> in <code>.env</code> for live readings.
      </p>`;
    dash.appendChild(notice);
  }

  if (d.fetch_error) {
    const errCard = document.createElement('div');
    errCard.className = 'ting-card';
    errCard.style.borderLeft = '4px solid var(--orange)';
    errCard.innerHTML = `<strong>⚠️ Fetch error</strong><br><span style="font-size:13px;color:var(--gray6)">${escHtml(d.fetch_error)}</span>`;
    dash.appendChild(errCard);
  }

  // ── Status banner ────────────────────────────────────────────────────────
  const statusCls = d.status === 'online' ? 'online' : d.status === 'offline' ? 'offline' : 'unknown';
  const statusIcon = d.status === 'online' ? '🟢' : d.status === 'offline' ? '🔴' : '⚪';
  const lastSeen = d.last_seen ? 'Last seen ' + formatDateTime(d.last_seen) : '';
  const banner = document.createElement('div');
  banner.className = `ting-status-banner ${statusCls}`;
  banner.innerHTML = `
    <div class="ting-status-dot"></div>
    <div class="ting-status-info">
      <div class="ting-status-label">${statusIcon} ${escHtml(d.device_name || 'Ting Sensor')} — ${capitalize(d.status)}</div>
      ${lastSeen ? `<div class="ting-status-meta">${escHtml(lastSeen)}</div>` : ''}
    </div>`;
  dash.appendChild(banner);

  // ── Safety score ─────────────────────────────────────────────────────────
  const score = typeof d.safety_score === 'number' ? d.safety_score : null;
  if (score !== null) {
    const ringCls = score >= 90 ? 'excellent' : score >= 70 ? 'good' : score >= 50 ? 'moderate' : 'poor';
    const ringLabel = score >= 90 ? 'Excellent' : score >= 70 ? 'Good' : score >= 50 ? 'Moderate' : 'Poor';
    const scoreDesc = ringLabel + ' — your home electrical system looks ' + (score >= 70 ? 'healthy' : 'concerning');
    const scoreCard = document.createElement('div');
    scoreCard.className = 'ting-score-card';
    scoreCard.innerHTML = `
      <div class="ting-score-ring ${ringCls}">${score}</div>
      <div>
        <div class="ting-score-label">Safety Score</div>
        <div class="ting-score-desc">${escHtml(scoreDesc)}</div>
      </div>`;
    dash.appendChild(scoreCard);
  }

  // ── Alerts ───────────────────────────────────────────────────────────────
  const alerts = Array.isArray(d.alerts) ? d.alerts : [];
  const heading = document.createElement('div');
  heading.className = 'ting-section-heading';
  heading.textContent = `Alerts (${alerts.length})`;
  dash.appendChild(heading);

  if (alerts.length === 0) {
    const noAlerts = document.createElement('div');
    noAlerts.className = 'ting-card';
    noAlerts.innerHTML = '✅ No active alerts — all clear!';
    dash.appendChild(noAlerts);
  } else {
    alerts.forEach(a => {
      const icon = a.type === 'arc_fault' ? '⚡' : a.severity === 'critical' ? '🚨' : '⚠️';
      const resolvedLabel = a.resolved ? ' · Resolved' : ' · Active';
      const alertEl = document.createElement('div');
      alertEl.className = `ting-alert severity-${a.severity || 'info'}${a.resolved ? ' resolved' : ''}`;
      alertEl.innerHTML = `
        <span class="ting-alert-icon">${icon}</span>
        <div class="ting-alert-body">
          <div class="ting-alert-msg">${escHtml(a.message)}</div>
          <div class="ting-alert-meta">${capitalize(a.type.replace(/_/g, ' '))} · ${formatDateTime(a.timestamp)}${resolvedLabel}</div>
        </div>`;
      dash.appendChild(alertEl);
    });
  }

  // ── Electrical stats ─────────────────────────────────────────────────────
  const stats = d.electrical_stats || {};
  const statsHeading = document.createElement('div');
  statsHeading.className = 'ting-section-heading';
  statsHeading.textContent = 'Electrical Stats';
  dash.appendChild(statsHeading);

  const grid = document.createElement('div');
  grid.className = 'ting-stats-grid';

  if (stats.voltage != null) {
    grid.appendChild(makeStatCard(stats.voltage.toFixed(1), 'V', 'Voltage'));
  }
  if (stats.frequency != null) {
    grid.appendChild(makeStatCard(stats.frequency.toFixed(2), 'Hz', 'Frequency'));
  }
  if (stats.noise_level != null) {
    const noiseCard = document.createElement('div');
    noiseCard.className = 'ting-stat-card';
    noiseCard.innerHTML = `
      <div class="ting-stat-value">
        <span class="ting-noise ${stats.noise_level}">${capitalize(stats.noise_level)}</span>
      </div>
      <div class="ting-stat-label">Electrical Noise</div>`;
    grid.appendChild(noiseCard);
  }
  if (stats.noise_db != null) {
    grid.appendChild(makeStatCard(stats.noise_db.toFixed(1), 'dB', 'Noise Level'));
  }
  if (grid.children.length) dash.appendChild(grid);

  // ── Device info ──────────────────────────────────────────────────────────
  const infoHeading = document.createElement('div');
  infoHeading.className = 'ting-section-heading';
  infoHeading.textContent = 'Device Info';
  dash.appendChild(infoHeading);

  const infoCard = document.createElement('div');
  infoCard.className = 'ting-card';
  const infoRows = [
    ['Location', d.location],
    ['Model', d.model],
    ['Firmware', d.firmware],
  ].filter(([, v]) => v);
  infoCard.innerHTML = `<ul class="ting-info-list">${
    infoRows.map(([k, v]) => `<li><span class="info-key">${escHtml(k)}</span><span class="info-value">${escHtml(v)}</span></li>`).join('')
  }</ul>`;
  dash.appendChild(infoCard);

  // ── Recent events ────────────────────────────────────────────────────────
  const events = Array.isArray(d.recent_events) ? d.recent_events : [];
  if (events.length) {
    const eventsHeading = document.createElement('div');
    eventsHeading.className = 'ting-section-heading';
    eventsHeading.textContent = 'Recent Events';
    dash.appendChild(eventsHeading);

    const eventsCard = document.createElement('div');
    eventsCard.className = 'ting-card';
    eventsCard.innerHTML = events.map(ev => {
      const icon = ev.type === 'check_in' ? '✅' : ev.type === 'arc_fault' ? '⚡' : '📋';
      return `<div class="ting-event">
        <span class="ting-event-icon">${icon}</span>
        <div class="ting-event-body">
          <div class="ting-event-note">${escHtml(ev.note)}</div>
          <div class="ting-event-time">${formatDateTime(ev.timestamp)}</div>
        </div>
      </div>`;
    }).join('');
    dash.appendChild(eventsCard);
  }
}

function makeStatCard(value, unit, label) {
  const card = document.createElement('div');
  card.className = 'ting-stat-card';
  card.innerHTML = `
    <div class="ting-stat-value">${escHtml(String(value))} <span class="ting-stat-unit">${escHtml(unit)}</span></div>
    <div class="ting-stat-label">${escHtml(label)}</div>`;
  return card;
}

function capitalize(str) {
  return str ? str.charAt(0).toUpperCase() + str.slice(1) : '';
}

el('btn-ting-refresh').addEventListener('click', () => loadTing(true));

// ── Helpers ───────────────────────────────────────────────────────────────────
function escHtml(str) {
  return String(str)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;')
    .replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}
