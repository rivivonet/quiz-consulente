const SERIES_META = [
  { code: "A", name: "La circolazione stradale" },
  { code: "B", name: "Il trasporto di merci" },
  { code: "C", name: "Navigazione" },
  { code: "D", name: "Il P.R.A." },
  { code: "E", name: "Il regime tributario" },
];

const STORAGE_KEYS = {
  settings: "qc_settings_v1",
  stats: "qc_stats_v1",
  mistakes: "qc_mistakes_v1",
  aiCache: "qc_ai_cache_v1",
};

const state = {
  allQuestions: [],
  bySerie: { A: [], B: [], C: [], D: [], E: [] },
  byId: {},
  settings: {
    geminiKey: "",
    geminiModel: "gemini-3.5-flash-lite",
    autoExplain: true,
    shuffleOptions: true,
    theme: "dark",
  },
  stats: { A: { total: 0, correct: 0 }, B: { total: 0, correct: 0 }, C: { total: 0, correct: 0 }, D: { total: 0, correct: 0 }, E: { total: 0, correct: 0 } },
  mistakes: [], // array of question IDs
  aiCache: {},  // { [questionId + '_' + wrongText]: explanation }
  practiceCount: 5,
  session: null, // { mode: 'exam'|'practice'|'mistakes', items: [...], currentIndex: 0, timerSec: 7200, timerId: null, lastConfig: {} }
};

const $ = (id) => document.getElementById(id);

function loadStorage() {
  try {
    const s = JSON.parse(localStorage.getItem(STORAGE_KEYS.settings) || "null");
    if (s) {
      state.settings = { ...state.settings, ...s };
      if (state.settings.geminiModel === "gemini-2.5-flash" || state.settings.geminiModel === "gemini-2.0-flash") {
        state.settings.geminiModel = "gemini-3.5-flash-lite";
        saveSettings();
      }
    }
  } catch {}
  try {
    const st = JSON.parse(localStorage.getItem(STORAGE_KEYS.stats) || "null");
    if (st) state.stats = { ...state.stats, ...st };
  } catch {}
  try {
    const m = JSON.parse(localStorage.getItem(STORAGE_KEYS.mistakes) || "null");
    if (Array.isArray(m)) state.mistakes = m;
  } catch {}
  try {
    const c = JSON.parse(localStorage.getItem(STORAGE_KEYS.aiCache) || "null");
    if (c && typeof c === "object") state.aiCache = c;
  } catch {}
}

function saveSettings() {
  localStorage.setItem(STORAGE_KEYS.settings, JSON.stringify(state.settings));
}

function saveStats() {
  localStorage.setItem(STORAGE_KEYS.stats, JSON.stringify(state.stats));
}

function saveMistakes() {
  localStorage.setItem(STORAGE_KEYS.mistakes, JSON.stringify(state.mistakes));
}

function saveAiCache() {
  try {
    localStorage.setItem(STORAGE_KEYS.aiCache, JSON.stringify(state.aiCache));
  } catch {
    // If localStorage is full, clear cache
    state.aiCache = {};
  }
}

