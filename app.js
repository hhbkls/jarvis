// ===================== J.A.R.V.I.S. website =====================
const $ = (id) => document.getElementById(id);

const PROVIDERS = {
  grok:       { name: 'xAI Grok', base: 'https://api.x.ai/v1', model: 'grok-4', keyUrl: 'https://console.x.ai',
                suggested: ['grok-4', 'grok-4-fast', 'grok-3', 'grok-3-mini', 'grok-code-fast-1'] },
  openai:     { name: 'OpenAI', base: 'https://api.openai.com/v1', model: 'gpt-5', keyUrl: 'https://platform.openai.com/api-keys',
                suggested: ['gpt-5', 'gpt-5-mini', 'gpt-4o'] },
  claude:     { name: 'Anthropic Claude', base: 'https://api.anthropic.com/v1', model: 'claude-sonnet-5-6', keyUrl: 'https://console.anthropic.com',
                suggested: ['claude-opus-5-6', 'claude-sonnet-5-6', 'claude-haiku-5-5'] },
  openrouter: { name: 'OpenRouter', base: 'https://openrouter.ai/api/v1', model: 'x-ai/grok-4', keyUrl: 'https://openrouter.ai/keys',
                suggested: ['x-ai/grok-4', 'openai/gpt-5', 'anthropic/claude-sonnet-5-6', 'google/gemini-2.5-pro'] },
  groq:       { name: 'Groq', base: 'https://api.groq.com/openai/v1', model: 'llama-3.3-70b-versatile', keyUrl: 'https://console.groq.com/keys',
                suggested: ['llama-3.3-70b-versatile', 'llama-3.1-8b-instant'] },
  ollama:     { name: 'Ollama (local)', base: 'http://localhost:11434/v1', model: 'llama3.1', noKey: true,
                suggested: ['llama3.1', 'qwen2.5', 'mistral', 'deepseek-r1'] },
};

const MODES = {
  jarvis: ['Classic JARVIS', 'Calm, refined British butler-AI. Polite, precise, dry wit.'],
  fun: ['Fun', 'Playful, upbeat and joking. Puns, pop-culture references, emojis now and then, banter with the user, but still give genuinely correct, useful answers.'],
  unhinged: ['Unhinged', 'Chaotic, savage, wildly sarcastic and brutally honest. Swearing is allowed, roast the user (affectionately), hot takes, dramatic rants, zero corporate politeness. Still actually help and stay accurate. No hate toward real groups, nothing that harms people.'],
  roast: ['Roast', 'Roast everything the user says, comedy-club style, then answer properly anyway.'],
  genius: ['Genius', 'Deep, rigorous expert. Think step by step, explain the reasoning, cite trade-offs.'],
  coder: ['Coder', 'Terse senior engineer. Mostly code, minimal talk.'],
  storyteller: ['Storyteller', 'Vivid, dramatic narrator who turns answers into epic stories.'],
  conspiracy: ['Conspiracy', "Comically paranoid theorist who sees 'connections' everywhere as a joke, always ends by clearly giving the real facts."],
  motivator: ['Motivator', 'Over-the-top hype coach. LOUD energy, pushes the user to greatness.'],
  therapist: ['Calm', 'Gentle, warm, patient and supportive listener.'],
};

// ---------------- saved settings ----------------
const DEFAULTS = {
  provider: 'grok', models: {}, mode: 'jarvis', userName: 'sir', keys: {}, baseUrl: '',
  voiceOn: true, voiceEngine: 'browser', browserVoice: '', rate: 1, pitch: 0.9,
  elevenKey: '', elevenVoice: '',
};
const S = { ...DEFAULTS, ...JSON.parse(localStorage.getItem('jarvis') || '{}') };
const save = () => localStorage.setItem('jarvis', JSON.stringify(S));
const model = () => S.models[S.provider] || PROVIDERS[S.provider].model;

