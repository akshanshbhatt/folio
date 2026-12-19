"""Regenerate this public spoken fixture with the optional Folio Kokoro environment."""
import argparse
import importlib.util
import json
from pathlib import Path
import subprocess
import tempfile
import wave
import numpy as np

ROOT=Path(__file__).resolve().parents[3]
OUT=Path(__file__).resolve().parent
LINES=['This is Tallinn, in Estonia.', 'Follow the line across the Gulf of Finland.', 'Helsinki is eighty-two kilometres away.']

def main():
    cli=argparse.ArgumentParser(description=__doc__)
    cli.add_argument('--models',type=Path,default=ROOT/'.voice/models')
    args=cli.parse_args()
    spec=importlib.util.spec_from_file_location('voice',ROOT/'tools/kokoro_voice.py')
    voice=importlib.util.module_from_spec(spec)
    spec.loader.exec_module(voice)
    voice.MODELS=args.models
    model=voice.load_model()
    rate=24000
    audio=[np.zeros(round(.12*rate),dtype='<i2')]
    pos=len(audio[0])
    spans=[]
    for line in LINES:
        signal,actual_rate=model.create(line,voice='af_heart',speed=.95,lang='en-us',trim=False)
        if actual_rate!=rate: raise ValueError('Expected 24 kHz Kokoro audio')
        samples=voice.pcm_samples(signal,rate)
        # Phrase boundaries refer to the sounding part inside each complete sentence.
        mask=np.flatnonzero(abs(samples.astype(float)) > np.max(abs(samples.astype(float)))*.012)
        spans.append({'text':line,'start':round((pos+mask[0])/rate,6),'end':round((pos+mask[-1]+1)/rate,6)})
        audio.append(samples)
        gap=np.zeros(round(.20*rate),dtype='<i2');audio.append(gap);pos+=len(samples)+len(gap)
    with tempfile.TemporaryDirectory() as scratch:
        wav=Path(scratch)/'read.wav'
        with wave.open(str(wav),'wb') as stream:
            stream.setparams((1,2,rate,0,'NONE','not compressed'));stream.writeframes(np.concatenate(audio).tobytes())
        subprocess.run(['ffmpeg','-nostdin','-loglevel','error','-y','-i',str(wav),str(OUT/'voice.flac')],check=True)
    (OUT/'timing.json').write_text(json.dumps({'spans':spans},indent=2)+'\n')
if __name__=='__main__':
    main()
