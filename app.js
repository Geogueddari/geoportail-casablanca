/* Géoportail des équipements de Casablanca
 * Leaflet · Turf.js · Leaflet.markercluster · Leaflet.heat · Leaflet.draw
 * Données : OpenStreetMap via l'API Overpass (ou instantané data/equipements.json)
 */

// ---------------------------------------------------------------- Configuration
const CATEGORIES = {
  hospital:   { label: 'Hôpitaux',    one: 'Hôpital',    color: '#ff5d6c', glyph: 'H',  match: a => a === 'hospital' },
  clinic:     { label: 'Cliniques',   one: 'Clinique',   color: '#ffa94d', glyph: 'C',  match: a => a === 'clinic' || a === 'doctors' },
  pharmacy:   { label: 'Pharmacies',  one: 'Pharmacie',  color: '#3ddc97', glyph: '+',  match: a => a === 'pharmacy' },
  school:     { label: 'Écoles',      one: 'École',      color: '#4f8cff', glyph: 'É',  match: a => a === 'school' },
  university: { label: 'Universités', one: 'Université', color: '#b197fc', glyph: 'U',  match: a => a === 'university' || a === 'college' },
};
const BBOX = [33.45, -7.75, 33.65, -7.45]; // sud, ouest, nord, est
const HOME = { center: [33.573, -7.59], zoom: 12 };
const OVERPASS_URLS = [
  'https://overpass.kumi.systems/api/interpreter',
  'https://overpass-api.de/api/interpreter',
  'https://overpass.private.coffee/api/interpreter',
];
const QUERY = `[out:json][timeout:90][bbox:${BBOX.join(',')}];
(node["amenity"~"^(hospital|clinic|doctors|pharmacy|school|university|college)$"];
 way["amenity"~"^(hospital|clinic|doctors|pharmacy|school|university|college)$"];);
out center tags qt;`;
const ESRI = 'https://server.arcgisonline.com/ArcGIS/rest/services';
const BASEMAPS = {
  dark:      { label: 'Sombre',    url: `${ESRI}/Canvas/World_Dark_Gray_Base/MapServer/tile/{z}/{y}/{x}`, labels: `${ESRI}/Canvas/World_Dark_Gray_Reference/MapServer/tile/{z}/{y}/{x}`, attr: 'Fond © Esri, HERE, OpenStreetMap', maxNative: 16 },
  light:     { label: 'Clair',     url: `${ESRI}/Canvas/World_Light_Gray_Base/MapServer/tile/{z}/{y}/{x}`, labels: `${ESRI}/Canvas/World_Light_Gray_Reference/MapServer/tile/{z}/{y}/{x}`, attr: 'Fond © Esri, HERE, OpenStreetMap', maxNative: 16 },
  osm:       { label: 'OSM',       url: 'https://tile.openstreetmap.org/{z}/{x}/{y}.png', attr: '© OpenStreetMap', maxNative: 19 },
  satellite: { label: 'Satellite', url: `${ESRI}/World_Imagery/MapServer/tile/{z}/{y}/{x}`, labels: `${ESRI}/Reference/World_Boundaries_and_Places/MapServer/tile/{z}/{y}/{x}`, attr: 'Imagerie © Esri, Maxar', maxNative: 19 },
};
const HEX_RAMP = ['#1e2a5a', '#2c3e9e', '#4f5fd6', '#8a5cf6', '#d946ef', '#fb7185', '#fdba74'];

// ---------------------------------------------------------------- État
const state = {
  features: {}, all: [], groups: {}, active: new Set(Object.keys(CATEGORIES)),
  mode: 'points', basemap: 'osm', tool: null, updated: null, ready: false,
  heat: null, hex: null, hexMax: null, zone: null, zoneLayer: null, drawer: null,
  analysis: null, measure: { pts: [], line: null, markers: [] }, lastProx: null,
  route: { start: null, end: null, startName: '', endName: '', profile: 'car', layer: null, markers: {}, awaitLocate: false, req: 0 },
  boundaryLayer: null, boundaryOuter: null, districts: null, districtLayer: null, coverage: null, compare: null,
  lang: (() => { try { return localStorage.getItem('gp-lang') || 'fr'; } catch { return 'fr'; } })(),
};

// ---------------------------------------------------------------- Carte
const map = L.map('map', { zoomControl: false, attributionControl: true, preferCanvas: true }).setView(HOME.center, HOME.zoom);
L.control.scale({ imperial: false, position: 'bottomleft' }).addTo(map);
map.createPane('labels');
map.getPane('labels').style.zIndex = 450;
map.getPane('labels').style.pointerEvents = 'none';
const baseLayers = Object.fromEntries(Object.entries(BASEMAPS).map(([k, b]) => {
  const layers = [L.tileLayer(b.url, { maxZoom: 19, maxNativeZoom: b.maxNative, attribution: b.attr })];
  if (b.labels) layers.push(L.tileLayer(b.labels, { maxZoom: 19, maxNativeZoom: b.maxNative, pane: 'labels' }));
  return [k, L.layerGroup(layers)];
}));
state.analysis = L.layerGroup().addTo(map);
state.routeGroup = L.layerGroup().addTo(map);

// ---------------------------------------------------------------- Utilitaires
const $ = s => document.querySelector(s);
const fmt = n => Number(n).toLocaleString('fr-FR');
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const fmtDist = m => m < 1000 ? `${fmt(Math.round(m))} m` : `${(m / 1000).toLocaleString('fr-FR', { maximumFractionDigits: 2 })} km`;
function toast(msg) {
  const t = $('#toast'); t.textContent = msg; t.classList.add('show');
  clearTimeout(toast.t); toast.t = setTimeout(() => t.classList.remove('show'), 2400);
}
function tileThumb(url) {
  const z = 12, lat = HOME.center[0] * Math.PI / 180, n = 2 ** z;
  const x = Math.floor((HOME.center[1] + 180) / 360 * n);
  const y = Math.floor((1 - Math.log(Math.tan(lat) + 1 / Math.cos(lat)) / Math.PI) / 2 * n);
  return url.replace('{z}', z).replace('{x}', x).replace('{y}', y);
}
function categorize(amenity) {
  for (const [k, c] of Object.entries(CATEGORIES)) if (c.match(amenity)) return k;
  return null;
}
const activeFeatures = () => [...state.active].flatMap(k => state.features[k] || []);

// ---------------------------------------------------------------- Données
async function fetchOverpass() {
  let lastErr;
  for (let round = 0; round < 2; round++) {
    for (const [i, url] of OVERPASS_URLS.entries()) {
      $('#loaderMsg').textContent = `Serveur ${i + 1}/${OVERPASS_URLS.length}${round ? ' (nouvel essai)' : ''} – les serveurs publics peuvent être lents.`;
      const ctl = new AbortController();
      const timer = setTimeout(() => ctl.abort(), 100000);
      try {
        const res = await fetch(`${url}?data=${encodeURIComponent(QUERY)}`, { signal: ctl.signal });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        return (await res.json()).elements;
      } catch (e) {
        lastErr = e.name === 'AbortError' ? new Error('délai dépassé') : e;
      } finally { clearTimeout(timer); }
    }
  }
  throw lastErr;
}

async function loadData() {
  try {
    const res = await fetch('data/equipements.json', { cache: 'no-cache' });
    if (res.ok) {
      const { rows, updated } = await res.json();
      state.updated = updated;
      return rows.map(([lon, lat, amenity, name, street, phone, opening, id]) => ({
        type: { n: 'node', w: 'way', r: 'relation' }[id[0]], id: id.slice(1), lat, lon,
        tags: { amenity, name, 'addr:street': street, phone, opening_hours: opening },
      }));
    }
  } catch (e) { /* bascule sur Overpass */ }
  return fetchOverpass();
}

function toFeatures(elements) {
  const out = Object.fromEntries(Object.keys(CATEGORIES).map(k => [k, []]));
  const seen = new Set();
  for (const el of elements) {
    const lat = el.lat ?? el.center?.lat, lon = el.lon ?? el.center?.lon;
    if (lat == null || lon == null) continue;
    const t = el.tags || {};
    const cat = categorize(t.amenity);
    const id = `${el.type}/${el.id}`;
    if (!cat || seen.has(id)) continue;
    seen.add(id);
    out[cat].push(turf.point([lon, lat], {
      id, category: cat,
      name: t['name:fr'] || t.name || t['name:ar'] || `${CATEGORIES[cat].one} sans nom`,
      address: [t['addr:housenumber'], t['addr:street']].filter(Boolean).join(' '),
      phone: t.phone || t['contact:phone'] || '',
      opening: t.opening_hours || '',
      operator: t.operator || '',
    }));
  }
  return out;
}

