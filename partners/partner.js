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
    1: { color: '#368252', fillColor: '#79bd89' },
    2: { color: '#3d67a9', fillColor: '#91afdb' },
    0: { color: '#607281', fillColor: '#acb6bc' }
  };
  const territories = {
    1: { name: 'Northwest', role: 'Project Manager', manager: 'Landry Paschall' },
    2: { name: 'Southeast', role: 'Project Manager', manager: 'Michael Paschall' }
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
      .toLowerCase().replace(/[.,-]/g, ' ').trim().replace(/\s+(tx|texas)$/, '')
      .replace(/^ft\s+/, 'fort ').replace(/\s+/g, ' ').trim();
  }

  function setupSharing() {
    const share = byId('share');
    const panel = byId('share-panel');
    const url = document.querySelector('link[rel="canonical"]').href;
    const link = byId('share-url');
    const message = byId('share-message');
    link.value = url;
    share.hidden = false;
    byId('dismiss').addEventListener('click', () => {
      panel.hidden = true;
      share.focus();
    });
    share.addEventListener('click', async () => {
      panel.hidden = true;
      if (navigator.share) {
        try {
          await navigator.share({ title: document.title, url });
          return;
        } catch (error) {
          if (error.name === 'AbortError') return;
        }
      }
      try {
        await navigator.clipboard.writeText(url);
        link.hidden = true;
        message.textContent = 'Map link copied. Paste it into a text or email.';
        panel.hidden = false;
      } catch {
        panel.hidden = false;
        link.hidden = false;
        message.textContent = 'Copy this link to share the map.';
        link.focus();
        link.select();
      }
    });
  }

  const aliases = new Map();
  let chosenPlace = '';

  // Additional communities from Census place/ZCTA intersections and 2025 place boundaries.
  // ZIP assignments always come from the company's service polygons.
  async function loadAliases() {
    try {
      const data = await readMapData('./aliases.json');
      for (const [name, zips] of Object.entries(data)) {
        const rows = zips.map(zip => byZip.get(zip)).filter(Boolean);
        if (rows.length) aliases.set(normalize(name), { name, rows });
      }
    } catch {
      // Direct ZIP and postal-city searches remain available.
    }
  }

  function territoryNumber(value) {
    const label = normalize(value).replace(/[ _-]/g, '');
    if (['1', 'territory1', 'west'].includes(label)) return 1;
    if (['2', 'territory2', 'east'].includes(label)) return 2;
    return 0;
  }

  function territoryDetails(row) {
    const territory = territories[row.territory];
    if (!territory) return 'PCG service area';
    return territory.name + ' · ' + territory.role + ': ' + territory.manager;
  }

  function zipStyle(row) {
    const active = selected.has(row.zip);
    const overview = map && map.getZoom() < 9;
    return {
      ...palette[row.territory],
      color: active ? '#233446' : palette[row.territory].color,
      weight: active ? 2.5 : (overview ? .55 : 1),
      opacity: active ? 1 : (overview ? .37 : .65),
      fillOpacity: active ? .42 : (selected.size ? .12 : .33)
    };
  }

  function redraw() {
    if (!outlines) return;
    outlines.eachLayer((layer) => {
      const row = byZip.get(String(layer.feature.properties.zip));
      layer.setStyle(zipStyle(row));
      if (selected.has(row.zip)) layer.bringToFront();
    });
    map.fire('coveragechange');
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

  function choose(row, place = '') {
    selected = new Set([row.zip]);
    chosenPlace = normalize(place);
    clearChoices();
    input.value = row.zip;
    const location = place && !row.names.includes(chosenPlace) ? place : row.city;
    status.dataset.result = 'found';
    status.textContent = location + ' · ZIP ' + row.zip + ' is in our service area. ' + territoryDetails(row);
    redraw();
    fit([row]);
  }

  function choices(rows, query, place = '') {
    selected = new Set(rows.map(row => row.zip));
    chosenPlace = normalize(place);
    clearChoices();
    status.dataset.result = '';
    status.textContent = rows.length + ' service ZIPs match “' + query + '”. Choose your property’s ZIP to see the project manager.';
    rows.forEach(row => {
      const btn = document.createElement('button');
      btn.type = 'button';
      const territory = territories[row.territory];
      btn.textContent = (place || row.city) + ' · ' + row.zip + (territory ? ' · ' + territory.name : '');
      btn.addEventListener('click', () => {
        choose(row, place);
        status.tabIndex = -1;
        status.focus({ preventScroll: true });
      });
      matches.append(btn);
    });
    matches.hidden = false;
    redraw();
    fit(rows);
  }

  function resetMap() {
    selected.clear();
    chosenPlace = '';
    clearChoices();
    input.value = '';
    status.dataset.result = '';
    status.textContent = records.length + ' ZIP codes in the mapped service area.';
    redraw();
    fit(records);
  }

  function unlisted() {
    const query = input.value;
    resetMap();
    input.value = query;
    status.dataset.result = 'confirm';
    const call = document.createElement('a');
    call.href = 'tel:+18663364070';
    call.textContent = 'call (866) 336-4070';
    status.replaceChildren('No match. Try the property’s ZIP code or ', call, ' to confirm the address.');
  }

  function search(event) {
    event.preventDefault();
    const value = input.value.trim();
    const query = normalize(value);
    if (!query) { resetMap(); return; }
    input.blur();
    if (/^\d{5}([ -]\d{4})?$/.test(query)) {
      const row = byZip.get(query.slice(0, 5));
      if (row) choose(row);
      else unlisted();
      return;
    }

    let found;
    let place = '';
    if (/^\d{1,4}$/.test(query)) {
      found = records.filter(row => row.zip.startsWith(query));
    } else {
      const exact = aliases.get(query);
      found = records.filter(row => row.names.includes(query));
      if (exact) {
        place = exact.name;
        found = [...new Set([...found, ...exact.rows])];
      }
      if (!found.length) {
        const postal = records.filter(row => row.names.some(name => name.startsWith(query)));
        const communities = [...aliases].filter(([name]) => name.startsWith(query)).map(([, entry]) => entry);
        if (!postal.length && communities.length === 1) place = communities[0].name;
        found = [...new Set([...postal, ...communities.flatMap(entry => entry.rows)])];
      }
    }
    if (!found.length) { unlisted(); return; }
    if (found.length === 1) { choose(found[0], place); return; }
    found.sort((a,b) => a.zip.localeCompare(b.zip));
    choices(found, value, place);
  }

  // Even when a supplementary map file is unavailable, these city centers orient the overview.
  const regionCenters = [
    ['Dallas', 32.7767, -96.7970], ['Fort Worth', 32.7555, -97.3308],
    ['Tyler', 32.3513, -95.3011], ['Denton', 33.2148, -97.1331],
    ['Sherman', 33.6357, -96.6089], ['Corsicana', 32.0954, -96.4689],
    ['Greenville', 33.1384, -96.1108], ['Waxahachie', 32.3865, -96.8483],
    ['McKinney', 33.1972, -96.6398], ['Athens', 32.2049, -95.8555],
    ['Canton', 32.5565, -95.8633], ['Rockwall', 32.9312, -96.4597]
  ];
  const regionOrder = new Map(regionCenters.map(([name], rank) => [name, rank]));
  const censusSource = '<a href="https://www.census.gov/geographies.html" title="Geography from the U.S. Census Bureau" target="_blank" rel="noopener">U.S. Census Bureau</a>';

  async function readMapData(file) {
    const response = await fetch(file);
    if (!response.ok) throw new Error('Map data unavailable');
    return response.json();
  }

  function addCityNames() {
    const pane = map.createPane('cityLabels');
    pane.style.zIndex = '620';
    pane.style.pointerEvents = 'none';
    pane.setAttribute('aria-hidden', 'true');
    const anchorCities = regionCenters.map(([name, lat, lon], rank) => ({ name, lat, lon, rank, population: 0 }));
    let cities = anchorCities;
    const metrics = document.createElement('canvas').getContext('2d');

    function paint() {
      const mapBox = map.getContainer().getBoundingClientRect();
      const size = map.getSize();
      const zoom = map.getZoom();
      const occupied = Array.from(map.getContainer().querySelectorAll('.leaflet-control'), (control) => {
        const box = control.getBoundingClientRect();
        return { left: box.left - mapBox.left, top: box.top - mapBox.top,
          right: box.right - mapBox.left, bottom: box.bottom - mapBox.top };
      });
      const fragment = document.createDocumentFragment();
      const chosen = new Set();
      if (chosenPlace) {
        chosen.add(chosenPlace);
      } else {
        for (const zip of selected) {
          const row = byZip.get(zip);
          if (row) row.names.forEach(name => chosen.add(name));
        }
      }
      const ranked = [...cities].sort((a, b) =>
        Number(chosen.has(normalize(b.name))) - Number(chosen.has(normalize(a.name))) ||
        (a.rank ?? 100) - (b.rank ?? 100) ||
        (b.population || 0) - (a.population || 0) || a.name.localeCompare(b.name));
      const maxLabels = Math.max(8, Math.floor(size.x * size.y / (zoom < 9 ? 12500 : 6500)));
      let count = 0;
      for (const city of ranked) {
        if (count >= maxLabels) break;
        const point = map.latLngToContainerPoint([city.lat, city.lon]);
        if (point.x < 0 || point.y < 0 || point.x > size.x || point.y > size.y) continue;
        const prominent = chosen.has(normalize(city.name)) || city.rank !== undefined;
        if (!prominent && zoom < 8 && city.population < 75000) continue;
        if (!prominent && zoom < 9 && city.population < 12000) continue;
        const major = city.rank === 0 || city.rank === 1;
        metrics.font = major ? '700 17px Arial' : '700 14px Arial';
        const width = Math.ceil(metrics.measureText(city.name).width) + 3;
        const height = major ? 21 : 18;
        const gap = zoom < 9 ? 8 : 5;
        // Opposite sides of the city points keep both metropolitan names readable on phones.
        const outside = height / 2 + (size.x < 335 ? 12 : 6);
        const offsets = !major ? [0] : city.name === 'Dallas' ? [-outside, outside] : [outside, -outside];
        for (const offset of offsets) {
          const centerLeft = Math.round(point.x - width / 2);
          const left = major ? Math.max(3, Math.min(centerLeft, size.x - width - 3)) : centerLeft;
          const top = Math.round(point.y - height / 2 + offset);
          const right = left + width, bottom = top + height;
          if (left < 3 || top < 3 || right > size.x - 3 || bottom > size.y - 3) continue;
          if (occupied.some(box => left < box.right + gap && right > box.left - gap &&
              top < box.bottom + gap && bottom > box.top - gap)) continue;
          const marker = document.createElement('div');
          marker.className = 'leaflet-marker-icon pcg-city-label' + (major ? ' pcg-city-major' : '');
          const name = document.createElement('span');
          name.className = 'pcg-city-name';
          name.textContent = city.name;
          marker.append(name);
          L.DomUtil.setPosition(marker, map.containerPointToLayerPoint([left, top]));
          fragment.append(marker);
          if (major) {
            const dot = document.createElement('span');
            dot.className = 'leaflet-marker-icon pcg-city-point';
            L.DomUtil.setPosition(dot, map.containerPointToLayerPoint([point.x - 2, point.y - 2]));
            fragment.append(dot);
            occupied.push({ left: point.x - 2, right: point.x + 2, top: point.y - 2, bottom: point.y + 2 });
          }
          occupied.push({ left, top, right, bottom });
          count++;
          break;
        }
      }
      pane.replaceChildren(fragment);
      pane.style.visibility = '';
    }

    map.on('zoomstart', () => { pane.style.visibility = 'hidden'; });
    map.on('moveend resize coveragechange', paint);
    map.whenReady(paint);
    readMapData('./cities.json').then((data) => {
      if (!Array.isArray(data) || !data.length) return;
      const places = data.filter(city => city.name && Number.isFinite(city.lat) && Number.isFinite(city.lon));
      if (!places.length) return;
      const anchors = [...anchorCities], otherPlaces = [];
      for (const city of places) {
        const rank = regionOrder.get(city.name);
        const anchor = anchorCities[rank];
        // Same-named towns exist across the state line. Match an anchor by name and proximity.
        if (!anchor || Math.abs(city.lat - anchor.lat) > .2 || Math.abs(city.lon - anchor.lon) > .2) {
          otherPlaces.push(city);
        } else if (rank > 1) {
          // Dallas and Fort Worth retain their downtown coordinates.
          anchors[rank] = { ...city, rank };
        }
      }
      cities = anchors.concat(otherPlaces);
      map.attributionControl.addAttribution(censusSource);
      paint();
    }).catch(() => { /* Regional anchors are already visible. */ });
  }

  function addRegionalBase() {
    const base = map.createPane('regionalBase');
    base.style.zIndex = '250';
    base.style.pointerEvents = 'none';
    const renderer = L.canvas({ pane: 'regionalBase' });
    readMapData('./basemap.geojson').then((data) => {
      L.geoJSON(data, {
        pane: 'regionalBase', renderer, interactive: false,
        style: feature => feature.properties.kind === 'water'
          ? { color: '#99c5d3', weight: .6, fillColor: '#b9dbe4', fillOpacity: .9 }
          : { color: '#baad97', weight: 1.25, opacity: .75, fill: false }
      }).addTo(map);
      map.attributionControl.addAttribution(censusSource);
    }).catch(() => { /* Coverage, names and lookup do not depend on the background. */ });
  }

  function addMap() {
    if (!window.L) {
      announceMap('The interactive map could not load. You can still check coverage using the ZIP or city search.');
      return;
    }
    map = L.map('map', { zoomSnap: .125, scrollWheelZoom: false, preferCanvas: true, minZoom: 5, maxZoom: 16 });
    addRegionalBase();
    outlines = L.geoJSON({ type: 'FeatureCollection', features: records.map((r) => r.feature) }, {
      style: (feature) => zipStyle(byZip.get(String(feature.properties.zip))),
      onEachFeature: (feature, layer) => {
        const row = byZip.get(String(feature.properties.zip));
        row.layer = layer;
        const label = document.createElement('span');
        const title = document.createElement('strong');
        title.textContent = row.city + ' · ZIP ' + row.zip;
        label.append(title, document.createElement('br'), territoryDetails(row));
        layer.bindTooltip(label, { sticky: true, className: 'partner-zip-tooltip' });
        layer.on('click', () => choose(row));
      }
    }).addTo(map);
    map.setMaxBounds(outlines.getBounds().pad(.7));
    map.on('zoomend', redraw);
    fit(records);
    addCityNames();
  }

  async function init() {
    try {
      const data = await readMapData('./coverage.geojson');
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
    await loadAliases();
    form.addEventListener('submit', search);
    reset.addEventListener('click', resetMap);
    input.addEventListener('input', () => {
      if (!input.value) resetMap();
    });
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
  setupSharing();
  byId('check-area').addEventListener('click', event => {
    if (input.disabled) return;
    event.preventDefault();
    input.focus({ preventScroll: true });
    byId('coverage').scrollIntoView({ block: 'start' });
  });
  init();
})();
