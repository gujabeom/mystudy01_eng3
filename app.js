/* 수능 독해 노트 — 유형별 풀이 공식 + 지문 해부 + 오답 근거.
 * 게시된 사이트: data/content.enc (비밀번호로 암호화한 묶음, scripts/publish_web.py 가 만든다)
 *   암호화 형식은 01_ENG1 · 01_ENG2 · naver_land 와 같다: PBKDF2-SHA256 → AES-256-GCM (+gzip).
 * 로컬 미리보기(web/ 폴더): content.enc 가 없으면 data/*.json 평문을 읽는다.
 * 화면:
 *   #/                 홈 (유형 목록 · 내 기록)
 *   #/t/<유형>/<탭>     유형: notes(풀이 공식) | passages(지문)
 *   #/p/<지문id>        풀기 → 정답 확인 → 오답 근거 · 지문 해부 · 단계별 풀이
 *   #/wrong            틀린 지문 다시 보기
 *   #/ask?ref=         질문하기 (사이트 설정 feedback 설문지)
 * 지문 표기: [[연결어]]  {{지시어}}  ==핵심어==  **굵게**  {_} 빈칸
 */
(() => {
  "use strict";
  const SOLVED_STORE = "eng3.solved.v1";   // { 지문id: { ok, pick, sec, at, tries } }
  const $ = (s, el = document) => el.querySelector(s);
  const view = $("#view");
  const store = {
    get(k) { try { return localStorage.getItem(k); } catch { return null; } },
    set(k, v) { try { localStorage.setItem(k, v); } catch { /* 저장 불가 */ } },
    del(k) { try { localStorage.removeItem(k); } catch { /* */ } },
  };
  const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) =>
    ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const fmt = (s) => esc(s)
    .replace(/\*\*(.+?)\*\*/g, "<b>$1</b>")
    .replace(/__(.+?)__/g, "<u>$1</u>")
    .replace(/==(.+?)==/g, "<mark>$1</mark>")
    .replace(/~~(.+?)~~/g, "<s>$1</s>")
    .replace(/\n/g, "<br>");
  // 지문 문장: 연결어 · 지시어 · 빈칸 표시 (꺼져 있을 때는 CSS 가 평범한 글자로 보이게 한다)
  //   fill: 정답으로 채울 말 — 문자열(빈칸 {_}) 또는 [A, B] (요약문 {A} {B})
  const fmtP = (s, fill) => {
    const f = [].concat(fill || []);
    return fmt(s)
      .replace(/\[\[(.+?)\]\]/g, `<span class="conn">$1</span>`)
      .replace(/\{\{(.+?)\}\}/g, `<span class="ref">$1</span>`)
      .replace(/\{_\}/g, f[0] ? `<span class="blank filled">${esc(f[0])}</span>` : `<span class="blank">&nbsp;</span>`)
      .replace(/\{([AB])\}/g, (m, k) => {
        const v = f[k === "A" ? 0 : 1];
        return v ? `<span class="blank filled">(${k}) ${esc(v)}</span>` : `<span class="blank lab">(${k})</span>`;
      });
  };
  const plain = (s, fill) => {
    const f = [].concat(fill || []);
    return String(s).replace(/\[\[|\]\]|\{\{|\}\}|\*\*|==|__/g, "").replace(/\{_\}/g, f[0] || "blank")
      .replace(/\{([AB])\}/g, (m, k) => f[k === "A" ? 0 : 1] || "blank");
  };
  const CIRCLED = ["①", "②", "③", "④", "⑤"];
  const feat = (k) => ((window.SITE_CONFIG || {}).features || {})[k] !== false;

  // ---------- 데이터 ----------
  let index = null;
  let bundle = null;
  const typeCache = new Map();
  async function getJSON(url) {
    const r = await fetch(url, { cache: "no-cache" });
    if (!r.ok) throw new Error(`${url} ${r.status}`);
    return r.json();
  }
  async function loadIndex() {
    if (!index) index = bundle ? bundle.index : await getJSON("data/index.json");
    return index;
  }
  async function loadType(id) {
    if (bundle) {
      if (!bundle.types[id]) throw new Error(`유형 없음: ${id}`);
      return resolveShared(bundle.types[id]);
    }
    if (!typeCache.has(id)) typeCache.set(id, resolveShared(await getJSON(`data/types/${encodeURIComponent(id)}.json`)));
    return typeCache.get(id);
  }
  let study = null;
  async function loadStudy() {
    if (!study) study = bundle ? (bundle.study || { units: [] }) : await getJSON("data/study.json").catch(() => ({ units: [] }));
    return study;
  }
  // 장문처럼 한 지문에 문제가 여럿이면 두 번째 문제부터 "partsFrom": 첫 문제 id 로 지문을 함께 쓴다
  function resolveShared(tp) {
    for (const p of tp.passages || []) {
      if (!p.partsFrom || p.parts) continue;
      const src = tp.passages.find((x) => x.id === p.partsFrom);
      if (src) { p.parts = src.parts; if (!p.gloss) p.gloss = src.gloss; }
    }
    return tp;
  }
  async function allPassages() {
    const idx = await loadIndex();
    const out = [];
    for (const t of idx.types.filter((x) => x.status === "ready")) {
      const tp = await loadType(t.id);
      for (const p of tp.passages || []) out.push({ ...p, type: t.id, typeTitle: t.title });
    }
    return out;
  }
  const typeOf = (pid) => pid.replace(/-p\d+$/, "");

  // ---------- 풀이 기록 (이 기기) ----------
  const solved = (() => {
    let d = {};
    try { d = JSON.parse(store.get(SOLVED_STORE) || "{}") || {}; } catch { d = {}; }
    return {
      get: (id) => d[id],
      put(id, ok, pick, sec) {
        const prev = d[id];
        d[id] = { ok, pick, sec, at: new Date().toISOString().slice(0, 10), tries: (prev?.tries || 0) + 1 };
        store.set(SOLVED_STORE, JSON.stringify(d));
      },
      all: () => d,
    };
  })();

  // ---------- 잠금 (암호화된 내용) ----------
  const KEY_STORE = "eng3.key.v1";
  const b64 = (t) => Uint8Array.from(atob(t), (c) => c.charCodeAt(0));
  const b64e = (buf) => btoa(String.fromCharCode(...new Uint8Array(buf)));
  let enc = null;
  async function deriveKey(password, salt, iter) {
    const base = await crypto.subtle.importKey("raw", new TextEncoder().encode(password), "PBKDF2", false, ["deriveKey"]);
    return crypto.subtle.deriveKey({ name: "PBKDF2", hash: "SHA-256", salt, iterations: iter },
      base, { name: "AES-GCM", length: 256 }, true, ["decrypt"]);
  }
  async function decryptWith(key) {
    let plainBuf = await crypto.subtle.decrypt({ name: "AES-GCM", iv: b64(enc.iv) }, key, b64(enc.ct));
    if (enc.z === "gzip") {
      const ds = new Blob([plainBuf]).stream().pipeThrough(new DecompressionStream("gzip"));
      plainBuf = await new Response(ds).arrayBuffer();
    }
    return JSON.parse(new TextDecoder().decode(plainBuf));
  }
  async function tryStoredKey() {
    const raw = store.get(KEY_STORE);
    if (!raw) return false;
    try {
      const s = JSON.parse(raw);
      if (s.salt !== enc.salt || s.iter !== enc.iter) return false;
      const key = await crypto.subtle.importKey("raw", b64(s.key), "AES-GCM", false, ["decrypt"]);
      bundle = await decryptWith(key);
      return true;
    } catch { store.del(KEY_STORE); return false; }
  }
  function showLock(msg) {
    $("#app").hidden = true;
    $("#lock").hidden = false;
    $("#lockMsg").textContent = msg || "";
    $("#pw").focus();
  }
  async function unlock(e) {
    e.preventDefault();
    const btn = $("#unlockBtn");
    btn.disabled = true; btn.textContent = "여는 중…";
    try {
      const key = await deriveKey($("#pw").value, b64(enc.salt), enc.iter);
      bundle = await decryptWith(key);
      if ($("#remember").checked) {
        const raw = await crypto.subtle.exportKey("raw", key);
        store.set(KEY_STORE, JSON.stringify({ salt: enc.salt, iter: enc.iter, key: b64e(raw) }));
      }
      $("#pw").value = "";
      start();
    } catch {
      showLock("비밀번호가 맞지 않습니다.");
    } finally {
      btn.disabled = false; btn.textContent = "열기";
    }
  }
  function lockNow() { store.del(KEY_STORE); bundle = null; index = null; showLock(""); }

  // ---------- 난이도 기록 · 질문하기 (01_ENG1 · 01_ENG2 와 같은 설문지) ----------
  const DEVICE_STORE = "eng3.device";
  let dev = store.get(DEVICE_STORE);
  if (!dev) { dev = Math.random().toString(36).slice(2, 10); store.set(DEVICE_STORE, dev); }
  function sendRating(cat, item, kind, value) {
    const c = (window.SITE_CONFIG || {}).rating;
    if (!c?.url) return;
    const f = c.fields;
    const body = new URLSearchParams();
    body.set(f.cat, cat); body.set(f.item, item); body.set(f.kind, kind); body.set(f.value, value); body.set(f.device, dev);
    fetch(c.url, { method: "POST", mode: "no-cors", body }).catch(() => {});
  }
  function feedbackUrl(ref) {
    const f = (window.SITE_CONFIG || {}).feedback || {};
    if (!f.url) return "";
    const q = new URLSearchParams({ usp: "pp_url" });
    if (f.prefill?.category) q.set(f.prefill.category, "독해");
    if (f.prefill?.ref && ref) q.set(f.prefill.ref, ref);
    return `${f.url}?${q}`;
  }
  const askHref = (ref) => `#/ask?${new URLSearchParams(ref ? { ref } : {})}`;
  const rateBar = (cat, item, opts = ["쉬움:쉬워요", "어려움:어려워요", "설명 더:설명 더 ＋"]) =>
    `<div class="rate" data-cat="${esc(cat)}" data-item="${esc(item)}"><span class="lbl">이 설명은</span>
      ${opts.map((o) => { const [v, l] = o.split(":"); return `<button type="button" data-v="${esc(v)}">${esc(l)}</button>`; }).join("")}
      <span class="sent" hidden>✓ 전달됨</span></div>`;

  // ---------- 문장 읽어 주기 ----------
  const canSpeak = "speechSynthesis" in window;
  let enVoice = null;
  function pickVoice() {
    const vs = canSpeak ? speechSynthesis.getVoices() : [];
    enVoice = vs.find((v) => v.lang === "en-US") || vs.find((v) => v.lang?.startsWith("en")) || null;
  }
  if (canSpeak) { pickVoice(); speechSynthesis.onvoiceschanged = pickVoice; }
  function speak(text) {
    if (!canSpeak) return;
    speechSynthesis.cancel();
    const u = new SpeechSynthesisUtterance(text);
    u.lang = "en-US"; u.rate = 0.9;
    if (enVoice) u.voice = enVoice;
    speechSynthesis.speak(u);
  }
  const sayBtn = (text) => (canSpeak ? `<button type="button" class="say" data-say="${esc(text)}" aria-label="문장 듣기">🔊</button>` : "");

  // ---------- 풀이 공식 노트 (01_ENG1 핵심노트와 같은 모양) ----------
  const tierPill = (x) => (x.tier === "fl" ? ` <span class="pill fl">외고·상위권</span>` : "");
  function noteCard(n, i, typeId) {
    const sec = (label, html) => (html ? `<div class="nsec"><div class="nlabel">${label}</div>${html}</div>` : "");
    return `<article class="card note">
      <div class="note-head"><span class="pill">풀이 공식 ${i + 1}</span>${tierPill(n)}</div>
      <h3>${fmt(n.title)}</h3>
      ${sec("🎯 이렇게 물어본다", n.signals?.length ? `<ul class="nlist">${n.signals.map((t) => `<li>${fmt(t)}</li>`).join("")}</ul>` : "")}
      ${sec("⚡ 판단 순서", n.rules?.length ? `<ol class="nrules">${n.rules.map((t) => `<li>${fmt(t)}</li>`).join("")}</ol>` : "")}
      ${sec("📌 단서 표현", n.chunks?.length ? `<div class="chunks en">${n.chunks.map((t) => `<span>${fmt(t)}</span>`).join("")}</div>` : "")}
      ${sec("⚠️ 함정", n.traps?.length ? `<ul class="traps">${n.traps.map((t) => `<li><span class="bad">✗ ${fmt(t.bad)}</span><br><span class="good">→ ${fmt(t.good)}</span>${t.why ? `<span class="why">${fmt(t.why)}</span>` : ""}</li>`).join("")}</ul>` : "")}
      ${sec(`⏱ 30초 확인 <button type="button" class="linkish" data-drill-all>모두 보기</button>`, n.drill?.length ? `<ol class="drill">${n.drill.map((d) => `<li><button type="button" class="drill-q">${fmt(d.q)}</button><span class="drill-a" hidden>${fmt(d.a)}</span></li>`).join("")}</ol>` : "")}
      ${n.id ? rateBar(typeId, n.id) : ""}
    </article>`;
  }

  // ---------- 화면: 홈 ----------
  function stats() {
    const d = Object.values(solved.all());
    return { n: d.length, ok: d.filter((x) => x.ok).length, wrong: d.filter((x) => !x.ok).length };
  }
  async function renderHome(idx) {
    const groups = [];
    for (const t of idx.types) {
      let g = groups.find((x) => x.name === t.group);
      if (!g) groups.push((g = { name: t.group, items: [] }));
      g.items.push(t);
    }
    const st = stats();
    const sd = await loadStudy();
    view.innerHTML = `
      <section class="hero">
        <h2 style="margin:0">수능 독해 노트</h2>
        <p class="muted small">1단계 독해 원리 → 2단계 유형별 풀이 공식 → 3단계 기출 실전 (오답 근거 · 지문 해부)</p>
      </section>
      ${sd.units?.length ? `<div class="group-title">1단계 · 독해 원리 스터디</div>
        <div class="cat-list">${sd.units.map(unitRow).join("")}</div>
        <div class="group-title" style="margin-top:28px">2·3단계 · 유형별 풀이 공식 + 기출 실전</div>` : ""}
      <div class="home-actions">
        ${st.n ? `<span class="muted small">푼 지문 ${st.n}개 · 정답률 ${Math.round((st.ok / st.n) * 100)}%</span>` : `<span class="muted small">아직 푼 지문이 없습니다. 유형을 골라 '풀이 공식'부터 읽어 보세요.</span>`}
        ${st.wrong ? `<a class="btn ghost small" href="#/wrong">틀린 지문 ${st.wrong}개 다시 보기</a>` : ""}
      </div>
      ${idx.types.some((t) => t.status === "ready") && idx.types.some((t) => t.status !== "ready") ? `<div class="group-title">지금 풀 수 있는 유형</div>
        <div class="cat-list">${idx.types.filter((t) => t.status === "ready").map(typeRow).join("")}</div>` : ""}
      ${groups.map((g) => `<div class="group-title">${esc(g.name)}</div>
        <div class="cat-list">${g.items.map(typeRow).join("")}</div>`).join("")}`;
  }
  function unitRow(u) {
    const n = (u.quiz || []).length;
    const done = (u.quiz || []).filter((q) => studyLog.get(q.id)).length;
    const pct = n ? Math.round((done / n) * 100) : 0;
    return `<a class="cat unit" href="#/u/${esc(u.id)}">
      <div class="cat-head"><span class="cat-title"><span class="unit-no">${esc(u.no)}</span>${esc(u.title)}</span></div>
      <div class="cat-sub">${esc(u.subtitle || "")}</div>
      <div class="bar"><span style="width:${pct}%"></span></div>
      <div class="cat-sub">원리 ${(u.sections || []).length} · 확인 문제 ${done}/${n} · 기출 연결 ${(u.links || []).length}</div></a>`;
  }
  // ---------- 1단계: 독해 원리 단원 ----------
  const STUDY_STORE = "eng3.study.v1";   // { 문제id: { ok } }
  const studyLog = (() => {
    let d = {};
    try { d = JSON.parse(store.get(STUDY_STORE) || "{}") || {}; } catch { d = {}; }
    return { get: (id) => d[id], put(id, ok) { d[id] = { ok }; store.set(STUDY_STORE, JSON.stringify(d)); } };
  })();
  const UTABS = [{ id: "learn", label: "원리" }, { id: "notes", label: "핵심노트" }, { id: "quiz", label: "확인 문제" }, { id: "practice", label: "기출로 연습" }];
  function exampleHtml(x) {
    return `<li class="ux">
      ${x.label ? `<div class="nlabel">${fmt(x.label)}</div>` : ""}
      ${x.en ? `<div class="en ux-en">${fmtP(x.en)}</div>` : ""}
      ${x.dj?.length ? `<div class="dj">${x.dj.map(([e, k]) => `<span class="dj-c"><span class="en">${fmtP(e)}</span><small>${fmt(k)}</small></span>`).join(`<span class="dj-sl">/</span>`)}</div>` : ""}
      ${x.ko ? `<div class="sent-ko">${fmt(x.ko)}</div>` : ""}
      ${x.note ? `<div class="sent-note">💬 ${fmt(x.note)}</div>` : ""}
      ${x.ref ? `<a class="ux-src small" href="#/p/${esc(x.ref)}">${esc(sourceOf(x.ref))} 풀어 보기 →</a>` : ""}
    </li>`;
  }
  const sourceOf = (pid) => (nextCache.find((p) => p.id === pid) || {}).source || pid;
  async function renderUnit(id, tab) {
    const sd = await loadStudy();
    const i = sd.units.findIndex((u) => u.id === id);
    const u = sd.units[i];
    if (!u) throw new Error(`단원 없음: ${id}`);
    view.innerHTML = `
      <a class="crumb" href="#/">← 전체</a>
      <div class="cat-top"><h2><span class="unit-no">${esc(u.no)}</span>${esc(u.title)}</h2><div class="muted small">${esc(u.subtitle || "")}</div></div>
      <div class="tabs" role="tablist">${UTABS.map((t) => `<button role="tab" aria-selected="${t.id === tab}" data-tab="${t.id}">${t.label}</button>`).join("")}</div>
      <div id="tabBody"></div>`;
    view.querySelectorAll("[data-tab]").forEach((b) => b.addEventListener("click", () => {
      history.replaceState(null, "", `#/u/${id}/${b.dataset.tab}`);
      renderUnit(id, b.dataset.tab);
    }));
    const body = $("#tabBody");
    const next = sd.units[i + 1];
    const nextBtn = (t) => `<a class="btn" style="width:100%;margin-top:8px" href="#/u/${esc(id)}/${t[0]}">${t[1]} →</a>`;
    if (tab === "learn") {
      body.innerHTML = (u.intro ? `<p class="small muted" style="margin:12px 0 0">${fmt(u.intro)}</p>` : "")
        + (u.sections || []).map((sct, k) => `<article class="card sec">
          <div class="note-head"><span class="pill">원리 ${k + 1}</span></div>
          <h3>${fmt(sct.heading)}</h3>
          <div class="body">${[].concat(sct.body || []).map((t) => `<p>${fmt(t)}</p>`).join("")}</div>
          ${sct.examples?.length ? `<div class="nlabel" style="margin-top:12px">기출에서 확인</div><ul class="ux-list anat marks show-ko show-notes">${sct.examples.map(exampleHtml).join("")}</ul>` : ""}
          ${sct.tip ? `<div class="tip">${fmt(sct.tip)}</div>` : ""}
          ${rateBar(u.id, sct.id)}
        </article>`).join("") + nextBtn(["notes", "핵심노트로"]);
    } else if (tab === "notes") {
      body.innerHTML = (u.notes || []).map((n, k) => noteCard(n, k, u.id)).join("").replace(/풀이 공식 (\d)/g, "핵심노트 $1") + nextBtn(["quiz", "확인 문제 풀기"]);
    } else if (tab === "quiz") {
      body.innerHTML = (u.quiz || []).map((q, k) => `<div class="card uq" data-q="${esc(q.id)}">
          <div class="q-meta"><span class="pill">확인 ${k + 1}</span>${studyLog.get(q.id) ? `<span class="pill ${studyLog.get(q.id).ok ? "good" : "bad"}">${studyLog.get(q.id).ok ? "맞음" : "틀림"}</span>` : ""}</div>
          <div class="q-text">${fmt(q.q)}</div>
          ${q.text ? `<div class="passage"><p class="en">${fmtP(q.text)}</p>${q.ref ? `<div class="gloss">${esc(sourceOf(q.ref))}</div>` : ""}</div>` : ""}
          <div class="choices">${q.choices.map((c, j) => `<button type="button" data-j="${j}"><span class="cn">${CIRCLED[j]}</span><span>${fmt(c)}</span></button>`).join("")}</div>
          <div class="explain" hidden></div>
        </div>`).join("") + nextBtn(["practice", "기출로 연습하기"]);
      body.querySelectorAll(".uq").forEach((card) => {
        const q = u.quiz.find((x) => x.id === card.dataset.q);
        card.querySelectorAll(".choices button").forEach((b) => b.addEventListener("click", () => {
          const j = Number(b.dataset.j);
          const ok = j === q.answer;
          card.querySelectorAll(".choices button").forEach((x) => {
            x.disabled = true;
            if (Number(x.dataset.j) === q.answer) x.classList.add("correct");
            else if (x === b) x.classList.add("picked-wrong");
          });
          const ex = card.querySelector(".explain");
          ex.hidden = false;
          ex.innerHTML = `<div class="verdict ${ok ? "ok" : "no"}">${ok ? "정답!" : `오답 — 정답은 ${CIRCLED[q.answer]}`}</div>${[].concat(q.explain).map((t) => `<p>${fmt(t)}</p>`).join("")}`;
          studyLog.put(q.id, ok);
          sendRating(u.id, q.id, "풀이", `${ok ? "정답" : "오답"}:${j + 1}`);
        }, { once: true }));
      });
    } else {
      body.innerHTML = `<p class="small muted" style="margin:12px 0 0">이 단원의 원리가 결정적으로 쓰이는 기출입니다. 풀고 나서 '지문 해부'에서 원리가 쓰인 문장을 확인하세요.</p>
        <div class="plist">${(u.links || []).map((l) => {
          const p = nextCache.find((x) => x.id === l.id);
          return p ? `${passageRow(p)}${l.why ? `<div class="small muted link-why">↳ ${fmt(l.why)}</div>` : ""}` : "";
        }).join("")}</div>
        ${next ? `<a class="btn" style="width:100%;margin-top:16px" href="#/u/${esc(next.id)}">다음 단원: ${esc(next.title)} →</a>` : `<a class="btn" style="width:100%;margin-top:16px" href="#/">2단계 유형별 풀이 공식으로 →</a>`}`;
    }
  }
  function typeRow(t) {
    const c = t.counts || {};
    const mine = Object.keys(solved.all()).filter((k) => typeOf(k) === t.id).length;
    const pct = c.passages ? Math.round((mine / c.passages) * 100) : 0;
    const inner = `<div class="cat-head"><span class="cat-title">${esc(t.title)}</span><span class="pill gray">${esc(t.qno || "")}</span></div>
      <div class="cat-sub">${esc(t.subtitle || "")}</div>
      ${t.status === "ready" ? `<div class="bar"><span style="width:${pct}%"></span></div>
        <div class="cat-sub">풀이 공식 ${c.notes || 0} · 지문 ${mine}/${c.passages || 0} 풀었음</div>`
        : `<div class="cat-sub"><span class="pill gray">준비 중</span></div>`}`;
    return t.status === "ready" ? `<a class="cat" href="#/t/${esc(t.id)}">${inner}</a>` : `<div class="cat planned">${inner}</div>`;
  }

  // ---------- 화면: 유형 ----------
  const TABS = [{ id: "notes", label: "풀이 공식" }, { id: "passages", label: "지문 풀기" }];
  async function renderType(id, tab) {
    const tp = await loadType(id);
    const meta = (await loadIndex()).types.find((t) => t.id === id) || {};
    view.innerHTML = `
      <a class="crumb" href="#/">← 전체 유형</a>
      <div class="cat-top"><h2>${esc(tp.title || meta.title)}</h2><div class="muted small">${esc(meta.qno || "")} · ${esc(meta.subtitle || "")}</div></div>
      <div class="tabs" role="tablist">${TABS.map((t) => `<button role="tab" aria-selected="${t.id === tab}" data-tab="${t.id}">${t.label}</button>`).join("")}</div>
      <div id="tabBody"></div>`;
    view.querySelectorAll("[data-tab]").forEach((b) => b.addEventListener("click", () => {
      history.replaceState(null, "", `#/t/${id}/${b.dataset.tab}`);
      renderType(id, b.dataset.tab);
    }));
    const body = $("#tabBody");
    if (tab === "notes") {
      body.innerHTML = (tp.notes?.length ? `<p class="small muted" style="margin:12px 0 0">지문을 다 해석하기 전에 '어디를 봐야 하는지'를 정한 순서입니다. 지문을 풀 때마다 이 순서대로 확인하세요.</p>` : "")
        + ((tp.notes || []).map((n, i) => noteCard(n, i, id)).join("") || `<p class="empty">아직 내용이 없습니다.</p>`)
        + (tp.passages?.length ? `<a class="btn" style="width:100%;margin-top:8px" href="#/t/${esc(id)}/passages">지문 풀러 가기 →</a>` : "");
    } else {
      body.innerHTML = `<div class="plist">${(tp.passages || []).map((p) => passageRow({ ...p, type: id })).join("") || `<p class="empty">아직 지문이 없습니다.</p>`}</div>`;
    }
  }
  const stars = (n) => "★".repeat(n) + "☆".repeat(3 - n);
  function passageRow(p) {
    const s = solved.get(p.id);
    const mark = !s ? `<span class="pill new">안 풀었음</span>` : s.ok ? `<span class="pill good">맞음</span>` : `<span class="pill bad">틀림</span>`;
    return `<a class="cat" href="#/p/${esc(p.id)}">
      <div class="cat-head"><span class="cat-title">${esc(p.source)}</span><span class="stars">${stars(p.level)}</span></div>
      <div class="cat-sub">${mark}${tierPill(p)} ${s ? `· ${esc(p.gist)}` : ""}</div></a>`;
  }

  // ---------- 화면: 지문 풀기 ----------
  let timer = null;
  const mmss = (s) => `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
  function partsHtml(p, opts = {}) {
    const ans = p.choices[p.answer];
    const fill = opts.fill ? (ans.fill || ans.t) : "";
    // 번호 붙은 문장(무관한 문장 ①~⑤) · 삽입 위치 ( ① ) 표시. 정답 확인 뒤 정답 자리는 초록색
    const pre = (s) => (s.pre ? `<b class="pre ${opts.fill && s.pre.includes(CIRCLED[p.answer]) ? "pre-ok" : ""}">${esc(s.pre)}</b> ` : "");
    const isGiven = (part) => (/^주어진/.test(part.label || "") ? "given" : "");
    const parts = opts.ordered && p.order ? [p.parts[0], ...p.order.map((l) => p.parts.find((x) => x.label === l))] : p.parts;
    let n = 0;
    return parts.map((part) => {
      const label = part.label ? `<div class="part-label">${esc(part.label)}</div>` : "";
      if (!opts.anat) {
        return `<div class="part ${isGiven(part)}">${label}<p class="en">${part.sents.map((s) => pre(s) + fmtP(s.en, fill)).join(" ")}</p></div>`;
      }
      return `<div class="part ${isGiven(part)}">${label}${part.sents.map((s) => {
        n += 1;
        const role = ROLE_LABEL[s.role];
        return `<div class="sent ${s.role === "topic" ? "is-topic" : ""}">
          <div class="sent-head"><span class="sn">${n}</span>${role ? `<span class="pill role-${esc(s.role)}">${role}</span>` : ""}${sayBtn(plain(s.en, fill))}</div>
          <div class="en sent-en">${pre(s)}${fmtP(s.en, fill)}</div>
          ${s.dj?.length ? `<div class="dj">${s.dj.map(([e, k]) => `<span class="dj-c"><span class="en">${fmtP(e, fill)}</span><small>${fmt(k)}</small></span>`).join(`<span class="dj-sl">/</span>`)}</div>` : ""}
          <div class="sent-ko">${fmt(s.ko)}</div>
          ${s.note ? `<div class="sent-note">💬 ${fmt(s.note)}</div>` : ""}
        </div>`;
      }).join("")}</div>`;
    }).join("");
  }
  const ROLE_LABEL = { topic: "주제문", intro: "도입", support: "뒷받침", example: "예시", contrast: "반전", conclusion: "결론", given: "주어진 글", irrelevant: "무관한 문장" };
  const TAG_HELP = {
    "반대": "본문과 정반대 방향",
    "언급 없음": "본문에 근거가 없다",
    "일부만": "본문 일부만 맞고 핵심이 아니다",
    "과장": "본문보다 범위·정도를 넓혔다",
    "단어 재활용": "본문 단어를 그대로 가져와 그럴듯하게 만들었다",
    "상식 함정": "상식으로는 맞지만 이 글의 내용이 아니다",
    "연결 끊김": "지시어·연결어가 이어지지 않는다",
    "순서 뒤바뀜": "내용은 맞지만 앞뒤 순서가 거꾸로다",
    "흐름 맞음": "이 문장(자리)은 글의 흐름과 맞게 이어진다",
    "어법 맞음": "이 밑줄은 어법상 맞다",
    "쓰임 맞음": "이 낱말은 문맥에 맞게 쓰였다",
    "본문 일치": "본문 내용과 일치한다 (그래서 '일치하지 않는 것'의 답이 아니다)",
  };

  async function renderPassage(pid) {
    const tid = typeOf(pid);
    const tp = await loadType(tid);
    const p = (tp.passages || []).find((x) => x.id === pid);
    if (!p) throw new Error(`지문 없음: ${pid}`);
    const meta = (await loadIndex()).types.find((t) => t.id === tid) || {};
    const prev = solved.get(pid);
    view.innerHTML = `
      <a class="crumb" href="#/t/${esc(tid)}/passages">← ${esc(meta.title || tid)}</a>
      <div class="p-head">
        <div><span class="pill">${esc(meta.title || tid)}</span> <span class="stars">${stars(p.level)}</span>${tierPill(p)}
          <div class="muted small" style="margin-top:4px">${esc(p.source)}</div></div>
        ${feat("timing") && p.time ? `<div class="timer" id="timer" title="목표 ${mmss(p.time)}">0:00<small>목표 ${mmss(p.time)}</small></div>` : ""}
      </div>
      ${prev ? `<div class="notice small">지난번: ${prev.ok ? "맞음" : `틀림 (${CIRCLED[prev.pick]} 고름)`}${prev.sec ? ` · ${mmss(prev.sec)}` : ""} · ${esc(prev.at)}</div>` : ""}
      <div class="card">
        <div class="q-text">${fmt(p.q)}</div>
        <div class="passage" id="psg">${partsHtml(p)}</div>
        ${p.gloss?.length ? `<div class="gloss">${p.gloss.map((g) => `* ${esc(g)}`).join("<br>")}</div>` : ""}
        <div class="choices" id="choices">${p.choices.map((c, i) => `<button type="button" data-i="${i}"><span class="cn">${CIRCLED[i]}</span><span class="en">${fmt(c.t.replace(/^[①-⑤]\s*/, ""))}</span></button>`).join("")}</div>
        <div class="q-actions"><button type="button" class="linkish" id="giveUp">모르겠어요 — 해설 보기</button></div>
      </div>
      <div id="after"></div>`;
    // 시간 재기
    clearInterval(timer);
    const t0 = Date.now();
    const tEl = $("#timer");
    const secs = () => Math.round((Date.now() - t0) / 1000);
    if (tEl) {
      timer = setInterval(() => {
        if (!document.body.contains(tEl)) { clearInterval(timer); return; }
        const s = secs();
        tEl.firstChild.textContent = mmss(s);
        tEl.classList.toggle("over", s > p.time);
      }, 1000);
    }
    const finish = (pick) => {
      clearInterval(timer);
      const sec = secs();
      const ok = pick === p.answer;
      if (pick >= 0) {
        solved.put(pid, ok, pick, sec);
        sendRating(tid, pid, "풀이", `${ok ? "정답" : "오답"}:${pick + 1} (${sec}초)`);
      } else {
        sendRating(tid, pid, "풀이", `포기 (${sec}초)`);
      }
      view.querySelectorAll("#choices button").forEach((b) => {
        const i = Number(b.dataset.i);
        const c = p.choices[i];
        b.disabled = true;
        if (i === p.answer) b.classList.add("correct");
        else if (i === pick) b.classList.add("picked-wrong");
        b.insertAdjacentHTML("beforeend", `<span class="why-line"><span class="tag tag-${c.tag === "정답" ? "ok" : "no"}" title="${esc(TAG_HELP[c.tag] || "")}">${esc(c.tag)}</span> ${fmt(c.why)}</span>`);
      });
      $("#giveUp").parentElement.remove();
      if (tEl) tEl.classList.add("stopped");
      $("#psg").innerHTML = partsHtml(p, { fill: true });
      renderAfter(p, tid, pick, sec);
    };
    view.querySelectorAll("#choices button").forEach((b) => b.addEventListener("click", () => finish(Number(b.dataset.i)), { once: true }));
    $("#giveUp").addEventListener("click", () => finish(-1));
  }

  function renderAfter(p, tid, pick, sec) {
    const ok = pick === p.answer;
    const links = (window.SITE_CONFIG || {}).links || {};
    const tags = [...new Set(p.choices.filter((c) => c.tag !== "정답").map((c) => c.tag))];
    const verdict = pick < 0 ? `<div class="verdict">정답은 ${CIRCLED[p.answer]}</div>`
      : `<div class="verdict ${ok ? "ok" : "no"}">${ok ? "정답!" : `오답 — 정답은 ${CIRCLED[p.answer]}`}${feat("timing") && p.time ? ` <span class="muted small">${mmss(sec)} / 목표 ${mmss(p.time)}</span>` : ""}</div>`;
    const wrongTag = pick >= 0 && !ok ? p.choices[pick].tag : "";
    $("#after").innerHTML = `
      <div class="card explain">
        ${verdict}
        <div class="gist">🧭 <b>한 줄 요지</b> ${fmt(p.gist)}</div>
        ${wrongTag ? `<div class="tip">내가 고른 ${CIRCLED[pick]}은 <b>${esc(wrongTag)}</b> 오답 — ${esc(TAG_HELP[wrongTag] || "")}. 다음엔 이 유형의 선택지를 먼저 의심하세요.</div>` : ""}
        <div class="small muted" style="margin-top:8px">이 문제의 오답 유형: ${tags.map((t) => `<span class="tag tag-no" title="${esc(TAG_HELP[t] || "")}">${esc(t)}</span>`).join(" ")}</div>
      </div>

      <section class="card anat-card">
        <h3>🔬 지문 해부</h3>
        <div class="toggles">
          <label><input type="checkbox" data-t="marks" checked> 연결어·지시어</label>
          <label><input type="checkbox" data-t="dj"> 직독직해</label>
          <label><input type="checkbox" data-t="ko" checked> 해석</label>
          <label><input type="checkbox" data-t="notes" checked> 해부 메모</label>
          ${p.order ? `<label><input type="checkbox" data-t="ordered"> 정답 순서로</label>` : ""}
        </div>
        <div class="legend small"><span class="conn">연결어</span> <span class="ref">지시어</span> <mark>핵심어</mark> <span class="pill role-topic">주제문</span></div>
        <div class="anat marks show-ko show-notes" id="anat">${partsHtml(p, { anat: true, fill: true })}</div>
      </section>

      ${feat("stepSolve") && p.steps?.length ? `<section class="card">
        <h3>🪜 단계별 풀이</h3>
        <ol class="steps" id="steps">${p.steps.map((s, i) => `<li ${i ? "hidden" : ""}><b>${fmt(s.title)}</b><div>${fmt(s.body)}</div></li>`).join("")}</ol>
        ${p.steps.length > 1 ? `<div class="q-actions"><button type="button" class="btn small" id="nextStep">다음 단계 ▶</button><button type="button" class="linkish" id="allSteps">모두 보기</button></div>` : ""}
      </section>` : ""}

      ${feat("crossLinks") && (p.vocab?.length || p.grammar?.length) ? `<section class="card">
        <h3>🔗 단어 · 문법 연결</h3>
        ${p.vocab?.length ? `<div class="nlabel">단어 노트</div><div class="chunks en">${p.vocab.map((v) => `<a class="chip" ${links.vocab ? `href="${esc(links.vocab)}#/search?${new URLSearchParams({ q: v.w })}" target="_blank" rel="noopener"` : ""}>${esc(v.w)} <small>${esc(v.ko)}</small></a>`).join("")}</div>` : ""}
        ${p.grammar?.length ? `<div class="nlabel" style="margin-top:12px">문법 노트</div><ul class="nlist">${p.grammar.map((g) => `<li>${links.grammar ? `<a href="${esc(links.grammar)}#/c/${esc(g.cat)}" target="_blank" rel="noopener">${esc(g.label)}</a>` : esc(g.label)}${g.note ? ` — <span class="small">${fmt(g.note)}</span>` : ""}</li>`).join("")}</ul>` : ""}
      </section>` : ""}

      <div class="card">
        ${rateBar(tid, p.id, ["쉬움:쉬워요", "어려움:어려워요", "해설 더:해설 더 ＋", "비슷한 지문:비슷한 지문 더 ＋"])}
        <div class="q-actions">
          <button type="button" class="btn ghost small" id="retry">다시 풀기</button>
          <a class="btn ghost small" href="${askHref(p.id)}">이 지문 질문하기</a>
          ${nextLink(p, tid)}
        </div>
      </div>`;
    const anat = $("#anat");
    view.querySelectorAll(".toggles input").forEach((cb) => cb.addEventListener("change", () => {
      if (cb.dataset.t === "ordered") {
        anat.innerHTML = partsHtml(p, { anat: true, fill: true, ordered: cb.checked });
        return;
      }
      const cls = { marks: "marks", dj: "show-dj", ko: "show-ko", notes: "show-notes" }[cb.dataset.t];
      anat.classList.toggle(cls, cb.checked);
    }));
    const next = $("#nextStep");
    if (next) {
      next.addEventListener("click", () => {
        const h = $("#steps").querySelector("li[hidden]");
        if (h) h.hidden = false;
        if (!$("#steps").querySelector("li[hidden]")) next.parentElement.remove();
      });
      $("#allSteps").addEventListener("click", () => {
        $("#steps").querySelectorAll("li").forEach((li) => { li.hidden = false; });
        next.parentElement.remove();
      });
    }
    $("#retry").addEventListener("click", () => renderPassage(p.id));
  }
  let nextCache = [];
  function nextLink(p, tid) {
    const list = nextCache.filter((x) => x.type === tid);
    const i = list.findIndex((x) => x.id === p.id);
    const n = list[i + 1];
    return n ? `<a class="btn small" href="#/p/${esc(n.id)}">다음 지문 →</a>` : "";
  }

  async function renderWrong() {
    const all = await allPassages();
    const wrong = all.filter((p) => solved.get(p.id) && !solved.get(p.id).ok);
    view.innerHTML = `<a class="crumb" href="#/">← 전체 유형</a><h2>틀린 지문</h2>
      <p class="small muted">마지막으로 풀었을 때 틀린 지문입니다. 다시 맞히면 목록에서 빠집니다.</p>
      <div class="plist">${wrong.map(passageRow).join("") || `<p class="empty">틀린 지문이 없습니다.</p>`}</div>`;
  }

  function renderAsk(params) {
    const ref = params.get("ref") || "";
    const url = feedbackUrl(ref);
    view.innerHTML = `<h2>질문하기</h2>
      <div class="card">
        <p>해석이 안 되는 문장, 납득이 안 되는 정답, 풀어 보고 싶은 지문(학교 프린트·모의고사)을 올려 주세요.</p>
        <ul class="small"><li>문제 사진을 올려도 됩니다.</li><li>어느 선택지에서 왜 헷갈렸는지 적어 주면 그 부분을 중심으로 해설을 보충합니다.</li></ul>
        ${ref ? `<p class="small muted">자동으로 채워지는 정보: <b>${esc(ref)}</b></p>` : ""}
        ${url ? `<a class="btn" style="width:100%" href="${esc(url)}" target="_blank" rel="noopener">올리기 화면 열기</a>`
          : `<div class="notice">아직 올리기 채널이 연결되지 않았습니다 (data/site-config.json).</div>`}
      </div>`;
  }

  // ---------- 공통 클릭 ----------
  document.addEventListener("click", (e) => {
    const s = e.target.closest(".say");
    if (s) { e.preventDefault(); e.stopPropagation(); speak(s.dataset.say); return; }
    const q = e.target.closest(".drill-q");
    if (q) { const a = q.nextElementSibling; a.hidden = !a.hidden; q.classList.toggle("open", !a.hidden); return; }
    const all = e.target.closest("[data-drill-all]");
    if (all) {
      const card = all.closest(".note");
      const show = all.textContent === "모두 보기";
      card.querySelectorAll(".drill-a").forEach((a) => { a.hidden = !show; });
      card.querySelectorAll(".drill-q").forEach((x) => x.classList.toggle("open", show));
      all.textContent = show ? "모두 가리기" : "모두 보기";
      return;
    }
    const b = e.target.closest(".rate button");
    if (b && !b.disabled) {
      const bar = b.closest(".rate");
      sendRating(bar.dataset.cat, bar.dataset.item, /더$/.test(b.dataset.v) ? "요청" : "평가", b.dataset.v);
      b.classList.add("on"); b.disabled = true;
      bar.querySelector(".sent").hidden = false;
    }
  }, true);

  // ---------- 라우터 ----------
  async function route() {
    const raw = location.hash.replace(/^#/, "") || "/";
    const [path, qs] = raw.split("?");
    const parts = path.split("/").filter(Boolean);
    clearInterval(timer);
    try {
      const idx = await loadIndex();
      $("#builtAt").textContent = idx.updated ? `내용 업데이트 ${idx.updated}` : "";
      if (!nextCache.length) nextCache = await allPassages();
      const w = stats().wrong;
      $("#wrongCount").textContent = w || "";
      $("#wrongCount").hidden = !w;
      if (parts[0] === "u" && parts[1]) await renderUnit(parts[1], UTABS.some((t) => t.id === parts[2]) ? parts[2] : "learn");
      else if (parts[0] === "t" && parts[1]) await renderType(parts[1], TABS.some((t) => t.id === parts[2]) ? parts[2] : "notes");
      else if (parts[0] === "p" && parts[1]) await renderPassage(parts[1]);
      else if (parts[0] === "wrong") await renderWrong();
      else if (parts[0] === "ask") renderAsk(new URLSearchParams(qs || ""));
      else await renderHome(idx);
    } catch (err) {
      view.innerHTML = `<p class="notice">내용을 불러오지 못했습니다. 잠시 뒤 새로고침해 주세요.<br><span class="small">${esc(err.message)}</span></p>`;
    }
    window.scrollTo(0, 0);
  }
  let started = false;
  function start() {
    window.SITE_CONFIG = bundle ? bundle.config : window.SITE_CONFIG;
    nextCache = [];
    study = null;
    $("#lock").hidden = true;
    $("#app").hidden = false;
    $("#lockBtn").hidden = !enc;
    if (!started) { window.addEventListener("hashchange", route); started = true; }
    route();
  }
  async function boot() {
    $("#lockForm").addEventListener("submit", unlock);
    $("#lockBtn").addEventListener("click", lockNow);
    const r = await fetch("data/content.enc", { cache: "no-cache" }).catch(() => null);
    if (r && r.ok) {
      enc = await r.json();
      if (await tryStoredKey()) start(); else showLock("");
    } else {
      window.SITE_CONFIG = await getJSON("data/site-config.json").catch(() => ({}));
      start();
    }
  }
  boot();
})();