function shuffleArray(arr) {
  const copy = [...arr];
  for (let i = copy.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  return copy;
}

function showView(viewId) {
  ["view-loading", "view-home", "view-quiz", "view-results"].forEach((id) => {
    $(id).hidden = id !== viewId;
  });
  $("btn-home").hidden = viewId === "view-home" || viewId === "view-loading";
  if (viewId !== "view-quiz") {
    $("exam-timer").hidden = true;
  }
}

function renderHome() {
  $("api-banner").hidden = Boolean(state.settings.geminiKey.trim());
  $("mistakes-count").textContent = String(state.mistakes.length);
  $("btn-start-mistakes").disabled = state.mistakes.length === 0;

  const grid = $("stats-grid");
  grid.innerHTML = "";
  SERIES_META.forEach((s) => {
    const st = state.stats[s.code] || { total: 0, correct: 0 };
    const pct = st.total > 0 ? Math.round((st.correct / st.total) * 100) : 0;
    const div = document.createElement("div");
    div.className = "stat-item";
    div.innerHTML = `
      <div class="stat-serie">Serie ${s.code}</div>
      <div class="stat-name" title="${s.name}">${s.name}</div>
      <div class="stat-val">${st.correct}/${st.total} ${st.total > 0 ? `(${pct}%)` : ""}</div>
    `;
    grid.appendChild(div);
  });
}

function buildSessionItems(rawQuestions) {
  return rawQuestions.map((q) => {
    const opts = state.settings.shuffleOptions ? shuffleArray(q.options) : [...q.options];
    return {
      question: q,
      options: opts,
      selectedIdx: null, // index in `options`
      isEvaluated: false,
    };
  });
}

function startExam() {
  const picked = [];
  SERIES_META.forEach((s) => {
    const pool = shuffleArray(state.bySerie[s.code]);
    picked.push(...pool.slice(0, 5));
  });

  stopTimer();
  state.session = {
    mode: "exam",
    items: buildSessionItems(picked),
    currentIndex: 0,
    timerSec: 2 * 60 * 60, // 2 hours
    timerId: null,
    lastConfig: { mode: "exam" },
  };

  startTimer();
  showView("view-quiz");
  renderQuizQuestion();
}

function startPractice(serie, count) {
  let pool = serie === "ALL" ? state.allQuestions : state.bySerie[serie] || [];
  const picked = shuffleArray(pool).slice(0, Math.min(count, pool.length));

  stopTimer();
  state.session = {
    mode: "practice",
    items: buildSessionItems(picked),
    currentIndex: 0,
    timerSec: 0,
    timerId: null,
    lastConfig: { mode: "practice", serie, count },
  };

  showView("view-quiz");
  renderQuizQuestion();
}

function startMistakesReview() {
  const pool = state.mistakes.map((id) => state.byId[id]).filter(Boolean);
  if (pool.length === 0) return;
  const picked = shuffleArray(pool).slice(0, Math.min(20, pool.length));

  stopTimer();
  state.session = {
    mode: "mistakes",
    items: buildSessionItems(picked),
    currentIndex: 0,
    timerSec: 0,
    timerId: null,
    lastConfig: { mode: "mistakes" },
  };

  showView("view-quiz");
  renderQuizQuestion();
}

function formatTime(sec) {
  const h = Math.floor(sec / 3600);
  const m = Math.floor((sec % 3600) / 60);
  const s = sec % 60;
  return [h, m, s].map((v) => String(v).padStart(2, "0")).join(":");
}

function startTimer() {
  const el = $("exam-timer");
  el.hidden = false;
  el.classList.remove("timer-low");
  el.textContent = formatTime(state.session.timerSec);

  state.session.timerId = setInterval(() => {
    if (!state.session) return;
    state.session.timerSec -= 1;
    el.textContent = formatTime(Math.max(0, state.session.timerSec));
    if (state.session.timerSec <= 300) {
      el.classList.add("timer-low");
    }
    if (state.session.timerSec <= 0) {
      stopTimer();
      alert("Tempo scaduto! L'esame verrà consegnato automaticamente.");
      finishSession();
    }
  }, 1000);
}

function stopTimer() {
  if (state.session && state.session.timerId) {
    clearInterval(state.session.timerId);
    state.session.timerId = null;
  }
}

function recordAnswerStats(question, isCorrect) {
  const s = state.stats[question.serie];
  if (s) {
    s.total += 1;
    if (isCorrect) s.correct += 1;
    saveStats();
  }
  if (isCorrect) {
    const idx = state.mistakes.indexOf(question.id);
    if (idx !== -1) {
      state.mistakes.splice(idx, 1);
      saveMistakes();
    }
  } else {
    if (!state.mistakes.includes(question.id)) {
      state.mistakes.push(question.id);
      saveMistakes();
    }
  }
}

function renderExamDots() {
  const container = $("exam-nav-dots");
  if (state.session.mode !== "exam") {
    container.hidden = true;
    return;
  }
  container.hidden = false;
  container.innerHTML = "";
  state.session.items.forEach((item, idx) => {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "exam-dot";
    if (idx === state.session.currentIndex) btn.classList.add("current");
    else if (item.selectedIdx !== null) btn.classList.add("answered");
    btn.textContent = String(idx + 1);
    btn.addEventListener("click", () => {
      state.session.currentIndex = idx;
      renderQuizQuestion();
    });
    container.appendChild(btn);
  });
}

function renderQuizQuestion() {
  const sess = state.session;
  const idx = sess.currentIndex;
  const total = sess.items.length;
  const item = sess.items[idx];
  const q = item.question;

  $("quiz-counter").textContent = `Domanda ${idx + 1} / ${total}`;
  $("quiz-serie-pill").textContent = `Serie ${q.serie}`;
  $("quiz-progress-fill").style.width = `${Math.round(((idx + 1) / total) * 100)}%`;

  $("question-id").textContent = q.id;
  $("question-disciplina").textContent = q.disciplina;
  $("question-text").textContent = q.question;

  renderExamDots();

  const optsEl = $("options-list");
  optsEl.innerHTML = "";
  const letters = ["A", "B", "C"];

  item.options.forEach((opt, optIdx) => {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "option-btn";

    const isSelected = item.selectedIdx === optIdx;
    if (sess.mode === "exam") {
      if (isSelected) btn.classList.add("selected");
    } else if (item.isEvaluated) {
      btn.disabled = true;
      if (opt.correct) btn.classList.add("correct");
      else if (isSelected && !opt.correct) btn.classList.add("wrong");
    }

    btn.innerHTML = `
      <span class="option-letter">${letters[optIdx] || optIdx + 1}</span>
      <span class="option-text">${escapeHtml(opt.text)}</span>
    `;

    btn.addEventListener("click", () => handleSelectOption(optIdx));
    optsEl.appendChild(btn);
  });

  // Feedback box (practice/mistakes only)
  const fbBox = $("feedback-box");
  if (sess.mode !== "exam" && item.isEvaluated) {
    fbBox.hidden = false;
    const chosen = item.options[item.selectedIdx];
    const isOk = chosen && chosen.correct;
    const statusEl = $("feedback-status");
    statusEl.className = `feedback-status ${isOk ? "ok" : "err"}`;
    statusEl.textContent = isOk
      ? "Risposta esatta!"
      : "Risposta errata — la risposta corretta è evidenziata in verde.";

    if (!isOk) {
      showExplanationForItem(item);
    } else {
      $("ai-explanation-box").hidden = true;
      $("ai-no-key-hint").hidden = true;
    }
  } else {
    fbBox.hidden = true;
    $("ai-explanation-box").hidden = true;
    $("ai-no-key-hint").hidden = true;
  }

  // Footer navigation
  $("btn-prev-q").disabled = idx === 0;
  $("btn-finish-exam").hidden = sess.mode !== "exam";
  if (idx === total - 1) {
    $("btn-next-q").textContent = sess.mode === "exam" ? "Consegna Esame" : "Vedi Risultati";
  } else {
    $("btn-next-q").textContent = "Successiva";
  }
}

function handleSelectOption(optIdx) {
  const sess = state.session;
  const item = sess.items[sess.currentIndex];

  if (sess.mode === "exam") {
    // Allow toggle off in exam mode to simulate leaving blank if desired
    item.selectedIdx = item.selectedIdx === optIdx ? null : optIdx;
    renderQuizQuestion();
    return;
  }

  if (item.isEvaluated) return;
  item.selectedIdx = optIdx;
  item.isEvaluated = true;
  const isOk = item.options[optIdx].correct;
  recordAnswerStats(item.question, isOk);
  renderQuizQuestion();
}

async function showExplanationForItem(item) {
  const key = state.settings.geminiKey.trim();
  const aiBox = $("ai-explanation-box");
  const hint = $("ai-no-key-hint");
  const textEl = $("ai-explanation-text");
  const retryBtn = $("btn-retry-ai");

  if (!key) {
    aiBox.hidden = true;
    hint.hidden = false;
    return;
  }

  hint.hidden = true;
  aiBox.hidden = false;
  retryBtn.hidden = true;

  const chosen = item.selectedIdx !== null ? item.options[item.selectedIdx] : null;
  const correct = item.options.find((o) => o.correct);
  const cacheKey = `${item.question.id}__${chosen ? chosen.text : "NONE"}`;

  if (state.aiCache[cacheKey]) {
    textEl.textContent = state.aiCache[cacheKey];
    retryBtn.hidden = false;
    return;
  }

  if (!state.settings.autoExplain) {
    textEl.innerHTML = `<button type="button" class="btn btn-outline btn-sm" id="btn-manual-explain">Genera spiegazione AI</button>`;
    $("btn-manual-explain").addEventListener("click", () => fetchAndRenderExplanation(item, cacheKey));
    return;
  }

  await fetchAndRenderExplanation(item, cacheKey);
}

async function fetchAndRenderExplanation(item, cacheKey) {
  const textEl = $("ai-explanation-text");
  const retryBtn = $("btn-retry-ai");
  textEl.textContent = "Generazione spiegazione in corso…";
  retryBtn.hidden = true;

  try {
    const explanation = await requestGeminiExplanation(
      item.question,
      item.selectedIdx !== null ? item.options[item.selectedIdx].text : null,
      item.options.find((o) => o.correct).text
    );
    state.aiCache[cacheKey] = explanation;
    saveAiCache();
    textEl.textContent = explanation;
    retryBtn.hidden = false;
  } catch (err) {
    textEl.textContent = `Impossibile ottenere la spiegazione: ${err.message}`;
    retryBtn.hidden = false;
  }
}

async function requestGeminiExplanation(question, wrongText, correctText) {
  const apiKey = state.settings.geminiKey.trim();
  const model = state.settings.geminiModel || "gemini-3.5-flash-lite";
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(apiKey)}`;

  const prompt = [
    `Sei un docente per l'esame di Consulente per la circolazione dei mezzi di trasporto (Legge 264/1991).`,
    `Disciplina: ${question.disciplina} (Serie ${question.serie}).`,
    `Domanda (${question.id}): "${question.question}"`,
    wrongText ? `Risposta scelta dallo studente (SBAGLIATA): "${wrongText}"` : `Lo studente non ha risposto.`,
    `Risposta corretta: "${correctText}"`,
    `Spiega in italiano in massimo 3 righe chiare e dirette perché la risposta corretta è giusta e perché l'altra è sbagliata, citando la regola o il riferimento normativo se utile. Niente elenchi puntati o preamboli.`,
  ].join("\n");

  const res = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      contents: [{ parts: [{ text: prompt }] }],
      generationConfig: { temperature: 0.2, maxOutputTokens: 260 },
    }),
  });

  if (!res.ok) {
    let msg = `HTTP ${res.status}`;
    try {
      const errData = await res.json();
      if (errData?.error?.message) msg = errData.error.message;
    } catch {}
    throw new Error(msg);
  }

  const data = await res.json();
  const out = data?.candidates?.[0]?.content?.parts?.[0]?.text?.trim();
  if (!out) throw new Error("Risposta vuota dal modello.");
  return out;
}

