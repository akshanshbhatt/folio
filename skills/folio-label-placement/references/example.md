## Input

A 320 px canvas has safe horizontal bounds [20, 300). The anchor is at x = 244 px. A 64 px label needs a 12 px gap. Try right, then left.

## Method

The right edge would be 244 + 12 + 64 = 320 px, past the safe limit. On the left the label ends at 244 − 12 = 232 px.

## Expected result

Choose left. The label occupies [168, 232) on the x axis.

## Check

The gap is 12 px. Reject a left edge of 190 px because a 64 px label would cross the anchor.