// ---------------------------------------------------------------- Rendu des couches
function popupHtml(p, latlng) {
  const c = CATEGORIES[p.category];
  const rows = [
    p.address && ['Adresse', esc(p.address)],
    p.phone && ['Téléphone', `<a href="tel:${esc(p.phone)}" style="color:#9cb8ff">${esc(p.phone)}</a>`],
    p.opening && ['Horaires', esc(p.opening)],
    p.operator && ['Gestion', esc(p.operator)],
    ['Position', `<span class="mono">${latlng.lat.toFixed(5)}, ${latlng.lng.toFixed(5)}</span>`],
  ].filter(Boolean);
  return `<div class="pop">
    <span class="pop-tag" style="background:${c.color}22;color:${c.color}">${c.one}</span>
    <h3>${esc(p.name)}</h3>
    <dl>${rows.map(([k, v]) => `<dt>${k}</dt><dd>${v}</dd>`).join('')}</dl>
    <div class="acts">
      <button onclick="runProximity(L.latLng(${latlng.lat},${latlng.lng}))">Proximité</button>
      <button onclick="routeToFeature('${p.id}')">Itinéraire</button>
      <a href="https://www.openstreetmap.org/${p.id}" target="_blank" rel="noopener">OSM</a>
    </div></div>`;
}

function clusterIcon(cl) {
  const counts = {};
  for (const m of cl.getAllChildMarkers()) counts[m.feature.properties.category] = (counts[m.feature.properties.category] || 0) + 1;
  const n = cl.getChildCount(), s = n < 10 ? 34 : n < 50 ? 42 : n < 200 ? 50 : 58;
  let acc = 0;
  const stops = Object.entries(counts).map(([k, v]) => { const a = acc; acc += v / n * 360; return `${CATEGORIES[k].color} ${a}deg ${acc}deg`; }).join(',');
  return L.divIcon({
    html: `<div class="cluster" style="width:${s}px;height:${s}px;background:conic-gradient(${stops})"><span>${n}</span></div>`,
    className: '', iconSize: [s, s],
  });
}

function buildPointLayers() {
  state.cluster = L.markerClusterGroup({
    showCoverageOnHover: false, maxClusterRadius: 55, spiderfyOnMaxZoom: true, chunkedLoading: true, iconCreateFunction: clusterIcon,
  });
  for (const [key, cat] of Object.entries(CATEGORIES)) {
    const icon = L.divIcon({ html: `<div class="pin" style="background:${cat.color}"></div>`, className: '', iconSize: [14, 14] });
    state.groups[key] = state.features[key].map(f => {
      const [lon, lat] = f.geometry.coordinates;
      const m = L.marker([lat, lon], { icon, title: f.properties.name });
      m.feature = f;
      m.bindPopup(() => popupHtml(f.properties, m.getLatLng()), { maxWidth: 300 });
      return m;
    });
  }
}

function renderMode() {
  state.cluster.clearLayers();
  map.removeLayer(state.cluster);
  if (state.heat) { map.removeLayer(state.heat); state.heat = null; }
  if (state.hex) { map.removeLayer(state.hex); state.hex = null; }
  if (state.districtLayer) { map.removeLayer(state.districtLayer); state.districtLayer = null; }
  $('#hexSizeRow').hidden = state.mode !== 'hex';

  if (state.mode === 'points') {
    state.cluster.addLayers([...state.active].flatMap(k => state.groups[k]));
    map.addLayer(state.cluster);
  } else if (state.mode === 'heat') {
    const pts = activeFeatures().map(f => [f.geometry.coordinates[1], f.geometry.coordinates[0], 0.6]);
    state.heat = L.heatLayer(pts, { radius: 22, blur: 18, maxZoom: 15, gradient: { 0.2: '#2c3e9e', 0.4: '#4f5fd6', 0.6: '#d946ef', 0.8: '#fb7185', 1: '#fdba74' } }).addTo(map);
  } else if (state.mode === 'district') {
    buildDistricts();
  } else {
    buildHex();
  }
  renderLegend();
  updateKpis();
  writeHash();
}

function buildHex() {
  const side = Number($('#hexSize').value) / 1000;
  const grid = turf.hexGrid([BBOX[1], BBOX[0], BBOX[3], BBOX[2]], side, { units: 'kilometers' });
  const pts = activeFeatures();
  for (const cell of grid.features) {
    const [minX, minY, maxX, maxY] = turf.bbox(cell);
    let n = 0;
    for (const p of pts) {
      const [x, y] = p.geometry.coordinates;
      if (x < minX || x > maxX || y < minY || y > maxY) continue;
      if (turf.booleanPointInPolygon(p, cell)) n++;
    }
    cell.properties.n = n;
  }
  grid.features = grid.features.filter(c => c.properties.n > 0);
  const max = Math.max(1, ...grid.features.map(c => c.properties.n));
  state.hexMax = max;
  const color = n => HEX_RAMP[Math.min(HEX_RAMP.length - 1, Math.floor(Math.sqrt(n / max) * (HEX_RAMP.length - 1) + 1e-6))];
  state.hex = L.geoJSON(grid, {
    style: f => ({ color: 'rgba(255,255,255,.25)', weight: 0.6, fillColor: color(f.properties.n), fillOpacity: 0.72 }),
    onEachFeature: (f, l) => {
      l.bindTooltip(`<b>${f.properties.n}</b> équipement${f.properties.n > 1 ? 's' : ''}`, { sticky: true, className: 'measure-tip' });
      l.on('mouseover', () => l.setStyle({ weight: 2, color: '#fff' }));
      l.on('mouseout', () => state.hex && state.hex.resetStyle(l));
    },
  }).addTo(map);
}

function renderLegend() {
  const el = $('#legend');
  let html;
  if (state.mode === 'points') {
    html = `<b>${T('legend')}</b>${Object.entries(CATEGORIES).filter(([k]) => state.active.has(k)).map(([, c]) => `<div class="li"><i style="background:${c.color}"></i>${c.label}</div>`).join('')}`;
  } else if (state.mode === 'heat') {
    html = `<b>${T('heatLegend')}</b><div class="ramp" style="background:linear-gradient(90deg,#2c3e9e,#4f5fd6,#d946ef,#fb7185,#fdba74)"></div><div class="ramp-lbl"><span>${T('low')}</span><span>${T('high')}</span></div>`;
  } else if (state.mode === 'district') {
    html = `<b>${T('districtLegend')}</b><div class="ramp" style="background:linear-gradient(90deg,${DIST_RAMP.join(',')})"></div><div class="ramp-lbl"><span>${fmtNum(state.distMin ?? 0)}</span><span>${fmtNum(state.distMax ?? 0)}</span></div>`;
  } else {
    html = `<b>${T('hexLegend')}</b><div class="ramp" style="background:linear-gradient(90deg,${HEX_RAMP.join(',')})"></div><div class="ramp-lbl"><span>1</span><span>${state.hexMax ?? ''}</span></div>`;
  }
  if (state.coverage) html += `<div class="legend-sep"></div><b>${T('coverage')}</b><div class="li"><i class="sq" style="background:#22c55e"></i>≤ ${fmtDist(state.coverage.dist)}</div><div class="li"><i class="sq" style="background:#ef4444"></i>&gt; ${fmtDist(state.coverage.dist)}</div>`;
  el.innerHTML = html;
}

function renderLayerList() {
  const box = $('#layers');
  box.innerHTML = '';
  for (const [key, c] of Object.entries(CATEGORIES)) {
    const row = document.createElement('div');
    row.className = `layer${state.active.has(key) ? '' : ' off'}`;
    row.innerHTML = `<span class="sw" style="background:${c.color}22;color:${c.color}">${c.glyph}</span>
      <span class="name">${c.label}</span><span class="count">${fmt(state.features[key].length)}</span><span class="tgl"></span>`;
    row.addEventListener('click', () => {
      state.active.has(key) ? state.active.delete(key) : state.active.add(key);
      row.classList.toggle('off');
      renderMode();
      renderStats();
      refreshAnalyses();
    });
    box.appendChild(row);
  }
}

function renderBasemaps() {
  const box = $('#basemaps');
  box.innerHTML = Object.entries(BASEMAPS).map(([k, b]) =>
    `<button class="bm${k === state.basemap ? ' on' : ''}" data-bm="${k}"><span style="background-image:url('${tileThumb(b.url)}')"></span><em>${b.label}</em></button>`).join('');
  box.querySelectorAll('.bm').forEach(b => b.addEventListener('click', () => setBasemap(b.dataset.bm)));
}
function setBasemap(k) {
  Object.values(baseLayers).forEach(l => map.removeLayer(l));
  baseLayers[k].addTo(map);
  state.basemap = k;
  document.querySelectorAll('.bm').forEach(b => b.classList.toggle('on', b.dataset.bm === k));
  writeHash();
}