function finishSession() {
  stopTimer();
  const sess = state.session;
  if (!sess) return;

  if (sess.mode === "exam") {
    sess.items.forEach((item) => {
      const isOk = item.selectedIdx !== null && item.options[item.selectedIdx]?.correct === true;
      if (!item.isEvaluated) {
        item.isEvaluated = true;
        recordAnswerStats(item.question, isOk);
      }
    });
  }

  showView("view-results");
  renderResults();
}

function renderResults() {
  const sess = state.session;
  const items = sess.items;

  let totalCorrect = 0;
  const perSerie = { A: { c: 0, t: 0 }, B: { c: 0, t: 0 }, C: { c: 0, t: 0 }, D: { c: 0, t: 0 }, E: { c: 0, t: 0 } };

  items.forEach((item) => {
    const isOk = item.selectedIdx !== null && item.options[item.selectedIdx]?.correct === true;
    const s = item.question.serie;
    perSerie[s].t += 1;
    if (isOk) {
      totalCorrect += 1;
      perSerie[s].c += 1;
    }
  });

  const summaryCard = $("result-summary-card");
  if (sess.mode === "exam") {
    const failedSeries = SERIES_META.filter((m) => perSerie[m.code].c < 4);
    const passed = totalCorrect >= 20 && failedSeries.length === 0;
    const discHtml = SERIES_META.map((m) => {
      const sc = perSerie[m.code];
      const ok = sc.c >= 4;
      return `
        <div class="disc-box ${ok ? "pass" : "fail"}">
          <div class="stat-serie">Serie ${m.code}</div>
          <div class="stat-name">${m.name}</div>
          <div class="stat-val">${sc.c} / ${sc.t} ${ok ? "✓" : "(min 4)"}</div>
        </div>
      `;
    }).join("");

    summaryCard.innerHTML = `
      <div class="result-verdict ${passed ? "verdict-pass" : "verdict-fail"}">
        ${passed ? "ESAME SUPERATO" : "ESAME NON SUPERATO"}
      </div>
      <div class="result-score">${totalCorrect} / ${items.length}</div>
      <p style="color: var(--muted); margin: 4px 0 0;">
        ${passed
          ? "Ottimo! Hai risposto correttamente ad almeno 4 quesiti per ogni disciplina."
          : `Regola esame: servono almeno 4/5 in ogni materia (massimo 1 errore per disciplina).`}
      </p>
      <div class="result-disciplines">${discHtml}</div>
    `;
  } else {
    const pct = Math.round((totalCorrect / items.length) * 100);
    summaryCard.innerHTML = `
      <div class="result-verdict ${pct >= 80 ? "verdict-pass" : "verdict-fail"}">
        Allenamento completato
      </div>
      <div class="result-score">${totalCorrect} / ${items.length} (${pct}%)</div>
    `;
  }

  renderReviewList();
}

