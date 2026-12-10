# Figma Community listing draft

## Name

Description Generator

## Tagline

Generate and edit descriptions for Figma components and variants.

## Description

Find the components in your Figma file that still need descriptions. Write them in one place, or use AI to draft them from component names, properties, and variant details.

Start with one component or a set and its variants. To cover a whole page or file, use **Fill** to generate only the missing descriptions. Results go straight onto the components, and your edits save automatically. Use **Revert** to bring back the previous text during the same session.

You can write your own prompts or use icon mode to suggest other names someone might search for. [Try it in the Late Fee Video Club playground](https://www.figma.com/design/KGmNolvBb01VSQaitsVPda/Description-Generator-Playground?node-id=0-1).

The free plan includes 1,000 lifetime credits per Figma user. A text-only request uses one credit. A request with an image uses two.

When you generate, the plugin’s service sends your prompt and component details to Google Gemini. You can include an image for visual context. Icon mode tries to include one automatically. The plugin’s service keeps no copy of your prompts, images, or descriptions.

## Playground file description

You’re on the closing shift at Late Fee Video Club, and *The Moth from Mars* is due back Friday. Help the next clerk by documenting the Figma components behind the rental counter.

Generate a first draft for the rental slip and edit it in your own words. Compare the descriptions for the **On shelf** and **Checked out** variants. Then try icon mode on the VCR’s play button to see what else a designer might call it.

Duplicate the file, then run **Description Generator → This page**. A red dashed outline marks the target for each exercise. [Open the Description Generator plugin](https://www.figma.com/community/plugin/1678669904810665842).

## Suggested category

Design tools

## Support

https://github.com/panoptican/figma-description-generator/issues

Repository: https://github.com/panoptican/figma-description-generator

## Privacy policy

Revised September 9, 2026 for the publisher-managed service; pending publisher approval: [Privacy policy](https://github.com/panoptican/figma-description-generator/blob/main/PRIVACY.md). Verify the public link after pushing before adding it to the Community form.

## Submission notes

- Figma review feedback (September 2026): remove the BYOK requirement and switch to a publisher-managed AI flow, then resubmit. Confirmed by Figma that the plugin is approvable after that change.
- Upload `release/assets/icon.png` as the plugin icon.
- Upload `release/assets/thumbnail.png` as the listing thumbnail; review the artwork for consistency with the current interface, which no longer has an AI connection tab.
- Publish the approved privacy policy and verify its URL and the support URL while signed out.
- Complete the current Community form's service and privacy disclosures: the plugin contacts one publisher-operated host, which contacts Google's Gemini API.
- Run [`qa-checklist.md`](qa-checklist.md) against the final built plugin with the deployed service.
