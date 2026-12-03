/* Map helpers: all coordinates are WGS84. External services are optional. */
window.CityMaps = (() => {
  const config = { search: 'https://photon.komoot.io/api/', routing: 'https://routing.openstreetmap.de/routed-foot/route/v1/driving/' };
  const cache = new Map();
  const routeCache = new Map();
  const escape = v => String(v ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  function popup(point, role = '') {
    const image = /^(https?:\/\/|\/media\/[a-f0-9-]+\.png$)/i.test(point.imageUrl || '') ? point.imageUrl : '';
    return `<div class="point-popup"><strong>${escape(role)}${role ? ' · ' : ''}${escape(point.pointName)}</strong><p>${escape(point.addressText || '')}</p>${image ? `<img src="${escape(image)}" alt="点位图片">` : ''}${point.pointDescription || point.description ? `<p class="route-description">${escape(point.pointDescription || point.description)}</p>` : ''}</div>`;
  }
  function create(id, onClick) {
    const node = document.getElementById(id);
    if (!window.L) {
      node.innerHTML = '<div class="map-placeholder">地图资源未加载，可搜索本地点位或手动填写坐标。</div>';
      return null;
    }
    const map = L.map(node, { zoomAnimation: false, fadeAnimation: false, markerZoomAnimation: false }).setView([39.9042, 116.4074], 12);
    L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', { maxZoom: 19, attribution: '&copy; OpenStreetMap contributors' }).addTo(map);
    if (onClick) map.on('click', e => onClick(e.latlng));
    return map;
  }
  function locate(map, onError) {
    if (!navigator.geolocation) return onError('浏览器不支持定位，请搜索城市或手动移动地图');
    navigator.geolocation.getCurrentPosition(p => {
      if (map && map.getContainer().isConnected) map.setView([p.coords.latitude, p.coords.longitude], 14);
    }, () => onError('未获得位置，请搜索城市或地点定位'), { timeout: 10000 });
  }
  async function search(query, map, signal) {
    const c = map?.getCenter();
    const key = query + ':' + (c ? `${c.lat.toFixed(2)},${c.lng.toFixed(2)}` : '');
    if (cache.has(key)) return cache.get(key);
    const params = new URLSearchParams({ q: query, limit: '6' });
    if (c) { params.set('lat', c.lat); params.set('lon', c.lng); }
    const response = await fetch(config.search + '?' + params, { signal });
    if (!response.ok) throw new Error('在线地点搜索暂不可用');
    const data = await response.json();
    const results = (data.features || []).filter(f => f.geometry?.type === 'Point').map(f => {
      const p = f.properties;
      return { pointName: p.name || p.street || query, longitude: f.geometry.coordinates[0], latitude: f.geometry.coordinates[1], addressText: [...new Set([p.country, p.state, p.city, p.district, p.street, p.housenumber].filter(Boolean))].join(' ') };
    });
    if (cache.size > 60) cache.clear();
    cache.set(key, results);
    return results;
  }
  function bindSearch(inputId, resultsId, getPoints, map, onSelect) {
    const input = document.getElementById(inputId), box = document.getElementById(resultsId);
    let timer, controller, version = 0;
    input.addEventListener('input', () => {
      clearTimeout(timer); controller?.abort();
      const current = ++version, q = input.value.trim();
      box.replaceChildren();
      if (!q) return;
      const local = getPoints().filter(p => `${p.pointName} ${p.addressText || ''}`.toLowerCase().includes(q.toLowerCase())).slice(0, 8);
      const render = (items, message) => {
        if (current !== version || !box.isConnected) return;
        box.innerHTML = items.map((p, i) => `<button type="button" class="search-result" data-result="${i}"><strong>${escape(p.pointName)}</strong><small>${p.pointId ? '已有点位 · ' : ''}${escape(p.addressText || `${p.latitude}, ${p.longitude}`)}</small></button>`).join('') + `<p class="help">${escape(message)}</p>`;
        box.querySelectorAll('[data-result]').forEach(b => b.addEventListener('click', () => onSelect(items[Number(b.dataset.result)])));
      };
      render(local, '正在搜索在线地点…');
      timer = setTimeout(async () => {
        controller = new AbortController();
        const timeout = setTimeout(() => controller.abort(), 9000);
        try {
          const remote = await search(q, map, controller.signal);
          render([...local, ...remote.filter(p => !local.some(l => Math.abs(Number(l.latitude) - p.latitude) < .00005 && Math.abs(Number(l.longitude) - p.longitude) < .00005))], '选择结果定位；数据 © OpenStreetMap / Photon');
        } catch (_) { render(local, '在线搜索不可用，仍可选已有点位、地图选点或手动填写坐标。'); }
        finally { clearTimeout(timeout); }
      }, 800);
    });
    return () => { ++version; clearTimeout(timer); controller?.abort(); };
  }
  function route(map, getStatus) {
    if (!map) return { update() {}, destroy() {} };
    const group = L.layerGroup().addTo(map);
    let version = 0, timer, controller;
    function update(points) {
      const current = ++version;
      clearTimeout(timer); controller?.abort(); group.clearLayers();
      const coords = points.map(p => [Number(p.latitude), Number(p.longitude)]);
      const status = getStatus();
      points.forEach((p, i) => {
        const role = i === 0 ? '起点' : i === points.length - 1 ? '终点' : '途经点';
        const marker = L.marker(coords[i], { icon: L.divIcon({ className: 'route-number', html: `<span>${i + 1}</span>`, iconSize: [30, 30], iconAnchor: [15, 15] }) }).addTo(group).bindPopup(popup(p, role), { maxWidth: 290 });
        marker.on('mouseover', () => marker.openPopup());
        marker.on('focus', () => marker.openPopup());
        marker.getElement()?.addEventListener('focus', () => marker.openPopup());
      });
      if (coords.length) map.fitBounds(L.latLngBounds(coords), { padding: [35, 35], maxZoom: 15, animate: false });
      if (coords.length < 2) { if (status) status.textContent = '选择至少两个点位后预览路线。'; return; }
      const guide = L.polyline(coords, { color: '#698078', dashArray: '7 7', weight: 3 }).addTo(group);
      if (status) status.textContent = '正在规划步行道路；虚线为点位示意连线。';
      const key = points.map(p => `${p.longitude},${p.latitude}`).join(';');
      timer = setTimeout(async () => {
        controller = new AbortController();
        const timeout = setTimeout(() => controller.abort(), 12000);
        try {
          let result = routeCache.get(key);
          if (!result) {
            const response = await fetch(config.routing + key + '?overview=full&geometries=geojson&steps=false', { signal: controller.signal });
            if (!response.ok) throw new Error();
            const data = await response.json();
            if (data.code !== 'Ok' || !data.routes?.[0]?.geometry) throw new Error();
            result = data.routes[0];
            if (routeCache.size > 40) routeCache.clear();
            routeCache.set(key, result);
          }
          if (current !== version || !map.getContainer().isConnected) return;
          group.removeLayer(guide);
          const line = L.geoJSON(result.geometry, { style: { color: '#236c50', weight: 5 } }).addTo(group);
          map.fitBounds(line.getBounds(), { padding: [30, 30], maxZoom: 15, animate: false });
          if (status) status.textContent = `步行道路规划 · ${(result.distance / 1000).toFixed(2)} 公里 · 约 ${Math.ceil(result.duration / 60)} 分钟（仅供参考） · © OpenStreetMap / OSRM`;
        } catch (_) {
          if (current === version && status) status.textContent = '道路规划暂不可用，当前虚线仅表示点位顺序，不是实际道路。';
        } finally { clearTimeout(timeout); }
      }, 850);
    }
    return { update, destroy() { ++version; clearTimeout(timer); controller?.abort(); } };
  }
  return { config, create, locate, bindSearch, route, popup };
})();
