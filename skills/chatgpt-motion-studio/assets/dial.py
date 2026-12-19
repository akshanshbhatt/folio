"""Original exploded dial study. Geometry, staging and sound are editable in this file."""
import array
from functools import lru_cache
import math
import json
from pathlib import Path
import random
import sys
import wave
from PIL import Image, ImageChops, ImageColor, ImageDraw, ImageFont, ImageOps

SIZE = (1920,1080)
DURATION = 6.4
ROOT = Path(__file__).resolve().parent
PALETTE = json.loads((ROOT / "dial-colors.json").read_text(encoding="utf-8"))
TAU = 2 * math.pi
N = 96


def ease(t, left, right):
    u = min(1,max(0,(t-left)/(right-left)))
    return u*u*u*(u*(u*6-15)+10)


def relax(t):
    """Underdamped response after release, evaluated on the absolute scene clock."""
    return math.exp(-5*t) * (math.cos(11*t) + 5/11*math.sin(11*t))


def blend(a,b,x):
    return tuple(round(p+(q-p)*x) for p,q in zip(a,b))


@lru_cache(maxsize=16)
def brushed_disk(color, dark_finish):
    """A circular turning pattern with a broad, fixed reflection from the softbox."""
    edge = 320
    reflectance = bytearray(edge * edge)
    for y in range(edge):
        v = (y + .5 - edge/2)/(edge/2)
        for x in range(edge):
            u = (x + .5 - edge/2)/(edge/2)
            radius = math.hypot(u,v)
            angle = math.atan2(v,u)
            strip = (.5+.5*math.cos(2*angle+1.15))**5
            pressing = .035*math.sin(121*radius) + .014*math.sin(293*radius)
            lighting = .42 + .29*strip + .09*(-v) + pressing
            reflectance[y*edge+x] = round(255*min(1,max(0,lighting)))
    values = Image.frombytes("L", (edge,edge), bytes(reflectance))
    shadow = blend(color,(0,0,0),.55 if dark_finish else .41)
    gloss = blend(color,(255,255,255),.30 if dark_finish else .85)
    return ImageOps.colorize(values, shadow, gloss)


@lru_cache(maxsize=32)
def face(px):
    return ImageFont.truetype(str(ROOT/"DMSans.ttf"),max(8,px))


