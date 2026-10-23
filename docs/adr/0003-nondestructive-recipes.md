# 0003: Non-destructive edits as recipes

## Status
Accepted

## Context
Edits must be reversible, cheap to store, and applicable to many photos (presets, batch). Writing edited pixels over originals is unacceptable for RAW workflows and would conflict with Immich checksums.

## Decision
Originals are never modified. An edit is a versioned JSON `Recipe` (CONTRACTS.md section 1) stored in `photos.recipe`; presets are recipes without `crop`. The native `render` function applies a recipe to the original on demand for previews and exports. Rendered edits are written as separate files (`edit_uri`) and uploaded as the `edit` variant.

## Consequences
- Undo, reset and batch apply are trivial data operations.
- The render pipeline order is a contract; changing it changes how old recipes look, so it is versioned via `Recipe.version`.
- Previews are re-rendered from the recipe; the 2048px preview cache must be invalidated when the recipe changes.
