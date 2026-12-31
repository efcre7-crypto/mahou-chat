// 画面の動き
(() => {
  const SETTINGS_KEY = 'mahou-chat-settings';
  const PAGE = 100; // 一度に表示する件数

  const $ = (id) => document.getElementById(id);
  const list = $('list');
  const input = $('input');
  const narration = $('narration');
  const toggle = $('toggleNarration');
  const sendBtn = $('send');
  const dialog = $('settings');
  const form = $('settingsForm');

  let settings = loadSettings();
  let messages = [];
  let shown = PAGE;
  let busy = false;
  let error = '';

  function loadSettings() {
    try {
      return { ...Logic.DEFAULTS, ...JSON.parse(localStorage.getItem(SETTINGS_KEY) || '{}') };
    } catch {
      return { ...Logic.DEFAULTS };
    }
  }

  // 要素を作る（文字はtextContentで入れるので安全）
  function el(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined) node.textContent = text;
    return node;
  }

  const timeText = (at) => new Date(at).toLocaleTimeString('ja-JP', { hour: '2-digit', minute: '2-digit' });
  const dateText = (at) => new Date(at).toLocaleDateString('ja-JP', { month: 'long', day: 'numeric', weekday: 'short' });

  function row(role, content, time) {
    const r = el('div', 'row row--' + role);
    if (role === 'model') r.append(el('div', 'avatar', settings.charName.slice(-2)));
    r.append(content);
    if (time) r.append(el('time', 'time', time));
    return r;
  }

  function render(scrollToEnd = true) {
    $('title').textContent = settings.charName;
    document.title = settings.charName;
    list.replaceChildren();

    if (messages.length > shown) {
      const more = el('button', 'pill', '前の会話を表示');
      more.onclick = () => {
        const before = list.scrollHeight;
        shown += PAGE;
        render(false);
        list.scrollTop = list.scrollHeight - before;
      };
      list.append(more);
    }

    if (!settings.apiKey) {
      list.append(el('div', 'notice', 'はじめに、右上の「設定」からGemini APIキーを入力してください。'));
    }

    let day = '';
    for (const m of messages.slice(-shown)) {
      const d = dateText(m.at);
      if (d !== day) list.append(el('div', 'date', (day = d)));
      const parts = Logic.splitNarration(m.text);
      const lastSpeech = parts.map((p) => p.type).lastIndexOf('speech');
      parts.forEach((p, i) => {
        if (p.type === 'narration') list.append(el('div', 'narration', p.text));
        else list.append(row(m.role, el('div', 'bubble', p.text), i === lastSpeech ? timeText(m.at) : ''));
      });
    }

    if (busy) list.append(row('model', el('div', 'bubble bubble--typing', '入力中…')));

    if (error) {
      const box = el('div', 'notice notice--error', error);
      const retry = el('button', 'pill', 'もう一度送る');
      retry.onclick = reply;
      box.append(retry);
      list.append(box);
    }

    sendBtn.disabled = busy;
    if (scrollToEnd) list.scrollTop = list.scrollHeight;
  }

  async function save(role, text) {
    const message = { role, text, at: Date.now() };
    message.id = await DB.add(message);
    messages.push(message);
  }

  // AIに返事をもらう
  async function reply() {
    if (busy) return;
    busy = true;
    error = '';
    render();
    const abort = new AbortController();
    const timer = setTimeout(() => abort.abort(), 60000);
    try {
      const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(settings.model)}:generateContent`;
      const res = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-goog-api-key': settings.apiKey },
        body: JSON.stringify(Logic.buildRequest(settings, messages)),
        signal: abort.signal,
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        error = Logic.errorMessage(res.status, json);
      } else {
        const result = Logic.extractReply(json);
        if (result.ok) await save('model', result.text);
        else error = result.text;
      }
    } catch (e) {
      error = e.name === 'AbortError'
        ? '返事に時間がかかりすぎました。もう一度送ってください。'
        : '通信できませんでした。インターネットの接続を確認してください。';
    } finally {
      clearTimeout(timer);
      busy = false;
      render();
    }
  }

  function resizeInput() {
    for (const box of [input, narration]) {
      if (box.hidden) continue;
      box.style.height = 'auto';
      box.style.height = Math.min(box.scrollHeight + 2, 120) + 'px';
    }
  }

  // ナレーション欄の開閉（閉じているときは送らない）
  toggle.addEventListener('click', () => {
    narration.hidden = !narration.hidden;
    toggle.setAttribute('aria-pressed', String(!narration.hidden));
    resizeInput();
    (narration.hidden ? input : narration).focus();
  });
  narration.addEventListener('input', resizeInput);

  $('composer').addEventListener('submit', async (e) => {
    e.preventDefault();
    const text = Logic.composeText(narration.hidden ? '' : narration.value, input.value);
    if (!text || busy) return;
    if (!settings.apiKey) return openSettings();
    try {
      await save('user', text);
    } catch {
      error = '会話を保存できませんでした。端末の空き容量を確認してください。';
      return render();
    }
    input.value = '';
    if (!narration.hidden) narration.value = '';
    resizeInput();
    await reply();
  });

  input.addEventListener('input', resizeInput);
  // ボタンを押してもキーボードが閉じないようにする
  sendBtn.addEventListener('pointerdown', (e) => e.preventDefault());

  // ===== 設定画面 =====
  function fillForm(values) {
    for (const key of Object.keys(Logic.DEFAULTS)) form.elements[key].value = values[key];
  }

  function openSettings() {
    fillForm(settings);
    dialog.showModal();
  }

  $('openSettings').addEventListener('click', openSettings);
  $('cancel').addEventListener('click', () => dialog.close());
  $('resetPersona').addEventListener('click', () => (form.elements.persona.value = Logic.DEFAULTS.persona));

  form.addEventListener('submit', (e) => {
    e.preventDefault();
    const next = {};
    for (const key of Object.keys(Logic.DEFAULTS)) {
      next[key] = form.elements[key].value.trim() || Logic.DEFAULTS[key];
    }
    try {
      localStorage.setItem(SETTINGS_KEY, JSON.stringify(next));
    } catch {
      return alert('設定を保存できませんでした。');
    }
    settings = next;
    error = '';
    dialog.close();
    render();
  });

  // ===== 起動 =====
  async function start() {
    try {
      messages = await DB.all();
    } catch {
      error = '保存した会話を読み込めませんでした。ブラウザのシークレットモードでは使えないことがあります。';
    }
    // 端末の容量が減っても、会話が勝手に消されないようにお願いする
    if (navigator.storage && navigator.storage.persist) navigator.storage.persist();
    render();
    if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js');
  }

  start();
})();