function renderStats() {
  const counts = Object.fromEntries(Object.keys(CATEGORIES).map(k => [k, state.features[k].length]));
  const max = Math.max(1, ...Object.values(counts));
  $('#stats').innerHTML = Object.entries(CATEGORIES).map(([k, c]) => `
    <div class="bar"><span>${c.label}</span><div class="track"><div class="fill" style="width:${counts[k] / max * 100}%;background:${c.color}"></div></div><span class="n">${fmt(counts[k])}</span></div>`).join('');
  $('#kpiTotal').textContent = fmt(activeFeatures().length);
  renderDistrictTable();
}

function updateKpis() {
  if (!state.all.length) return;
  const b = map.getBounds();
  const visible = activeFeatures().filter(f => b.contains([f.geometry.coordinates[1], f.geometry.coordinates[0]])).length;
  const area = turf.area(turf.bboxPolygon([b.getWest(), b.getSouth(), b.getEast(), b.getNorth()])) / 1e6;
  const dens = visible / area;
  $('#kpiVisible').textContent = fmt(visible);
  $('#kpiDensity').textContent = dens.toLocaleString('fr-FR', { maximumFractionDigits: dens < 10 ? 1 : 0 });
}

// ---------------------------------------------------------------- Recherche
function setupSearch() {
  const input = $('#search'), list = $('#results');
  const norm = s => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
  input.addEventListener('input', () => {
    const q = norm(input.value.trim());
    list.innerHTML = '';
    if (q.length < 2) return;
    state.all.filter(f => norm(f.properties.name).includes(q)).slice(0, 15).forEach(f => {
      const c = CATEGORIES[f.properties.category];
      const li = document.createElement('li');
      li.innerHTML = `<span style="width:9px;height:9px;border-radius:50%;flex:none;background:${c.color}"></span>${esc(f.properties.name)}<small>${c.one}</small>`;
      li.addEventListener('click', () => focusFeature(f));
      list.appendChild(li);
    });
  });
}
function focusFeature(f) {
  const key = f.properties.category;
  if (!state.active.has(key)) { state.active.add(key); renderLayerList(); renderStats(); }
  if (state.mode !== 'points') setMode('points'); else renderMode();
  const marker = state.groups[key].find(m => m.feature === f);
  state.cluster.zoomToShowLayer(marker, () => marker.openPopup());
}

// ---------------------------------------------------------------- Outils d'analyse
const HINTS = {
  proximity: 'Cliquez sur la carte : équipement le plus proche par thématique et comptage dans le rayon.',
  measure: 'Cliquez pour ajouter des points, double-cliquez pour terminer la mesure.',
  polygon: 'Dessinez un polygone (clic par sommet, clic sur le premier point pour fermer).',
  circle: 'Cliquez-glissez pour tracer un cercle d\'étude.',
  route: 'Cliquez le point de départ puis l\'arrivée (dans Casablanca). Les marqueurs sont déplaçables.',
};
function setTool(tool) {
  if (state.drawer) { state.drawer.disable(); state.drawer = null; }
  state.tool = state.tool === tool ? null : tool;
  document.querySelectorAll('.tool').forEach(b => b.classList.toggle('on', b.dataset.tool === state.tool));
  document.querySelectorAll('.rail-btn[data-rail-tool]').forEach(b => b.classList.toggle('on', b.dataset.railTool === state.tool));
  $('#toolHint').textContent = state.tool ? HINTS[state.tool] : 'Choisissez un outil puis cliquez sur la carte.';
  map.getContainer().style.cursor = state.tool ? 'crosshair' : '';
  if (state.tool === 'measure') { map.doubleClickZoom.disable(); clearMeasure(); $('#measureCard').hidden = false; }
  else map.doubleClickZoom.enable();
  const shape = { color: '#22d3ee', weight: 2, fillOpacity: 0.08 };
  if (state.tool === 'polygon') { state.drawer = new L.Draw.Polygon(map, { shapeOptions: shape, showArea: true, metric: true }); state.drawer.enable(); }
  if (state.tool === 'route') { $('#routeCard').hidden = false; }
  if (state.tool === 'circle') { state.drawer = new L.Draw.Circle(map, { shapeOptions: shape, metric: true }); state.drawer.enable(); }
}

function runProximity(latlng) {
  state.lastProx = latlng;
  map.closePopup();
  state.analysis.clearLayers();
  if (state.zoneLayer) state.analysis.addLayer(state.zoneLayer);
  const radius = Number($('#radius').value);
  const origin = turf.point([latlng.lng, latlng.lat]);
  const buffer = turf.circle(origin, radius / 1000, { steps: 96, units: 'kilometers' });
  L.geoJSON(buffer, { style: { color: '#22d3ee', weight: 1.5, dashArray: '6 6', fillColor: '#22d3ee', fillOpacity: 0.06 }, interactive: false }).addTo(state.analysis);
  L.circleMarker(latlng, { radius: 7, color: '#fff', weight: 3, fillColor: '#22d3ee', fillOpacity: 1 }).addTo(state.analysis);

  const rows = [];
  for (const key of state.active) {
    const pts = state.features[key];
    if (!pts.length) continue;
    const c = CATEGORIES[key];
    const nearest = turf.nearestPoint(origin, turf.featureCollection(pts));
    const d = turf.distance(origin, nearest, { units: 'kilometers' }) * 1000;
    const inR = pts.filter(p => turf.distance(origin, p, { units: 'kilometers' }) * 1000 <= radius).length;
    const [lon, lat] = nearest.geometry.coordinates;
    L.polyline([latlng, [lat, lon]], { color: c.color, weight: 2.5, opacity: 0.9, dashArray: '2 6', lineCap: 'round' }).addTo(state.analysis);
    L.circleMarker([lat, lon], { radius: 9, color: c.color, weight: 2, fillOpacity: 0 }).addTo(state.analysis);
    rows.push({ c, name: nearest.properties.name, id: nearest.properties.id, d, inR });
  }
  rows.sort((a, b) => a.d - b.d);
  $('#proxCard').hidden = false;
  $('#proxResults').innerHTML = rows.length ? rows.map((r, i) => `
    <div class="prow"><span class="dot" style="background:${r.c.color}"></span><b data-i="${i}" title="${esc(r.name)}">${esc(r.name)}</b><span class="d">${fmtDist(r.d)}</span>
    <small>${r.inR} ${(r.inR > 1 ? r.c.label : r.c.one).toLowerCase()} à moins de ${fmtDist(radius)}</small></div>`).join('')
    : '<p class="hint">Activez au moins une thématique.</p>';
  $('#proxResults').querySelectorAll('b[data-i]').forEach(b => b.addEventListener('click', () => focusFeature(state.all.find(f => f.properties.id === rows[b.dataset.i].id))));
  switchTab('analysis');
}
window.runProximity = runProximity;

function analyseZone(layer) {
  if (state.zoneLayer) state.analysis.removeLayer(state.zoneLayer);
  state.zoneLayer = layer.addTo(state.analysis);
  state.zone = layer instanceof L.Circle
    ? turf.circle([layer.getLatLng().lng, layer.getLatLng().lat], layer.getRadius() / 1000, { steps: 128, units: 'kilometers' })
    : layer.toGeoJSON();
  refreshZone();
  setTool(state.tool); // désactive l'outil
}
function refreshZone() {
  if (!state.zone) return;
  const areaKm2 = turf.area(state.zone) / 1e6;
  const counts = Object.keys(CATEGORIES).filter(k => state.active.has(k)).map(k => ({
    c: CATEGORIES[k], n: turf.pointsWithinPolygon(turf.featureCollection(state.features[k]), state.zone).features.length,
  }));
  const total = counts.reduce((s, x) => s + x.n, 0);
  const max = Math.max(1, ...counts.map(x => x.n));
  $('#zoneCard').hidden = false;
  $('#zoneMeta').innerHTML = `<span>Surface <b>${areaKm2.toLocaleString('fr-FR', { maximumFractionDigits: 2 })} km²</b></span><span>Total <b>${fmt(total)}</b></span><span>Densité <b>${(total / areaKm2).toLocaleString('fr-FR', { maximumFractionDigits: 1 })}/km²</b></span>`;
  $('#zoneResults').innerHTML = counts.map(x => `<div class="bar"><span>${x.c.label}</span><div class="track"><div class="fill" style="width:${x.n / max * 100}%;background:${x.c.color}"></div></div><span class="n">${fmt(x.n)}</span></div>`).join('');
  switchTab('analysis');
}

