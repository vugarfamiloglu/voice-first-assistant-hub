/* eslint-disable */
'use strict';

// ─────────────────────────── Element refs ───────────────────────────

const $conversation = document.getElementById('conversation');
const $empty = document.getElementById('empty-state');
const $status = document.getElementById('status');
const $dot = document.querySelector('.brand-dot');
const $mic = document.getElementById('mic-btn');
const $clear = document.getElementById('clear-btn');
const $waveform = document.getElementById('waveform');

// ─────────────────────────── State ───────────────────────────

const USER_ID = (() => {
  let id = localStorage.getItem('vfa_user_id');
  if (!id) {
    id = 'u-' + Math.random().toString(36).slice(2, 10);
    localStorage.setItem('vfa_user_id', id);
  }
  return id;
})();

let ws = null;
let mediaRecorder = null;
let audioStream = null;
let isRecording = false;
let audioContext = null;
let analyser = null;
let waveBars = [];

let currentInterimEl = null;
let currentAssistantEl = null;

// MP3 playback queue (Web Audio API)
let playbackContext = null;
let playbackQueue = Promise.resolve();
let playbackTime = 0;

// ─────────────────────────── UI helpers ───────────────────────────

function setStatus(text, dotClass) {
  $status.textContent = text;
  $dot.className = 'brand-dot' + (dotClass ? ' ' + dotClass : '');
}

function clearEmpty() {
  if ($empty && $empty.parentNode) $empty.remove();
}

function addMessage(text, kind /* 'user' | 'assistant' | 'tool' | 'error' */, opts = {}) {
  clearEmpty();
  const div = document.createElement('div');
  div.className = 'message ' + kind + (opts.interim ? ' interim' : '');
  div.textContent = text;
  $conversation.appendChild(div);
  $conversation.scrollTop = $conversation.scrollHeight;
  return div;
}

function appendToMessage(el, text) {
  el.textContent += text;
  $conversation.scrollTop = $conversation.scrollHeight;
}

// ─────────────────────────── Waveform ───────────────────────────

function setupWaveform() {
  const BAR_COUNT = 48;
  $waveform.innerHTML = '';
  waveBars = [];
  for (let i = 0; i < BAR_COUNT; i++) {
    const b = document.createElement('div');
    b.className = 'bar';
    $waveform.appendChild(b);
    waveBars.push(b);
  }
}

function tickWaveform() {
  if (!analyser || !isRecording) return;
  const data = new Uint8Array(analyser.frequencyBinCount);
  analyser.getByteFrequencyData(data);
  const step = Math.floor(data.length / waveBars.length);
  for (let i = 0; i < waveBars.length; i++) {
    const v = data[i * step] || 0;
    const h = Math.max(4, Math.min(48, (v / 255) * 48));
    waveBars[i].style.height = h + 'px';
  }
  requestAnimationFrame(tickWaveform);
}

function resetWaveform() {
  waveBars.forEach((b) => (b.style.height = '4px'));
}

// ─────────────────────────── WebSocket ───────────────────────────

function connect() {
  const proto = location.protocol === 'https:' ? 'wss:' : 'ws:';
  ws = new WebSocket(`${proto}//${location.host}/ws`);
  ws.binaryType = 'arraybuffer';

  ws.addEventListener('open', () => {
    setStatus('connected', 'connected');
    ws.send(JSON.stringify({ type: 'start', userId: USER_ID }));
  });

  ws.addEventListener('close', () => {
    setStatus('disconnected');
    setTimeout(connect, 1500);
  });

  ws.addEventListener('error', () => {
    addMessage('Connection error. Reconnecting…', 'error');
  });

  ws.addEventListener('message', (ev) => {
    if (ev.data instanceof ArrayBuffer) {
      // TTS audio (MP3 bytes)
      enqueuePlayback(ev.data);
      return;
    }
    try {
      const event = JSON.parse(ev.data);
      handleEvent(event);
    } catch (err) {
      console.error('Bad event from server', err);
    }
  });
}

function handleEvent(event) {
  switch (event.type) {
    case 'transcript_interim':
      if (!currentInterimEl) currentInterimEl = addMessage('', 'user', { interim: true });
      currentInterimEl.textContent = event.text;
      break;

    case 'transcript_final':
      if (currentInterimEl) {
        currentInterimEl.classList.remove('interim');
        currentInterimEl.textContent = event.text;
        currentInterimEl = null;
      } else {
        addMessage(event.text, 'user');
      }
      setStatus('thinking', 'thinking');
      break;

    case 'llm_start':
      currentAssistantEl = addMessage('', 'assistant');
      setStatus('thinking', 'thinking');
      break;

    case 'llm_token':
      if (!currentAssistantEl) currentAssistantEl = addMessage('', 'assistant');
      appendToMessage(currentAssistantEl, event.token);
      setStatus('speaking', 'speaking');
      break;

    case 'tool_call':
      addMessage(`→ ${event.name}(${JSON.stringify(event.input)})`, 'tool');
      break;

    case 'tool_result':
      addMessage(`← ${event.name}: ${shortPreview(event.output)}`, 'tool');
      break;

    case 'turn_end':
      currentAssistantEl = null;
      setStatus('connected', 'connected');
      break;

    case 'error':
      addMessage(event.message, 'error');
      setStatus('connected', 'connected');
      break;
  }
}