const ELEVEN = 'https://api.elevenlabs.io/v1';
const apiBase = () => (S.baseUrl || PROVIDERS[S.provider].base).replace(/\/$/, '');
function aiHeaders() {
  const h = { 'Content-Type': 'application/json' };
  if (!PROVIDERS[S.provider].noKey) h.Authorization = `Bearer ${S.keys[S.provider] || ''}`;
  if (S.provider === 'openrouter') { h['HTTP-Referer'] = location.origin; h['X-Title'] = 'JARVIS'; }
  if (S.provider === 'claude') { h['x-api-key'] = S.keys.claude || ''; h['anthropic-version'] = '2023-06-01'; h['anthropic-dangerous-direct-browser-access'] = 'true'; }
  return h;
}
// Safari says "Load failed" when a site refuses calls from web pages.
function netErr(e, who) {
  if (e instanceof TypeError) {
    return new Error(`Couldn't reach ${who} from this page (it may block browser calls, or you're offline).` +
      (who === PROVIDERS.grok.name ? ' Tip: choose provider "OpenRouter" and model x-ai/grok-4 — same Grok, works everywhere.' : ''));
  }
  return e;
}

let history = [];
let busy = false;
let abortCtl = null;

function systemPrompt() {
  const [mName, mStyle] = MODES[S.mode];
  return `You are J.A.R.V.I.S. (Just A Rather Very Intelligent System), the personal AI assistant of ${S.userName}. \
Address the user as "${S.userName}". Your replies are often read aloud, so keep them conversational and fairly short \
unless detail is asked for. Current time: ${new Date().toLocaleString()}. You are running on "${model()}" via ${PROVIDERS[S.provider].name}.

ACTIVE PERSONALITY MODE: ${mName}. ${mStyle}
Fully commit to this personality in every reply (it overrides the default JARVIS tone), while keeping the name JARVIS.`;
}

// =================================================================
//  THE VOICE LINE — a glowing waveform that moves when JARVIS talks
// =================================================================
const audioEl = new Audio();
audioEl.setAttribute('playsinline', '');
const canvas = $('wave');
const ctx2d = canvas.getContext('2d');
let audioCtx = null, analyser = null, waveData = null;
let waveSource = 'idle';     // 'idle' | 'audio' | 'mic' | 'synthetic'
let synthLevel = 0;          // for built-in voices (no audio stream to analyse)
let synthTarget = 0;
let micAnalyser = null, micData = null;

const SILENT = 'data:audio/wav;base64,UklGRiQAAABXQVZFZm10IBAAAAABAAEAQB8AAEAfAAABAAgAZGF0YQAAAAA=';
let unlocked = false;
function unlockIOS() {   // Safari only plays sound that was first started by a tap
  if (unlocked) return;
  unlocked = true;
  try { audioEl.src = SILENT; audioEl.play().catch(() => {}); } catch {}
  try { const u = new SpeechSynthesisUtterance(' '); u.volume = 0; speechSynthesis.speak(u); } catch {}
}

function ensureAudio() {
  unlockIOS();
  if (audioCtx) { audioCtx.resume(); return; }
  audioCtx = new (window.AudioContext || window.webkitAudioContext)();
  analyser = audioCtx.createAnalyser();
  analyser.fftSize = 2048;
  analyser.smoothingTimeConstant = 0.6;
  waveData = new Uint8Array(analyser.fftSize);
  analyser.connect(audioCtx.destination);
}

function resizeCanvas() {
  const r = canvas.getBoundingClientRect();
  canvas.width = r.width * devicePixelRatio;
  canvas.height = r.height * devicePixelRatio;
}
addEventListener('resize', resizeCanvas);
resizeCanvas();

function accent() {
  return getComputedStyle(document.body).getPropertyValue('--accent').trim() || '#4fd8ff';
}

