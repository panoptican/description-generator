# Description Generator

Description Generator shows you which Figma components still need descriptions. Write them in one list, or let AI draft them from component names, properties, and variant details. You can describe one component at a time or fill in what’s missing across a whole file.

[Open the Figma plugin](https://www.figma.com/community/plugin/1678669904810665842) · [Try the playground](https://www.figma.com/community/file/1712766902346367332) · [Report a bug](https://github.com/panoptican/description-generator/issues/new?template=bug.yml)

![A rental slip for The Moth from Mars beside its description in the plugin. The draft explains that the slip shows the film title, rental number, and return date.](release/assets/plugin-carousel/02-generate-and-edit.png)

## Try it at the video counter

1. Duplicate the Late Fee Video Club playground. Open the page with the rental counter and run **Description Generator → This page**. A red dashed outline marks each example on the canvas.
2. Open **Rental slip** in the plugin and click **Generate description**. The plugin writes the draft directly to the component. Edit a word in the same row. Your change saves automatically.
3. Open **Tape status**. In the menu beside **Generate description**, choose **Set + 2 variants**. This describes the set and both states, replacing the existing **On shelf** note. Compare the new wording for **On shelf** and **Checked out**.
4. Open **Icon / Play** and click **Generate description** with icon mode on. The description now lists search terms for the play button.

## Using it in your own file

Choose **This page** to work on the current page or **Entire file** to see components grouped by page. Search by component name, page name, or property.

Use **Fill** to generate only the missing descriptions. To rewrite existing descriptions in a batch, turn on **Overwrite existing descriptions when generating all** in Settings, then use **Replace**. Generating directly from a row replaces its description even when that setting is off.

When you generate, the plugin’s service sends your prompt and component details to Google Gemini. You can write your own instructions under **Settings → Prompts** and include a component image for visual context. Icon mode tries to include an image automatically. The service keeps no copy of prompts, images, or descriptions. [Privacy policy](PRIVACY.md)

The free plan gives each Figma user 1,000 lifetime credits. A text-only request uses one credit, and a request with an image uses two. The planned Pro subscription is $5/month or $48/year for 5,000 descriptions per UTC calendar month. The default seven-day trial uses the same allowance.

## Troubleshooting and support

- **A variant is missing.** Turn on **Show variants in list** in Settings. Hiding variants also excludes them from generation.
- **You want the previous wording back.** Open the row and click **Revert** during the same plugin session. With a row control focused, **Cmd/Ctrl+Z** also reverts the row. Inside the text field, it undoes typing.
- **You want to generate just one variant.** Focus its row and press **Cmd/Ctrl+G**. Press **Escape** to collapse the row when you’re done.

For a bug report, include the menu command you ran, the component or variant you tried, and what happened. If you can reproduce it in the playground, the example name is enough to identify the component. [Search existing issues](https://github.com/panoptican/description-generator/issues) · [Open a bug report](https://github.com/panoptican/description-generator/issues/new?template=bug.yml)

## Development

To build the plugin for Figma Desktop, use Node 24.12.0 as pinned in [.nvmrc](.nvmrc).

```sh
git clone https://github.com/panoptican/description-generator.git
cd description-generator
npm ci
npm test
npm run build
```

In Figma Desktop, choose **Plugins → Development → Import plugin from manifest** and select `manifest.json` from the repo root. While editing, run `npm run watch` and reopen the plugin in Figma to try each build.

`src/main.ts` reads and writes Figma components. The Preact panel lives in `src/components/`, and `src/services/ai.ts` builds prompts. Local builds use the published Cloudflare Worker, so you can generate descriptions without setting up an API key. To run your own service, follow the [Worker setup guide](worker/README.md).

Before a release, run the [manual QA checklist](release/qa-checklist.md) in Figma. The [Community release materials](release/README.md) include the listing copy and artwork.
