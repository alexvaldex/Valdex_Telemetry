# Changelog

## 1.2.1 - Flight lock and layout fixes

**If you fly with "Flight (Locked)" mode, update.** In 1.2.0, widgets could still be dragged while that mode was on. They now stay put.

### Fixed
- Widgets no longer move in Flight (Locked) mode.
- Dashboard rows are the intended height. In 1.2.0 they were about five times too tall, which made dashboards very long.
- The mission clock is no longer cut off in narrower windows.

### Changed
- Widget names are always visible. With a mouse, widget controls appear when you point at a widget. Drag the dotted grip to move it in Build Mode.
- The smallest interface text is larger.
- Fonts now ship with the app, so it no longer contacts Google when it starts.
- The Settings option for your own tutorials site is gone.

### Security
- The desktop app now runs only the scripts it ships with, and limits which outside services it can contact. Spectator mode can still connect to any WebSocket address you enter.
- Updated npm packages with known vulnerabilities.

### After you update
Saved dashboards will look shorter. If you resized widgets in 1.2.0, you may need to resize them again or pick a template under **Dashboard templates** in Settings. Recorded flights are not affected.

Device and field validation are still pending.