function measureClick(latlng) {
  const m = state.measure;
  m.pts.push(latlng);
  m.markers.push(L.circleMarker(latlng, { radius: 4, color: '#fff', weight: 2, fillColor: '#22d3ee', fillOpacity: 1 }).addTo(state.analysis));
  if (!m.line) m.line = L.polyline(m.pts, { color: '#22d3ee', weight: 3, dashArray: '8 6' }).addTo(state.analysis);
  else m.line.setLatLngs(m.pts);
  const total = m.pts.slice(1).reduce((s, p, i) => s + m.pts[i].distanceTo(p), 0);
  $('#measureVal').textContent = fmtDist(total);
  m.line.unbindTooltip().bindTooltip(fmtDist(total), { permanent: true, className: 'measure-tip', direction: 'right' }).openTooltip(latlng);
}
function clearMeasure() {
  const m = state.measure;
  if (m.line) state.analysis.removeLayer(m.line);
  m.markers.forEach(x => state.analysis.removeLayer(x));
  state.measure = { pts: [], line: null, markers: [] };
  $('#measureVal').textContent = '0 m';
}
function refreshAnalyses() {
  if (state.lastProx && !$('#proxCard').hidden) runProximity(state.lastProx);
  refreshZone();
}

// ---------------------------------------------------------------- Export & permalien
function exportSet() {
  const feats = activeFeatures();
  return state.zone ? turf.pointsWithinPolygon(turf.featureCollection(feats), state.zone).features : feats;
}
function download(name, content, type) {
  const a = Object.assign(document.createElement('a'), { href: URL.createObjectURL(new Blob([content], { type })), download: name });
  a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}
function exportGeojson() {
  const f = exportSet();
  download('equipements_casablanca.geojson', JSON.stringify(turf.featureCollection(f), null, 2), 'application/geo+json');
  toast(`${fmt(f.length)} entités exportées en GeoJSON`);
}
function exportCsv() {
  const f = exportSet();
  const q = v => `"${String(v ?? '').replace(/"/g, '""')}"`;
  const lines = ['categorie;nom;adresse;telephone;horaires;latitude;longitude;osm_id',
    ...f.map(x => { const p = x.properties, [lon, lat] = x.geometry.coordinates; return [CATEGORIES[p.category].one, p.name, p.address, p.phone, p.opening, lat, lon, p.id].map(q).join(';'); })];
  download('equipements_casablanca.csv', '﻿' + lines.join('\n'), 'text/csv');
  toast(`${fmt(f.length)} lignes exportées en CSV`);
}
function writeHash() {
  if (!state.ready) return;
  const c = map.getCenter();
  history.replaceState(null, '', `#${map.getZoom()}/${c.lat.toFixed(5)}/${c.lng.toFixed(5)}/${[...state.active].join(',')}/${state.mode}/${state.basemap}`);
}
function readHash() {
  const [z, lat, lng, layers, mode, bm] = location.hash.slice(1).split('/');
  if (z && lat && lng && !isNaN(+lat)) map.setView([+lat, +lng], +z);
  if (layers) state.active = new Set(layers.split(',').filter(k => CATEGORIES[k]));
  if (['points', 'heat', 'hex', 'district'].includes(mode)) state.mode = mode;
  if (BASEMAPS[bm]) state.basemap = bm;
}

// ---------------------------------------------------------------- Interface
function switchTab(name) {
  document.querySelectorAll('.tab').forEach(t => t.classList.toggle('active', t.dataset.tab === name));
  document.querySelectorAll('.pane').forEach(p => p.classList.toggle('active', p.id === `pane-${name}`));
}
function setMode(mode) {
  state.mode = mode;
  document.querySelectorAll('#viewMode button').forEach(b => b.classList.toggle('on', b.dataset.mode === mode));
  renderMode();
}

function setupUi() {
  document.querySelectorAll('.tab').forEach(t => t.addEventListener('click', () => switchTab(t.dataset.tab)));
  document.querySelectorAll('#viewMode button').forEach(b => b.addEventListener('click', () => setMode(b.dataset.mode)));
  document.querySelectorAll('.tool').forEach(b => b.addEventListener('click', () => setTool(b.dataset.tool)));
  $('#hexSize').addEventListener('input', e => { $('#hexSizeVal').textContent = `${fmt(e.target.value)} m`; });
  $('#hexSize').addEventListener('change', () => renderMode());
  $('#radius').addEventListener('input', e => { $('#radiusVal').textContent = fmtDist(+e.target.value); if (state.lastProx) runProximity(state.lastProx); });
  document.querySelectorAll('[data-clear]').forEach(b => b.addEventListener('click', () => {
    const card = b.closest('.card'); card.hidden = true;
    if (card.id === 'proxCard') { state.lastProx = null; state.analysis.clearLayers(); if (state.zoneLayer) state.analysis.addLayer(state.zoneLayer); }
    if (card.id === 'zoneCard') { state.zone = null; if (state.zoneLayer) state.analysis.removeLayer(state.zoneLayer); state.zoneLayer = null; }
    if (card.id === 'measureCard') clearMeasure();
    if (card.id === 'routeCard') { clearRoute(); if (state.tool === 'route') setTool('route'); }
  }));
  $('#exportGeojson').addEventListener('click', exportGeojson);
  $('#exportCsv').addEventListener('click', exportCsv);
  $('#permalink').addEventListener('click', async () => {
    writeHash();
    try { await navigator.clipboard.writeText(location.href); toast('Lien de la vue copié'); } catch { toast(location.href); }
  });
  const setCollapsed = on => {
    $('#panel').classList.toggle('collapsed', on);
    document.body.classList.toggle('collapsed', on);
    setTimeout(() => map.invalidateSize(), 350);
  };
  $('#collapse').addEventListener('click', () => setCollapsed(true));
  document.querySelectorAll('.rail-btn[data-open]').forEach(b => b.addEventListener('click', () => { switchTab(b.dataset.open); setCollapsed(false); }));
  document.querySelectorAll('.rail-btn[data-rail-tool]').forEach(b => b.addEventListener('click', () => setTool(b.dataset.railTool)));
  $('#zoomIn').addEventListener('click', () => map.zoomIn());
  $('#zoomOut').addEventListener('click', () => map.zoomOut());
  $('#home').addEventListener('click', () => state.boundaryLayer ? map.flyToBounds(state.boundaryLayer.getBounds(), { ...fitPad(), duration: 0.8 }) : map.flyTo(HOME.center, HOME.zoom, { duration: 0.8 }));
  $('#locate').addEventListener('click', () => map.locate({ setView: true, maxZoom: 16 }));
  $('#fullscreen').addEventListener('click', () => document.fullscreenElement ? document.exitFullscreen() : document.documentElement.requestFullscreen?.());
  map.on('locationfound', e => {
    if (state.route.awaitLocate) { state.route.awaitLocate = false; setRoutePoint('start', e.latlng, 'Ma position'); return; }
    runProximity(e.latlng); L.circle(e.latlng, { radius: e.accuracy, color: '#22d3ee', weight: 1, fillOpacity: 0.1 }).addTo(state.analysis);
  });
  map.on('locationerror', () => toast('Localisation indisponible'));
  map.on('mousemove', e => { $('#coords').textContent = `${Math.abs(e.latlng.lat).toFixed(5)}° ${e.latlng.lat >= 0 ? 'N' : 'S'}, ${Math.abs(e.latlng.lng).toFixed(5)}° ${e.latlng.lng >= 0 ? 'E' : 'O'}`; });
  map.on('moveend', () => { updateKpis(); writeHash(); });
  map.on('click', e => {
    if (state.tool === 'proximity') runProximity(e.latlng);
    else if (state.tool === 'measure') measureClick(e.latlng);
    else if (state.tool === 'route') routeClick(e.latlng);
  });
  map.on('dblclick', () => { if (state.tool === 'measure') setTool('measure'); });
  map.on(L.Draw.Event.CREATED, e => analyseZone(e.layer));
  document.addEventListener('keydown', e => { if (e.key === 'Escape' && state.tool) setTool(state.tool); });
}

// ---------------------------------------------------------------- Limite communale
async function loadBoundary() {
  try {
    const res = await fetch('data/casablanca.geojson');
    if (!res.ok) return;
    const fc = await res.json();
    const poly = fc.features[0];
    state.boundaryOuter = turf.polygon([poly.geometry.coordinates[0]]);
    // masque inversé : assombrit tout ce qui est hors de Casablanca
    const world = [[-180, -85], [180, -85], [180, 85], [-180, 85], [-180, -85]];
    L.geoJSON(turf.polygon([world, ...poly.geometry.coordinates.slice(0, 1)]), {
      style: { stroke: false, fillColor: '#0b1020', fillOpacity: 0.35 }, interactive: false,
    }).addTo(map);
    const outline = turf.polygon([poly.geometry.coordinates[0]]);
    state.boundaryLayer = L.geoJSON(outline, {
      style: { color: '#4f8cff', weight: 3, opacity: 0.95, fill: false, dashArray: null }, interactive: false,
    }).addTo(map);
    L.geoJSON(outline, { style: { color: '#ffffff', weight: 7, opacity: 0.35, fill: false }, interactive: false }).addTo(map).bringToBack();
    if (!location.hash) map.fitBounds(state.boundaryLayer.getBounds(), fitPad());
    map.setMaxBounds(state.boundaryLayer.getBounds().pad(0.6));
  } catch (e) { /* pas de contour */ }
}
function fitPad() {
  const left = document.body.classList.contains('collapsed') || window.innerWidth < 1100 ? 30 : 410;
  return { paddingTopLeft: [left, 30], paddingBottomRight: [30, window.innerWidth < 760 ? window.innerHeight * 0.5 : 30] };
}
const inCasa = ll => !state.boundaryOuter || turf.booleanPointInPolygon(turf.point([ll.lng, ll.lat]), state.boundaryOuter);

