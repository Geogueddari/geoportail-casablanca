// Géoportail des équipements de Casablanca
// Leaflet + OpenStreetMap (Overpass API) + Turf.js

const CATEGORIES = {
  hospital:   { label: 'Hôpitaux', one: 'Hôpital',     color: '#d63a3a', match: t => t.amenity === 'hospital' },
  clinic:     { label: 'Cliniques', one: 'Clinique',    color: '#e98b2a', match: t => t.amenity === 'clinic' || t.amenity === 'doctors' },
  pharmacy:   { label: 'Pharmacies', one: 'Pharmacie',   color: '#2f9e44', match: t => t.amenity === 'pharmacy' },
  school:     { label: 'Écoles', one: 'École',       color: '#1f6feb', match: t => t.amenity === 'school' },
  university: { label: 'Universités', one: 'Université',  color: '#7048e8', match: t => t.amenity === 'university' || t.amenity === 'college' },
};

// Emprise de Casablanca (sud, ouest, nord, est)
const BBOX = [33.45, -7.75, 33.65, -7.45];
const OVERPASS_URLS = [
  'https://overpass.kumi.systems/api/interpreter',
  'https://overpass-api.de/api/interpreter',
  'https://overpass.private.coffee/api/interpreter',
];
const QUERY = `[out:json][timeout:90][bbox:${BBOX.join(',')}];
(node["amenity"~"^(hospital|clinic|doctors|pharmacy|school|university|college)$"];
 way["amenity"~"^(hospital|clinic|doctors|pharmacy|school|university|college)$"];);
out center tags qt;`;

const map = L.map('map', { zoomControl: true }).setView([33.573, -7.59], 12);
const baseLayers = {
  'Plan (OSM)': L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
    maxZoom: 19, attribution: '© OpenStreetMap',
  }).addTo(map),
  'Clair (Carto)': L.tileLayer('https://{s}.basemaps.cartocdn.com/light_all/{z}/{x}/{y}{r}.png', {
    maxZoom: 19, attribution: '© OpenStreetMap © CARTO',
  }),
};
L.control.layers(baseLayers, null, { position: 'topright' }).addTo(map);
L.control.scale({ imperial: false }).addTo(map);

const state = { features: {}, groups: {}, active: new Set(Object.keys(CATEGORIES)), analysis: L.layerGroup().addTo(map), lastClick: null };

function categorize(tags) {
  for (const [key, cat] of Object.entries(CATEGORIES)) if (cat.match(tags)) return key;
  return null;
}

function toFeatures(elements) {
  const out = Object.fromEntries(Object.keys(CATEGORIES).map(k => [k, []]));
  for (const el of elements) {
    const lat = el.lat ?? el.center?.lat;
    const lon = el.lon ?? el.center?.lon;
    if (lat == null || lon == null) continue;
    const tags = el.tags || {};
    const cat = categorize(tags);
    if (!cat) continue;
    out[cat].push(turf.point([lon, lat], {
      id: `${el.type}/${el.id}`,
      name: tags['name:fr'] || tags.name || tags['name:ar'] || 'Sans nom',
      category: cat,
      address: [tags['addr:housenumber'], tags['addr:street']].filter(Boolean).join(' '),
      phone: tags.phone || tags['contact:phone'] || '',
      opening: tags.opening_hours || '',
    }));
  }
  return out;
}

function popupHtml(p) {
  const cat = CATEGORIES[p.category];
  return `<div class="popup"><h3>${escapeHtml(p.name)}</h3>
    <p style="color:${cat.color};font-weight:600">${cat.one}</p>
    ${p.address ? `<p>${escapeHtml(p.address)}</p>` : ''}
    ${p.phone ? `<p>☎ ${escapeHtml(p.phone)}</p>` : ''}
    ${p.opening ? `<p>Horaires : ${escapeHtml(p.opening)}</p>` : ''}
    <p><a href="https://www.openstreetmap.org/${p.id}" target="_blank" rel="noopener">Voir sur OSM</a></p></div>`;
}