function renderReviewList() {
  const onlyWrong = $("chk-only-wrong").checked;
  const listEl = $("results-review-list");
  listEl.innerHTML = "";

  const items = state.session.items;
  let shown = 0;

  items.forEach((item, idx) => {
    const chosen = item.selectedIdx !== null ? item.options[item.selectedIdx] : null;
    const correct = item.options.find((o) => o.correct);
    const isOk = Boolean(chosen && chosen.correct);
    if (onlyWrong && isOk) return;
    shown += 1;

    const div = document.createElement("div");
    div.className = `review-item ${isOk ? "ok" : "err"}`;

    const cacheKey = `${item.question.id}__${chosen ? chosen.text : "NONE"}`;
    const cachedExp = state.aiCache[cacheKey];

    div.innerHTML = `
      <div class="question-meta">
        <span class="qid">#${idx + 1} · ${item.question.id}</span>
        <span>Serie ${item.question.serie} – ${item.question.disciplina}</span>
      </div>
      <div class="review-q">${escapeHtml(item.question.question)}</div>
      <div class="review-ans">
        <strong>Tua risposta:</strong>
        <span style="color: ${isOk ? "var(--success)" : "var(--danger)"}">
          ${chosen ? escapeHtml(chosen.text) : "Nessuna risposta (errore)"}
        </span>
      </div>
      ${!isOk ? `<div class="review-ans"><strong>Risposta corretta:</strong> <span style="color: var(--success)">${escapeHtml(correct.text)}</span></div>` : ""}
    `;

    if (!isOk && state.settings.geminiKey.trim()) {
      const aiWrap = document.createElement("div");
      aiWrap.style.marginTop = "8px";
      if (cachedExp) {
        aiWrap.innerHTML = `<div class="ai-box"><div class="ai-box-header"><span>Spiegazione</span></div><div>${escapeHtml(cachedExp)}</div></div>`;
      } else {
        const expBtn = document.createElement("button");
        expBtn.type = "button";
        expBtn.className = "btn btn-outline btn-sm";
        expBtn.textContent = "Spiega errore con AI";
        expBtn.addEventListener("click", async () => {
          expBtn.disabled = true;
          expBtn.textContent = "Generazione…";
          try {
            const exp = await requestGeminiExplanation(item.question, chosen ? chosen.text : null, correct.text);
            state.aiCache[cacheKey] = exp;
            saveAiCache();
            aiWrap.innerHTML = `<div class="ai-box"><div class="ai-box-header"><span>Spiegazione</span></div><div>${escapeHtml(exp)}</div></div>`;
          } catch (e) {
            expBtn.disabled = false;
            expBtn.textContent = `Errore (${e.message}) — Riprova`;
          }
        });
        aiWrap.appendChild(expBtn);
      }
      div.appendChild(aiWrap);
    }

    listEl.appendChild(div);
  });

  if (shown === 0) {
    listEl.innerHTML = `<p style="color: var(--muted); text-align: center;">Nessun errore in questa sessione!</p>`;
  }
}

