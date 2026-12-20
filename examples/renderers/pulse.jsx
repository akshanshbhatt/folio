import React from 'react';
import {AbsoluteFill, Composition, registerRoot, useCurrentFrame, useVideoConfig} from 'remotion';

function Contacts({folio, accent = '#ff993f'}) {
  const frame = useCurrentFrame();
  const {durationInFrames} = useVideoConfig();
  const pulse = folio.actions?.find(event => event.id === 'pulse');
  const start = pulse?.startFrame ?? Math.floor(durationInFrames / 4);
  const end = pulse?.endFrame ?? Math.ceil(3 * durationInFrames / 4);
  const active = frame >= start && frame < end;
  const progress = Math.max(0, Math.min(1, (frame - start) / Math.max(1, end - start)));
  return (
    <AbsoluteFill style={{backgroundColor: '#131b28'}}>
      <svg viewBox="0 0 320 180" width="100%" height="100%">
        <rect x="26" y="30" width="268" height="120" rx="18" fill="#213044" stroke="#46586b" />
        <path d="M85 90H235" stroke="#73879c" strokeWidth="5" />
        <path d="M85 90H235" pathLength="1" stroke={accent} strokeDasharray={progress + ' 1'} strokeWidth="5" />
        {[85,235].map(x => (
          <g key={x}>
            <circle cx={x} cy="90" r="27" fill="#131b28" stroke="#54697e" strokeWidth="2" />
            <circle cx={x} cy="90" r="19" fill={x === 235 && active ? accent : '#b7ccdb'} />
          </g>
        ))}
        {active && <circle cx="235" cy="90" r={30 + progress * 18} stroke={accent}
          strokeWidth="2" fill="none" opacity={1 - progress} />}
      </svg>
    </AbsoluteFill>
  );
}

registerRoot(() => (
  <Composition id="FolioPulse" component={Contacts} defaultProps={{folio: {}}}
    width={320} height={180} fps={24} durationInFrames={24}
    calculateMetadata={({props: {folio}}) => ({
      width: folio.width ?? 320, height: folio.height ?? 180,
      fps: folio.fps ?? 24, durationInFrames: folio.frames ?? 24,
    })} />
));