// ---------------------------------------------------------------- Itinéraire (OSRM, serveurs FOSSGIS)
const ROUTERS = { car: 'routed-car', bike: 'routed-bike', foot: 'routed-foot' };
const pinIcon = (label, color) => L.divIcon({ className: '', iconSize: [30, 30], iconAnchor: [15, 30],
  html: `<div class="route-pin" style="background:${color}"><span>${label}</span></div>` });

function setupRouting() {
  document.querySelectorAll('#routeMode button').forEach(b => b.addEventListener('click', () => {
    state.route.profile = b.dataset.profile;
    document.querySelectorAll('#routeMode button').forEach(x => x.classList.toggle('on', x === b));
    computeRoute();
  }));
  $('#routeLocate').addEventListener('click', () => { state.route.awaitLocate = true; map.locate({ setView: false }); toast('Recherche de votre position…'); });
  $('#routeSwap').addEventListener('click', () => {
    const r = state.route;
    [r.start, r.end, r.startName, r.endName] = [r.end, r.start, r.endName, r.startName];
    drawRouteMarkers(); computeRoute();
  });
  $('#routeClear').addEventListener('click', clearRoute);
}

function routeTo(latlng, name) {
  map.closePopup();
  switchTab('analysis');
  if (state.tool !== 'route') setTool('route');
  setRoutePoint('end', latlng, name);
  if (!state.route.start) toast('Cliquez sur la carte pour choisir le départ (ou « Ma position »)');
}
window.routeTo = routeTo;
window.routeToFeature = id => {
  const f = state.all.find(x => x.properties.id === id);
  if (f) routeTo(L.latLng(f.geometry.coordinates[1], f.geometry.coordinates[0]), f.properties.name);
};

function routeClick(latlng) {
  if (!state.route.start) setRoutePoint('start', latlng);
  else if (!state.route.end) setRoutePoint('end', latlng);
  else setRoutePoint('end', latlng);
}

function setRoutePoint(which, latlng, name = '') {
  if (!inCasa(latlng)) { toast('Itinéraire limité à la commune de Casablanca'); return; }
  state.route[which] = latlng;
  state.route[which + 'Name'] = name;
  $('#routeCard').hidden = false;
  drawRouteMarkers();
  computeRoute();
}

function drawRouteMarkers() {
  const r = state.route;
  for (const k of ['start', 'end']) {
    if (r.markers[k]) { state.routeGroup.removeLayer(r.markers[k]); r.markers[k] = null; }
    if (!r[k]) continue;
    const m = L.marker(r[k], { icon: pinIcon(k === 'start' ? 'A' : 'B', k === 'start' ? '#22c55e' : '#ef4444'), draggable: true, zIndexOffset: 1000 }).addTo(state.routeGroup);
    m.on('dragend', () => {
      const ll = m.getLatLng();
      if (!inCasa(ll)) { toast('Itinéraire limité à la commune de Casablanca'); m.setLatLng(r[k]); return; }
      r[k] = ll; r[k + 'Name'] = ''; computeRoute();
    });
    r.markers[k] = m;
  }
  $('#routeStart').textContent = r.start ? (r.startName || `${r.start.lat.toFixed(5)}, ${r.start.lng.toFixed(5)}`) : 'Cliquez sur la carte…';
  $('#routeEnd').textContent = r.end ? (r.endName || `${r.end.lat.toFixed(5)}, ${r.end.lng.toFixed(5)}`) : (r.start ? 'Cliquez sur la carte…' : '—');
}

async function computeRoute() {
  const r = state.route;
  if (r.layer) { state.routeGroup.removeLayer(r.layer); r.layer = null; }
  if (!r.start || !r.end) { $('#routeSummary').innerHTML = ''; $('#routeSteps').innerHTML = ''; return; }
  const id = ++r.req;
  $('#routeSummary').innerHTML = '<p class="hint">Calcul de l\'itinéraire…</p>';
  const url = `https://routing.openstreetmap.de/${ROUTERS[r.profile]}/route/v1/driving/${r.start.lng},${r.start.lat};${r.end.lng},${r.end.lat}?overview=full&geometries=geojson&steps=true`;
  try {
    const res = await fetch(url);
    const j = await res.json();
    if (id !== r.req) return;
    if (j.code !== 'Ok' || !j.routes.length) throw new Error(j.message || 'aucun itinéraire');
    const route = j.routes[0];
    r.layer = L.layerGroup([
      L.geoJSON(route.geometry, { style: { color: '#0b1020', weight: 9, opacity: 0.55 } }),
      L.geoJSON(route.geometry, { style: { color: '#4f8cff', weight: 5.5, opacity: 1 } }),
    ]).addTo(state.routeGroup);
    Object.values(r.markers).forEach(m => m && m.bringToFront?.());
    const left = document.body.classList.contains('collapsed') || window.innerWidth < 760 ? 60 : 420;
    map.fitBounds(L.geoJSON(route.geometry).getBounds(), { paddingTopLeft: [left, 60], paddingBottomRight: [60, 60], maxZoom: 16 });
    const steps = route.legs[0].steps;
    $('#routeSummary').innerHTML = `<div class="route-sum"><b>${fmtDuration(route.duration)}</b><span>${fmtDist(route.distance)}</span></div>`;
    $('#routeSteps').innerHTML = steps.map((st, i) => `<li data-i="${i}"><span class="ri">${stepIcon(st)}</span><span>${esc(stepText(st, i === 0))}</span><small>${st.distance > 0 ? fmtDist(st.distance) : ''}</small></li>`).join('');
    $('#routeSteps').querySelectorAll('li').forEach(li => li.addEventListener('click', () => {
      const [lon, lat] = steps[li.dataset.i].maneuver.location;
      map.flyTo([lat, lon], 17, { duration: 0.6 });
    }));
  } catch (e) {
    if (id !== r.req) return;
    $('#routeSummary').innerHTML = `<p class="hint">Service d'itinéraire indisponible (${esc(e.message)}).</p>`;
    $('#routeSteps').innerHTML = '';
  }
}

function clearRoute() {
  const r = state.route;
  if (r.layer) state.routeGroup.removeLayer(r.layer);
  Object.values(r.markers).forEach(m => m && state.routeGroup.removeLayer(m));
  Object.assign(r, { start: null, end: null, startName: '', endName: '', layer: null, markers: {} });
  drawRouteMarkers();
  $('#routeSummary').innerHTML = ''; $('#routeSteps').innerHTML = '';
}

function fmtDuration(sec) {
  const m = Math.max(1, Math.round(sec / 60));
  return m < 60 ? `${m} min` : `${Math.floor(m / 60)} h ${String(m % 60).padStart(2, '0')}`;
}
const MOD = { left: 'à gauche', right: 'à droite', 'slight left': 'légèrement à gauche', 'slight right': 'légèrement à droite', 'sharp left': 'franchement à gauche', 'sharp right': 'franchement à droite', straight: 'tout droit', uturn: 'demi-tour' };
function stepText(st, first) {
  const m = st.maneuver, name = st.name ? ` sur ${st.name}` : '', dir = MOD[m.modifier] || '';
  switch (m.type) {
    case 'depart': return `Départ${name}`;
    case 'arrive': return 'Vous êtes arrivé à destination';
    case 'roundabout': case 'rotary': case 'roundabout turn': return `Au rond-point, prenez la ${m.exit ? m.exit + (m.exit === 1 ? 're' : 'e') + ' ' : ''}sortie${name}`;
    case 'exit roundabout': case 'exit rotary': return `Sortez du rond-point${name}`;
    case 'merge': return `Rejoignez la voie ${dir}${name}`;
    case 'on ramp': return `Prenez la bretelle ${dir}${name}`;
    case 'off ramp': return `Prenez la sortie ${dir}${name}`;
    case 'fork': return `À l'embranchement, restez ${dir}${name}`;
    case 'end of road': return `Au bout de la route, tournez ${dir}${name}`;
    case 'continue': case 'new name': return m.modifier && m.modifier !== 'straight' ? `Continuez ${dir}${name}` : `Continuez tout droit${name}`;
    default: return m.modifier === 'uturn' ? `Faites demi-tour${name}` : m.modifier === 'straight' ? `Continuez tout droit${name}` : `Tournez ${dir}${name}`;
  }
}
function stepIcon(st) {
  const t = st.maneuver.type, mod = st.maneuver.modifier || '';
  if (t === 'depart') return 'A';
  if (t === 'arrive') return 'B';
  if (t.includes('roundabout') || t.includes('rotary')) return '⟳';
  if (mod === 'uturn') return '↶';
  if (mod.includes('left')) return '↰';
  if (mod.includes('right')) return '↱';
  return '↑';
}