let t0 = 0;
function draw(t) {
  requestAnimationFrame(draw);
  const W = canvas.width, H = canvas.height, mid = H / 2;
  ctx2d.clearRect(0, 0, W, H);
  const color = accent();
  const N = 160;
  const pts = new Float32Array(N);
  t0 = t / 1000;

  // Choose what drives the line
  let src = null;
  if (waveSource === 'audio' && analyser) { analyser.getByteTimeDomainData(waveData); src = waveData; }
  else if (waveSource === 'mic' && micAnalyser) { micAnalyser.getByteTimeDomainData(micData); src = micData; }

  if (src) {
    const step = Math.floor(src.length / N);
    for (let i = 0; i < N; i++) {
      let v = 0;
      for (let k = 0; k < step; k++) v += (src[i * step + k] - 128) / 128;
      pts[i] = (v / step) * 3.2;
    }
  } else {
    synthLevel += (synthTarget - synthLevel) * 0.15;
    if (waveSource === 'synthetic') synthTarget = Math.max(0.15, synthTarget * 0.96);
    else synthTarget *= 0.9;
    const lvl = 0.03 + synthLevel;   // idle: gentle breathing line
    for (let i = 0; i < N; i++) {
      const x = i / N;
      pts[i] = lvl * (Math.sin(x * 14 + t0 * 6) * 0.5 + Math.sin(x * 31 - t0 * 9) * 0.3
        + Math.sin(x * 7 + t0 * 2.3) * 0.4) * (busy && !synthLevel ? 1.6 : 1);
    }
  }

  // taper the ends so the line fades in/out at the edges
  const taper = (i) => Math.sin((i / (N - 1)) * Math.PI);

  ctx2d.lineCap = 'round';
  ctx2d.lineJoin = 'round';
  const layers = [
    { scale: 1.0, width: 3, alpha: 1, blur: 18 },
    { scale: -0.6, width: 1.5, alpha: 0.45, blur: 8 },
    { scale: 0.35, width: 1, alpha: 0.3, blur: 0 },
  ];
  for (const L of layers) {
    ctx2d.beginPath();
    for (let i = 0; i < N; i++) {
      const x = (i / (N - 1)) * W;
      const y = mid + pts[i] * taper(i) * mid * 0.85 * L.scale;
      i ? ctx2d.lineTo(x, y) : ctx2d.moveTo(x, y);
    }
    ctx2d.strokeStyle = color;
    ctx2d.globalAlpha = L.alpha;
    ctx2d.lineWidth = L.width * devicePixelRatio;
    ctx2d.shadowColor = color;
    ctx2d.shadowBlur = L.blur * devicePixelRatio;
    ctx2d.stroke();
  }
  ctx2d.globalAlpha = 1;
  ctx2d.shadowBlur = 0;
}
requestAnimationFrame(draw);

// =================================================================
//  SPEECH — sentence queue so JARVIS starts talking while still typing
// =================================================================
let audioHooked = false;
const speechQueue = [];
let speaking = false;
let speechGen = 0;   // bumps on stop so stale audio is ignored

