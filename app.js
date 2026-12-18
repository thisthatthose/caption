(() => {
  'use strict';
  const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
  const $ = id => document.getElementById(id);
  const UA = navigator.userAgent;
  const IS_MOBILE = /Android|iPhone|iPad|iPod/i.test(UA) || (navigator.maxTouchPoints > 1 && /Macintosh/.test(UA));
  const chromeVer = (() => { const m = UA.match(/(?:Chrome|Edg)\/(\d+)/); return m ? parseInt(m[1], 10) : 0; })();
  const TRACK_OK = chromeVer >= 135;
  const LOOPBACK_RE = /stereo\s*mix|스테레오\s*믹스|what\s*u\s*hear|wave\s*out|loopback|cable output|voicemeeter/i;

  const el = {
    srcType: $('src-type'), device: $('device'), deviceField: $('device-field'),
    srcLang: $('src-lang'), targetLang: $('target-lang'), engHint: $('eng-hint'),
    gKey: $('g-key'), gModel: $('g-model'), gEye: $('g-eye'),
    tone: $('tone'), pivotMode: $('pivot-mode'), topic: $('topic'), glossary: $('glossary'),
    fontSize: $('font-size'), fontSizeVal: $('font-size-val'), capColor: $('cap-color'),
    strokeWidth: $('stroke-width'), overlayBg: $('overlay-bg'),
    btnOverlay: $('btn-overlay'), btnPopout: $('btn-popout'), btnScroll: $('btn-scroll'),
    btnCopy: $('btn-copy'), btnSave: $('btn-save'), btnClear: $('btn-clear'), btnResetAll: $('btn-reset-all'),
    toggle: $('btn-toggle'), dot: $('dot'), status: $('status-text'), notice: $('notice'),
    stage: $('stage'), small: $('small-line'), big: $('big-line'), history: $('history'), empty: $('empty'),
    meter: $('meter'), meterHint: $('meter-hint')
  };

  const KEY = 'daijou-live-caption-pwa';
  let wantRun = false, recog = null, stream = null, track = null;
  let audioCtx = null, analyser = null, meterRaf = 0, restartTimer = 0, wdTimer = 0;
  let lastActivity = 0, lastSignalAt = 0, quickEnds = 0, lastStartAt = 0;
  let overlayActive = false, autoScroll = true, popoutWin = null, stageOffset = { x: 0, y: 0 };
  const log = [], ctxLines = [];

  function setStatus(t, k) { el.status.textContent = t; el.dot.className = 'dot' + (k ? ' ' + k : ''); }
  function showNotice(m, k) {
    if (!m) { el.notice.className = ''; el.notice.textContent = ''; return; }
    el.notice.textContent = m;
    el.notice.className = 'show' + (k === 'err' ? ' err' : k === 'ok' ? ' ok' : '');
  }
  function ts() { return new Date().toLocaleTimeString('ko-KR', { hour12: false }); }

  function save() {
    try {
      const o = {
        srcType: el.srcType.value, device: el.device.value, srcLang: el.srcLang.value, targetLang: el.targetLang.value,
        gKey: el.gKey.value, gModel: el.gModel.value, tone: el.tone.value, pivotMode: el.pivotMode.value,
        topic: el.topic.value, glossary: el.glossary.value, fontSize: el.fontSize.value, capColor: el.capColor.value,
        strokeWidth: el.strokeWidth.value, overlayBg: el.overlayBg.value, autoScroll
      };
      localStorage.setItem(KEY, JSON.stringify(o));
    } catch (e) {}
  }
  function load() {
    try {
      const s = JSON.parse(localStorage.getItem(KEY) || '{}');
      Object.keys(s).forEach(k => { if (el[k] && typeof s[k] === 'string') el[k].value = s[k]; });
      if (typeof s.autoScroll === 'boolean') autoScroll = s.autoScroll;
      el.btnScroll.textContent = autoScroll ? '자동 스크롤 ON' : '자동 스크롤 OFF';
    } catch (e) {}
  }

  function applyStyle() {
    const sz = parseInt(el.fontSize.value, 10) || 34;
    const sw = parseInt(el.strokeWidth.value, 10) || 0;
    document.documentElement.style.setProperty('--cap-size', sz + 'px');
    document.documentElement.style.setProperty('--cap-color', el.capColor.value);
    const sh = sw > 0 ? `0 0 ${sw}px #000, ${sw}px ${sw}px 0 #000, -${sw}px -${sw}px 0 #000, ${sw}px -${sw}px 0 #000, -${sw}px ${sw}px 0 #000` : 'none';
    document.documentElement.style.setProperty('--cap-shadow', sh);
    el.fontSizeVal.textContent = sz + 'px';
    el.stage.setAttribute('data-bg', el.overlayBg.value);
    syncPopout();
  }

  function syncPopout() {
    if (!popoutWin || popoutWin.closed) { popoutWin = null; return; }
    try {
      const d = popoutWin.document, pb = d.getElementById('p-big'), ps = d.getElementById('p-small'), box = d.getElementById('p-box');
      if (!pb) return;
      ps.textContent = el.small.textContent;
      pb.textContent = el.big.textContent;
      pb.style.fontSize = el.fontSize.value + 'px';
      pb.style.color = el.capColor.value;
      box.style.background = el.overlayBg.value === 'chroma' ? '#00b140' : el.overlayBg.value === 'translucent' ? 'rgba(10,11,14,.62)' : el.overlayBg.value === 'lcd' ? '#000' : 'transparent';
    } catch (e) {}
  }

  function openPopout() {
    if (popoutWin && !popoutWin.closed) { popoutWin.focus(); return; }
    const w = window.open('', 'DaijouOverlay', 'width=820,height=200,menubar=no,toolbar=no,location=no');
    if (!w) {
      showNotice('팝업이 차단되어 화면 내 영상 오버레이 모드로 전환합니다.', 'ok');
      overlayActive = true; document.body.classList.add('overlay-active'); el.overlayBg.value = 'transparent'; applyStyle();
      return;
    }
    popoutWin = w;
    w.document.write('<!DOCTYPE html><html lang="ko"><head><meta charset="UTF-8"><title>Daijou 오버레이</title><style>*{box-sizing:border-box;margin:0;padding:0}html,body{height:100%;background:transparent;overflow:hidden;font-family:sans-serif}#p-box{height:100%;display:flex;flex-direction:column;justify-content:flex-end;padding:14px 20px;gap:6px}#p-small{font-size:13px;color:#cfd3dc;text-shadow:0 1px 3px #000}#p-big{font-weight:700;text-shadow:0 2px 6px #000}</style></head><body><div id="p-box"><div id="p-small"></div><div id="p-big"></div></div></body></html>');
    w.document.close();
    syncPopout();
  }

  // 드래그 이동 (오버레이)
  let drag = null;
  el.stage.addEventListener('pointerdown', e => {
    if (!overlayActive) return;
    el.stage.setPointerCapture(e.pointerId);
    drag = { id: e.pointerId, sx: e.clientX, sy: e.clientY, ox: stageOffset.x, oy: stageOffset.y };
  });
  el.stage.addEventListener('pointermove', e => {
    if (!drag || drag.id !== e.pointerId) return;
    stageOffset = { x: drag.ox + (e.clientX - drag.sx), y: drag.oy + (e.clientY - drag.sy) };
    el.stage.style.transform = `translate(${stageOffset.x}px, ${stageOffset.y}px)`;
  });
  el.stage.addEventListener('pointerup', () => { drag = null; });

  // LED Meter
  for (let i = 0; i < 24; i++) el.meter.appendChild(document.createElement('i'));
  function startMeter() {
    try {
      audioCtx = audioCtx || new (window.AudioContext || window.webkitAudioContext)();
      if (audioCtx.state === 'suspended') audioCtx.resume();
      const src = audioCtx.createMediaStreamSource(new MediaStream([track]));
      analyser = audioCtx.createAnalyser(); analyser.fftSize = 1024; src.connect(analyser);
      const buf = new Uint8Array(analyser.fftSize);
      const tick = () => {
        if (!analyser) return;
        analyser.getByteTimeDomainData(buf);
        let peak = 0; for (let i = 0; i < buf.length; i++) peak = Math.max(peak, Math.abs(buf[i] - 128));
        const n = Math.round(Math.min(1, peak / 80) * 24);
        for (let i = 0; i < 24; i++) el.meter.children[i].classList.toggle('on', i < n);
        if (peak > 4) { lastSignalAt = Date.now(); el.meterHint.textContent = '신호 감지됨'; }
        meterRaf = requestAnimationFrame(tick);
      };
      tick();
    } catch (e) {}
  }
  function stopMeter() { cancelAnimationFrame(meterRaf); analyser = null; for (let i = 0; i < 24; i++) el.meter.children[i].classList.remove('on'); }

  async function gtx(text, sl, tl) {
    const url = `https://translate.googleapis.com/translate_a/single?client=gtx&dt=t&sl=${encodeURIComponent(sl)}&tl=${encodeURIComponent(tl)}&q=${encodeURIComponent(text)}`;
    const res = await fetch(url);
    if (!res.ok) return null;
    const d = await res.json();
    return Array.isArray(d?.[0]) ? d[0].map(x => x[0]).join('') : null;
  }

  async function callGemini(text, sl, tgt) {
    const key = el.gKey.value.trim(); if (!key) return null;
    const model = (el.gModel.value.trim() || 'gemini-flash-lite-latest').replace(/^models\//, '');
    const prev = ctxLines.slice(-3).map(l => l.tr ? `${l.src} => ${l.tr}` : l.src).join('\n');
    const sys = `You are a real-time subtitle translator (${sl} -> ${tgt}). Style: ${el.tone.value}. Topic: ${el.topic.value || 'general'}. Output ONLY the translated subtitle line. Glossary:\n${el.glossary.value}`;
    const usr = (prev ? `Context (do not translate):\n${prev}\n\n` : '') + `Translate:\n${text}`;
    const res = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`, {
      method: 'POST', headers: { 'Content-Type': 'application/json', 'x-goog-api-key': key },
      body: JSON.stringify({ systemInstruction: { parts: [{ text: sys }] }, contents: [{ role: 'user', parts: [{ text: usr }] }], generationConfig: { temperature: 0.2 } })
    });
    if (!res.ok) return null;
    const j = await res.json();
    return (j?.candidates?.[0]?.content?.parts || []).map(p => p.text || '').join('').trim() || null;
  }

  async function translate(text, sl, tgt) {
    if (el.gKey.value.trim()) {
      const ai = await callGemini(text, sl, tgt).catch(() => null);
      if (ai) { el.engHint.textContent = 'Gemini AI (직접·문맥)'; return ai; }
    }
    if (sl === 'ja' && tgt === 'ko' && el.pivotMode.value === 'pivot') {
      const en = await gtx(text, 'ja', 'en').catch(() => null);
      if (en) {
        const ko = await gtx(en, 'en', 'ko').catch(() => null);
        if (ko) { el.engHint.textContent = 'Google (일→영→한 경유)'; return ko; }
      }
    }
    const g = await gtx(text, sl, tgt).catch(() => null);
    if (g) el.engHint.textContent = 'Google 기본 번역';
    return g;
  }

  function addLine(orig, trans) {
    el.empty.style.display = 'none';
    const d = document.createElement('div'); d.className = 'line';
    d.innerHTML = `<div class="main"><span class="t">${ts()}</span><span></span></div><div class="orig"></div>`;
    d.querySelector('.main span:last-child').textContent = trans || orig;
    d.querySelector('.orig').textContent = trans ? orig : '';
    el.history.appendChild(d);
    log.push({ time: ts(), orig, trans: trans || '' });
    if (autoScroll) el.history.scrollTop = el.history.scrollHeight;
  }

  async function handleFinal(raw) {
    const orig = (raw || '').trim(); if (!orig) return;
    const sl = el.srcLang.value.split('-')[0], tgt = el.targetLang.value;
    el.small.textContent = orig; el.big.textContent = orig; el.big.className = 'interim'; syncPopout();
    if (tgt === 'none' || sl === tgt.split('-')[0]) { el.big.className = ''; addLine(orig, ''); return; }
    const tr = await translate(orig, sl, tgt);
    ctxLines.push({ src: orig, tr: tr || '' }); if (ctxLines.length > 8) ctxLines.shift();
    el.big.textContent = tr || orig; el.big.className = ''; syncPopout();
    addLine(orig, tr || '');
  }

  async function start() {
    showNotice('');
    if (!SR) { setStatus('미지원 브라우저', 'err'); showNotice('Chrome 또는 Edge에서 열어주세요.', 'err'); return; }
    wantRun = true; el.toggle.textContent = '■ 중지'; el.toggle.className = 'key big led-green'; setStatus('입력 준비 중…', 'warn');
    try {
      if (el.srcType.value === 'display' && !IS_MOBILE) {
        stream = await navigator.mediaDevices.getDisplayMedia({ video: true, audio: true });
        if (!stream.getAudioTracks().length) throw new Error('소리 공유를 체크해 주세요.');
        stream.getVideoTracks().forEach(t => t.stop());
      } else {
        stream = await navigator.mediaDevices.getUserMedia({ audio: el.device.value ? { deviceId: { exact: el.device.value } } : true });
      }
      track = stream.getAudioTracks()[0];
      if (!IS_MOBILE) startMeter(); else { stream.getTracks().forEach(t => t.stop()); track = null; }
      launch();
    } catch (e) { stop(); setStatus('중지됨', 'err'); showNotice('오디오 입력 오류: ' + e.message, 'err'); }
  }

  function launch() {
    if (!wantRun) return;
    recog = new SR(); recog.lang = el.srcLang.value; recog.continuous = !IS_MOBILE; recog.interimResults = true;
    recog.onstart = () => { lastActivity = Date.now(); setStatus('듣는 중…', 'live'); };
    recog.onresult = e => {
      lastActivity = Date.now();
      let interim = '';
      for (let i = e.resultIndex; i < e.results.length; i++) {
        if (e.results[i].isFinal) handleFinal(e.results[i][0].transcript);
        else interim += e.results[i][0].transcript;
      }
      if (interim) { el.small.textContent = interim; syncPopout(); }
    };
    recog.onerror = e => { if (e.error === 'not-allowed') { stop(); showNotice('마이크 권한이 차단되었습니다.', 'err'); } };
    recog.onend = () => { if (wantRun) { clearTimeout(restartTimer); restartTimer = setTimeout(launch, 150); } };
    lastStartAt = Date.now();
    try { if (TRACK_OK && track) recog.start(track); else recog.start(); } catch (e) { try { recog.start(); } catch (_) {} }
  }

  function stop() {
    wantRun = false; clearTimeout(restartTimer); clearInterval(wdTimer); stopMeter();
    if (recog) { recog.onend = null; try { recog.abort(); } catch (e) {} recog = null; }
    if (stream) { stream.getTracks().forEach(t => t.stop()); stream = null; track = null; }
    el.toggle.textContent = '▶ 시작'; el.toggle.className = 'key big led-orange'; setStatus('중지됨');
  }

  $('tabbtn-live').onclick = () => { $('tab-live').classList.remove('hidden'); $('tab-setup').classList.add('hidden'); $('tabbtn-live').setAttribute('aria-selected', 'true'); $('tabbtn-setup').setAttribute('aria-selected', 'false'); };
  $('tabbtn-setup').onclick = () => { $('tab-setup').classList.remove('hidden'); $('tab-live').classList.add('hidden'); $('tabbtn-setup').setAttribute('aria-selected', 'true'); $('tabbtn-live').setAttribute('aria-selected', 'false'); };
  el.toggle.onclick = () => (wantRun ? stop() : start());
  el.btnOverlay.onclick = () => { overlayActive = !overlayActive; document.body.classList.toggle('overlay-active', overlayActive); el.btnOverlay.textContent = overlayActive ? '오버레이 끄기' : '영상 오버레이'; if (overlayActive && el.overlayBg.value === 'lcd') el.overlayBg.value = 'transparent'; applyStyle(); };
  el.btnPopout.onclick = openPopout;
  el.btnScroll.onclick = () => { autoScroll = !autoScroll; el.btnScroll.textContent = autoScroll ? '자동 스크롤 ON' : '자동 스크롤 OFF'; save(); };
  el.btnCopy.onclick = () => navigator.clipboard.writeText(log.map(l => l.trans ? `${l.trans}\n(${l.orig})` : l.orig).join('\n')).then(() => setStatus('복사됨'));
  el.btnSave.onclick = () => {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([log.map(l => `[${l.time}] ${l.orig} -> ${l.trans}`).join('\n')], { type: 'text/plain;charset=utf-8' }));
    a.download = 'daijou-caption.txt'; a.click();
  };
  el.btnClear.onclick = () => { log.length = 0; ctxLines.length = 0; el.history.querySelectorAll('.line').forEach(n => n.remove()); el.empty.style.display = ''; };
  el.gEye.onclick = () => { const hide = el.gKey.type === 'password'; el.gKey.type = hide ? 'text' : 'password'; el.gEye.textContent = hide ? '숨김' : '보기'; };
  el.btnResetAll.onclick = () => { localStorage.removeItem(KEY); location.reload(); };
  [el.fontSize, el.capColor, el.strokeWidth, el.overlayBg].forEach(x => x.addEventListener('input', () => { applyStyle(); save(); }));
  [el.srcType, el.device, el.srcLang, el.targetLang, el.gKey, el.gModel, el.tone, el.pivotMode, el.topic, el.glossary].forEach(x => x.addEventListener('change', save));

  load(); applyStyle();
  if (IS_MOBILE) el.deviceField.classList.add('hidden');
  if (location.protocol === 'file:') showNotice('file:// 대신 GitHub Pages(HTTPS) 또는 .bat 로컬 서버에서 실행하세요.');
  else if (location.protocol === 'https:') showNotice('HTTPS PWA 모드로 실행 중입니다. (로컬 AI 사용 시 Mixed Content가 차단될 수 있으므로 Gemini 키 사용 권장)', 'ok');
})();
