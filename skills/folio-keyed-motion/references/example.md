## Input

A 24 fps shot moves a slider from left to right between shot frames 6 and 18. The Blender scene starts at frame 1.

## Method

Add the scene start to each zero-based shot frame.

## Expected result

Set the left key at Blender frame 7 and the right key at frame 19.

## Check

The slider holds left through shot frame 6 and reaches the right at frame 18. Reject keys at 8 and 20 because the move would be one frame late.