function escapeHtml(str) {
  return String(str)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function applyTheme() {
  const isLight = state.settings.theme === "light";
  document.documentElement.setAttribute("data-theme", isLight ? "light" : "dark");
  $("icon-sun").hidden = isLight;
  $("icon-moon").hidden = !isLight;
}

function openSettings() {
  $("input-gemini-key").value = state.settings.geminiKey;
  $("select-gemini-model").value = state.settings.geminiModel;
  $("chk-auto-explain").checked = state.settings.autoExplain;
  $("chk-shuffle-options").checked = state.settings.shuffleOptions;
  $("api-test-result").hidden = true;
  $("modal-settings").hidden = false;
}

function closeSettings() {
  $("modal-settings").hidden = true;
}

function bindEvents() {
  $("btn-home").addEventListener("click", () => {
    if (state.session && state.session.mode === "exam" && !$("view-quiz").hidden) {
      if (!confirm("Vuoi uscire dalla simulazione d'esame? I progressi della prova corrente andranno persi.")) {
        return;
      }
    }
    stopTimer();
    state.session = null;
    renderHome();
    showView("view-home");
  });

  $("btn-settings").addEventListener("click", openSettings);
  $("btn-theme").addEventListener("click", () => {
    state.settings.theme = state.settings.theme === "light" ? "dark" : "light";
    applyTheme();
    saveSettings();
  });
  $("btn-banner-settings").addEventListener("click", openSettings);
  $("btn-inline-settings").addEventListener("click", openSettings);
  $("btn-close-settings").addEventListener("click", closeSettings);
  $("modal-settings").addEventListener("click", (e) => {
    if (e.target === $("modal-settings")) closeSettings();
  });

  $("btn-save-settings").addEventListener("click", () => {
    state.settings.geminiKey = $("input-gemini-key").value.trim();
    state.settings.geminiModel = $("select-gemini-model").value;
    state.settings.autoExplain = $("chk-auto-explain").checked;
    state.settings.shuffleOptions = $("chk-shuffle-options").checked;
    saveSettings();
    closeSettings();
    if (!$("view-home").hidden) renderHome();
  });

  $("btn-test-api").addEventListener("click", async () => {
    const key = $("input-gemini-key").value.trim();
    const model = $("select-gemini-model").value;
    const resEl = $("api-test-result");
    if (!key) {
      resEl.hidden = false;
      resEl.className = "test-result err";
      resEl.textContent = "Inserisci prima una API key.";
      return;
    }
    resEl.hidden = false;
    resEl.className = "test-result";
    resEl.textContent = "Verifica in corso…";

    const prevKey = state.settings.geminiKey;
    const prevModel = state.settings.geminiModel;
    state.settings.geminiKey = key;
    state.settings.geminiModel = model;
    try {
      const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(key)}`;
      const r = await fetch(url, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ contents: [{ parts: [{ text: "Rispondi solo: OK" }] }] }),
      });
      if (!r.ok) {
        const d = await r.json().catch(() => ({}));
        throw new Error(d?.error?.message || `HTTP ${r.status}`);
      }
      resEl.className = "test-result ok";
      resEl.textContent = "Connessione riuscita! L'API key è valida.";
    } catch (err) {
      resEl.className = "test-result err";
      resEl.textContent = `Errore: ${err.message}`;
    } finally {
      state.settings.geminiKey = prevKey;
      state.settings.geminiModel = prevModel;
    }
  });

  // Practice chips
  $("practice-count-chips").addEventListener("click", (e) => {
    const chip = e.target.closest(".chip");
    if (!chip) return;
    document.querySelectorAll("#practice-count-chips .chip").forEach((c) => c.classList.remove("active"));
    chip.classList.add("active");
    state.practiceCount = Number(chip.dataset.count) || 5;
  });

  $("btn-start-exam").addEventListener("click", startExam);
  $("btn-start-practice").addEventListener("click", () => {
    startPractice($("practice-serie").value, state.practiceCount);
  });
  $("btn-start-mistakes").addEventListener("click", startMistakesReview);

  $("btn-reset-stats").addEventListener("click", () => {
    if (!confirm("Azzerare tutte le statistiche e la lista degli errori salvati?")) return;
    state.stats = { A: { total: 0, correct: 0 }, B: { total: 0, correct: 0 }, C: { total: 0, correct: 0 }, D: { total: 0, correct: 0 }, E: { total: 0, correct: 0 } };
    state.mistakes = [];
    saveStats();
    saveMistakes();
    renderHome();
  });

  $("btn-prev-q").addEventListener("click", () => {
    if (state.session && state.session.currentIndex > 0) {
      state.session.currentIndex -= 1;
      renderQuizQuestion();
    }
  });

  $("btn-next-q").addEventListener("click", () => {
    if (!state.session) return;
    if (state.session.currentIndex < state.session.items.length - 1) {
      state.session.currentIndex += 1;
      renderQuizQuestion();
    } else {
      if (state.session.mode === "exam") {
        const unanswered = state.session.items.filter((i) => i.selectedIdx === null).length;
        const msg = unanswered > 0
          ? `Hai ancora ${unanswered} domande senza risposta (verranno valutate come errore). Consegnare l'esame?`
          : "Consegnare l'esame e vedere il risultato?";
        if (!confirm(msg)) return;
      }
      finishSession();
    }
  });

  $("btn-finish-exam").addEventListener("click", () => {
    if (!state.session) return;
    const unanswered = state.session.items.filter((i) => i.selectedIdx === null).length;
    const msg = unanswered > 0
      ? `Hai ancora ${unanswered} domande senza risposta (verranno valutate come errore). Consegnare l'esame?`
      : "Consegnare l'esame e vedere il risultato?";
    if (confirm(msg)) finishSession();
  });

  $("btn-retry-ai").addEventListener("click", () => {
    if (!state.session) return;
    const item = state.session.items[state.session.currentIndex];
    const chosen = item.selectedIdx !== null ? item.options[item.selectedIdx] : null;
    const cacheKey = `${item.question.id}__${chosen ? chosen.text : "NONE"}`;
    delete state.aiCache[cacheKey];
    fetchAndRenderExplanation(item, cacheKey);
  });

  $("chk-only-wrong").addEventListener("change", renderReviewList);

  $("btn-results-home").addEventListener("click", () => {
    state.session = null;
    renderHome();
    showView("view-home");
  });

  $("btn-results-retry").addEventListener("click", () => {
    const cfg = state.session?.lastConfig;
    if (!cfg || cfg.mode === "exam") startExam();
    else if (cfg.mode === "mistakes") startMistakesReview();
    else startPractice(cfg.serie, cfg.count);
  });
}

async function init() {
  loadStorage();
  applyTheme();
  bindEvents();

  try {
    const res = await fetch("data/questions.json");
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const data = await res.json();
    state.allQuestions = data;
    data.forEach((q) => {
      if (state.bySerie[q.serie]) state.bySerie[q.serie].push(q);
      state.byId[q.id] = q;
    });
    $("topbar-subtitle").textContent = `${data.length.toLocaleString("it-IT")} quesiti ufficiali`;
    renderHome();
    showView("view-home");
  } catch (err) {
    $("view-loading").innerHTML = `<p style="color: var(--danger)">Errore nel caricamento dei quiz: ${escapeHtml(err.message)}</p>`;
  }
}

init();
