# Changelog

## Unreleased

### Changed

- A request the model fails or declines now uses its credits, or one Pro description, even when no description is returned. Busy responses that the plugin retries are still free.

### Fixed

- The usage count now updates when a failed request uses credits.
- Usage now refreshes automatically after a temporary service error. If it still can’t load after checkout, choose **Retry usage** to see your allowance while the plugin stays open.

## Version 4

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