// ---------------------------------------------------------------- Arrondissements
const DIST_RAMP = ['#e0ecff', '#a9c6ff', '#6f9bff', '#4f6ff0', '#4338ca', '#2e1a8a'];
const fmtNum = n => Number(n).toLocaleString(LOCALE(), { maximumFractionDigits: n < 10 ? 1 : 0 });

async function loadDistricts() {
  try {
    const res = await fetch('data/arrondissements.geojson');
    if (!res.ok) return;
    const fc = await res.json();
    fc.features.forEach(f => { f.properties.area = turf.area(f) / 1e6; });
    state.districts = fc;
  } catch (e) { /* facultatif */ }
}

function districtStats() {
  if (!state.districts) return [];
  const pts = turf.featureCollection(activeFeatures());
  return state.districts.features.map(d => {
    const n = turf.pointsWithinPolygon(pts, d).features.length;
    return { f: d, name: d.properties.name, n, area: d.properties.area, dens: n / d.properties.area };
  });
}

function buildDistricts() {
  const stats = districtStats();
  if (!stats.length) { toast(T('noDistricts')); return; }
  const vals = stats.map(s => s.dens).sort((a, b) => a - b);
  state.distMin = vals[0]; state.distMax = vals[vals.length - 1];
  // classes par quantiles
  const breaks = DIST_RAMP.map((_, i) => vals[Math.floor(i / DIST_RAMP.length * vals.length)]);
  const color = v => DIST_RAMP[breaks.filter(b => v >= b).length - 1] || DIST_RAMP[0];
  state.districtLayer = L.layerGroup(stats.map(s => L.geoJSON(s.f, {
    style: { color: '#ffffff', weight: 1.5, fillColor: color(s.dens), fillOpacity: 0.7 },
    onEachFeature: (f, l) => {
      l.bindTooltip(`<b>${esc(s.name)}</b><br>${fmt(s.n)} ${T('facilities')} · ${fmtNum(s.dens)} / km²`, { sticky: true, className: 'measure-tip' });
      l.on('mouseover', () => l.setStyle({ weight: 3, color: '#111827' }));
      l.on('mouseout', () => l.setStyle({ weight: 1.5, color: '#ffffff' }));
      l.on('click', () => map.fitBounds(l.getBounds(), { padding: [40, 40] }));
    },
  }))).addTo(map);
  // étiquettes
  stats.forEach(s => {
    const c = turf.pointOnFeature(s.f).geometry.coordinates;
    L.marker([c[1], c[0]], { interactive: false, icon: L.divIcon({ className: 'dist-label', html: `<span>${esc(s.name)}</span><b>${fmt(s.n)}</b>`, iconSize: [110, 34], iconAnchor: [55, 17] }) }).addTo(state.districtLayer);
  });
}

function renderDistrictTable() {
  const box = $('#districtTable');
  if (!box) return;
  const stats = districtStats().sort((a, b) => b.n - a.n);
  if (!stats.length) { box.innerHTML = `<p class="hint">${T('noDistricts')}</p>`; return; }
  const max = Math.max(1, ...stats.map(s => s.n));
  box.innerHTML = `<div class="dt-head"><span>${T('district')}</span><span>${T('count')}</span><span>/ km²</span></div>` + stats.map((s, i) => `
    <div class="dt-row" data-i="${i}"><span class="dt-name">${esc(s.name)}<i style="width:${s.n / max * 100}%"></i></span><span>${fmt(s.n)}</span><span>${fmtNum(s.dens)}</span></div>`).join('');
  box.querySelectorAll('.dt-row').forEach(r => r.addEventListener('click', () => {
    const s = stats[r.dataset.i];
    if (state.mode !== 'district') setMode('district');
    map.fitBounds(L.geoJSON(s.f).getBounds(), { padding: [40, 40] });
  }));
}

// ---------------------------------------------------------------- Couverture du territoire
function runCoverage() {
  if (!state.boundaryOuter) return;
  const cat = $('#covCat').value, dist = Number($('#covDist').value);
  const pts = state.features[cat].map(f => f.geometry.coordinates);
  if (!pts.length) return;
  clearCoverage(false);
  const cell = 0.25; // km
  const grid = turf.squareGrid(turf.bbox(state.boundaryOuter), cell, { units: 'kilometers', mask: state.boundaryOuter });
  const kx = 111.32 * Math.cos(33.57 * Math.PI / 180), ky = 110.57; // km par degré
  let covered = 0, total = 0, worst = 0;
  const ds = [];
  for (const c of grid.features) {
    const [x0, y0, x1, y1] = turf.bbox(c);
    const cx = (x0 + x1) / 2, cy = (y0 + y1) / 2;
    let best = Infinity;
    for (const [px, py] of pts) {
      const dx = (px - cx) * kx, dy = (py - cy) * ky, d = dx * dx + dy * dy;
      if (d < best) best = d;
    }
    const d = Math.sqrt(best) * 1000;
    c.properties.d = d;
    total++; ds.push(d);
    if (d <= dist) covered++; else worst = Math.max(worst, d);
  }
  ds.sort((a, b) => a - b);
  const area = total * cell * cell;
  state.coverage = { cat, dist };
  state.coverageLayer = L.geoJSON(grid, {
    style: f => f.properties.d <= dist
      ? { stroke: false, fillColor: '#22c55e', fillOpacity: 0.22 }
      : { stroke: false, fillColor: '#ef4444', fillOpacity: Math.min(0.75, 0.3 + (f.properties.d - dist) / 4000) },
    onEachFeature: (f, l) => l.bindTooltip(`${T('nearestAt')} ${fmtDist(f.properties.d)}`, { sticky: true, className: 'measure-tip' }),
  }).addTo(map);
  state.coverageLayer.bringToBack();
  const pct = covered / total * 100;
  $('#covResult').innerHTML = `
    <div class="cov-kpis">
      <div><b>${pct.toLocaleString(LOCALE(), { maximumFractionDigits: 1 })} %</b><span>${T('covered')}</span></div>
      <div><b>${fmtNum((total - covered) * cell * cell)} km²</b><span>${T('notCovered')}</span></div>
      <div><b>${fmtDist(ds[Math.floor(ds.length / 2)])}</b><span>${T('median')}</span></div>
      <div><b>${fmtDist(ds[ds.length - 1])}</b><span>${T('max')}</span></div>
    </div>
    <div class="cov-bar"><i style="width:${pct}%"></i></div>
    <p class="hint">${T('covNote')(CATEGORIES[cat].label.toLowerCase(), fmtDist(dist), fmtNum(area))}</p>`;
  renderLegend();
}
function clearCoverage(redraw = true) {
  if (state.coverageLayer) { map.removeLayer(state.coverageLayer); state.coverageLayer = null; }
  state.coverage = null;
  if (redraw) { $('#covResult').innerHTML = ''; renderLegend(); }
}

// ---------------------------------------------------------------- Comparaison OSM / satellite
function toggleCompare() {
  if (state.compare) {
    map.removeLayer(state.compare.layer);
    state.compare.el.remove();
    map.off('move', state.compare.update);
    state.compare = null;
    $('#compareBtn').classList.remove('on');
    return;
  }
  if (!map.getPane('compare')) { map.createPane('compare'); map.getPane('compare').style.zIndex = 250; }
  const layer = L.tileLayer(`${ESRI}/World_Imagery/MapServer/tile/{z}/{y}/{x}`, { pane: 'compare', maxZoom: 19, attribution: 'Imagerie © Esri, Maxar' }).addTo(map);
  const el = document.createElement('div');
  el.className = 'swipe';
  el.innerHTML = `<input type="range" min="0" max="1" step="0.001" value="0.5" aria-label="Curseur de comparaison"><span class="swipe-line"></span><span class="swipe-tag l">${BASEMAPS[state.basemap].label}</span><span class="swipe-tag r">Satellite</span>`;
  map.getContainer().appendChild(el);
  const range = el.querySelector('input');
  L.DomEvent.disableClickPropagation(el);
  const update = () => {
    const size = map.getSize(), x = size.x * Number(range.value);
    const nw = map.containerPointToLayerPoint([0, 0]), se = map.containerPointToLayerPoint(size);
    layer.getContainer().style.clip = `rect(${nw.y}px, ${se.x}px, ${se.y}px, ${nw.x + x}px)`;
    el.querySelector('.swipe-line').style.left = `${x}px`;
  };
  range.addEventListener('input', update);
  map.on('move', update);
  layer.on('load', update);
  state.compare = { layer, el, update };
  update();
  $('#compareBtn').classList.add('on');
}