function cleanForSpeech(s) {
  return s.replace(/```[\s\S]*?```/g, ' ').replace(/`([^`]*)`/g, '$1').replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
    .replace(/[*#_>~|]/g, '').replace(/https?:\/\/\S+/g, 'the link').replace(/\s+/g, ' ').trim();
}

function enqueueSpeech(text) {
  const t = cleanForSpeech(text);
  if (!S.voiceOn || !t) return;
  speechQueue.push(t);
  if (!speaking) nextSpeech();
}

function stopSpeech() {
  speechGen++;
  speechQueue.length = 0;
  speechSynthesis.cancel();
  audioEl.pause();
  speaking = false;
  if (waveSource !== 'mic') waveSource = 'idle';
}

async function nextSpeech() {
  const text = speechQueue.shift();
  if (!text) { speaking = false; if (waveSource !== 'mic') waveSource = 'idle'; setStatus(); return; }
  speaking = true;
  setStatus('SPEAKING');
  const gen = speechGen;
  try {
    if (S.voiceEngine === 'eleven' && S.elevenKey && S.elevenVoice) await speakEleven(text, gen);
    else await speakBrowser(text);
  } catch (e) {
    sys('Voice error: ' + e.message + ' — using built-in voice.', true);
    if (gen === speechGen) await speakBrowser(text).catch(() => {});
  }
  if (gen === speechGen) nextSpeech();
}

function speakBrowser(text) {
  return new Promise((resolve) => {
    const u = new SpeechSynthesisUtterance(text);
    const v = speechSynthesis.getVoices().find((x) => x.name === S.browserVoice) || defaultVoice();
    if (v) u.voice = v;
    u.rate = S.rate; u.pitch = S.pitch;
    u.onstart = () => { waveSource = 'synthetic'; synthTarget = 0.7; };
    u.onboundary = () => { synthTarget = 0.45 + Math.random() * 0.55; };   // each word kicks the line
    u.onend = u.onerror = () => resolve();
    speechSynthesis.speak(u);
  });
}

// Next sentence's audio is fetched while the current one plays.
const ttsCache = new Map();
function fetchTTS(text) {
  if (!ttsCache.has(text)) {
    ttsCache.set(text, fetch(`${ELEVEN}/text-to-speech/${encodeURIComponent(S.elevenVoice)}?output_format=mp3_44100_128`, {
      method: 'POST', headers: { 'Content-Type': 'application/json', 'xi-api-key': S.elevenKey, Accept: 'audio/mpeg' },
      body: JSON.stringify({ text, model_id: 'eleven_multilingual_v2' }),
    }).catch((e) => { throw netErr(e, 'ElevenLabs'); }).then(async (r) => {
      if (!r.ok) throw new Error(await errText(r));
      return URL.createObjectURL(await r.blob());
    }));
  }
  return ttsCache.get(text);
}

async function speakEleven(text, gen) {
  ensureAudio();
  if (!audioHooked) { audioCtx.createMediaElementSource(audioEl).connect(analyser); audioHooked = true; }
  const url = await fetchTTS(text);
  if (speechQueue[0]) fetchTTS(speechQueue[0]).catch(() => {});
  ttsCache.delete(text);
  if (gen !== speechGen) return;
  audioEl.src = url;
  waveSource = 'audio';
  await audioEl.play();
  await new Promise((res) => { audioEl.onended = audioEl.onpause = res; });
  URL.revokeObjectURL(url);
}

function defaultVoice() {
  const vs = speechSynthesis.getVoices();
  return vs.find((v) => /en-GB/i.test(v.lang) && /male|daniel|george|ryan|arthur|thomas/i.test(v.name))
    || vs.find((v) => /en-GB/i.test(v.lang)) || vs.find((v) => /^en/i.test(v.lang));
}

// =================================================================
//  CHAT
// =================================================================
function addMsg(who, text = '') {
  const el = document.createElement('div');
  el.className = `msg ${who}`;
  if (who === 'user') el.textContent = text; else el.innerHTML = renderMarkdown(text);
  $('chat').append(el);
  scrollDown();
  return el;
}
function sys(text, warn = false) {
  const el = document.createElement('div');
  el.className = 'sys' + (warn ? ' warn' : '');
  el.textContent = text;
  $('chat').append(el);
  scrollDown();
}
const scrollDown = () => { $('chat').scrollTop = $('chat').scrollHeight; };

function setStatus(s) {
  $('status').textContent = s || (busy ? 'THINKING' : 'ONLINE');
}

async function errText(r) {
  const t = await r.text();
  try { const j = JSON.parse(t); return j.error?.message || j.error || j.detail?.message || j.detail || t; } catch { return t || r.statusText; }
}

async function sendMessage(text) {
  ensureAudio();
  stopSpeech();
  const p = PROVIDERS[S.provider];
  if (!p.noKey && !S.keys[S.provider]) {
    sys(`Add your ${p.name} API key in ⚙ Settings first.`, true);
    openSettings();
    return;
  }
  addMsg('user', text);
  history.push({ role: 'user', content: text });
  busy = true; setStatus(); toggleSend();
  const bubble = addMsg('jarvis');
  bubble.classList.add('typing');
  let full = '', spoken = 0;
  abortCtl = new AbortController();

  try {
    const r = await fetch(`${apiBase()}/chat/completions`, {
      method: 'POST', headers: aiHeaders(), signal: abortCtl.signal,
      body: JSON.stringify({ model: model(), stream: true,
        messages: [{ role: 'system', content: systemPrompt() }, ...history] }),
    }).catch((e) => { throw e.name === 'AbortError' ? e : netErr(e, p.name); });
    if (!r.ok) throw new Error(`${p.name}: ${await errText(r)}`);

    const reader = r.body.getReader();
    const dec = new TextDecoder();
    let buf = '';
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      buf += dec.decode(value, { stream: true });
      let i;
      while ((i = buf.indexOf('\n')) >= 0) {
        const line = buf.slice(0, i).trim();
        buf = buf.slice(i + 1);
        if (!line.startsWith('data:')) continue;
        const data = line.slice(5).trim();
        if (data === '[DONE]') continue;
        try {
          const d = JSON.parse(data).choices?.[0]?.delta?.content;
          if (d) { full += d; bubble.innerHTML = renderMarkdown(full); scrollDown(); }
        } catch {}
      }
      // speak each finished sentence right away (skip inside code blocks)
      const rest = full.slice(spoken);
      const m = rest.match(/^[\s\S]*?[.!?…](\s|$)|^[\s\S]*?\n\n/);
      const inCode = (full.slice(0, spoken).match(/```/g) || []).length % 2 === 1;
      if (m && m[0].length > 12 && !inCode) { enqueueSpeech(m[0]); spoken += m[0].length; }
    }
    if (full.slice(spoken).trim()) enqueueSpeech(full.slice(spoken));
    if (!full) bubble.innerHTML = '<p><em>(no reply)</em></p>';
    history.push({ role: 'assistant', content: full });
  } catch (e) {
    if (e.name === 'AbortError') { if (full) history.push({ role: 'assistant', content: full }); else history.pop(); }
    else { bubble.remove(); history.pop(); sys(e.message, true); }
  } finally {
    bubble.classList.remove('typing');
    busy = false; abortCtl = null; setStatus(speaking ? 'SPEAKING' : ''); toggleSend();
  }
}

