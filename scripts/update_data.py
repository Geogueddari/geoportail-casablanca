"""Télécharge les équipements de Casablanca depuis OpenStreetMap (Overpass API)
et écrit data/equipements.json (format compact lu par app.js)."""
import json, os, time, urllib.parse, urllib.request

QUERY = """[out:json][timeout:120][bbox:33.45,-7.75,33.65,-7.45];
(node["amenity"~"^(hospital|clinic|doctors|pharmacy|school|university|college)$"];
 way["amenity"~"^(hospital|clinic|doctors|pharmacy|school|university|college)$"];);
out center tags qt;"""
MIRRORS = [
    "https://overpass.kumi.systems/api/interpreter",
    "https://overpass-api.de/api/interpreter",
    "https://overpass.private.coffee/api/interpreter",
]

def category(t):
    a = t.get("amenity")
    if a == "hospital": return "hospital"
    if a in ("clinic", "doctors"): return "clinic"
    if a == "pharmacy": return "pharmacy"
    if a == "school": return "school"
    if a in ("university", "college"): return "university"
    return None

def fetch():
    for attempt in range(3):
        for url in MIRRORS:
            try:
                req = urllib.request.Request(url + "?data=" + urllib.parse.quote(QUERY), headers={"User-Agent": "geoportail-casablanca"})
                with urllib.request.urlopen(req, timeout=180) as r:
                    return json.load(r)["elements"]
            except Exception as e:
                print(f"{url}: {e}")
        time.sleep(30)
    raise SystemExit("Overpass indisponible")

rows = []
for e in fetch():
    lat = e.get("lat") or (e.get("center") or {}).get("lat")
    lon = e.get("lon") or (e.get("center") or {}).get("lon")
    t = e.get("tags", {})
    c = category(t)
    if lat is None or c is None:
        continue
    rows.append([round(lon, 6), round(lat, 6), c,
                 t.get("name:fr") or t.get("name") or t.get("name:ar") or "",
                 " ".join(x for x in (t.get("addr:housenumber"), t.get("addr:street")) if x),
                 t.get("phone") or t.get("contact:phone") or "",
                 t.get("opening_hours") or "",
                 e["type"][0] + str(e["id"])])

os.makedirs("data", exist_ok=True)
with open("data/equipements.json", "w", encoding="utf-8") as f:
    json.dump({"updated": time.strftime("%Y-%m-%d"), "rows": rows}, f, ensure_ascii=False, separators=(",", ":"))
print(f"{len(rows)} équipements écrits")