// ---------------------------------------------------------------- Impression / PDF
function printMap() {
  const d = new Date().toLocaleDateString(LOCALE(), { day: 'numeric', month: 'long', year: 'numeric' });
  const modeLbl = { points: T('points'), heat: T('heatmap'), hex: T('hexagons'), district: T('districtsShort') }[state.mode];
  $('#printSub').textContent = ` — ${modeLbl} · ${[...state.active].map(k => CATEGORIES[k].label).join(', ')} · ${d}`;
  document.body.classList.add('printing');
  map.invalidateSize();
  setTimeout(() => { window.print(); }, 600);
}
window.addEventListener('afterprint', () => { document.body.classList.remove('printing'); map.invalidateSize(); });

// ---------------------------------------------------------------- Méthodologie
function openAbout() {
  const total = state.all.length;
  $('#aboutBody').innerHTML = T('about')(fmt(total), state.updated ? new Date(state.updated).toLocaleDateString(LOCALE()) : '—', state.districts ? state.districts.features.length : 0);
  $('#about').hidden = false;
}

// ---------------------------------------------------------------- Langues
const LOCALE = () => ({ fr: 'fr-FR', en: 'en-GB', ar: 'ar-MA' }[state.lang] || 'fr-FR');
const CAT_I18N = {
  en: { hospital: ['Hospitals', 'Hospital'], clinic: ['Clinics', 'Clinic'], pharmacy: ['Pharmacies', 'Pharmacy'], school: ['Schools', 'School'], university: ['Universities', 'University'] },
  ar: { hospital: ['المستشفيات', 'مستشفى'], clinic: ['المصحات', 'مصحة'], pharmacy: ['الصيدليات', 'صيدلية'], school: ['المدارس', 'مدرسة'], university: ['الجامعات', 'جامعة'] },
  fr: { hospital: ['Hôpitaux', 'Hôpital'], clinic: ['Cliniques', 'Clinique'], pharmacy: ['Pharmacies', 'Pharmacie'], school: ['Écoles', 'École'], university: ['Universités', 'Université'] },
};
const I18N = {
  fr: {
    title: 'Géoportail Casablanca', subtitle: 'Équipements de santé & d\'éducation', kFacilities: 'équipements', kVisible: 'dans la vue', kDensity: 'par km² (vue)',
    tabLayers: 'Couches', tabAnalysis: 'Analyse', tabData: 'Données', search: 'Rechercher un équipement…', themes: 'Thématiques', representation: 'Représentation', basemap: 'Fond de carte', tools: 'Outils',
    points: 'Points', heatmap: 'Heatmap', hexagons: 'Hexagones', districtsShort: 'Arrond.', proximity: 'Proximité', measure: 'Mesure', zoneFree: 'Zone libre', zoneCircle: 'Zone cercle', route: 'Itinéraire',
    coverage: 'Couverture du territoire', coverageHint: 'Part de la commune située à moins d\'une distance donnée (à vol d\'oiseau) de l\'équipement le plus proche.', theme: 'Thématique', threshold: 'Seuil', computeCoverage: 'Calculer la couverture', clear: 'Effacer',
    distribution: 'Répartition', districts: 'Par arrondissement', mapExport: 'Carte', printPdf: 'Imprimer / PDF', compare: 'Comparer OSM / satellite', method: 'Méthodologie', language: 'Langue', export: 'Export', copyLink: 'Copier le lien',
    legend: 'Légende', heatLegend: 'Densité (heatmap)', hexLegend: 'Équipements / cellule', districtLegend: 'Équipements / km²', low: 'faible', high: 'forte', facilities: 'équipements', district: 'Arrondissement', count: 'Nombre',
    noDistricts: 'Limites des arrondissements indisponibles', covered: 'du territoire couvert', notCovered: 'non couverts', median: 'distance médiane', max: 'point le plus éloigné', nearestAt: 'Équipement le plus proche à',
    covNote: (c, d, a) => `Grille de 250 m sur ${a} km². Zones rouges : à plus de ${d} de ${c}. Distance à vol d'oiseau.`, chooseTool: 'Choisissez un outil puis cliquez sur la carte.', cellSize: 'Taille des cellules',
    about: (n, d, k) => `<h2>Méthodologie</h2>
      <p><b>Objectif.</b> Visualiser et analyser l'offre d'équipements de santé et d'éducation de la commune de Casablanca.</p>
      <p><b>Données.</b> ${n} équipements extraits d'OpenStreetMap via l'API Overpass (balises <code>amenity</code> : hospital, clinic, doctors, pharmacy, school, university, college), instantané du ${d}. Limite communale et ${k} arrondissements : relations administratives OSM (Nominatim). Les points hors commune sont exclus.</p>
      <p><b>Traitements.</b> Densité par grille hexagonale et heatmap ; densité par arrondissement (équipements / km², classes par quantiles) ; proximité et couverture par distance euclidienne (grille de 250 m) ; zones d'étude par intersection point-polygone (Turf.js).</p>
      <p><b>Itinéraires.</b> Moteur OSRM sur le graphe routier OSM (serveurs FOSSGIS), profils voiture, vélo et piéton.</p>
      <p><b>Limites.</b> La complétude d'OpenStreetMap varie selon les quartiers ; certaines catégories (cabinets médicaux, écoles privées) peuvent être sous-représentées. Les distances de couverture sont à vol d'oiseau, pas des temps de trajet.</p>
      <p><b>Technologies.</b> Leaflet, Turf.js, Leaflet.markercluster, Leaflet.heat, Leaflet.draw, OSRM. Code source : <a href="https://github.com/Geogueddari/geoportail-casablanca" target="_blank" rel="noopener">GitHub</a>.</p>
      <p class="hint">Réalisation : Abdeljabbar Elgaddari — développeur full-stack &amp; SIG web.</p>`,
  },
  en: {
    title: 'Casablanca Geoportal', subtitle: 'Health & education facilities', kFacilities: 'facilities', kVisible: 'in view', kDensity: 'per km² (view)',
    tabLayers: 'Layers', tabAnalysis: 'Analysis', tabData: 'Data', search: 'Search a facility…', themes: 'Themes', representation: 'Display', basemap: 'Basemap', tools: 'Tools',
    points: 'Points', heatmap: 'Heatmap', hexagons: 'Hexagons', districtsShort: 'Districts', proximity: 'Proximity', measure: 'Measure', zoneFree: 'Free zone', zoneCircle: 'Circle zone', route: 'Directions',
    coverage: 'Territory coverage', coverageHint: 'Share of the municipality within a given straight-line distance of the nearest facility.', theme: 'Theme', threshold: 'Threshold', computeCoverage: 'Compute coverage', clear: 'Clear',
    distribution: 'Distribution', districts: 'By district', mapExport: 'Map', printPdf: 'Print / PDF', compare: 'Compare OSM / satellite', method: 'Methodology', language: 'Language', export: 'Export', copyLink: 'Copy link',
    legend: 'Legend', heatLegend: 'Density (heatmap)', hexLegend: 'Facilities / cell', districtLegend: 'Facilities / km²', low: 'low', high: 'high', facilities: 'facilities', district: 'District', count: 'Count',
    noDistricts: 'District boundaries unavailable', covered: 'of territory covered', notCovered: 'not covered', median: 'median distance', max: 'farthest point', nearestAt: 'Nearest facility at',
    covNote: (c, d, a) => `250 m grid over ${a} km². Red areas: more than ${d} from ${c}. Straight-line distance.`, chooseTool: 'Pick a tool, then click on the map.', cellSize: 'Cell size',
    about: (n, d, k) => `<h2>Methodology</h2>
      <p><b>Goal.</b> Visualise and analyse health and education facilities in the municipality of Casablanca.</p>
      <p><b>Data.</b> ${n} facilities from OpenStreetMap via the Overpass API (<code>amenity</code> tags), snapshot of ${d}. Municipal boundary and ${k} districts from OSM administrative relations. Points outside the municipality are excluded.</p>
      <p><b>Processing.</b> Hexagonal and heatmap density; density per district (quantile classes); proximity and coverage by Euclidean distance (250 m grid); study areas by point-in-polygon (Turf.js).</p>
      <p><b>Routing.</b> OSRM on the OSM road graph (FOSSGIS servers), car, bike and foot profiles.</p>
      <p><b>Limits.</b> OSM completeness varies by neighbourhood. Coverage distances are straight-line, not travel times.</p>
      <p><b>Stack.</b> Leaflet, Turf.js, markercluster, heat, draw, OSRM. Source: <a href="https://github.com/Geogueddari/geoportail-casablanca" target="_blank" rel="noopener">GitHub</a>.</p>
      <p class="hint">Built by Abdeljabbar Elgaddari — full-stack &amp; web GIS developer.</p>`,
  },
  ar: {
    title: 'البوابة الجغرافية للدار البيضاء', subtitle: 'المرافق الصحية والتعليمية', kFacilities: 'مرفق', kVisible: 'في العرض', kDensity: 'لكل كم² (العرض)',
    tabLayers: 'الطبقات', tabAnalysis: 'التحليل', tabData: 'البيانات', search: 'ابحث عن مرفق…', themes: 'المواضيع', representation: 'طريقة العرض', basemap: 'الخريطة الأساسية', tools: 'الأدوات',
    points: 'نقاط', heatmap: 'خريطة حرارية', hexagons: 'سداسيات', districtsShort: 'المقاطعات', proximity: 'القرب', measure: 'القياس', zoneFree: 'منطقة حرة', zoneCircle: 'منطقة دائرية', route: 'المسار',
    coverage: 'تغطية المجال', coverageHint: 'نسبة مساحة الجماعة الواقعة على مسافة معينة (خط مستقيم) من أقرب مرفق.', theme: 'الموضوع', threshold: 'العتبة', computeCoverage: 'حساب التغطية', clear: 'مسح',
    distribution: 'التوزيع', districts: 'حسب المقاطعة', mapExport: 'الخريطة', printPdf: 'طباعة / PDF', compare: 'مقارنة OSM / قمر صناعي', method: 'المنهجية', language: 'اللغة', export: 'تصدير', copyLink: 'نسخ الرابط',
    legend: 'مفتاح الخريطة', heatLegend: 'الكثافة', hexLegend: 'مرافق / خلية', districtLegend: 'مرافق / كم²', low: 'منخفضة', high: 'مرتفعة', facilities: 'مرفق', district: 'المقاطعة', count: 'العدد',
    noDistricts: 'حدود المقاطعات غير متوفرة', covered: 'من المجال مغطى', notCovered: 'غير مغطاة', median: 'المسافة الوسيطة', max: 'أبعد نقطة', nearestAt: 'أقرب مرفق على بعد',
    covNote: (c, d, a) => `شبكة 250 م على ${a} كم². المناطق الحمراء: أبعد من ${d} عن ${c}. مسافة بخط مستقيم.`, chooseTool: 'اختر أداة ثم انقر على الخريطة.', cellSize: 'حجم الخلايا',
    about: (n, d, k) => `<h2>المنهجية</h2>
      <p><b>الهدف.</b> عرض وتحليل المرافق الصحية والتعليمية بجماعة الدار البيضاء.</p>
      <p><b>البيانات.</b> ${n} مرفقًا من OpenStreetMap عبر واجهة Overpass، نسخة بتاريخ ${d}. حدود الجماعة و${k} مقاطعة من العلاقات الإدارية لـ OSM.</p>
      <p><b>المعالجة.</b> كثافة سداسية وحرارية، كثافة حسب المقاطعة، القرب والتغطية بالمسافة الإقليدية، مناطق الدراسة (Turf.js).</p>
      <p><b>المسارات.</b> محرك OSRM على شبكة طرق OSM.</p>
      <p><b>الحدود.</b> اكتمال بيانات OSM يختلف حسب الأحياء، ومسافات التغطية بخط مستقيم.</p>
      <p class="hint">إنجاز: عبد الجبار الكداري — مطور ويب ونظم معلومات جغرافية.</p>`,
  },
};
const T = k => (I18N[state.lang] && I18N[state.lang][k]) ?? I18N.fr[k] ?? k;