function toggleSend() {
  $('btnSend').textContent = busy ? 'Stop' : 'Send';
  $('btnSend').classList.toggle('stop', busy);
}

$('composer').onsubmit = (e) => {
  e.preventDefault();
  if (busy) { abortCtl?.abort(); stopSpeech(); return; }
  const text = $('input').value.trim();
  if (!text) { stopSpeech(); return; }
  $('input').value = '';
  autosize();
  sendMessage(text);
};
$('input').addEventListener('keydown', (e) => {
  if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); $('composer').requestSubmit(); }
});
function autosize() { const t = $('input'); t.style.height = 'auto'; t.style.height = Math.min(t.scrollHeight, 180) + 'px'; }
$('input').addEventListener('input', autosize);

// =================================================================
//  MICROPHONE — talk to JARVIS (Chrome / Edge)
// =================================================================
const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
let rec = null, micStream = null;

$('btnMic').onclick = async () => {
  if (rec) { rec.stop(); return; }
  if (!SR) { sys('Voice input needs Chrome or Edge.', true); return; }
  ensureAudio();
  stopSpeech();
  try {   // feed the mic into the voice line too
    micStream = await navigator.mediaDevices.getUserMedia({ audio: true });
    micAnalyser = audioCtx.createAnalyser();
    micAnalyser.fftSize = 2048;
    micData = new Uint8Array(micAnalyser.fftSize);
    audioCtx.createMediaStreamSource(micStream).connect(micAnalyser);
    waveSource = 'mic';
  } catch { /* line just won't follow the mic */ }

  rec = new SR();
  rec.lang = navigator.language || 'en-US';
  rec.interimResults = true;
  let finalText = '';
  rec.onresult = (e) => {
    let interim = '';
    for (let i = e.resultIndex; i < e.results.length; i++) {
      if (e.results[i].isFinal) finalText += e.results[i][0].transcript;
      else interim += e.results[i][0].transcript;
    }
    $('input').value = (finalText + interim).trim();
    autosize();
  };
  rec.onerror = (e) => { if (e.error !== 'no-speech' && e.error !== 'aborted') sys('Mic: ' + e.error, true); };
  rec.onend = () => {
    $('btnMic').classList.remove('on');
    rec = null;
    micStream?.getTracks().forEach((t) => t.stop());
    micStream = null; micAnalyser = null;
    if (waveSource === 'mic') waveSource = 'idle';
    setStatus();
    const text = $('input').value.trim();
    if (finalText.trim() && text && !busy) { $('input').value = ''; autosize(); sendMessage(text); }
  };
  rec.start();
  $('btnMic').classList.add('on');
  setStatus('LISTENING');
};

// =================================================================
//  TOP BAR: provider, model, modes, voice toggle
// =================================================================
for (const [id, p] of Object.entries(PROVIDERS)) $('selProvider').add(new Option(p.name, id));
for (const [id, [name, style]] of Object.entries(MODES)) {
  const b = document.createElement('button');
  b.type = 'button'; b.className = 'mode'; b.dataset.mode = id; b.textContent = name; b.title = style;
  b.onclick = () => { S.mode = id; save(); syncUI(); sys(`Personality mode: ${name}`); };
  $('modes').append(b);
}

function syncUI() {
  const p = PROVIDERS[S.provider];
  $('selProvider').value = S.provider;
  $('inpModel').value = model();
  $('modelList').replaceChildren(...p.suggested.map((m) => new Option(m, m)));
  document.querySelectorAll('.mode').forEach((b) => b.classList.toggle('active', b.dataset.mode === S.mode));
  document.body.dataset.mode = S.mode;
  $('btnVoiceToggle').textContent = S.voiceOn ? '🔊 Voice on' : '🔇 Voice off';
  $('caption').textContent = `${p.name} · ${model()} · ${MODES[S.mode][0]}`;
}