def frame(t,size):
    w,h=size
    s=min(w/960,h/540)
    color = {role: ImageColor.getrgb(value) for role,value in PALETTE.items()}
    image = Image.new("RGB",size,color["surface"])
    black = (0,0,0)
    white = (255,255,255)
    draw=ImageDraw.Draw(image,"RGBA")
    open_=ease(t,.48,2.35)
    close=ease(t,3.75,5.0)
    pos=open_*(1-close)
    def layer_lift(begin, opened, return_start, seated):
        lift=ease(t,begin,opened)*(1-ease(t,return_start,seated))
        if t>=seated:
            dt=t-seated
            lift += .034*math.exp(-7*dt)*math.sin(17*dt)
        return lift
    yaw=.18+.48*ease(t,.12,5.45)
    turn=-.29*ease(t,.1,.58)+.94*ease(t,.56,3.07)-.48*ease(t,3.7,5.2)
    sin_y,cos_y=math.sin(yaw),math.cos(yaw)
    pitch=.43+.035*ease(t,.5,2.3)
    vertical=math.sqrt(1-pitch*pitch)
    center=(w*.5,h*.57+pos*61*s)
    mag=s*(1.42+.08*ease(t,0,2.7)-.08*ease(t,3.8,5.25))

    def point(x,y,z=0):
        return (center[0]+mag*(x*cos_y-y*sin_y),center[1]+mag*((x*sin_y+y*cos_y)*pitch-z*vertical))
    def circle(radius,z,n=N):
        return [point(radius*math.cos(a*TAU/n),radius*math.sin(a*TAU/n),z) for a in range(n)]
    def stroke(xy,ink,width=1):
        draw.line(xy,fill=ink,width=max(1,round(width*s)),joint="curve")
    def sidewall(r,z,depth,material,knurl=False):
        count=144 if knurl else N
        lower=circle(r,z-depth,count)
        upper=circle(r,z,count)
        for i in range(count):
            j=(i+1)%count
            angle=TAU*(i+.5)/count + yaw
            if math.sin(angle)<-.04:
                continue
            # Two studio reflectors register on the rounded edge of the machined part.
            strip = max(0,math.cos(angle-2.32))**24 + .64*max(0,math.cos(angle-.45))**16
            light = min(.86,.04+.12*(1+math.cos(angle-2))+.60*strip)
            if knurl and i%2:
                light *= .48
            ink=blend(blend(material,black,.66),blend(material,white,.57),light)
            draw.polygon([upper[i],upper[j],lower[j],lower[i]],fill=ink)
            if knurl:
                stroke([upper[i],lower[j]],blend(ink,white,.19),.65)

    def topface(r,z,material,depth=0,bores=(),dark=False):
        """Stencil the drill holes through the upper surface and expose the lower scene."""
        cx,cy=point(0,0,z)
        left,top=round(cx-r*mag),round(cy-r*mag*pitch)
        dims=(round(2*r*mag),round(2*r*mag*pitch))
        mask=Image.new("L",dims)
        mask_draw=ImageDraw.Draw(mask)
        mask_draw.ellipse((0,0,dims[0]-1,dims[1]-1),fill=255)
        punched=Image.new("L",dims)
        lower=Image.new("L",dims)
        drill_top=ImageDraw.Draw(punched)
        drill_lower=ImageDraw.Draw(lower)
        for x,y,hole_r in bores:
            u,v=point(x,y,z)
            u,v=u-left,v-top
            rx,ry=mag*hole_r,mag*hole_r*pitch
            box=(u-rx,v-ry,u+rx,v+ry)
            drill_top.ellipse(box,fill=255)
            offset=depth*mag*vertical
            drill_lower.ellipse((box[0],box[1]+offset,box[2],box[3]+offset),fill=255)
        skin=brushed_disk(material,dark).resize(dims,Image.Resampling.BICUBIC)
        image.paste(skin,(left,top),ImageChops.subtract(mask,punched))
        if bores:
            wall_mask=ImageChops.subtract(punched,lower)
            wall_color=blend(material,black,.70)
            image.paste(wall_color,(left,top,left+dims[0],top+dims[1]),wall_mask)
        rim=circle(r,z)
        stroke(rim+[rim[0]],blend(material,white,.32),.9)

    def annulus(ro,ri,z,c):
        outer,inner=circle(ro,z),circle(ri,z)
        for i in range(N):
            j=(i+1)%N
            draw.polygon([outer[i],outer[j],inner[j],inner[i]],fill=c)

    # Contact shadow remains on the work surface while the cap and plate separate.
    for r in range(157,50,-4):
        pts=[point(r*math.cos(a*TAU/N)+4,r*math.sin(a*TAU/N)+3,-24) for a in range(N)]
        draw.polygon(pts,fill=(0,0,0,3 if r>135 else 9))
    base,cap,steel,contact=color["base"],color["cap"],color["steel"],color["contact"]
    sidewall(134,4,21,base)
    topface(134,4,base,dark=True)
    for r in (124,120):
        stroke(circle(r,5)+[circle(r,5)[0]],blend(base,white,.50)+(120,),.7)
    for i in range(48):
        a=TAU*i/48
        depth=11 if i%4==0 else 4
        stroke([point(v*math.cos(a),v*math.sin(a),5) for v in (126-depth,126)],
               blend(base,white,.80),1.2)
    sidewall(36,21,13,steel)
    topface(36,21,steel)
    z=26+34*layer_lift(.77,2.05,3.75,4.55)
    outer=circle(95,z)
    inner=circle(55,z)
    annulus(95,55,z,contact)
    stroke(outer+[outer[0]],blend(contact,white,.71),1.5)
    stroke(inner+[inner[0]],blend(contact,black,.55),1.7)
    # Radial milling tracks and alternating bare contact pads read as separate finishes.
    for i in range(24):
        a=TAU*i/24+turn*.34
        stroke([point(v*math.cos(a),v*math.sin(a),z+.3) for v in (76,92)],
               blend(contact,black,.41),1.2)
        if i%3==0:
            stroke([point(v*math.cos(a+.08),v*math.sin(a+.08),z+.3) for v in (59,75)],
                   blend(contact,white,.58),2.6)
    z2=37+75*layer_lift(.65,2.23,3.87,4.76)
    sidewall(83,z2,7,steel)
    bores=[]
    for i in range(9):
        a=TAU*i/9+turn*.28
        bores.append((54*math.cos(a),54*math.sin(a),8))
    topface(83,z2,steel,depth=7,bores=bores)
    for r in (77,74):
        stroke(circle(r,z2)+[circle(r,z2)[0]],blend(steel,white,.67),.7)
    top=66+139*layer_lift(.48,2.38,3.97,4.99)
    sidewall(96,top,25,cap,True)
    topface(96,top,cap,dark=True)
    for i in range(2):
        edge=circle(91-i*3,top+.05)
        stroke(edge+[edge[0]],blend(cap,white,.24),.7)
    a=-.9+turn + (.07*(1-relax(max(0,t-4.9))) if t>=4.9 else 0)
    indicator=[(24,-2.8),(73,-4.1),(73,4.1),(24,2.8)]
    draw.polygon([point(x*math.cos(a)-y*math.sin(a),x*math.sin(a)+y*math.cos(a),top+1.4)
                  for x,y in indicator], fill=color["index"])
    # The two annotations appear only while their components are exposed.
    vis=ease(t,1.82,2.48)*(1-ease(t,3.58,3.96))
    if vis:
        def caption(attach,x,y,name,side):
            end=(center[0]+x*s,center[1]+y*s)
            elbow=(end[0]-side*17*s,end[1])
            alpha=round(224*vis)
            stroke([attach,elbow,end],color["annotation"]+(round(alpha*.78),),1)
            anchor="lm" if side==1 else "rm"
            draw.text((end[0]+side*7*s,end[1]),name,font=face(round(15*s)),
                      fill=color["annotation"]+(alpha,),anchor=anchor)
        caption(point(68,51,z2),230,-64,"Detent plate",1)
        caption(point(-68,49,z),-235,11,"Contact ring",-1)
    return image


def write_audio(path,duration):
    """Original sparse synthetic Foley tied to unlock and contact times."""
    sr=24000
    out=array.array("h",[0])*round(sr*duration)
    rng=random.Random(328)
    for time,freq,gain,decay in [(.52,416,.11,.036),(2.07,720,.065,.085),(4.95,181,.23,.13),(5.02,654,.1,.05)]:
        start=round(time*sr)
        for j in range(round(.45*sr)):
            k=start+j
            if k>=len(out): break
            t=j/sr
            env=min(t/.002,1)*math.exp(-t/decay)
            val=math.sin(TAU*(freq*t+3*t*t))+.34*math.sin(TAU*freq*2.31*t)+.27*rng.uniform(-1,1)
            out[k]=max(-32768,min(32767,out[k]+round(gain*env*val*32767)))
    if sys.byteorder != "little":
        out.byteswap()
    with wave.open(str(path),"wb") as stream:
        stream.setparams((1,2,sr,0,"NONE","not compressed"))
        stream.writeframes(out.tobytes())
