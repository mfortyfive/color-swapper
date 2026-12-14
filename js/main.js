/* Color Swapper: panel side. Talks to jsx/hostscript.jsx through CEP's evalScript. */
(function () {
  "use strict";

  var cep = window.__adobe_cep__;
  var STORAGE_KEY = "colorSwapper.settings";
  var $ = function (id) { return document.getElementById(id); };

  /* ---------- Host communication ---------- */

  function callHost(script) {
    return new Promise(function (resolve) {
      if (!cep) {
        resolve({ ok: false, error: "Not running inside Illustrator." });
        return;
      }
      cep.evalScript(script, function (raw) {
        try {
          resolve(JSON.parse(raw));
        } catch (e) {
          resolve({ ok: false, error: raw === "EvalScript error." ? "Illustrator script error." : String(raw) });
        }
      });
    });
  }

  /* ---------- Theme (follow Illustrator's UI brightness) ---------- */

  function applyTheme() {
    if (!cep) return;
    try {
      var env = JSON.parse(cep.getHostEnvironment());
      var c = env.appSkinInfo.panelBackgroundColor.color;
      var r = Math.round(c.red), g = Math.round(c.green), b = Math.round(c.blue);
      document.documentElement.style.setProperty("--bg", "rgb(" + r + "," + g + "," + b + ")");
      document.body.classList.toggle("light", (r * 299 + g * 587 + b * 114) / 1000 > 128);
    } catch (e) { /* keep the default dark theme */ }
  }

  /* ---------- Color inputs ---------- */

  function normalizeHex(value) {
    var v = String(value).trim().replace(/^#/, "");
    if (/^[0-9a-f]{3}$/i.test(v)) v = v.replace(/./g, "$&$&");
    return /^[0-9a-f]{6}$/i.test(v) ? "#" + v.toLowerCase() : null;
  }

  /* ---------- Eyedropper picking ---------- */

  var PICK_POLL_MS = 200;
  var PICK_TIMEOUT_MS = 60000;
  var picking = null; // { control, which, deadline, timer }

  function setPickingUI(control, on) {
    control.pick.classList.toggle("picking", on);
  }

  function stopPicking(cancelInHost) {
    if (!picking) return;
    clearTimeout(picking.timer);
    setPickingUI(picking.control, false);
    picking = null;
    if (cancelInHost) callHost("ColorSwapper.cancelPick()");
  }

  function pollPick(session) {
    session.timer = setTimeout(function () {
      callHost('ColorSwapper.pollPick("' + session.which + '")').then(function (res) {
        if (picking !== session) return; // cancelled meanwhile
        if (!res.ok) {
          stopPicking(false);
          showStatus(res.error, true);
        } else if (res.done) {
          stopPicking(false);
          session.control.set(res.hex);
          showStatus("Picked " + session.which + " " + res.hex.toUpperCase() + ".");
        } else if (Date.now() > session.deadline) {
          stopPicking(true);
          showStatus("Picking timed out.");
        } else {
          pollPick(session);
        }
      });
    }, PICK_POLL_MS);
  }

  function startPicking(control, which) {
    var wasSame = picking && picking.control === control;
    stopPicking(true);
    if (wasSame) {
      showStatus("Picking cancelled.");
      return;
    }
    callHost("ColorSwapper.beginPick()").then(function (res) {
      if (!res.ok) {
        showStatus(res.error, true);
        return;
      }
      var session = { control: control, which: which, deadline: Date.now() + PICK_TIMEOUT_MS };
      picking = session;
      setPickingUI(control, true);
      showStatus(res.tool
        ? "Click a color in your artwork to pick its " + which + ". Click the eyedropper again to cancel."
        : "Choose Illustrator's Eyedropper tool (I), then click a color.");
      pollPick(session);
    });
  }

  /* ---------- Color inputs ---------- */

  function bindColor(key) {
    var picker = $(key + "Picker"), hex = $(key + "Hex"), pick = $(key + "Pick");
    var control;

    function set(value) {
      picker.value = value;
      hex.value = value.toUpperCase();
      hex.classList.remove("invalid");
      save();
    }

    // The swatch is a native color input: clicking it opens the color dialog.
    picker.addEventListener("click", function () { stopPicking(true); });
    picker.addEventListener("input", function () { set(picker.value); });
    picker.addEventListener("change", function () { set(picker.value); });
    hex.addEventListener("input", function () {
      var v = normalizeHex(hex.value);
      hex.classList.toggle("invalid", !v);
      if (v) { picker.value = v; save(); }
    });
    hex.addEventListener("blur", function () { set(picker.value); });

    pick.addEventListener("click", function (ev) {
      startPicking(control, ev.shiftKey ? "stroke" : "fill");
    });

    control = { get: function () { return picker.value; }, set: set, pick: pick };
    return control;
  }

  var from = bindColor("from");
  var to = bindColor("to");

  $("flip").addEventListener("click", function () {
    var a = from.get();
    from.set(to.get());
    to.set(a);
  });

  /* ---------- Settings ---------- */

  function readForm() {
    return {
      from: from.get(),
      to: to.get(),
      tolerance: Number($("tolerance").value),
      scope: document.querySelector('input[name="scope"]:checked').value,
      fills: $("fills").checked,
      strokes: $("strokes").checked,
      text: $("text").checked,
      exchange: $("exchange").checked,
      skipLocked: $("skipLocked").checked
    };
  }

  function save() {
    try { localStorage.setItem(STORAGE_KEY, JSON.stringify(readForm())); } catch (e) { /* ignore */ }
  }

  function load() {
    var s = null;
    try { s = JSON.parse(localStorage.getItem(STORAGE_KEY)); } catch (e) { /* ignore */ }
    s = s || {};
    from.set(normalizeHex(s.from || "") || "#ff0000");
    to.set(normalizeHex(s.to || "") || "#0000ff");
    if (typeof s.tolerance === "number") $("tolerance").value = s.tolerance;
    if (s.scope) {
      var radio = document.querySelector('input[name="scope"][value="' + s.scope + '"]');
      if (radio) radio.checked = true;
    }
    ["fills", "strokes", "text", "exchange", "skipLocked"].forEach(function (id) {
      if (typeof s[id] === "boolean") $(id).checked = s[id];
    });
    $("tolValue").textContent = $("tolerance").value;
  }

  $("tolerance").addEventListener("input", function () {
    $("tolValue").textContent = this.value;
  });
  document.querySelector("main").addEventListener("change", save);

  /* ---------- Swap ---------- */

  function showStatus(message, isError) {
    var el = $("status");
    el.textContent = message || "";
    el.classList.toggle("error", !!isError);
  }

  function plural(n, word) {
    return n + " " + word + (n === 1 ? "" : "s");
  }

  document.addEventListener("keydown", function (ev) {
    if (ev.key === "Escape" && picking) {
      stopPicking(true);
      showStatus("Picking cancelled.");
    }
  });
  window.addEventListener("beforeunload", function () { stopPicking(true); });

  $("swap").addEventListener("click", function () {
    stopPicking(true);
    var opts = readForm();
    if (!opts.fills && !opts.strokes) {
      showStatus("Turn on fills, strokes or both.", true);
      return;
    }
    var button = this;
    button.disabled = true;
    showStatus("Working…");

    callHost("ColorSwapper.swap(" + JSON.stringify(opts) + ")").then(function (res) {
      button.disabled = false;
      if (!res.ok) {
        showStatus(res.error, true);
        return;
      }
      var parts = [];
      if (res.paths) parts.push(plural(res.paths, "object"));
      if (res.chars) parts.push(plural(res.chars, "text character"));
      var msg = parts.length ? "Recolored " + parts.join(" and ") + "." : "No matching colors found.";
      if (res.skipped) msg += " Skipped " + res.skipped + " that couldn't be edited.";
      showStatus(msg);
    });
  });

  /* ---------- Start ---------- */

  load();
  applyTheme();
  if (cep) {
    try {
      cep.addEventListener("com.adobe.csxs.events.ThemeColorChanged", applyTheme);
    } catch (e) { /* older CEP: theme just won't live-update */ }
  }
})();