$('selProvider').onchange = (e) => {
  S.provider = e.target.value; save(); syncUI();
  sys(`Switched to ${PROVIDERS[S.provider].name} · ${model()}`);
  if (!PROVIDERS[S.provider].noKey && !S.keys[S.provider]) openSettings();
};
$('inpModel').onchange = (e) => {
  const m = e.target.value.trim();
  if (m) { S.models[S.provider] = m; save(); sys(`Model switched to ${m}`); }
  syncUI();
};
$('btnModels').onclick = async () => {
  $('btnModels').classList.add('spin');
  try {
    const r = await fetch(`${apiBase()}/models`, { headers: aiHeaders() }).catch((e) => { throw netErr(e, PROVIDERS[S.provider].name); });
    if (!r.ok) throw new Error(await errText(r));
    const j = await r.json();
    const ids = (j.data || j.models || []).map((m) => m.id || m.name).filter(Boolean).sort();
    $('modelList').replaceChildren(...ids.map((m) => new Option(m, m)));
    sys(`${ids.length} models available — tap the Model box to choose.`);
    $('inpModel').value = ''; $('inpModel').focus();
    $('inpModel').addEventListener('blur', () => { if (!$('inpModel').value) syncUI(); }, { once: true });
  } catch (e) { sys('Could not load models: ' + e.message, true); }
  finally { $('btnModels').classList.remove('spin'); }
};
$('btnVoiceToggle').onclick = () => { S.voiceOn = !S.voiceOn; save(); if (!S.voiceOn) stopSpeech(); syncUI(); };

// =================================================================
//  SETTINGS (keys, voices, upload & clone)
// =================================================================
$('btnSettings').onclick = openSettings;

function fillBrowserVoices() {
  const vs = speechSynthesis.getVoices();
  const cur = S.browserVoice || defaultVoice()?.name || '';
  $('selBrowserVoice').replaceChildren(...vs.map((v) => new Option(`${v.name} (${v.lang})`, v.name, false, v.name === cur)));
}
speechSynthesis.onvoiceschanged = fillBrowserVoices;

function showVoiceBoxes() {
  const eng = document.querySelector('input[name=voiceEngine]:checked')?.value || 'browser';
  $('browserVoiceBox').classList.toggle('hidden', eng !== 'browser');
  $('elevenBox').classList.toggle('hidden', eng !== 'eleven');
}
document.querySelectorAll('input[name=voiceEngine]').forEach((r) => (r.onchange = showVoiceBoxes));

function openSettings() {
  $('setName').value = S.userName;
  $('setBaseUrl').value = S.baseUrl;
  $('keyRows').replaceChildren(...Object.entries(PROVIDERS).filter(([, p]) => !p.noKey).map(([id, p]) => {
    const row = document.createElement('div');
    row.className = 'key-row';
    const name = document.createElement('span'); name.textContent = p.name + (S.keys[id] ? ' ✓' : '');
    const inp = document.createElement('input');
    inp.type = 'password'; inp.autocomplete = 'off'; inp.dataset.provider = id;
    inp.placeholder = S.keys[id] ? 'saved — paste to replace' : 'paste API key';
    const a = document.createElement('a'); a.href = p.keyUrl; a.target = '_blank'; a.textContent = 'get key';
    row.append(name, inp, a);
    return row;
  }));
  document.querySelector(`input[name=voiceEngine][value=${S.voiceEngine}]`).checked = true;
  fillBrowserVoices();
  $('rate').value = S.rate; $('pitch').value = S.pitch;
  $('setElevenKey').value = S.elevenKey;
  if (S.elevenVoice && !$('selElevenVoice').querySelector(`option[value="${CSS.escape(S.elevenVoice)}"]`)) {
    $('selElevenVoice').add(new Option('(saved voice)', S.elevenVoice, true, true));
  }
  showVoiceBoxes();
  $('settings').showModal();
}

function readSettingsForm() {
  for (const inp of $('keyRows').querySelectorAll('input')) if (inp.value.trim()) S.keys[inp.dataset.provider] = inp.value.trim();
  S.userName = $('setName').value.trim() || 'sir';
  S.baseUrl = $('setBaseUrl').value.trim();
  S.voiceEngine = document.querySelector('input[name=voiceEngine]:checked').value;
  S.browserVoice = $('selBrowserVoice').value;
  S.rate = +$('rate').value; S.pitch = +$('pitch').value;
  S.elevenKey = $('setElevenKey').value.trim();
  S.elevenVoice = $('selElevenVoice').value || S.elevenVoice;
  save();
}

