/* Voice input (speech-to-text) for text fields.
   Uses the Web Speech API when the browser provides it. */
(function () {
  "use strict";

  const Recognition = window.SpeechRecognition || window.webkitSpeechRecognition;
  const available = !!Recognition
    && (typeof window.isSecureContext !== "boolean" || window.isSecureContext);
  const SPEECH_LANG = {
    en: "en-US",
    "zh-Hant": "zh-TW",
    "zh-Hans": "zh-CN",
    zh: "zh-TW"
  };
  const CJK = /[\u2e80-\u2fff\u3040-\u30ff\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff]/;

  let active = null;
  let toastTimer = null;

  function txt(key, fallback) {
    try {
      if (typeof t === "function") {
        const value = t(key);
        if (value && value !== key) return value;
      }
    } catch (e) { /* ignore */ }
    return fallback;
  }

  function uiLang() {
    try {
      if (typeof lang !== "undefined" && lang) return lang;
    } catch (e) { /* ignore */ }
    return navigator.language || "en";
  }

  function fieldLang(value) {
    const raw = typeof value === "function" ? value() : value;
    if (!raw || raw === "ui") return uiLang();
    return raw;
  }

  function speechLang(value) {
    const code = fieldLang(value);
    return SPEECH_LANG[code] || code;
  }

  function toast(message) {
    let node = document.getElementById("voiceToast");
    if (!node) {
      node = document.createElement("div");
      node.id = "voiceToast";
      node.className = "voice-toast";
      node.setAttribute("role", "status");
      node.setAttribute("aria-live", "polite");
      document.body.appendChild(node);
    }
    node.textContent = message;
    node.classList.add("show");
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => node.classList.remove("show"), 4200);
  }

  function errorMessage(code) {
    switch (code) {
      case "not-allowed":
      case "service-not-allowed":
        return txt("voice.errPermission", "Microphone access was blocked. Allow microphone permission for this site and try again.");
      case "audio-capture":
        return txt("voice.errNoMic", "No microphone was found.");
      case "network":
        return txt("voice.errNetwork", "Speech recognition needs an internet connection.");
      case "no-speech":
        return txt("voice.errNoSpeech", "No speech was detected. Please try again.");
      case "language-not-supported":
        return txt("voice.errLanguage", "This language is not supported by your browser's speech recognition.");
      default:
        return txt("voice.errGeneric", "Voice recognition failed. Please try again.");
    }
  }

  function buttonLabel(input, opts, listening) {
    const state = listening
      ? txt("voice.stop", "Stop voice input")
      : txt("voice.start", "Voice input");
    const source = typeof opts.label === "function" ? opts.label() : opts.label;
    const field = source
      || input.getAttribute("aria-label")
      || input.getAttribute("placeholder")
      || "";
    return field ? `${state}: ${field}` : state;
  }

  function updateButton(button, input, opts, listening) {
    const label = buttonLabel(input, opts, listening);
    button.title = label;
    button.setAttribute("aria-label", label);
    button.setAttribute("aria-pressed", listening ? "true" : "false");
    button.classList.toggle("listening", listening);
    button.textContent = listening ? "◉" : "🎤";
  }

  function insertText(input, text) {
    const start = typeof input.selectionStart === "number" ? input.selectionStart : input.value.length;
    const end = typeof input.selectionEnd === "number" ? input.selectionEnd : start;
    const before = input.value.slice(0, start);
    const after = input.value.slice(end);
    let gap = "";
    if (before && !/\s$/.test(before) && !/^\s/.test(text)) {
      const last = before.slice(-1);
      const first = text.charAt(0);
      if (!(CJK.test(last) && CJK.test(first))) gap = " ";
    }
    input.value = before + gap + text + after;
    const caret = (before + gap + text).length;
    try { input.setSelectionRange(caret, caret); } catch (e) { /* ignore */ }
    input.dispatchEvent(new Event("input", { bubbles: true }));
    try { input.focus({ preventScroll: true }); } catch (e) { /* ignore */ }
  }

  function stopActive() {
    const record = active;
    if (!record) return;
    active = null;
    updateButton(record.btn, record.input, record.opts, false);
    try {
      record.rec.abort();
    } catch (e) {
      try { record.rec.stop(); } catch (e2) { /* ignore */ }
    }
  }

  function start(input, button, opts) {
    stopActive();
    let rec;
    try {
      rec = new Recognition();
    } catch (e) {
      toast(errorMessage(""));
      return;
    }

    rec.lang = speechLang(opts.lang);
    rec.interimResults = true;
    rec.continuous = false;
    rec.maxAlternatives = 1;

    const record = { rec, input, btn: button, opts };
    const done = new Set();
    active = record;
    updateButton(button, input, opts, true);

    rec.onresult = (event) => {
      if (active !== record) return;
      for (let i = event.resultIndex; i < event.results.length; i++) {
        const result = event.results[i];
        if (!result || !result.isFinal || done.has(i)) continue;
        done.add(i);
        const text = ((result[0] && result[0].transcript) || "").trim();
        if (text) insertText(input, text);
      }
    };

    rec.onerror = (event) => {
      if (active !== record) return;
      active = null;
      updateButton(button, input, opts, false);
      if (event.error !== "aborted") toast(errorMessage(event.error));
    };

    rec.onend = () => {
      if (active !== record) return;
      active = null;
      updateButton(button, input, opts, false);
    };

    try {
      rec.start();
    } catch (e) {
      active = null;
      updateButton(button, input, opts, false);
      toast(errorMessage(""));
    }
  }

  function attach(input, opts) {
    if (!input || input.dataset.voiceReady === "1") return null;
    opts = opts || {};
    input.dataset.voiceReady = "1";

    const initialLang = fieldLang(opts.lang);
    input.setAttribute("lang", initialLang);
    input.setAttribute("dir", "auto");
    input.setAttribute("autocapitalize", "off");
    input.setAttribute("spellcheck", "false");
    if (!input.getAttribute("autocomplete")) input.setAttribute("autocomplete", "off");

    // Keep the field language in sync with the current UI language when it is dynamic.
    input.addEventListener("focus", () => {
      const next = fieldLang(opts.lang);
      if (next) input.setAttribute("lang", next);
    });

    if (!available) return null;

    const wrap = document.createElement("span");
    wrap.className = "voice-field";
    if (input.parentNode) input.parentNode.insertBefore(wrap, input);
    wrap.appendChild(input);

    const button = document.createElement("button");
    button.type = "button";
    button.className = "voice-btn";
    button.dataset.voice = "1";
    wrap.appendChild(button);

    updateButton(button, input, opts, false);
    input.addEventListener("focus", () => {
      if (!(active && active.input === input)) updateButton(button, input, opts, false);
    });
    button.addEventListener("click", (event) => {
      event.preventDefault();
      if (active && active.input === input) {
        stopActive();
        return;
      }
      start(input, button, opts);
    });

    return button;
  }

  window.VoiceInput = {
    attach,
    supported: available,
    stop: stopActive
  };
})();
