"""Optional provenance rebuild. Supply Natural Earth's ne_10m_land.zip (5.1.1).
Rebuild requires pyshp and Shapely. Playback only needs the packaged regional JSON.
"""
import argparse
import hashlib
import json
import math
from pathlib import Path
import shapefile
from shapely.affinity import scale
from shapely.geometry import Polygon, box
from shapely.ops import nearest_points


def main():
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument("archive", type=Path)
    p.add_argument("output", type=Path)
    args = p.parse_args()
    bounds = [-10, 32.5, -1.75, 39]
    clip = box(*bounds)
    regions = []
    for shp in shapefile.Reader(str(args.archive)).iterShapes():
        geom = shp.__geo_interface__
        polygons = geom["coordinates"] if geom["type"] == "MultiPolygon" else [geom["coordinates"]]
        for rings in polygons:
            lon, lat = zip(*rings[0])
            if max(lon) < bounds[0] or min(lon) > bounds[2] or max(lat) < bounds[1] or min(lat) > bounds[3]:
                continue
            cropped = Polygon(rings[0], rings[1:]).intersection(clip)
            pieces = [cropped] if cropped.geom_type == "Polygon" else cropped.geoms
            regions.extend(piece for piece in pieces if piece.area > .00002)
    regions.sort(key=lambda polygon: -polygon.area)
    # In this crop the two largest mainland polygons represent Morocco and Iberia.
    window = box(-5.75, 35.76, -5.3, 36.15)
    cos36 = math.cos(math.radians(36))
    lines = [scale(poly.boundary.intersection(window), xfact=cos36, yfact=1, origin=(0, 0))
             for poly in regions[:2]]
    pair = [[round(p.x / cos36, 6), round(p.y, 6)] for p in nearest_points(*lines)]
    land = []
    for poly in regions:
        simplified = poly.simplify(.0008, preserve_topology=True)
        land.append([[[round(x, 4), round(y, 4)] for x, y in ring.coords]
                     for ring in [simplified.exterior, *simplified.interiors]])
    result = {"source": "Natural Earth 1:10m Land 5.1.1, public domain",
              "url": "https://www.naturalearthdata.com/downloads/10m-physical-vectors/",
              "inputSHA256": hashlib.sha256(args.archive.read_bytes()).hexdigest(), "bounds": bounds,
              "geometry": land, "measurementEndpoints": pair}
    args.output.write_text(json.dumps(result, separators=(",", ":")) + "\n")


if __name__ == "__main__":
    main()
