# HyperFrames picture guide

In a [local HTML composition](../../../docs/renderers.md), use the authored canvas as the positioning context. Load the declared font, then measure the rendered text. Convert browser bounds back to output pixels if the composition is scaled. Check both ends of the visible interval in the rendered plate. If wrapping changes the box, report the new measurement before accepting the placement.
