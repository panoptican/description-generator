# Figma Community listing draft

## Name

Description Generator

## Tagline

Generate and edit descriptions for Figma components and variants.

## Description

Find the components in your Figma file that still need descriptions. Write them in one place, or use AI to draft them from component names, properties, and variant details.

Start with one component or a set and its variants. To cover a whole page or file, use **Fill** to generate only the missing descriptions. Results go straight onto the components, and your edits save automatically. Use **Revert** to bring back the previous text during the same session.

You can write your own prompts or use icon mode to suggest other names someone might search for. [Try it in the Late Fee Video Club playground](https://www.figma.com/community/file/1712766902346367332).

The free plan includes 1,000 lifetime credits per Figma user. A text-only request uses one credit. A request with an image uses two.

When you generate, the plugin’s service sends your prompt and component details to Google Gemini. You can include an image for visual context. Icon mode tries to include one automatically. The plugin’s service keeps no copy of your prompts, images, or descriptions.

## Playground file description

Try Description Generator on sample Figma components before using it in your own library. Duplicate this file, then run **Description Generator → This page**. A red dashed outline marks each example.

You’re on the closing shift at Late Fee Video Club. Generate and edit a description for a rental slip, compare descriptions for the **On shelf** and **Checked out** tape variants, and use icon mode to suggest search terms for the VCR’s play button.

[Open the Description Generator plugin](https://www.figma.com/community/plugin/1678669904810665842).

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
- Upload [the plugin cover](assets/plugin-carousel/01-cover.png) first, followed by the three feature images and the [22-second silent walkthrough](assets/plugin-carousel/05-walkthrough.mp4) in [carousel order](assets/plugin-carousel/README.md).
- Publish the approved privacy policy and verify its URL and the support URL while signed out.
- Complete the current Community form's service and privacy disclosures: the plugin contacts one publisher-operated host, which contacts Google's Gemini API.
- Run [`qa-checklist.md`](qa-checklist.md) against the final built plugin with the deployed service.
