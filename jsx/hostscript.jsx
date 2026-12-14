/*
 * Color Swapper: ExtendScript side.
 * Runs inside Illustrator. The panel calls ColorSwapper.swap(...) and
 * ColorSwapper.pickColor(...) through CEP's evalScript, and every function
 * returns a JSON string (ExtendScript has no built-in JSON object).
 *
 * ExtendScript is ES3: no let/const, no Array#indexOf, no JSON.
 */

var ColorSwapper = (function () {
    // Largest possible distance between two RGB colors: sqrt(3 * 255^2).
    var MAX_DIST = 441.6729559300637;

    /* ---------- JSON output ---------- */

    function jsonValue(v) {
        if (v === null || v === undefined) return "null";
        if (typeof v === "number") return isFinite(v) ? String(v) : "null";
        if (typeof v === "boolean") return String(v);
        if (typeof v === "string") {
            return '"' + v.replace(/\\/g, "\\\\")
                          .replace(/"/g, '\\"')
                          .replace(/\n/g, "\\n")
                          .replace(/\r/g, "\\r")
                          .replace(/\t/g, "\\t") + '"';
        }
        return toJSON(v);
    }

    function toJSON(obj) {
        var parts = [];
        for (var k in obj) {
            if (obj.hasOwnProperty(k)) parts.push('"' + k + '":' + jsonValue(obj[k]));
        }
        return "{" + parts.join(",") + "}";
    }

    function fail(message) {
        return toJSON({ ok: false, error: message });
    }

    /* ---------- Color conversion ---------- */

    function hexToRgb(hex) {
        var m = /^#?([0-9a-f]{6})$/i.exec(String(hex));
        if (!m) return null;
        var n = parseInt(m[1], 16);
        return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
    }

    function rgbToHex(rgb) {
        var s = "#";
        for (var i = 0; i < 3; i++) {
            var v = Math.max(0, Math.min(255, Math.round(rgb[i])));
            s += (v < 16 ? "0" : "") + v.toString(16);
        }
        return s;
    }

    // Uses Illustrator's color management when available; null on failure.
    function convertSample(fromSpace, values, toSpace, expectedLength) {
        try {
            var out = app.convertSampleColor(fromSpace, values, toSpace, ColorConvertPurpose.defaultpurpose);
            if (!out || out.length !== expectedLength) return null;
            return out;
        } catch (e) {
            return null;
        }
    }

    function cmykToRgbNaive(c, m, y, k) {
        return [
            255 * (1 - c / 100) * (1 - k / 100),
            255 * (1 - m / 100) * (1 - k / 100),
            255 * (1 - y / 100) * (1 - k / 100)
        ];
    }

    function rgbToCmykNaive(rgb) {
        var r = rgb[0] / 255, g = rgb[1] / 255, b = rgb[2] / 255;
        var k = 1 - Math.max(r, g, b);
        if (k >= 1) return [0, 0, 0, 100];
        return [
            (1 - r - k) / (1 - k) * 100,
            (1 - g - k) / (1 - k) * 100,
            (1 - b - k) / (1 - k) * 100,
            k * 100
        ];
    }

    // Any solid Illustrator color -> [r, g, b] in 0..255, or null for
    // NoColor, gradients, patterns and anything else that isn't solid.
    function colorToRgb(color) {
        if (!color) return null;
        switch (color.typename) {
            case "RGBColor":
                return [color.red, color.green, color.blue];
            case "CMYKColor":
                return convertSample(ImageColorSpace.CMYK,
                        [color.cyan, color.magenta, color.yellow, color.black],
                        ImageColorSpace.RGB, 3) ||
                    cmykToRgbNaive(color.cyan, color.magenta, color.yellow, color.black);
            case "GrayColor":
                var v = 255 * (1 - color.gray / 100);
                return [v, v, v];
            case "LabColor":
                return convertSample(ImageColorSpace.LAB, [color.l, color.a, color.b], ImageColorSpace.RGB, 3);
            case "SpotColor":
                var base = colorToRgb(color.spot.color);
                if (!base) return null;
                var t = color.tint / 100;
                return [
                    255 - (255 - base[0]) * t,
                    255 - (255 - base[1]) * t,
                    255 - (255 - base[2]) * t
                ];
            default:
                return null;
        }
    }

    // Builds a color object in the document's color mode.
    function makeColor(rgb, doc) {
        if (doc.documentColorSpace === DocumentColorSpace.CMYK) {
            var cmyk = convertSample(ImageColorSpace.RGB, rgb, ImageColorSpace.CMYK, 4) || rgbToCmykNaive(rgb);
            var c = new CMYKColor();
            c.cyan = cmyk[0];
            c.magenta = cmyk[1];
            c.yellow = cmyk[2];
            c.black = cmyk[3];
            return c;
        }
        var r = new RGBColor();
        r.red = rgb[0];
        r.green = rgb[1];
        r.blue = rgb[2];
        return r;
    }

    function distance(p, q) {
        var dr = p[0] - q[0], dg = p[1] - q[1], db = p[2] - q[2];
        return Math.sqrt(dr * dr + dg * dg + db * db);
    }

    /* ---------- Replacing ---------- */

    // Returns the replacement color for rgb, or null if it doesn't match.
    function match(rgb, ctx) {
        var da = distance(rgb, ctx.a);
        if (ctx.exchange) {
            var db = distance(rgb, ctx.b);
            if (db <= ctx.threshold && db < da) return ctx.colorA;
        }
        return da <= ctx.threshold ? ctx.colorB : null;
    }

    // Replaces obj[prop] if it matches. Returns true when changed.
    function replaceOn(obj, prop, ctx) {
        var rgb;
        try {
            rgb = colorToRgb(obj[prop]);
        } catch (e) {
            return false;
        }
        if (!rgb) return false;
        var replacement = match(rgb, ctx);
        if (!replacement) return false;
        try {
            obj[prop] = replacement;
            return true;
        } catch (e2) {
            ctx.skipped++;
            return false;
        }
    }

    function processPath(path, ctx) {
        var changed = false;
        if (ctx.fills && path.filled && replaceOn(path, "fillColor", ctx)) changed = true;
        if (ctx.strokes && path.stroked && replaceOn(path, "strokeColor", ctx)) changed = true;
        if (changed) ctx.paths++;
    }

    function processText(range, ctx) {
        if (!ctx.text) return;
        var chars = range.characters;
        for (var i = 0; i < chars.length; i++) {
            var attrs = chars[i].characterAttributes;
            var changed = false;
            if (ctx.fills && replaceOn(attrs, "fillColor", ctx)) changed = true;
            if (ctx.strokes && replaceOn(attrs, "strokeColor", ctx)) changed = true;
            if (changed) ctx.chars++;
        }
    }

    // Recursively processes a selected page item.
    function walk(item, ctx) {
        var i;
        switch (item.typename) {
            case "PathItem":
                processPath(item, ctx);
                break;
            case "CompoundPathItem":
                for (i = 0; i < item.pathItems.length; i++) processPath(item.pathItems[i], ctx);
                break;
            case "GroupItem":
                for (i = 0; i < item.pageItems.length; i++) walk(item.pageItems[i], ctx);
                break;
            case "TextFrame":
                processText(item.textRange, ctx);
                break;
        }
    }

    // False if the item, or any group or layer above it, is locked or hidden.
    function isEditable(item) {
        try {
            var p = item;
            while (p && p.typename !== "Document") {
                if (p.typename === "Layer") {
                    if (p.locked || !p.visible) return false;
                } else if (p.locked || p.hidden) {
                    return false;
                }
                p = p.parent;
            }
        } catch (e) {
            // Some parents (e.g. stories) don't expose these; treat as editable.
        }
        return true;
    }

    /* ---------- Public API ---------- */

    /*
     * opts: {
     *   from: "#rrggbb", to: "#rrggbb",
     *   tolerance: 0..100 (percent of the largest RGB distance),
     *   scope: "selection" | "document",
     *   fills, strokes, text, exchange, skipLocked: booleans
     * }
     */
    function swap(opts) {
        try {
            if (app.documents.length === 0) return fail("No document is open.");
            var doc = app.activeDocument;

            var a = hexToRgb(opts.from), b = hexToRgb(opts.to);
            if (!a || !b) return fail("Enter both colors as #RRGGBB.");

            var ctx = {
                a: a,
                b: b,
                colorA: makeColor(a, doc),
                colorB: makeColor(b, doc),
                // A floor of 1 absorbs rounding from CMYK/RGB conversion.
                threshold: Math.max(1, (Number(opts.tolerance) || 0) * MAX_DIST / 100),
                exchange: !!opts.exchange,
                fills: opts.fills !== false,
                strokes: opts.strokes !== false,
                text: opts.text !== false,
                paths: 0,
                chars: 0,
                skipped: 0
            };
            if (!ctx.fills && !ctx.strokes) return fail("Turn on fills, strokes or both.");

            var i;
            if (opts.scope === "document") {
                var skipLocked = opts.skipLocked !== false;
                var paths = doc.pathItems; // includes paths in groups and compound paths
                for (i = 0; i < paths.length; i++) {
                    if (!skipLocked || isEditable(paths[i])) processPath(paths[i], ctx);
                }
                if (ctx.text) {
                    var frames = doc.textFrames;
                    for (i = 0; i < frames.length; i++) {
                        if (!skipLocked || isEditable(frames[i])) processText(frames[i].textRange, ctx);
                    }
                }
            } else {
                var sel = doc.selection;
                if (sel && sel.typename === "TextRange") {
                    if (sel.length === 0) return fail("Select some text or objects first.");
                    processText(sel, ctx);
                } else {
                    if (!sel || sel.length === 0) return fail("Select some objects first, or choose Whole document.");
                    for (i = 0; i < sel.length; i++) walk(sel[i], ctx);
                }
            }

            app.redraw();
            return toJSON({ ok: true, paths: ctx.paths, chars: ctx.chars, skipped: ctx.skipped });
        } catch (e) {
            return fail(e.message + (e.line ? " (line " + e.line + ")" : ""));
        }
    }

    // First object in a selected item that carries a color of its own.
    function firstColorable(item) {
        var i, found;
        switch (item.typename) {
            case "PathItem":
                return item;
            case "CompoundPathItem":
                return item.pathItems.length ? item.pathItems[0] : null;
            case "GroupItem":
                for (i = 0; i < item.pageItems.length; i++) {
                    found = firstColorable(item.pageItems[i]);
                    if (found) return found;
                }
                return null;
            case "TextFrame":
                return item.textRange.characters.length ? item.textRange.characters[0].characterAttributes : null;
            default:
                return null;
        }
    }

    // which: "fill" | "stroke". Returns the selected object's color as hex.
    function pickColor(which) {
        try {
            if (app.documents.length === 0) return fail("No document is open.");
            var sel = app.activeDocument.selection;
            var target = null;

            if (sel && sel.typename === "TextRange") {
                target = sel.length ? sel.characters[0].characterAttributes : sel.characterAttributes;
            } else if (sel && sel.length) {
                for (var i = 0; i < sel.length && !target; i++) target = firstColorable(sel[i]);
            } else {
                return fail("Select an object to pick its color.");
            }
            if (!target) return fail("Select a path or text to pick its color.");

            var prop = which === "stroke" ? "strokeColor" : "fillColor";
            var rgb = colorToRgb(target[prop]);
            if (!rgb) return fail("That object's " + which + " isn't a solid color.");
            return toJSON({ ok: true, hex: rgbToHex(rgb) });
        } catch (e) {
            return fail(e.message);
        }
    }

    /* ---------- Eyedropper picking ----------
     * A panel can't see clicks on the canvas, so picking borrows
     * Illustrator's Eyedropper tool: with nothing selected, clicking a color
     * with it sets the document's default fill and stroke. beginPick() clears
     * the selection, sets those defaults to marker colors and switches to the
     * Eyedropper; the panel then calls pollPick() until they change, and
     * endPick() puts the selection, defaults and tool back.
     */

    var pickState = null;

    function signature(color) {
        if (!color) return "none";
        var rgb = colorToRgb(color);
        return color.typename + ":" + (rgb ? [Math.round(rgb[0]), Math.round(rgb[1]), Math.round(rgb[2])].join(",") : "");
    }

    function rgbColor(r, g, b) {
        var c = new RGBColor();
        c.red = r;
        c.green = g;
        c.blue = b;
        return c;
    }

    function selectTool(name) {
        try {
            app.selectTool(name);
            return true;
        } catch (e) {
            return false;
        }
    }

    function endPick() {
        var s = pickState;
        pickState = null;
        if (!s) return;
        var doc = s.doc;
        // Deselect before restoring defaults, or they'd be applied to the selection.
        try { doc.selection = null; } catch (e1) {}
        try { doc.defaultFillColor = s.fill; } catch (e2) {}
        try { doc.defaultStrokeColor = s.stroke; } catch (e3) {}
        try { doc.defaultFilled = s.filled; } catch (e4) {}
        try { doc.defaultStroked = s.stroked; } catch (e5) {}
        try { if (s.selection.length) doc.selection = s.selection; } catch (e6) {}
        selectTool("Adobe Select Tool");
    }

    function beginPick() {
        try {
            if (pickState) endPick();
            if (app.documents.length === 0) return fail("No document is open.");
            var doc = app.activeDocument;

            var saved = [];
            var sel = doc.selection;
            if (sel && sel.typename !== "TextRange") {
                for (var i = 0; i < sel.length; i++) saved.push(sel[i]);
            }

            // Deselect before reading the defaults: with several objects
            // selected they report mixed values, and reading them throws.
            doc.selection = null;

            pickState = {
                doc: doc,
                selection: saved,
                fill: doc.defaultFillColor,
                stroke: doc.defaultStrokeColor,
                filled: doc.defaultFilled,
                stroked: doc.defaultStroked
            };
            // Unlikely marker colors, so any click with the eyedropper changes them.
            doc.defaultFillColor = rgbColor(1, 2, 3);
            doc.defaultStrokeColor = rgbColor(3, 2, 1);
            pickState.fillSig = signature(doc.defaultFillColor);
            pickState.strokeSig = signature(doc.defaultStrokeColor);

            var toolOk = selectTool("Adobe Eyedropper Tool");
            app.redraw();
            return toJSON({ ok: true, tool: toolOk });
        } catch (e) {
            // pickState is null if the failure came before the defaults were saved.
            if (pickState) {
                endPick();
            } else {
                try { if (saved && saved.length) doc.selection = saved; } catch (e2) {}
            }
            return fail(e.message + (e.line ? " (line " + e.line + ")" : ""));
        }
    }

    // which: "fill" | "stroke". Returns {ok, done[, hex]}.
    function pollPick(which) {
        if (!pickState) return fail("Picking was cancelled.");
        try {
            var doc = pickState.doc;
            var fill = doc.defaultFillColor, stroke = doc.defaultStrokeColor;
            if (signature(fill) === pickState.fillSig && signature(stroke) === pickState.strokeSig) {
                return toJSON({ ok: true, done: false });
            }
            var rgb = colorToRgb(which === "stroke" ? stroke : fill);
            endPick();
            if (!rgb) return fail("That " + which + " isn't a solid color.");
            return toJSON({ ok: true, done: true, hex: rgbToHex(rgb) });
        } catch (e) {
            endPick();
            return fail(e.message);
        }
    }

    function cancelPick() {
        endPick();
        return toJSON({ ok: true });
    }

    return {
        swap: swap,
        pickColor: pickColor,
        beginPick: beginPick,
        pollPick: pollPick,
        cancelPick: cancelPick
    };
})();
