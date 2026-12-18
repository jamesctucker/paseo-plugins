# Excalidraw

Draw and review architecture diagrams in a Paseo workspace. Boards are ordinary Excalidraw v2 files under `docs/diagrams/`. You decide which files to commit.

## Working with a diagram

Choose **Diagrams** in the left sidebar to search open workspaces for boards and pending proposals. Select **New diagram** and pick a workspace to start a board. You can also use **New diagram** or **Open diagram** in the Command Center. The editor saves changes automatically. If another process changes the file while you have unsaved work, choose whether to reload the disk copy or overwrite it.

Use **Attach Excalidraw diagram** in the composer. Ask an agent to review a design or propose the first draft of a blank board. Open the notification or the Diagrams panel. Toggle between the original and proposed canvases, then accept or reject the entire change. A stale proposal can be discarded or sent back to its original agent for regeneration. Undo works while the accepted file remains unchanged.

## Requirements

Use Paseo 0.21.6 or later on desktop or web. Mobile shows an unsupported-editor message. The daemon needs Node and npm to prepare a Git installation. No external service account or token is required. Agent editing needs an interactive provider with plugin tool support.

## Data and limits

- The editor runs offline in a sandboxed frame. It uses English controls and bundled fonts, with system fallback for CJK text. Mermaid import, remote embeds and external links are disabled.
- The daemon searches the diagram folders of open workspaces and reads boards from the calling agent's workspace. Attachments contain a workspace ID and relative path. The agent receives diagram text, geometry, styles and file metadata. Embedded image bytes stay out of tool responses. Notification text includes the proposal summary.
- The two plugin tools only read and propose. Attachment selection is a prompt instruction. Other tools available to the agent, including shell access, retain their existing permissions.
- Agent review supports regular files up to 24 MiB. The daemon keeps up to 40 proposals and 64 MiB of board snapshots in memory across workspaces. Applied history expires first. Reloading the plugin or restarting the daemon clears proposals and undo history. Saved diagrams remain on disk.