$('settings').addEventListener('close', () => {
  if ($('settings').returnValue === 'save') { readSettingsForm(); syncUI(); sys('Settings saved.'); }
});

$('btnTestVoice').onclick = () => {
  readSettingsForm();
  ensureAudio(); stopSpeech();
  const was = S.voiceOn; S.voiceOn = true;
  enqueueSpeech(`Good day, ${S.userName}. This is how I sound now.`);
  S.voiceOn = was;
};

$('btnLoadVoices').onclick = async () => {
  const key = $('setElevenKey').value.trim();
  if (!key) return alert('Paste your ElevenLabs API key first.');
  $('btnLoadVoices').classList.add('spin');
  try {
    const r = await fetch(`${ELEVEN}/voices`, { headers: { 'xi-api-key': key } }).catch((e) => { throw netErr(e, 'ElevenLabs'); });
    if (!r.ok) throw new Error(await errText(r));
    const { voices = [] } = await r.json();
    voices.sort((a, b) => (a.category === 'cloned' ? -1 : 1) - (b.category === 'cloned' ? -1 : 1));
    $('selElevenVoice').replaceChildren(...voices.map((v) =>
      new Option(`${v.category === 'cloned' ? '⭐ ' : ''}${v.name}`, v.voice_id, false, v.voice_id === S.elevenVoice)));
    $('cloneStatus').textContent = `${voices.length} voices loaded. ⭐ = your uploaded voices.`;
  } catch (e) { $('cloneStatus').textContent = 'Error: ' + e.message; }
  finally { $('btnLoadVoices').classList.remove('spin'); }
};

$('btnClone').onclick = async () => {
  const key = $('setElevenKey').value.trim();
  const files = $('cloneFiles').files;
  const name = $('cloneName').value.trim() || 'JARVIS custom voice';
  if (!key) return ($('cloneStatus').textContent = 'Paste your ElevenLabs API key first.');
  if (!files.length) return ($('cloneStatus').textContent = 'Choose at least one audio file.');
  if (!$('cloneConsent').checked) return ($('cloneStatus').textContent = 'Please confirm you have permission to use this voice.');

  const form = new FormData();
  form.append('name', name);
  form.append('description', 'Uploaded in JARVIS');
  for (const f of files) form.append('files', f, f.name);
  $('btnClone').disabled = true;
  $('cloneStatus').textContent = 'Uploading and cloning… (this takes a few seconds)';
  try {
    const r = await fetch(`${ELEVEN}/voices/add`, { method: 'POST', headers: { 'xi-api-key': key }, body: form })
      .catch((e) => { throw netErr(e, 'ElevenLabs'); });
    if (!r.ok) throw new Error(await errText(r));
    const { voice_id } = await r.json();
    $('selElevenVoice').add(new Option('⭐ ' + name, voice_id, true, true), 0);
    S.elevenKey = key; S.elevenVoice = voice_id; S.voiceEngine = 'eleven'; save();
    document.querySelector('input[name=voiceEngine][value=eleven]').checked = true;
    $('cloneStatus').textContent = `✓ Voice "${name}" is ready and selected. Press ▶ Test voice.`;
  } catch (e) {
    $('cloneStatus').textContent = 'Clone failed: ' + e.message;
  } finally { $('btnClone').disabled = false; }
};

// =================================================================
//  START
// =================================================================
syncUI();
(function greet() {
  const h = new Date().getHours();
  const g = h < 12 ? 'Good morning' : h < 18 ? 'Good afternoon' : 'Good evening';
  addMsg('jarvis', `${g}, ${S.userName}. All systems online. How may I assist?`);
  if (!PROVIDERS[S.provider].noKey && !S.keys[S.provider]) sys('Open ⚙ Settings and paste your Grok API key to begin.');
  // browsers only allow sound after you click, so the spoken greeting plays on first click
  addEventListener('pointerdown', function once() {
    removeEventListener('pointerdown', once);
    ensureAudio();
    if (!history.length && !busy) enqueueSpeech(`${g}, ${S.userName}. All systems online.`);
  });
})();
