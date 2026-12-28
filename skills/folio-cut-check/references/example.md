## Input

A silent 160 × 90 H.264 plate should last six frames at 30 fps. Its track uses 15,360 ticks per second.

## Method

Divide 15,360 by 30. Check every presentation timestamp and duration against the resulting 512 ticks per frame. Count the decoded frames.

## Expected result

Presentation starts at ticks 0, 512, 1024, 1536, 2048 and 2560. The sixth frame ends at tick 3072.

## Check

Reject an early end at tick 2560 even if the first five frames play smoothly.
