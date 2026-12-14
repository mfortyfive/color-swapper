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
        if (v instanceof Array) {
            var items = [];
            for (var i = 0; i < v.length; i++) items.push(jsonValue(v[i]));
            return "[" + items.join(",") + "]";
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
        r.red = Math.round(rgb[0]);
        r.green = Math.round(rgb[1]);
        r.blue = Math.round(rgb[2]);
        return r;
    }

    function clamp(v, lo, hi) {
        return v < lo ? lo : (v > hi ? hi : v);
    }

    // Any solid color -> [c, m, y, k] in 0..100, or null.
    function colorToCmyk(color) {
        if (!color) return null;
        if (color.typename === "CMYKColor") return [color.cyan, color.magenta, color.yellow, color.black];
        if (color.typename === "GrayColor") return [0, 0, 0, color.gray];
        if (color.typename === "SpotColor" && color.spot.color.typename === "CMYKColor") {
            var base = color.spot.color, t = color.tint / 100;
            return [base.cyan * t, base.magenta * t, base.yellow * t, base.black * t];
        }
        var rgb = colorToRgb(color);
        if (!rgb) return null;
        return convertSample(ImageColorSpace.RGB, rgb, ImageColorSpace.CMYK, 4) || rgbToCmykNaive(rgb);
    }

    // [c, m, y, k] -> a color in the document's color mode.
    function makeColorFromCmyk(cmyk, doc) {
        if (doc.documentColorSpace === DocumentColorSpace.CMYK) {
            var c = new CMYKColor();
            c.cyan = cmyk[0];
            c.magenta = cmyk[1];
            c.yellow = cmyk[2];
            c.black = cmyk[3];
            return c;
        }
        var rgb = convertSample(ImageColorSpace.CMYK, cmyk, ImageColorSpace.RGB, 3) ||
            cmykToRgbNaive(cmyk[0], cmyk[1], cmyk[2], cmyk[3]);
        return makeColor(rgb, doc);
    }

    // [r, g, b] 0..255 -> [hue 0..360, saturation 0..100, brightness 0..100]
    function rgbToHsb(rgb) {
        var r = rgb[0] / 255, g = rgb[1] / 255, b = rgb[2] / 255;
        var max = Math.max(r, g, b), min = Math.min(r, g, b), d = max - min;
        var h = 0;
        if (d > 0) {
            if (max === r) h = ((g - b) / d) % 6;
            else if (max === g) h = (b - r) / d + 2;
            else h = (r - g) / d + 4;
            h *= 60;
            if (h < 0) h += 360;
        }
        return [h, max === 0 ? 0 : d / max * 100, max * 100];
    }

    function hsbToRgb(hsb) {
        var h = (((hsb[0] % 360) + 360) % 360) / 60;
        var s = hsb[1] / 100, v = hsb[2] / 100;
        var c = v * s, x = c * (1 - Math.abs(h % 2 - 1)), m = v - c;
        var rgb;
        switch (Math.floor(h)) {
            case 0: rgb = [c, x, 0]; break;
            case 1: rgb = [x, c, 0]; break;
            case 2: rgb = [0, c, x]; break;
            case 3: rgb = [0, x, c]; break;
            case 4: rgb = [x, 0, c]; break;
            default: rgb = [c, 0, x];
        }
        return [(rgb[0] + m) * 255, (rgb[1] + m) * 255, (rgb[2] + m) * 255];
    }

    function distance(p, q) {
        var dr = p[0] - q[0], dg = p[1] - q[1], db = p[2] - q[2];
        return Math.sqrt(dr * dr + dg * dg + db * db);
    }

    /* ---------- Changing colors in the artwork ---------- */

    // Sets obj[prop] to ctx.transform(color) unless that returns null.
    // Returns true when changed.
    function replaceOn(obj, prop, ctx) {
        var replacement;
        try {
            replacement = ctx.transform(obj[prop]);
        } catch (e) {
            return false;
        }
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

    function makeContext(opts, transform) {
        return {
            transform: transform,
            fills: opts.fills !== false,
            strokes: opts.strokes !== false,
            text: opts.text !== false,
            paths: 0,
            chars: 0,
            skipped: 0
        };
    }

    // Calls ctx.transform on every fill, stroke and text color in the scope
    // opts asks for. Returns an error message, or null on success.
    function visit(doc, opts, ctx) {
        if (!ctx.fills && !ctx.strokes) return "Turn on fills, strokes or both.";

        var i;
        if (opts.scope === "document") {
            var paths = doc.pathItems; // includes paths in groups and compound paths
            for (i = 0; i < paths.length; i++) {
                if (isEditable(paths[i])) processPath(paths[i], ctx);
            }
            if (ctx.text) {
                var frames = doc.textFrames;
                for (i = 0; i < frames.length; i++) {
                    if (isEditable(frames[i])) processText(frames[i].textRange, ctx);
                }
            }
        } else {
            var sel = doc.selection;
            if (sel && sel.typename === "TextRange") {
                if (sel.length === 0) return "Select some text or objects first.";
                processText(sel, ctx);
            } else {
                if (!sel || sel.length === 0) return "Select some objects first, or choose Whole document.";
                for (i = 0; i < sel.length; i++) walk(sel[i], ctx);
            }
        }
        return null;
    }

    // Applies transform(color) -> new color | null across the scope.
    // Returns the JSON result.
    function run(doc, opts, transform) {
        var ctx = makeContext(opts, transform);
        var error = visit(doc, opts, ctx);
        if (error) return fail(error);
        app.redraw();
        return toJSON({ ok: true, paths: ctx.paths, chars: ctx.chars, skipped: ctx.skipped });
    }

    function errorResult(e) {
        return fail(e.message + (e.line ? " (line " + e.line + ")" : ""));
    }

    /* ---------- Public API ---------- */

    /*
     * Replace mode. opts: {
     *   from: "#rrggbb", to: "#rrggbb",
     *   tolerance: 0..100 (percent of the largest RGB distance),
     *   scope: "selection" | "document", fills, strokes, text: booleans
     * }
     */
    function swap(opts) {
        try {
            if (app.documents.length === 0) return fail("No document is open.");
            var doc = app.activeDocument;

            var a = hexToRgb(opts.from), b = hexToRgb(opts.to);
            if (!a || !b) return fail("Enter both colors as #RRGGBB.");

            var target = makeColor(b, doc);
            // A floor of 1 absorbs rounding from CMYK/RGB conversion.
            var threshold = Math.max(1, (Number(opts.tolerance) || 0) * MAX_DIST / 100);

            return run(doc, opts, function (color) {
                var rgb = colorToRgb(color);
                return rgb && distance(rgb, a) <= threshold ? target : null;
            });
        } catch (e) {
            return errorResult(e);
        }
    }

    // Builds the Shift transform: adds d to each channel of the model.
    function shiftTransform(model, d, doc) {
        if (model === "cmyk") {
            return function (color) {
                var k = colorToCmyk(color);
                if (!k) return null;
                return makeColorFromCmyk([
                    clamp(k[0] + d[0], 0, 100),
                    clamp(k[1] + d[1], 0, 100),
                    clamp(k[2] + d[2], 0, 100),
                    clamp(k[3] + d[3], 0, 100)
                ], doc);
            };
        }
        if (model === "hsb") {
            return function (color) {
                var rgb = colorToRgb(color);
                if (!rgb) return null;
                var hsb = rgbToHsb(rgb);
                return makeColor(hsbToRgb([
                    hsb[0] + d[0], // hue wraps around
                    clamp(hsb[1] + d[1], 0, 100),
                    clamp(hsb[2] + d[2], 0, 100)
                ]), doc);
            };
        }
        return function (color) {
            var rgb = colorToRgb(color);
            if (!rgb) return null;
            return makeColor([
                clamp(rgb[0] + d[0], 0, 255),
                clamp(rgb[1] + d[1], 0, 255),
                clamp(rgb[2] + d[2], 0, 255)
            ], doc);
        };
    }

    /*
     * Shift mode. opts: {
     *   model: "rgb" | "cmyk" | "hsb",
     *   amounts: per-channel change (RGB -255..255; CMYK -100..100;
     *            HSB hue -180..180 degrees, saturation/brightness -100..100),
     *   scope, fills, strokes, text: as for swap
     * }
     */
    function parseShift(opts) {
        var model = opts.model === "cmyk" || opts.model === "hsb" ? opts.model : "rgb";
        var amounts = opts.amounts || [];
        var n = model === "cmyk" ? 4 : 3;
        var d = [], any = false;
        for (var i = 0; i < n; i++) {
            d[i] = Number(amounts[i]) || 0;
            if (d[i] !== 0) any = true;
        }
        return { model: model, d: d, any: any };
    }

    function shift(opts) {
        try {
            if (app.documents.length === 0) return fail("No document is open.");
            var doc = app.activeDocument;

            var s = parseShift(opts);
            if (!s.any) return fail("Move a slider first.");

            return run(doc, opts, shiftTransform(s.model, s.d, doc));
        } catch (e) {
            return errorResult(e);
        }
    }

    /* ---------- Shift preview ----------
     * collectColors() gathers the distinct solid colors in the scope once;
     * previewShift() then runs the Shift transform on just those, so the
     * panel can update the preview while a slider moves.
     */

    var MAX_PREVIEW = 32;
    var previewColors = []; // distinct solid colors, at most MAX_PREVIEW
    var previewTotal = 0;   // how many distinct colors there were in all

    // opts: { scope, fills, strokes, text }. Returns {ok, total}.
    function collectColors(opts) {
        try {
            previewColors = [];
            previewTotal = 0;
            if (app.documents.length === 0) return fail("No document is open.");

            var seen = {};
            var ctx = makeContext(opts, function (color) {
                if (!colorToRgb(color)) return null;
                var sig = signature(color);
                if (!seen[sig]) {
                    seen[sig] = true;
                    previewTotal++;
                    if (previewColors.length < MAX_PREVIEW) previewColors.push(color);
                }
                return null; // never changes anything
            });
            var error = visit(app.activeDocument, opts, ctx);
            if (error) return fail(error);
            return toJSON({ ok: true, total: previewTotal });
        } catch (e) {
            return errorResult(e);
        }
    }

    // opts: { model, amounts }. Returns {ok, before: [hex], after: [hex], total}.
    function previewShift(opts) {
        try {
            if (app.documents.length === 0) return fail("No document is open.");
            var s = parseShift(opts);
            var transform = shiftTransform(s.model, s.d, app.activeDocument);
            var before = [], after = [];
            for (var i = 0; i < previewColors.length; i++) {
                var rgb = colorToRgb(previewColors[i]);
                var shifted = s.any ? colorToRgb(transform(previewColors[i])) : rgb;
                before.push(rgbToHex(rgb));
                after.push(rgbToHex(shifted || rgb));
            }
            return toJSON({ ok: true, before: before, after: after, total: previewTotal });
        } catch (e) {
            return errorResult(e);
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
        shift: shift,
        collectColors: collectColors,
        previewShift: previewShift,
        pickColor: pickColor,
        beginPick: beginPick,
        pollPick: pollPick,
        cancelPick: cancelPick
    };
})();
