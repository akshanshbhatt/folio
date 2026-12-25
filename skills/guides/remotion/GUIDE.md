# Remotion picture guide

For a [React composition](../../../docs/renderers.md#set-up-remotion), use the composition dimensions and shot-local frame. Wait for the declared font before measuring. Position the label relative to the composition, taking any enclosing transform into account. Inspect a frame after the reveal and the last visible frame. If the measured bounds differ from the requested box, return the measurements for another placement pass.
