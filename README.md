# margin

Click anywhere on a page in Chrome to leave a note for Claude Code.

- Drag across text or double-click a word to suggest an edit: the page shows it struck through with your replacement inline
- Works on any page: local HTML, localhost, live sites, canvases, maps and images
- Each note keeps the URL, click point, element selector, nearby text and a screenshot crop
- Notes reach the Claude session whose folder holds the page, or that claimed its URL
- Claude resolves a note with a reply you see on the page
- No server to keep running: Chrome starts a native-messaging host per note, which appends to `~/.margin/events.jsonl`

```sh
# chrome://extensions → Developer mode → Load unpacked → extension/
./install.sh <extension-id>
```

Then turn on "Allow access to file URLs" for margin. Alt+Shift+C toggles comment mode; Esc stops.

Ask Claude to check margin feedback when you want notes picked up.

Page text in a note is passed to Claude marked as untrusted. The overlay uses a closed shadow root and ignores synthetic events, so a page can't write notes.

macOS and Chrome only. `npm test` runs the native-messaging and MCP contract tests.
