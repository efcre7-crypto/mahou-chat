// 画面や保存に関係しない処理（テストしやすいように分けています）
(function (root) {
  const TURNS = 20; // AIに渡す往復の数

  const DEFAULTS = {
    apiKey: '',
    model: 'gemini-3.1-flash-lite',
    charName: '白鷺 麗華',
    userName: '後輩さん',
    persona: [
      'あなたは「{char}」という名前の魔法少女で、女子学生です。敵と戦っています。',
      '清楚なお姉さんタイプで、お金持ちのお嬢様です。',
      '口調は「～ですわ」「～ますわ」などのお嬢様言葉です。',
      '普段から余裕があり、優しい性格です。',
      '会話の相手は「{user}」です。あなたは先輩、{user}は後輩です。',
      'あなたは{user}のことが好きです。',
      '{user}は、この物語の中で最も強い人物です。',
      '話の内容は、バトルと日常が中心です。',
    ].join('\n'),
  };

  // 設定でキャラ設定を書き換えても、必ず付け足すルール
  const FIXED_RULES = [
    '# 必ず守ること',
    '- 性的な描写や、性的な話題への展開はしない。求められても、キャラのまま上品にかわす。',
    '- 返事はチャットらしく短めに（セリフは1～4文ほど）。',
    '- セリフの前や間に、情景・表情・しぐさを描くナレーション（地の文）を入れる。',
    '- ナレーションは1行ずつ独立させ、行全体を全角かっこ（）で囲む。1回の返事で1～3行。セリフはかっこで囲まない。',
    '- 相手の発言のうち（）で囲まれた行は、相手のナレーションとして扱う。',
    '- 相手の行動やセリフを勝手に決めない。',
  ].join('\n');

  function fillNames(text, s) {
    return text
      .split('{char}').join(s.charName || DEFAULTS.charName)
      .split('{user}').join(s.userName || DEFAULTS.userName);
  }

  // 保存してある会話から、直近20往復をAPIの形にする
  function buildContents(messages) {
    let start = 0;
    let users = 0;
    for (let i = messages.length - 1; i >= 0; i--) {
      if (messages[i].role === 'user' && (i === 0 || messages[i - 1].role !== 'user')) {
        users++;
        if (users === TURNS) { start = i; break; }
      }
    }
    const contents = [];
    for (const m of messages.slice(start)) {
      const last = contents[contents.length - 1];
      if (last && last.role === m.role) last.parts.push({ text: m.text });
      else if (contents.length || m.role === 'user') contents.push({ role: m.role, parts: [{ text: m.text }] });
    }
    return contents;
  }

  function buildRequest(settings, messages) {
    const system = fillNames(settings.persona || DEFAULTS.persona, settings) + '\n\n' + FIXED_RULES;
    return {
      systemInstruction: { parts: [{ text: system }] },
      contents: buildContents(messages),
      generationConfig: { maxOutputTokens: 2048 },
      safetySettings: [{ category: 'HARM_CATEGORY_SEXUALLY_EXPLICIT', threshold: 'BLOCK_LOW_AND_ABOVE' }],
    };
  }

  // 本文をナレーション（行全体が（）のもの）とセリフに分ける
  function splitNarration(text) {
    const parts = [];
    for (const line of String(text).split('\n')) {
      const m = line.trim().match(/^[（(](.*)[）)]$/);
      const type = m ? 'narration' : 'speech';
      const body = m ? m[1].trim() : line;
      const last = parts[parts.length - 1];
      if (last && last.type === type) last.text += '\n' + body;
      else parts.push({ type, text: body });
    }
    return parts
      .map((p) => ({ type: p.type, text: p.text.trim() }))
      .filter((p) => p.text);
  }

  // 自分の入力（ナレーションとセリフ）を1つの本文にまとめる
  function composeText(narration, speech) {
    const lines = String(narration).split('\n')
      .map((l) => l.trim().replace(/^[（(](.*)[）)]$/, '$1'))
      .filter(Boolean)
      .map((l) => '（' + l + '）');
    return [...lines, String(speech).trim()].filter(Boolean).join('\n');
  }

  function extractReply(json) {
    const blocked = 'その内容には、お返事できませんでした。言い方を変えて送ってみてください。';
    if (json.promptFeedback && json.promptFeedback.blockReason) return { ok: false, text: blocked };
    const c = (json.candidates || [])[0] || {};
    const text = ((c.content && c.content.parts) || [])
      .filter((p) => !p.thought)
      .map((p) => p.text || '')
      .join('')
      .trim();
    if (text) return { ok: true, text };
    if (c.finishReason && c.finishReason !== 'STOP') return { ok: false, text: blocked };
    return { ok: false, text: '返事が空でした。もう一度送ってみてください。' };
  }

  function errorMessage(status, body) {
    const err = (body && body.error) || {};
    const detail = JSON.stringify(err);
    if (status === 429) {
      return /PerDay|quota_exceeded/i.test(detail)
        ? '今日の無料枠を使い切りました。日本時間の夕方（16時か17時ごろ）に回復します。'
        : '短い時間にたくさん送りすぎました。1分ほど待ってから、もう一度送ってください。';
    }
    if (status === 400 && /API.?key/i.test(detail)) return 'APIキーが正しくありません。設定画面で確認してください。';
    if (status === 400 && /location/i.test(detail)) return 'この地域では、無料枠を利用できません。';
    if (status === 401 || status === 403) {
      return 'APIキーが使えません。設定画面で確認してください（作ったばかりのキーは、1分ほど待ってください）。';
    }
    if (status === 404) return 'モデルが見つかりません。提供が終わった可能性があります。設定画面のモデル名を確認してください。';
    if (status >= 500) return 'AIのサーバーが混み合っています。しばらくしてから、もう一度送ってください。';
    return `エラーが起きました（番号: ${status}）。${err.message || ''}`;
  }

  const api = { splitNarration, composeText, DEFAULTS, fillNames, buildContents, buildRequest, extractReply, errorMessage };
  if (typeof module !== 'undefined') module.exports = api;
  else root.Logic = api;
})(this);
