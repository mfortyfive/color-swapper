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

  function bindColor(key) {
    var picker = $(key + "Picker"), hex = $(key + "Hex"), pick = $(key + "Pick");

    function set(value) {
      picker.value = value;
      hex.value = value.toUpperCase();
      hex.classList.remove("invalid");
      save();
    }

    picker.addEventListener("input", function () { set(picker.value); });
    hex.addEventListener("input", function () {
      var v = normalizeHex(hex.value);
      hex.classList.toggle("invalid", !v);
      if (v) { picker.value = v; save(); }
    });
    hex.addEventListener("blur", function () { set(picker.value); });

    pick.addEventListener("click", function (ev) {
      var which = ev.shiftKey ? "stroke" : "fill";
      callHost('ColorSwapper.pickColor("' + which + '")').then(function (res) {
        if (res.ok) {
          set(res.hex);
          showStatus("Picked " + which + " " + res.hex.toUpperCase() + ".");
        } else {
          showStatus(res.error, true);
        }
      });
    });

    return { get: function () { return picker.value; }, set: set };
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

  $("swap").addEventListener("click", function () {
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
