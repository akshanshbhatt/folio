import React from 'react';
import {Composition, registerRoot, useCurrentFrame} from 'remotion';

const paper = '#f6f6f6', ink = '#172f35', teal = '#147a78', chalk = '#e54821';
const hub = 340, radius = 174, floor = hub + radius;
const clamp = t => Math.max(0, Math.min(1, t));
const ramp = (t, start, end) => end === start ? Number(t >= start) : clamp((t - start) / (end - start));
const around = (count, draw) => Array.from({length: count}, (_, i) =>
  <g key={i} transform={`rotate(${360 * i / count})`}>{draw(i)}</g>);

function Stand() {
  return <g stroke={ink} strokeWidth="4">
    <path d="M462 122H538L524 160L516 340H484L476 160Z" fill="#85beb5"/>
    <path d="M500 145V333" stroke={teal} strokeWidth="10"/>
    <rect x="409" y="100" width="182" height="26" rx="5" fill={teal}/>
    <path d="M399 96H601" strokeWidth="6"/>
    {[435, 565].map(x => <circle key={x} cx={x} cy="113" r="6" fill={paper}/>)}
  </g>;
}

function Wheel({turn}) {
  return <g transform={`translate(500 ${hub})`}>
    <g transform={`rotate(${turn * 360})`}>
      <circle r="158" stroke={ink} strokeWidth="32" fill="none"/>
      <circle r="167" stroke="#608086" strokeWidth="7" strokeDasharray="3 11.38" fill="none"/>
      <circle r="150" stroke="#dfb978" strokeWidth="6" fill="none"/>
      <circle r="140" stroke={teal} strokeWidth="6" fill="none"/>
      {around(12, () => <>
        <path d="M-11 16L0 138L11 16" stroke="#64797a" strokeWidth="2.5" fill="none"/>
        <path d="M0 130V140" stroke={ink} strokeWidth="6"/>
      </>)}
      <circle r="33" fill={teal} stroke={ink} strokeWidth="5"/>
      {around(6, () => <circle cy="25" r="3.5" fill={paper}/>)}
      {/* The marked patch is tangent to the floor at both ends of the turn. */}
      <circle cy={radius - 15} r="15" fill={chalk} stroke={paper} strokeWidth="3"/>
    </g>
    <path d="M-18 0L-9-16H9L18 0L9 16H-9Z" fill={paper} stroke={ink} strokeWidth="4"/>
    <path d="M-8 0H8M0-8V8" stroke={ink} strokeWidth="4"/>
  </g>;
}

function Floor({reveal}) {
  return <g transform={`translate(500 ${floor})`}>
    <path d="M-408 0H408" stroke={ink} strokeWidth="4"/>
    {Array.from({length: 40}, (_, i) =>
      <path key={i} d={`M${i * 20 - 384} 4l-11 13`} stroke="#aab9b8" strokeWidth="2.5"/>)}
    <path d="M-14 0H14L11 13L2 16L-12 13Z" fill={chalk}/>
    <g opacity={reveal}>
      <path d="M0 16V55" stroke={chalk} strokeWidth="5"/>
      <path d="M-125 41H-15M15 41H125" stroke={teal} strokeWidth="3"/>
      <path d="M-24 33L-5 41L-24 49ZM24 33L5 41L24 49Z" fill={teal}/>
      <text x="0" y="90" textAnchor="middle" dominantBaseline="central" fill={ink}
        fontFamily="Arial, sans-serif" fontSize="54" fontWeight="bold">0 cm</text>
    </g>
  </g>;
}

function FixedAxle({folio}) {
  const t = useCurrentFrame() / folio.fps;
  const start = folio.motionStart ?? 0;
  const p = ramp(t, start, start + (folio.motion ?? 2.8));
  const turn = p * p * (3 - 2 * p);
  const cue = folio.actions?.find(action => action.id === 'read-zero');
  const r = cue && turn === 1 ? ramp(t, cue.start, cue.end) : 0;
  const reveal = r * r * (3 - 2 * r);
  return <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1000 820"
    width={folio.width} height={folio.height} preserveAspectRatio="none">
    <rect width="1000" height="820" fill={paper}/>
    <path d="M145 340H855" stroke="#b6c5c4" strokeWidth="2" strokeDasharray="14 6 3 6"/>
    <Stand/>
    <Wheel turn={turn}/>
    <g opacity={Math.min(1, 8 * p, 8 * (1 - p))}>
      <path d="M641 195A202 202 0 0 1 691 406" stroke={teal} strokeWidth="6" fill="none"/>
      <path d="M680 394L684 427L704 401Z" fill={teal}/>
    </g>
    <Floor reveal={reveal}/>
  </svg>;
}

const preview = {
  width: 1000, height: 820, fps: 30, frames: 150, motionStart: 0.12, motion: 2.8,
  actions: [{id: 'read-zero', start: 3.3, end: 3.75}],
};

function Root() {
  return <Composition id="FixedAxle" component={FixedAxle} defaultProps={{folio: preview}}
    width={preview.width} height={preview.height} fps={preview.fps} durationInFrames={preview.frames}
    calculateMetadata={({props: {folio}}) => ({
      width: folio.width, height: folio.height, fps: folio.fps, durationInFrames: folio.frames,
    })}/>;
}

registerRoot(Root);