function shortPreview(value) {
  const s = typeof value === 'string' ? value : JSON.stringify(value);
  return s.length > 140 ? s.slice(0, 140) + '…' : s;
}

// ─────────────────────────── Microphone ───────────────────────────

async function startRecording() {
  if (isRecording) return;
  if (!ws || ws.readyState !== WebSocket.OPEN) {
    addMessage('Not connected. Wait a moment…', 'error');
    return;
  }

  try {
    audioStream = await navigator.mediaDevices.getUserMedia({
      audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
    });
  } catch (err) {
    addMessage('Microphone access denied. Allow it in your browser settings.', 'error');
    return;
  }

  // Waveform setup
  audioContext = new (window.AudioContext || window.webkitAudioContext)();
  const source = audioContext.createMediaStreamSource(audioStream);
  analyser = audioContext.createAnalyser();
  analyser.fftSize = 256;
  source.connect(analyser);

  // Pick a supported mime
  let mime = 'audio/webm;codecs=opus';
  if (!MediaRecorder.isTypeSupported(mime)) {
    mime = MediaRecorder.isTypeSupported('audio/webm') ? 'audio/webm' : '';
  }
  mediaRecorder = new MediaRecorder(audioStream, mime ? { mimeType: mime } : undefined);

  mediaRecorder.addEventListener('dataavailable', (ev) => {
    if (ev.data && ev.data.size > 0 && ws && ws.readyState === WebSocket.OPEN) {
      ev.data.arrayBuffer().then((buf) => ws.send(buf));
    }
  });

  mediaRecorder.start(250); // 250ms chunks
  isRecording = true;
  setStatus('listening', 'listening');
  tickWaveform();
}

function stopRecording() {
  if (!isRecording) return;
  isRecording = false;
  resetWaveform();

  try { mediaRecorder?.stop(); } catch {}
  try { audioStream?.getTracks().forEach((t) => t.stop()); } catch {}
  try { audioContext?.close(); } catch {}
  mediaRecorder = null;
  audioStream = null;
  audioContext = null;
  analyser = null;

  if (ws && ws.readyState === WebSocket.OPEN) {
    ws.send(JSON.stringify({ type: 'stop' }));
  }
}

// ─────────────────────────── Playback ───────────────────────────

function enqueuePlayback(arrayBuffer) {
  if (!playbackContext) {
    playbackContext = new (window.AudioContext || window.webkitAudioContext)();
    playbackTime = playbackContext.currentTime;
  }
  playbackQueue = playbackQueue.then(async () => {
    try {
      const decoded = await playbackContext.decodeAudioData(arrayBuffer.slice(0));
      const src = playbackContext.createBufferSource();
      src.buffer = decoded;
      src.connect(playbackContext.destination);
      const startAt = Math.max(playbackContext.currentTime, playbackTime);
      src.start(startAt);
      playbackTime = startAt + decoded.duration;
    } catch (err) {
      console.warn('Audio decode failed', err);
    }
  });
}

// ─────────────────────────── Wire up ───────────────────────────

function bindHoldToTalk() {
  const onDown = (ev) => {
    ev.preventDefault();
    $mic.classList.add('holding');
    startRecording();
  };
  const onUp = (ev) => {
    ev.preventDefault();
    $mic.classList.remove('holding');
    stopRecording();
  };
  $mic.addEventListener('mousedown', onDown);
  $mic.addEventListener('mouseup', onUp);
  $mic.addEventListener('mouseleave', onUp);
  $mic.addEventListener('touchstart', onDown, { passive: false });
  $mic.addEventListener('touchend', onUp);
  $mic.addEventListener('touchcancel', onUp);

  // Spacebar shortcut
  document.addEventListener('keydown', (ev) => {
    if (ev.code === 'Space' && !ev.repeat && document.activeElement?.tagName !== 'INPUT') {
      ev.preventDefault();
      $mic.classList.add('holding');
      startRecording();
    }
  });
  document.addEventListener('keyup', (ev) => {
    if (ev.code === 'Space') {
      ev.preventDefault();
      $mic.classList.remove('holding');
      stopRecording();
    }
  });
}

$clear.addEventListener('click', () => {
  $conversation.innerHTML = '';
  $conversation.appendChild($empty);
});

setupWaveform();
bindHoldToTalk();
connect();
