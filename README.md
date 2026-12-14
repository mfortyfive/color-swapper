# Color Swapper

An Illustrator panel (CEP extension) that replaces one color with another in the selection or across the whole document.

<p>
  <img src="docs/screenshots/replace.png" alt="Replace mode: Find and Replace colors with eyedroppers, tolerance, scope and Apply to options" width="260">
  <img src="docs/screenshots/shift.png" alt="Shift mode: HSB sliders with a before/after color preview" width="260">
</p>

## Features

The panel has two modes, switched with the tabs at the top: **Replace** swaps one color for another, and **Shift** moves every color by a set amount.

### Replace

- **Find / Replace colors**: click the swatch to choose a color in a color dialog, type a hex code, or click the eyedropper button and then click any color in your artwork (Shift-click the eyedropper to pick a stroke instead of a fill). Picking borrows Illustrator's Eyedropper tool and afterwards restores your selection, toolbar colors and the Selection tool. Click the eyedropper again or press Esc to cancel.
- **Tolerance**: also matches near colors (0% = exact, measured as distance in RGB).

### Shift

- Pick a color model, **RGB**, **CMYK** or **HSB**, and set how much to add to or subtract from each channel with the sliders or number fields: RGB −255 to +255, CMYK −100 to +100 percentage points, hue −180° to +180° (it wraps around the color wheel), saturation and brightness −100 to +100. Values stop at each channel's limits.
- **Preview**: a chip for each distinct color in the scope (up to 32), showing the current color on top and the shifted color below. It updates as you move the sliders, using the same math as the real shift. It reloads the colors when you switch to Shift, change Scope or Apply to, come back to the panel, or click **Refresh**.
- Double-click a slider to reset it to 0, or click **Reset** for all of them.
- Every solid color in the scope is shifted, not only one color.

### Both modes

- **Scope**: the current selection (including inside groups, compound paths and selected text) or the whole document.
- **Apply to**: fills, strokes and text characters, each switchable.
- Locked and hidden objects and layers are left alone when working on the whole document.
- Works in RGB and CMYK documents. RGB, CMYK, grayscale, Lab and spot colors are all read; changed colors are created in the document's color mode.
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
- A replaced or shifted spot or grayscale color becomes a process color.
- Large text frames are processed character by character, which can be slow.
- The whole swap is one undo step (Ctrl+Z).

## Distributing

```powershell
.\package.ps1
```

This builds `dist\ColorSwapper-<version>.zxp`, a signed package that installs without `PlayerDebugMode`:

- On first run it downloads Adobe's [ZXPSignCmd](https://github.com/Adobe-CEP/CEP-Resources/tree/master/ZXPSignCMD) into `tools\` and creates a self-signed certificate in `%USERPROFILE%\.colorswapper-signing`. **Back that folder up.** Updates must be signed with the same certificate.
- It copies only the panel's files (no `.debug`, scripts or docs) into `build\`, signs them with a timestamp, and verifies the signature.

To install the `.zxp`, use Adobe's installer that comes with Creative Cloud:

```powershell
& "C:\Program Files\Common Files\Adobe\Adobe Desktop Common\RemoteComponents\UPI\UnifiedPluginInstallerAgent\UnifiedPluginInstallerAgent.exe" /install ColorSwapper-1.0.zxp
```

On macOS: `/Library/Application\ Support/Adobe/Adobe\ Desktop\ Common/RemoteComponents/UPI/UnifiedPluginInstallerAgent/UnifiedPluginInstallerAgent.app/Contents/MacOS/UnifiedPluginInstallerAgent --install ColorSwapper-1.0.zxp`. A ZXP installer app such as ZXPInstaller also works.

## License

[MIT](LICENSE)
