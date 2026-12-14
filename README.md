# Color Swapper

An Illustrator panel (CEP extension) that replaces one color with another in the selection or across the whole document.

## Features

- **Find / Replace colors**: click the swatch to choose a color in a color dialog, type a hex code, or click the eyedropper button and then click any color in your artwork (Shift-click the eyedropper to pick a stroke instead of a fill). Picking borrows Illustrator's Eyedropper tool and afterwards restores your selection, toolbar colors and the Selection tool. Click the eyedropper again or press Esc to cancel.
- **Tolerance**: also matches near colors (0% = exact, measured as distance in RGB).
- **Scope**: the current selection (including inside groups, compound paths and selected text) or the whole document.
- **Apply to**: fills, strokes and text characters, each switchable.
- **Exchange both ways**: Find becomes Replace and Replace becomes Find in one pass.
- **Skip locked & hidden** objects and layers when working on the whole document.
- Works in RGB and CMYK documents. RGB, CMYK, grayscale, Lab and spot colors are all matched; the new color is created in the document's color mode.
- Follows Illustrator's light/dark UI theme and remembers your last settings.

## Install (development)

Requires Illustrator CC 2019 or later.

```powershell
.\install.ps1
```

This enables `PlayerDebugMode` (needed for unsigned panels) and links this folder into `%APPDATA%\Adobe\CEP\extensions\color-swapper`. Restart Illustrator and open **Window > Extensions > Color Swapper**.

To remove it: `.\install.ps1 -Uninstall`.

## Developing

| File | Role |
| --- | --- |
| [CSXS/manifest.xml](CSXS/manifest.xml) | Extension manifest: host app, version range, panel size |
| [index.html](index.html), [css/styles.css](css/styles.css), [js/main.js](js/main.js) | Panel UI |
| [jsx/hostscript.jsx](jsx/hostscript.jsx) | ExtendScript that runs inside Illustrator and changes the colors |
| [.debug](.debug) | Enables remote debugging on port 8088 |

- After changing the HTML/JS, close and reopen the panel. After changing the `.jsx`, restart Illustrator (it's loaded once at startup).
- To debug the panel, open `http://localhost:8088` in Chrome while the panel is open.
- The `.jsx` is ES3 (no `let`, `const`, `JSON`, arrow functions).

## Limitations

- Gradients, patterns, symbols' contents, placed images and live effects aren't changed.
- A replaced spot color becomes a process color.
- Large text frames are processed character by character, which can be slow.
- The whole swap is one undo step (Ctrl+Z).

## Distributing

To share it with others, the extension must be signed and packaged as a `.zxp` with Adobe's [ZXPSignCmd](https://github.com/Adobe-CEP/CEP-Resources/tree/master/ZXPSignCMD); users then install it with a ZXP installer, without needing `PlayerDebugMode`.
