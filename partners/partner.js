(() => {
  'use strict';

  const byId = (id) => document.getElementById(id);
  const form = byId('search-form');
  const input = byId('query');
  const find = byId('find');
  const reset = byId('reset');
  const status = byId('status');
  const matches = byId('matches');
  const message = byId('map-message');
  const palette = {
    1: { color: '#207b73', fillColor: '#59ae9d' },
    2: { color: '#3d64a5', fillColor: '#879fd3' },
    0: { color: '#607281', fillColor: '#acb6bc' }
  };
  const records = [];
  const byZip = new Map();
  let map, outlines, selected = new Set();

  function announceMap(text) {
    message.textContent = text;
    message.hidden = !text;
  }

  function normalize(text) {
    return String(text).normalize('NFD').replace(/[\u0300-\u036f]/g, '')
      .toLowerCase().replace(/[.,]/g, ' ').replace(/\s+(tx|texas)$/, '')
      .replace(/\s+/g, ' ').trim();
  }

  function territoryNumber(value) {
    const label = normalize(value).replace(/[ _-]/g, '');
    if (['1', 'territory1', 'west'].includes(label)) return 1;
    if (['2', 'territory2', 'east'].includes(label)) return 2;
    return 0;
  }

  function territoryName(row) {
    return row.territory ? 'Territory ' + row.territory : 'PCG service area';
  }

  function zipStyle(row) {
    const active = selected.has(row.zip);
    return {
      ...palette[row.territory],
      color: active ? '#233446' : palette[row.territory].color,
      weight: active ? 3 : 1.1,
      opacity: active ? 1 : .82,
      fillOpacity: active ? .62 : (selected.size ? .12 : .34)
    };
  }

  function redraw() {
    if (!outlines) return;
    outlines.eachLayer((layer) => {
      const row = byZip.get(String(layer.feature.properties.zip));
      layer.setStyle(zipStyle(row));
      if (selected.has(row.zip)) layer.bringToFront();
    });
  }

  function fit(rows) {
    if (!map || !outlines || !rows.length) return;
    const bounds = L.latLngBounds([]);
    rows.forEach((row) => { if (row.layer) bounds.extend(row.layer.getBounds()); });
    if (bounds.isValid()) map.fitBounds(bounds, { padding: [16, 16], maxZoom: rows.length === 1 ? 12 : 11, animate: false });
  }

  function clearChoices() {
    matches.replaceChildren();
    matches.hidden = true;
  }

  function choose(row, updateInput = true) {
    selected = new Set([row.zip]);
    clearChoices();
    if (updateInput) input.value = row.zip;
    status.textContent = row.city + ' · ZIP ' + row.zip + ' is in ' + territoryName(row) + '.';
    redraw();
    fit([row]);
  }

  function choices(rows, text) {
    selected = new Set(rows.map((row) => row.zip));
    clearChoices();
    status.textContent = text;
    rows.forEach((row) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.textContent = row.city + ' · ' + row.zip;
      btn.addEventListener('click', () => { choose(row); input.focus({ preventScroll: true }); });
      matches.append(btn);
    });
    matches.hidden = false;
    redraw();
    fit(rows);
  }

  function resetMap() {
    selected = new Set();
    clearChoices();
    input.value = '';
    status.textContent = records.length + ' ZIP codes in the mapped service area.';
    redraw();
    fit(records);
  }

  function unlisted() {
    selected = new Set();
    clearChoices();
    redraw();
    fit(records);
    status.textContent = 'No match in the mapped ZIP list. Call (866) 336-4070 with the street address to confirm coverage.';
  }

  function search(event) {
    event.preventDefault();
    const query = normalize(input.value);
    if (!query) { resetMap(); return; }
    if (/^\d{5}(-\d{4})?$/.test(query)) {
      const row = byZip.get(query.slice(0, 5));
      if (row) choose(row);
      else unlisted();
      return;
    }
    let found;
    if (/^\d{1,4}$/.test(query)) {
      found = records.filter((row) => row.zip.startsWith(query));
    } else {
      found = records.filter((row) => row.names.includes(query));
      if (!found.length) found = records.filter((row) => row.names.some((name) => name.startsWith(query)));
    }
    if (!found.length) { unlisted(); return; }
    if (found.length === 1) { choose(found[0]); return; }
    choices(found, found.length + ' mapped ZIP codes match “' + input.value.trim() + '”. Select a ZIP to see its territory.');
  }

  function addMap() {
    if (!window.L) {
      announceMap('The interactive map could not load. You can still check coverage using the ZIP or city search.');
      return;
    }
    map = L.map('map', { scrollWheelZoom: false, preferCanvas: true, minZoom: 4, maxZoom: 18 });
    const tiles = L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
      maxZoom: 19,
      attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors'
    }).addTo(map);
    let loaded = false;
    tiles.on('tileload', () => { loaded = true; announceMap(''); });
    tiles.on('tileerror', () => {
      if (!loaded) announceMap('Street tiles are unavailable. Shaded ZIP boundaries still show coverage.');
    });
    outlines = L.geoJSON({ type: 'FeatureCollection', features: records.map((r) => r.feature) }, {
      style: (feature) => zipStyle(byZip.get(String(feature.properties.zip))),
      onEachFeature: (feature, layer) => {
        const row = byZip.get(String(feature.properties.zip));
        row.layer = layer;
        const label = document.createElement('span');
        label.textContent = row.city + ' · ' + row.zip + ' · ' + territoryName(row);
        layer.bindTooltip(label, { sticky: true });
        layer.on('click', () => choose(row));
      }
    }).addTo(map);
    fit(records);
  }

  async function init() {
    try {
      const response = await fetch('./coverage.geojson');
      if (!response.ok) throw new Error('Coverage unavailable');
      const data = await response.json();
      if (data.type !== 'FeatureCollection' || !Array.isArray(data.features)) throw new Error('Invalid coverage');
      data.features.forEach((feature) => {
        const props = feature.properties || {};
        const zip = String(props.zip || '').trim();
        if (!/^\d{5}$/.test(zip) || !feature.geometry || byZip.has(zip)) return;
        const city = String(props.city || '').trim() || 'City unavailable';
        const names = [city, ...city.split(/\s*\/\s*/)].map(normalize).filter(Boolean);
        const record = { zip, city, names, territory: territoryNumber(props.territory), feature };
        records.push(record);
        byZip.set(zip, record);
      });
      if (!records.length) throw new Error('Empty coverage');
    } catch (_) {
      status.textContent = 'ZIP coverage could not load. Refresh or call (866) 336-4070 to confirm a property address.';
      announceMap('Coverage data unavailable.');
      return;
    }
    records.sort((a, b) => a.city.localeCompare(b.city) || a.zip.localeCompare(b.zip));
    form.addEventListener('submit', search);
    reset.addEventListener('click', resetMap);
    input.addEventListener('input', () => { if (!input.value && (selected.size || !matches.hidden)) resetMap(); });
    input.disabled = find.disabled = reset.disabled = false;
    try {
      addMap();
    } catch (_) {
      if (map) { map.remove(); map = undefined; }
      outlines = undefined;
      announceMap('The map could not load. You can still search for a ZIP code or city.');
    }
    resetMap();
  }
  init();
})();
