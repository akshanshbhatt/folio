"""One camera follows the Strait of Gibraltar from a regional map to two measured shores."""
from functools import lru_cache
import json
import math
from pathlib import Path
from PIL import Image, ImageColor, ImageDraw, ImageFont

SIZE = (1920, 1080)
DURATION = 7.2
ASSETS = Path(__file__).resolve().parent
DATA = json.loads((ASSETS / "gibraltar.json").read_text())
PALETTE = json.loads((ASSETS / "strait-colors.json").read_text(encoding="utf-8"))
MID_LAT = math.radians(36)
COS = math.cos(MID_LAT)


def ease(t, a, b):
    u = max(0, min(1, (t-a)/(b-a)))
    return u*u*u*(10+u*(-15+6*u))


@lru_cache(maxsize=64)
def font(px):
    return ImageFont.truetype(str(ASSETS / "DMSans.ttf"), max(8, px))


def distance_km(a, b):
    lon1, lat1, lon2, lat2 = map(math.radians, (*a, *b))
    h = math.sin((lat2-lat1)/2)**2 + math.cos(lat1)*math.cos(lat2)*math.sin((lon2-lon1)/2)**2
    return 6371.0088 * 2 * math.asin(math.sqrt(h))


def frame(t, size):
    w,h = size
    land, sea = PALETTE["land"], PALETTE["water"]
    land_ink, water_ink = PALETTE["landLabel"], PALETTE["waterLabel"]
    measure, halo = PALETTE["measurement"], PALETTE["halo"]
    def rgba(color, alpha):
        return ImageColor.getrgb(color) + (alpha,)
    unit = min(w / 960, h / 540)
    k = ease(t, .48, 3.20) - .20 * ease(t, 5.55, 7.16)
    mid_lon = -5.58 + .069*k
    mid_lat = 36.01 - .033*k
    pixels = 183 * unit * math.exp(math.log(8.6)*k)

    def project(point):
        lon, lat = point
        return (w/2 + (lon-mid_lon)*COS*pixels, h/2 - (lat-mid_lat)*pixels)

    image = Image.new("RGB", size, sea)
    draw = ImageDraw.Draw(image, "RGBA")

    def line(points, ink, width=1):
        draw.line(points, fill=ink, width=max(1, round(width*unit)), joint="curve")

    def label(pos, text, px, color, anchor="mm", stroke=0, stroke_fill=None):
        draw.text(pos, text, font=font(round(px*unit)), fill=color, anchor=anchor,
                  stroke_width=round(stroke*unit), stroke_fill=stroke_fill)

    def ring(point, radius, fill, outline=None):
        x,y = point
        r = radius * unit
        draw.ellipse((x-r,y-r,x+r,y+r),fill=fill,outline=outline,width=max(1,round(1.25*unit)))

    for rings in DATA["geometry"]:
        for index, ring_data in enumerate(rings):
            xy = [project(p) for p in ring_data]
            draw.polygon(xy, fill=land if index==0 else sea)
            line(xy, PALETTE["shoreline"], 1.05)

    # Geographic guides remain registered to both coasts throughout the zoom.
    lon_radius = w / (2*pixels*COS)
    lat_radius = h / (2*pixels)
    # Both levels use real parallels and meridians. Blend the finer interval in as it becomes useful.
    fine = ease(k,.28,.63)
    for step,opacity in ((.5,23),(.1,round(15*fine))):
        if not opacity:
            continue
        for axis in ("longitude","latitude"):
            center = mid_lon if axis=="longitude" else mid_lat
            radius = lon_radius if axis=="longitude" else lat_radius
            for i in range(math.floor((center-radius)/step), math.ceil((center+radius)/step)+1):
                v = i*step
                if axis=="longitude":
                    x,_=project((v,mid_lat))
                    line([(x,0),(x,h)], rgba(PALETTE["grid"],opacity))
                else:
                    _,y=project((mid_lon,v))
                    line([(0,y),(w,y)], rgba(PALETTE["grid"],opacity))

    # Names are attached to geographic coordinates. Move off-screen with their sites.
    for position, name, px, ink in [
        ((-5.28,36.88),"Iberian Peninsula",28,land_ink),((-5.39,35.40),"Morocco",26,land_ink),
        ((-7.18,35.79),"Atlantic Ocean",17,water_ink),((-3.95,36.14),"Mediterranean Sea",17,water_ink)]:
        x,y=project(position)
        tw=font(round(px*unit)).getlength(name)
        margin=min(x-tw/2,w-x-tw/2,y-.03*h,h-y-.03*h)
        alpha=round(255*ease(margin,0,15*unit))
        if alpha:
            label((x,y),name,px,rgba(ink,alpha))

    # Keep orientation during the measurement after the regional names travel off screen.
    close_alpha=round(220*ease(k,.65,.94))
    if close_alpha:
        for point, name in [((-5.52,36.085),"Spain"),((-5.48,35.866),"Morocco")]:
            label(project(point), name, 19, rgba(land_ink,close_alpha))

    south,north = DATA["measurementEndpoints"]
    p = ease(t,2.85,3.87)
    endpoint = [south[j] + (north[j]-south[j])*p for j in range(2)]
    a,b = project(south), project(north)
    if t>2.70:
        ax,ay = a
        bx,by = b
        line([a,project(endpoint)],halo,5.7)
        line([a,project(endpoint)],measure,3.1)
        ring(a,4.8,measure,halo)
        ring(project(endpoint),3.5,halo,measure)
        if p>=.999:
            ring(b,4.8,measure,halo)
        reveal = ease(t,3.82,4.28)
        if reveal:
            center=((ax+bx)/2,(ay+by)/2)
            tx=center[0]+58*unit
            alpha=round(255*reveal)
            line([center,(tx-35*unit,center[1]),(tx-18*unit,center[1]-12*unit)],rgba(measure,alpha),1.2)
            label((tx,center[1]-12*unit),f"≈ {distance_km(south,north):.0f} km",31,rgba(measure,alpha),"lm")
            label((tx,center[1]+13*unit),"between mapped shores",14,rgba(land_ink,alpha),"lm")

    # The same ground length changes screen length as the camera moves.
    km = 10 if k > .55 else 50
    x,y=w*.07,h*.90
    length=km * pixels / 111.195
    label((x,y-9*unit),f"{km} km",13,land_ink,"ls",1,sea)
    for weight,ink in [(4,sea),(1.5,land_ink)]:
        line([(x,y-4*unit),(x,y),(x+length,y),(x+length,y-4*unit)],ink,weight)
    return image
