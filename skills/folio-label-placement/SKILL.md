---
name: folio-label-placement
description: Place a measured callout beside an anchor in a scene or thumbnail, respecting the layout’s preferred sides, margins and protected areas.
---

# Place a label

Use this when the subject and wording are settled. Return to the editor if choosing an anchor or rewriting a title would change the meaning.

1. Get the subject position (`anchor`), the text and its measured bounds (`label`), and the ordered positions, gap, safe bounds and reserved regions (`layout`). Work in output pixels using the selected picture guide.
2. Try positions in the supplied order. On the right, start the box one gap past the anchor. On the left, end it one gap before the anchor. For a position above, leave the gap below the box. Center the perpendicular dimension unless the layout gives an alignment.
3. Choose the first box wholly inside the safe bounds and clear of reserved regions for every frame in view. Keep the project defaults unchanged. Stop and report the conflicting region if none fits or measurements are missing.
4. Return the chosen side and pixel bounds as `label-box`. Inspect the gap, legibility and relationship to the subject at viewing size. Flag any ambiguity for review.

## References

Read the [small placement example](references/example.md) to check the arithmetic for a side change.
