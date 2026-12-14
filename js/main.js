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

  /* ---------- Modes: Replace / Shift ---------- */

  // Channels per color model for Shift mode. Amounts are added to each color.
  var MODELS = {
    rgb: [
      { name: "R", title: "Red", min: -255, max: 255, unit: "" },
      { name: "G", title: "Green", min: -255, max: 255, unit: "" },
      { name: "B", title: "Blue", min: -255, max: 255, unit: "" }
    ],
    cmyk: [
      { name: "C", title: "Cyan", min: -100, max: 100, unit: "%" },
      { name: "M", title: "Magenta", min: -100, max: 100, unit: "%" },
      { name: "Y", title: "Yellow", min: -100, max: 100, unit: "%" },
      { name: "K", title: "Black", min: -100, max: 100, unit: "%" }
    ],
    hsb: [
      { name: "H", title: "Hue", min: -180, max: 180, unit: "\u00b0" },
      { name: "S", title: "Saturation", min: -100, max: 100, unit: "%" },
      { name: "B", title: "Brightness", min: -100, max: 100, unit: "%" }
    ]
  };

  var mode = "replace";
  var model = "rgb";
  var amounts = { rgb: [0, 0, 0], cmyk: [0, 0, 0, 0], hsb: [0, 0, 0] };
  var loading = false;
  var tabs = Array.prototype.slice.call(document.querySelectorAll(".tab"));
  var modelButtons = Array.prototype.slice.call(document.querySelectorAll("#modelSwitch button"));

  function setMode(m) {
    mode = m === "shift" ? "shift" : "replace";
    tabs.forEach(function (tab) {
      tab.setAttribute("aria-selected", String(tab.getAttribute("data-mode") === mode));
    });
    $("replacePane").hidden = mode !== "replace";
    $("shiftPane").hidden = mode !== "shift";
    $("apply").textContent = mode === "shift" ? "Shift colors" : "Swap colors";
    if (mode === "shift") {
      stopPicking(true);
      refreshPreview();
    }
    showStatus("");
    save();
  }

  function setModel(m) {
    model = MODELS[m] ? m : "rgb";
    modelButtons.forEach(function (b) {
      b.setAttribute("aria-checked", String(b.getAttribute("data-model") === model));
    });
    renderSliders();
    save();
    schedulePreview();
  }

  // Whole number within [min, max], or null while the field is mid-edit.
  function parseAmount(value, ch) {
    if (value === "" || value === "-") return null;
    var n = Math.round(Number(value));
    if (isNaN(n)) return null;
    return Math.max(ch.min, Math.min(ch.max, n));
  }

  function renderSliders() {
    var box = $("sliders");
    box.innerHTML = "";
    MODELS[model].forEach(function (ch, i) {
      var id = "shift-" + model + "-" + i;
      var row = document.createElement("div");
      row.className = "slider-row";
      row.innerHTML =
        '<label for="' + id + '" title="' + ch.title + '">' + ch.name + "</label>" +
        '<input type="range" id="' + id + '" min="' + ch.min + '" max="' + ch.max + '" step="1"' +
        ' title="' + ch.title + ' (double-click to reset)">' +
        '<input type="number" min="' + ch.min + '" max="' + ch.max + '" step="1" aria-label="' + ch.title + ' amount">' +
        '<span class="unit">' + ch.unit + "</span>";
      var range = row.children[1], num = row.children[2];
      range.value = num.value = amounts[model][i];

      function setValue(v) {
        amounts[model][i] = v;
        range.value = v;
        num.value = v;
        save();
        schedulePreview();
      }

      range.addEventListener("input", function () { setValue(Number(range.value)); });
      range.addEventListener("dblclick", function () { setValue(0); });
      num.addEventListener("input", function () {
        var v = parseAmount(num.value, ch);
        if (v !== null) {
          amounts[model][i] = v;
          range.value = v;
          save();
          schedulePreview();
        }
      });
      num.addEventListener("change", function () { num.value = amounts[model][i]; });
      box.appendChild(row);
    });
  }

  tabs.forEach(function (tab) {
    tab.addEventListener("click", function () { setMode(tab.getAttribute("data-mode")); });
  });
  modelButtons.forEach(function (b) {
    b.addEventListener("click", function () { setModel(b.getAttribute("data-model")); });
  });
  $("resetShift").addEventListener("click", function () {
    amounts[model] = MODELS[model].map(function () { return 0; });
    renderSliders();
    save();
    schedulePreview();
  });

  /* ---------- Shift preview ----------
   * The host collects the distinct colors in the scope once (refreshPreview),
   * then shifts just those on every slider move (schedulePreview), so the
   * preview matches exactly what Shift colors will do.
   */

  var preview = { loaded: false, busy: false, again: false, timer: null };

  function showPreviewMessage(message) {
    var box = $("previewChips");
    box.innerHTML = "";
    var p = document.createElement("p");
    p.className = "preview-empty";
    p.textContent = message;
    box.appendChild(p);
    $("previewInfo").textContent = "";
  }

  function renderChips(res) {
    var box = $("previewChips");
    box.innerHTML = "";
    res.before.forEach(function (before, i) {
      var after = res.after[i];
      var chip = document.createElement("div");
      chip.className = "chip";
      chip.title = before.toUpperCase() + " \u2192 " + after.toUpperCase();
      var top = document.createElement("span");
      var bottom = document.createElement("span");
      top.style.background = before;
      bottom.style.background = after;
      chip.appendChild(top);
      chip.appendChild(bottom);
      box.appendChild(chip);
    });
    $("previewInfo").textContent = res.total > res.before.length
      ? res.before.length + " of " + res.total + " colors"
      : plural(res.total, "color");
  }

  // Reloads the colors to preview from the current selection or document.
  function refreshPreview() {
    if (mode !== "shift") return;
    var f = readForm();
    var opts = { scope: f.scope, fills: f.fills, strokes: f.strokes, text: f.text };
    callHost("ColorSwapper.collectColors(" + JSON.stringify(opts) + ")").then(function (res) {
      preview.loaded = !!(res.ok && res.total);
      if (!res.ok) {
        showPreviewMessage(res.error);
      } else if (!res.total) {
        showPreviewMessage("No solid colors to preview.");
      } else {
        runPreview();
      }
    });
  }

  function schedulePreview() {
    if (!preview.loaded || mode !== "shift") return;
    clearTimeout(preview.timer);
    preview.timer = setTimeout(runPreview, 30);
  }

  // One request at a time; moves made meanwhile are sent when it returns.
  function runPreview() {
    if (preview.busy) {
      preview.again = true;
      return;
    }
    preview.busy = true;
    var opts = { model: model, amounts: amounts[model] };
    callHost("ColorSwapper.previewShift(" + JSON.stringify(opts) + ")").then(function (res) {
      preview.busy = false;
      if (res.ok) renderChips(res);
      else showPreviewMessage(res.error);
      if (preview.again) {
        preview.again = false;
        runPreview();
      }
    });
  }

  $("refreshPreview").addEventListener("click", refreshPreview);
  // The selection may have changed while you were working in Illustrator.
  window.addEventListener("focus", refreshPreview);

  /* ---------- Settings ---------- */

  function readForm() {
    return {
      mode: mode,
      model: model,
      amounts: amounts,
      from: from.get(),
      to: to.get(),
      tolerance: Number($("tolerance").value),
      scope: document.querySelector('input[name="scope"]:checked').value,
      fills: $("fills").checked,
      strokes: $("strokes").checked,
      text: $("text").checked
    };
  }

  function save() {
    if (loading) return;
    try { localStorage.setItem(STORAGE_KEY, JSON.stringify(readForm())); } catch (e) { /* ignore */ }
  }

  function load() {
    var s = null;
    try { s = JSON.parse(localStorage.getItem(STORAGE_KEY)); } catch (e) { /* ignore */ }
    s = s || {};
    loading = true;
    from.set(normalizeHex(s.from || "") || "#ff0000");
    to.set(normalizeHex(s.to || "") || "#0000ff");
    if (typeof s.tolerance === "number") $("tolerance").value = s.tolerance;
    if (s.scope) {
      var radio = document.querySelector('input[name="scope"][value="' + s.scope + '"]');
      if (radio) radio.checked = true;
    }
    ["fills", "strokes", "text"].forEach(function (id) {
      if (typeof s[id] === "boolean") $(id).checked = s[id];
    });
    $("tolValue").textContent = $("tolerance").value;
    if (s.amounts) {
      Object.keys(MODELS).forEach(function (m) {
        var a = s.amounts[m];
        if (Array.isArray(a) && a.length === MODELS[m].length) {
          amounts[m] = a.map(function (v, i) { return parseAmount(v, MODELS[m][i]) || 0; });
        }
      });
    }
    setModel(s.model);
    setMode(s.mode);
    loading = false;
  }

  $("tolerance").addEventListener("input", function () {
    $("tolValue").textContent = this.value;
  });
  document.querySelector("main").addEventListener("change", function (ev) {
    save();
    var t = ev.target;
    if (t.name === "scope" || t.id === "fills" || t.id === "strokes" || t.id === "text") refreshPreview();
  });

  /* ---------- Apply ---------- */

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

  $("apply").addEventListener("click", function () {
    stopPicking(true);
    var f = readForm();
    if (!f.fills && !f.strokes) {
      showStatus("Turn on fills, strokes or both.", true);
      return;
    }
    var shared = { scope: f.scope, fills: f.fills, strokes: f.strokes, text: f.text };
    var script, none;
    if (mode === "shift") {
      var a = amounts[model];
      if (a.every(function (v) { return v === 0; })) {
        showStatus("Move a slider first.", true);
        return;
      }
      shared.model = model;
      shared.amounts = a;
      script = "ColorSwapper.shift(" + JSON.stringify(shared) + ")";
      none = "No solid colors found.";
    } else {
      shared.from = f.from;
      shared.to = f.to;
      shared.tolerance = f.tolerance;
      script = "ColorSwapper.swap(" + JSON.stringify(shared) + ")";
      none = "No matching colors found.";
    }

    var button = this;
    button.disabled = true;
    showStatus("Working\u2026");

    callHost(script).then(function (res) {
      button.disabled = false;
      if (!res.ok) {
        showStatus(res.error, true);
        return;
      }
      var parts = [];
      if (res.paths) parts.push(plural(res.paths, "object"));
      if (res.chars) parts.push(plural(res.chars, "text character"));
      var msg = parts.length ? "Recolored " + parts.join(" and ") + "." : none;
      if (res.skipped) msg += " Skipped " + res.skipped + " that couldn't be edited.";
      showStatus(msg);
      if (mode === "shift") refreshPreview();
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