function escapeHtml(s) {
  return String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

function buildLayers() {
  for (const [key, cat] of Object.entries(CATEGORIES)) {
    const group = L.markerClusterGroup({
      showCoverageOnHover: false,
      maxClusterRadius: 45,
      iconCreateFunction: c => L.divIcon({
        html: `<div style="background:${cat.color};color:#fff;border-radius:50%;width:34px;height:34px;display:flex;align-items:center;justify-content:center;font-weight:600;font-size:12px;border:2px solid #fff;box-shadow:0 1px 4px rgba(0,0,0,.3)">${c.getChildCount()}</div>`,
        className: '', iconSize: [34, 34],
      }),
    });
    for (const f of state.features[key]) {
      const [lon, lat] = f.geometry.coordinates;
      const m = L.circleMarker([lat, lon], { radius: 6, color: '#fff', weight: 2, fillColor: cat.color, fillOpacity: 1 });
      m.bindPopup(popupHtml(f.properties));
      m.feature = f;
      group.addLayer(m);
    }
    state.groups[key] = group;
    if (state.active.has(key)) group.addTo(map);
  }
}

function renderLayerControls() {
  const box = document.getElementById('layers');
  box.innerHTML = '';
  for (const [key, cat] of Object.entries(CATEGORIES)) {
    const row = document.createElement('label');
    row.className = 'layer';
    row.innerHTML = `<input type="checkbox" ${state.active.has(key) ? 'checked' : ''}>
      <span class="dot" style="background:${cat.color}"></span>${cat.label}
      <span class="count">${state.features[key].length}</span>`;
    row.querySelector('input').addEventListener('change', e => {
      if (e.target.checked) { state.active.add(key); state.groups[key].addTo(map); }
      else { state.active.delete(key); map.removeLayer(state.groups[key]); }
      if (state.lastClick) runProximity(state.lastClick);
    });
    box.appendChild(row);
  }
}

function renderStats() {
  const total = Object.values(state.features).reduce((s, a) => s + a.length, 0);
  const max = Math.max(...Object.values(state.features).map(a => a.length), 1);
  document.getElementById('stats').innerHTML =
    Object.entries(CATEGORIES).map(([k, c]) => `
      <div class="bar"><span>${c.label}</span>
        <div class="track"><div class="fill" style="width:${(state.features[k].length / max) * 100}%;background:${c.color}"></div></div>
        <span class="n">${state.features[k].length}</span></div>`).join('') +
    `<p class="hint" style="margin-top:8px">${total.toLocaleString('fr-FR')} équipements au total${state.updated ? ` · données du ${new Date(state.updated).toLocaleDateString('fr-FR')}` : ''}</p>`;
}

function runProximity(latlng) {
  state.lastClick = latlng;
  state.analysis.clearLayers();
  const radius = Number(document.getElementById('radius').value);
  const origin = turf.point([latlng.lng, latlng.lat]);
  const buffer = turf.circle(origin, radius / 1000, { steps: 64, units: 'kilometers' });
  L.geoJSON(buffer, { style: { color: '#1d2433', weight: 1.5, dashArray: '4 4', fillOpacity: 0.06 } }).addTo(state.analysis);
  L.circleMarker(latlng, { radius: 7, color: '#1d2433', weight: 3, fillColor: '#fff', fillOpacity: 1 }).addTo(state.analysis);

  const rows = [];
  for (const key of state.active) {
    const pts = state.features[key];
    if (!pts.length) continue;
    const nearest = turf.nearestPoint(origin, turf.featureCollection(pts));
    const distM = Math.round(turf.distance(origin, nearest, { units: 'kilometers' }) * 1000);
    const inRadius = turf.pointsWithinPolygon(turf.featureCollection(pts), buffer).features.length;
    const [lon, lat] = nearest.geometry.coordinates;
    L.polyline([latlng, [lat, lon]], { color: CATEGORIES[key].color, weight: 2, opacity: .8 }).addTo(state.analysis);
    rows.push(`<div class="row"><span class="dot" style="background:${CATEGORIES[key].color}"></span>
      <b>${escapeHtml(nearest.properties.name)}</b><span>${distM.toLocaleString('fr-FR')} m</span></div>
      <div class="row" style="padding-left:20px;color:var(--muted)">${inRadius} ${(inRadius > 1 ? CATEGORIES[key].label : CATEGORIES[key].one).toLowerCase()} dans le rayon</div>`);
  }
  const box = document.getElementById('nearest');
  box.classList.toggle('empty', !rows.length);
  box.innerHTML = rows.length ? rows.join('') : 'Activez au moins une couche.';
}

function setupSearch() {
  const input = document.getElementById('search');
  const list = document.getElementById('results');
  const all = () => Object.values(state.features).flat();
  input.addEventListener('input', () => {
    const q = input.value.trim().toLowerCase();
    list.innerHTML = '';
    if (q.length < 2) return;
    all().filter(f => f.properties.name.toLowerCase().includes(q)).slice(0, 12).forEach(f => {
      const li = document.createElement('li');
      li.innerHTML = `<span class="dot" style="background:${CATEGORIES[f.properties.category].color}"></span>${escapeHtml(f.properties.name)}`;
      li.addEventListener('click', () => {
        const key = f.properties.category;
        if (!state.active.has(key)) { state.active.add(key); state.groups[key].addTo(map); renderLayerControls(); }
        const marker = state.groups[key].getLayers().find(m => m.feature === f);
        state.groups[key].zoomToShowLayer(marker, () => marker.openPopup());
      });
      list.appendChild(li);
    });
  });
}

function setupExport() {
  document.getElementById('export').addEventListener('click', () => {
    const fc = turf.featureCollection([...state.active].flatMap(k => state.features[k]));
    const blob = new Blob([JSON.stringify(fc, null, 2)], { type: 'application/geo+json' });
    const a = Object.assign(document.createElement('a'), { href: URL.createObjectURL(blob), download: 'equipements_casablanca.geojson' });
    a.click();
    URL.revokeObjectURL(a.href);
  });
}

async function fetchOverpass() {
  const loader = document.getElementById('loader');
  let lastErr;
  for (let round = 0; round < 2; round++) {
    for (const [i, url] of OVERPASS_URLS.entries()) {
      loader.textContent = `Chargement des données OpenStreetMap… (serveur ${i + 1}/${OVERPASS_URLS.length})`;
      const ctl = new AbortController();
      const timer = setTimeout(() => ctl.abort(), 100000);
      try {
        const res = await fetch(`${url}?data=${encodeURIComponent(QUERY)}`, { signal: ctl.signal });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        return (await res.json()).elements;
      } catch (e) {
        lastErr = e.name === 'AbortError' ? new Error('délai dépassé') : e;
      } finally {
        clearTimeout(timer);
      }
    }
  }
  throw lastErr;
}

// 1) Instantané hebdomadaire (data/equipements.json, généré par GitHub Actions)
// 2) Sinon, requête Overpass en direct
async function loadData() {
  try {
    const res = await fetch('data/equipements.json', { cache: 'no-cache' });
    if (res.ok) {
      const { rows, updated } = await res.json();
      state.updated = updated;
      return rows.map(([lon, lat, amenity, name, street, phone, opening, id]) => ({
        type: { n: 'node', w: 'way', r: 'relation' }[id[0]], id: id.slice(1), lat, lon,
        tags: { amenity: amenity === 'clinic' ? 'clinic' : amenity, name, 'addr:street': street, phone, opening_hours: opening },
      }));
    }
  } catch (e) { /* on bascule sur Overpass */ }
  return fetchOverpass();
}

async function init() {
  const loader = document.getElementById('loader');
  try {
    const elements = await loadData();
    state.features = toFeatures(elements);
    buildLayers();
    renderLayerControls();
    renderStats();
    setupSearch();
    setupExport();
    map.on('click', e => runProximity(e.latlng));
    document.getElementById('radius').addEventListener('input', e => {
      document.getElementById('radiusVal').textContent = `${Number(e.target.value).toLocaleString('fr-FR')} m`;
      if (state.lastClick) runProximity(state.lastClick);
    });
    loader.classList.add('hidden');
  } catch (e) {
    loader.innerHTML = `Serveurs OpenStreetMap indisponibles (${escapeHtml(e.message)}). <a href="#" style="color:#9cc2ff" onclick="location.reload();return false">Réessayer</a>`;
  }
}

init();
