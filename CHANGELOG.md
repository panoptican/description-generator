# Changelog

## Version 6 — 2026-12-23

### Changed

- Failed or declined requests now use credits (or one description on Pro), even when you don’t get a description back. If the service is busy, the plugin tries again and those extra attempts are free.

### Fixed

- The usage count now updates right away when a failed request uses credits.
- The usage count now recovers by itself after a temporary service error. If it still can’t load, choose **Retry usage**.
- The usage count now shows the pointer cursor when you can click it to upgrade.
- People on the same network no longer share a single limit of 60 requests per minute. Each person now has their own.

## Version 5 — 2026-12-10

### Fixed

- After checkout, the plugin now retries loading your usage if the service is temporarily unavailable. If it still can’t load, choose **Retry usage** without reopening the plugin.

## Version 4 — 2026-12-10

### Added

- Try Description Generator on sample components, variants, and icons in the new [Late Fee Video Club playground](https://www.figma.com/community/file/1712766902346367332).

### Changed

- Settings now uses pill-shaped tabs and rounded checkboxes. Help text in Preferences lines up with each checkbox label.

### Fixed

- Long prompts now show five full lines in the Prompts tab. Previously, the field showed only part of a sixth line.

## Version 3 — 2026-09-15

### Changed

- Free plans now use credits: text-only requests cost 1 credit; requests containing an image cost 2. Pro image requests remain 1 monthly description.
- Reduced the plugin window width from 675px to 608px for a more compact layout.
- Updated usage messaging throughout the interface to explain credit costs.

### Fixed

- Icon mode can now be turned back on after being disabled for a detected icon.
- Failed image generations restore the full two-credit reservation.

## Version 2 — 2026-09-10

### Changed

- Switch to publisher managed workflow.

## Version 1 — 2026-09-07

- Initial release.