const I18N_BIND = [
  ['.brand h1', 'title'], ['.brand p', 'subtitle'],
  ['#kpiTotal + .kpi-lbl', 'kFacilities'], ['#kpiVisible + .kpi-lbl', 'kVisible'], ['#kpiDensity + .kpi-lbl', 'kDensity'],
  ['.tab[data-tab=layers]', 'tabLayers'], ['.tab[data-tab=analysis]', 'tabAnalysis'], ['.tab[data-tab=data]', 'tabData'],
  ['#viewMode [data-mode=points]', 'points'], ['#viewMode [data-mode=heat]', 'heatmap'], ['#viewMode [data-mode=hex]', 'hexagons'], ['#viewMode [data-mode=district]', 'districtsShort'],
  ['#pane-layers h2:nth-of-type(1)', 'themes'], ['#pane-layers h2:nth-of-type(2)', 'representation'], ['#pane-layers h2:nth-of-type(3)', 'basemap'], ['#pane-analysis h2:nth-of-type(1)', 'tools'],
  ['#permalink', 'copyLink'],
];
const TOOL_KEYS = { proximity: 'proximity', measure: 'measure', polygon: 'zoneFree', circle: 'zoneCircle', route: 'route' };

function applyLang(lang) {
  state.lang = I18N[lang] ? lang : 'fr';
  try { localStorage.setItem('gp-lang', state.lang); } catch { /* ignore */ }
  document.documentElement.lang = state.lang;
  const rtl = state.lang === 'ar';
  $('#panel').dir = rtl ? 'rtl' : 'ltr';
  $('#about').dir = rtl ? 'rtl' : 'ltr';
  for (const [k, [pl, one]] of Object.entries(CAT_I18N[state.lang])) { CATEGORIES[k].label = pl; CATEGORIES[k].one = one; }
  for (const [sel, key] of I18N_BIND) { const el = document.querySelector(sel); if (el) el.textContent = T(key); }
  document.querySelectorAll('[data-i18n]').forEach(el => { el.textContent = T(el.dataset.i18n); });
  document.querySelectorAll('.tool').forEach(b => { const t = b.querySelector('.ti'); b.textContent = ''; b.append(t, T(TOOL_KEYS[b.dataset.tool])); });
  $('#search').placeholder = T('search');
  if (!state.tool) $('#toolHint').textContent = T('chooseTool');
  document.querySelectorAll('#langSwitch button').forEach(b => b.classList.toggle('on', b.dataset.lang === state.lang));
  $('#covCat').innerHTML = Object.entries(CATEGORIES).map(([k, c]) => `<option value="${k}">${c.label}</option>`).join('');
  $('#covCat').value = state.coverage?.cat || 'pharmacy';
  if (state.ready) { renderLayerList(); renderStats(); renderLegend(); updateKpis(); if (state.mode === 'district') renderMode(); }
}

function setupExtras() {
  $('#covDist').addEventListener('input', e => { $('#covDistVal').textContent = fmtDist(+e.target.value); });
  $('#covRun').addEventListener('click', runCoverage);
  $('#covClear').addEventListener('click', () => clearCoverage());
  $('#compareBtn').addEventListener('click', toggleCompare);
  $('#printMap').addEventListener('click', printMap);
  $('#aboutBtn').addEventListener('click', openAbout);
  $('#aboutClose').addEventListener('click', () => { $('#about').hidden = true; });
  $('#about').addEventListener('click', e => { if (e.target.id === 'about') $('#about').hidden = true; });
  document.addEventListener('keydown', e => { if (e.key === 'Escape') $('#about').hidden = true; });
  document.querySelectorAll('#langSwitch button').forEach(b => b.addEventListener('click', () => applyLang(b.dataset.lang)));
}

// ---------------------------------------------------------------- Démarrage
async function init() {
  readHash();
  setBasemap(state.basemap);
  renderBasemaps();
  setupUi();
  document.querySelectorAll('#viewMode button').forEach(b => b.classList.toggle('on', b.dataset.mode === state.mode));
  await loadBoundary();
  await loadDistricts();
  setupExtras();
  setupRouting();
  try {
    const elements = await loadData();
    state.features = toFeatures(elements);
    if (state.boundaryOuter) for (const k of Object.keys(state.features)) state.features[k] = state.features[k].filter(f => turf.booleanPointInPolygon(f, state.boundaryOuter));
    state.all = Object.values(state.features).flat();
    buildPointLayers();
    renderLayerList();
    renderStats();
    setupSearch();
    state.ready = true;
    applyLang(state.lang);
    renderMode();
    $('#source').textContent = `© contributeurs OpenStreetMap (ODbL), via l'API Overpass${state.updated ? ` – instantané du ${new Date(state.updated).toLocaleDateString('fr-FR')}` : ' – données en direct'}.`;
    $('#loader').classList.add('hidden');
  } catch (e) {
    $('#loader').querySelector('.spinner').style.display = 'none';
    $('#loaderMsg').innerHTML = `Serveurs indisponibles (${esc(e.message)}). <a href="#" style="color:#9cb8ff" onclick="location.reload();return false">Réessayer</a>`;
  }
}
init();
