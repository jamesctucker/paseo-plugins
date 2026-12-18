---
version: 1
slug: "client-integrations-tsx"
primary_target: "client/integrations.tsx"
related_targets: ["client/dock.tsx","index.client.tsx","shared/integrations.ts"]
---

# Surface brief: Integrations screen

- **Mode:** Operate.
- **Audience:** James setting up or pruning Agent Board's tracker sources. He wants to choose exactly which external services belong on the board without interpreting credential state as consent.
- **Job:** Review available integrations, add only the ones wanted on Agent Board, configure their existing credentials, and remove them from the board without deleting cards or credentials.
- **Proof:** Every catalog row has an explicit Add or Added state. Only added integrations appear in the board rail and serve tracker reads. Existing configured integrations migrate as added.
- **Entry:** A persistent Integrations action in Agent Board's utility rail. Integration-specific setup remains reachable from each added integration.
- **Constraints:** React Native primitives only, theme tokens only, Paseo-native and restrained. Zero tracker write-back. Removal hides only; credentials and local cards survive. No fake catalog entries or unsupported integrations.

## Direction contract

- **THESIS:** Integrations are an intentional catalog, not an automatic consequence of storing a token. The screen makes board membership visible and reversible, refusing the category default of showing every technically configured source.
- **OWN-WORLD:** The established Agent Board system: surface0 page, surface1 grouped rows with hairline borders, surface2 selected navigation, official source SVGs in currentColor, 13 to 14px row titles, muted one-line descriptions, and accent reserved for primary actions. Connected state uses statusSuccess; no new colors, faces, card grids, or decorative chrome.
- **STORY:** James opens Integrations and sees Jira, GitHub, and Linear in one searchable catalog. He adds Linear explicitly, sees it move to the added list, then configures it through the existing settings flow. Removing it later hides its board entry and pauses reads while preserving its credentials and cards.
- **FIRST VIEWPORT:** Wide screens use a 240px navigation column and a fluid catalog pane. The left column contains Back to board, an Integrations label, and the added-source rows. The right begins with an Integrations heading, a short explanation, search, then one bordered list of integration rows. Each row has its brand mark, name, one-line capability description, and a right-aligned Add button or Added status with Configure and Remove actions. Compact screens keep one column: heading and search first, added sources as a compact section above the catalog.
- **FORM:** seed: none (pinned). The owner supplied the Bots connected-apps view and chose: "I like the ethos behind how it's structured." The narrow request fixes a catalog with explicit connection states inside the existing visual world, so no structure roll is needed.
- **FINISH:** "unreviewed and undocumented is unfinished; this build ends with the finish review, the verdict, DESIGN.md, and every shipping raster carrying its provenance"

## States

- No integrations added: the left navigation shows a quiet explanation and the catalog remains fully actionable.
- Loading settings: preserve the screen structure with muted placeholder rows; do not flash defaults as saved choices.
- Save failure: keep the requested choice visible as pending only until the result, then show the save error and leave the persisted state unchanged.
- Search with no matches: show a quiet "No integrations match" message and a clear-search action.
- Configured but not added: possible only for newly configured legacy data before migration; migration normally marks it added.
- Added but not configured: show Added plus Configure; do not imply the service is authenticated.
- Compact: one-column catalog with added integrations summarized above it; all actions remain reachable without horizontal scrolling.

## Open decisions

None. Jira, GitHub, and Linear are the complete supported catalog in this iteration; the catalog helper is the extension point for future adapters.
