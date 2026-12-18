# Excalidraw for Paseo

See [the overview](OVERVIEW.md) for the workflow, data access and limits. Requires Paseo 0.21.6 or later.

## Develop locally

From this directory with Node 22 or newer and npm available, run

```sh
npm ci
npm run typecheck
npm test
npm run test:browser
paseo plugin install "$PWD"
```

Typechecking rebuilds the isolated editor. The browser test uses Google Chrome on macOS by default. Set `CHROME_PATH` to a Chromium executable on other systems. After changes, run the checks again and use `paseo plugin reload excalidraw` and `paseo plugin ls excalidraw`. The installed source must stay at that path.

## Verify in Paseo

1. Allow the plugin on a trusted client. Choose **Diagrams** in the left sidebar, then **New diagram**. Select a workspace, enter a name, then draw and reopen the file. The sidebar lists boards and pending proposals by workspace, with pending reviews first. Check **Settings → Sidebar** if the row is hidden. If Paseo prompts for a file viewer, choose **Excalidraw**. Wait for the modified dot to clear before requesting a proposal.
2. Attach the board in the composer and ask for two labeled services connected by an arrow. Check the file remains unchanged until you accept. Use **Open diagram** to find the proposal again. Try rejecting a second proposal and undoing the first.
3. Change the file while another proposal is pending. Check **Regenerate** queues a message with the same agent. Independently edit a dirty board on disk and check the conflict controls.
4. Repeat on a remote workspace with an image. Check native clients show the fallback. Reload the plugin and confirm the board survives and the review list empties.

## Implementation

The client imports host modules and a generated HTML string. The build bundles the third-party editor separately with esbuild. No editor script executes in the React Native runtime. The frame sends the current scene in bounded messages. The panel owns the Paseo file capability and debounced writes.

Agent operations are applied to a clone. A proposal contains the exact original text and proposed replacement. The daemon checks SHA-256 before replacement, stages a sibling temporary file, rechecks before rename and verifies the result. Concurrent decisions are serialized per board. An unrelated writer can still race the final filesystem check and rename. Git or backups remain necessary for durable history.
