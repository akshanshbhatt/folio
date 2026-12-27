import React from 'react';
import {AbsoluteFill,Composition,Img,cancelRender,continueRender,delayRender,
  registerRoot,staticFile,useCurrentFrame} from 'remotion';

// Only the two verified public files staged by Folio are served to Chromium.
const ready = delayRender('Load Workshop type');
const face = new FontFace('Workshop','url("'+staticFile('drawing.ttf')+'")',{weight:'500'});
face.load().then(font => {
  document.fonts.add(font);
  continueRender(ready);
}).catch(cancelRender);

function rect([left,top,right,bottom]) {
  return {position:'absolute',left,top,width:right-left,height:bottom-top};
}

function Callout({folio,rows,ink,text,fontSize}) {
  const frame = useCurrentFrame();
  const [cue] = folio.actions;
  if (frame < cue.startFrame || frame >= cue.endFrame) return null;
  const row = rows[frame-cue.startFrame];
  if (row.frame !== frame) throw Error('Mismatched callout frame');
  return <>
    <Img src={staticFile('marker.svg')} style={rect(row.marker)} />
    <div style={{...rect(row.leader),backgroundColor:ink}} />
    <div style={{...rect(row.box),boxSizing:'border-box',border:'2px solid '+ink,backgroundColor:'#d9eee6',
      display:'flex',alignItems:'center',justifyContent:'center',fontFamily:'Workshop',fontWeight:500,
      fontSize,lineHeight:1,whiteSpace:'pre',color:ink}}>{text}</div>
  </>;
}

function Plate(props) {
  return <AbsoluteFill style={{backgroundColor:'#faf8ee'}}><Callout {...props}/></AbsoluteFill>;
}

registerRoot(() => (
  <Composition id="WorkshopCallout" component={Plate} width={1920} height={1080} fps={30} durationInFrames={30}
    calculateMetadata={({props:{folio}}) => ({
      width:folio.width,height:folio.height,fps:folio.fps,durationInFrames:folio.frames,
    })} />
));
