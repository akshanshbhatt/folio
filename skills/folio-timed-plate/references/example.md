## Input

A one-second shot runs at 24 fps. The receiver lights up at 0.25 seconds and goes dark at 0.75 seconds.

## Method

Multiply each time by 24. Include the first frame and exclude the end frame.

## Expected result

The receiver is lit from frame 6 through frame 17.

## Check

Read frames 5, 6, 17 and 18 in order. Expect dark, lit, lit and dark. Reject a reveal starting at frame 7.
