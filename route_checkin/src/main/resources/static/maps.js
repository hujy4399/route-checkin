/* AMap supplies places on demand; the database stores only selected route places. */
window.CityMaps = (() => {
  const escape = v => String(v ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  let sdkPromise;
  async function sdk() {
    if (!sdkPromise) sdkPromise = (async () => {
      const config = await (await fetch('/api/map/config')).json();
      if (!config.configured) throw new Error('请先配置高德地图 Key，见项目 README');
      window._AMapSecurityConfig = { serviceHost: location.origin + '/_AMapService' };
      await new Promise((resolve, reject) => {
        const script = document.createElement('script');
        script.src = `https://webapi.amap.com/maps?v=2.0&key=${encodeURIComponent(config.jsKey)}`;
        script.onload = resolve; script.onerror = () => reject(new Error('高德地图脚本加载失败'));
        document.head.append(script);
      });
      return window.AMap;
    })().catch(error => { sdkPromise = null; throw error; });
    return sdkPromise;
  }
  async function create(id) {
    const node = document.getElementById(id);
    try {
      const AMap = await sdk();
      return node?.isConnected ? new AMap.Map(id, { zoom: 12, center: [116.4074, 39.9042], isHotspot: true }) : null;
    } catch (error) {
      if (node) node.innerHTML = `<div class="map-placeholder">${escape(error.message)}</div>`;
      return null;
    }
  }
  function locate(map, onError) {
    if (!map || !navigator.geolocation) return onError('地图或浏览器定位不可用');
    navigator.geolocation.getCurrentPosition(p => {
      AMap.convertFrom([p.coords.longitude, p.coords.latitude], 'gps', (status, result) => {
        if (status === 'complete' && result.locations?.[0]) map.setZoomAndCenter(15, result.locations[0]);
        else onError('定位坐标转换失败');
      });
    }, () => onError('未获得位置，请搜索地点'), { timeout: 10000 });
  }
  function popup(point, role = '') {
    const image = /^(https?:\/\/|\/media\/[a-f0-9-]+\.png$)/i.test(point.imageUrl || '') ? point.imageUrl : '';
    return `<div class="point-popup"><strong>${escape(role)}${role ? ' · ' : ''}${escape(point.pointName)}</strong><p>${escape(point.addressText || '')}</p>${image ? `<img src="${escape(image)}" alt="点位图片">` : ''}${point.pointDescription ? `<p class="route-description">${escape(point.pointDescription)}</p>` : ''}</div>`;
  }
  async function position(point) {
    const raw = [Number(point.longitude), Number(point.latitude)];
    if (point.coordinateSystem !== 'WGS84') return raw;
    return new Promise(resolve => AMap.convertFrom(raw, 'gps', (status, result) =>
      resolve(status === 'complete' && result.locations?.[0] ? result.locations[0] : raw)));
  }
  function bindPlaces(inputId, resultsId, map, onSelect, { selectableOnly = false, onError = console.warn } = {}) {
    const input = document.getElementById(inputId), box = document.getElementById(resultsId);
    let searchTimer, markerTimer, searchVersion = 0, markerVersion = 0, hotspotVersion = 0, markers = [], stopped = false;
    const closeResults = () => { ++searchVersion; clearTimeout(searchTimer); box.replaceChildren(); };
    async function choose(point, focusMap = true) {
      ++hotspotVersion;
      closeResults();
      input.blur();
      if (focusMap && map) {
        const coord = await position(point);
        if (!stopped) map.setZoomAndCenter(15, coord);
      }
      if (!stopped) onSelect(point);
    }
    async function chooseHotspot(event) {
      const poiId = event?.id;
      if (!selectableOnly || !poiId || !/^[A-Za-z0-9]{6,30}$/.test(poiId)) return;
      const current = ++hotspotVersion;
      try {
        const response = await fetch(`/api/pois/${encodeURIComponent(poiId)}`);
        const point = await response.json();
        if (!response.ok) throw new Error(point.detail || '地图地点加载失败');
        if (current === hotspotVersion && !stopped) await choose(point, false);
      } catch (error) { if (current === hotspotVersion && !stopped) onError(error.message); }
    }
    async function search() {
      const current = ++searchVersion, q = input.value.trim();
      if (!q) { box.replaceChildren(); return; }
      box.innerHTML = '<p class="help">正在搜索…</p>';
      try {
        const response = await fetch(`/api/pois/search?q=${encodeURIComponent(q)}`), data = await response.json();
        if (!response.ok) throw new Error(data.detail || '地点搜索失败');
        if (current !== searchVersion || !box.isConnected) return;
        box.innerHTML = data.length ? data.map((p, i) => `<button type="button" class="search-result" data-result="${i}"><strong>${escape(p.pointName)}</strong><small>${escape(p.addressText || '')}</small></button>`).join('') : '<p class="help">没有匹配地点，请换个关键词。</p>';
        box.querySelectorAll('[data-result]').forEach(button =>
          button.addEventListener('click', () => choose(data[Number(button.dataset.result)])));
      } catch (error) { if (current === searchVersion && box.isConnected) box.textContent = error.message; }
    }
    async function loadUsed() {
      if (!map || stopped) return;
      const current = ++markerVersion;
      if (map.getZoom() < 10) { map.remove(markers); markers = []; return; }
      const bounds = map.getBounds(), sw = bounds.getSouthWest(), ne = bounds.getNorthEast();
      const params = new URLSearchParams({ west: sw.lng, east: ne.lng, south: sw.lat, north: ne.lat });
      try {
        const response = await fetch('/api/pois/used?' + params), data = await response.json();
        if (!response.ok) throw new Error(data.detail || '路线点位加载失败');
        if (current !== markerVersion || stopped) return;
        const points = data;
        const coords = await Promise.all(points.map(position));
        if (current !== markerVersion || stopped) return;
        const visible = map.getBounds();
        const nextMarkers = points.flatMap((p, i) => {
          const coord = coords[i], lng = coord.lng ?? coord[0], lat = coord.lat ?? coord[1];
          if (!visible.contains(new AMap.LngLat(lng, lat))) return [];
          const marker = new AMap.Marker({ position: coords[i], title: p.pointName, map, zIndex: 100 });
          marker.on('click', () => choose(p, false));
          return [marker];
        });
        map.remove(markers); markers = nextMarkers;
      } catch (error) {
        if (current === markerVersion && !stopped) console.warn(error.message);
      }
    }
    const scheduleSearch = () => { clearTimeout(searchTimer); searchTimer = setTimeout(search, 450); };
    const scheduleUsed = () => { clearTimeout(markerTimer); markerTimer = setTimeout(loadUsed, 300); };
    const onKeyDown = event => {
      if (event.key === 'Enter') { event.preventDefault(); search(); }
      if (event.key === 'Escape') closeResults();
      if (event.key === 'ArrowDown') { const first = box.querySelector('button'); if (first) { event.preventDefault(); first.focus(); } }
    };
    const onOutside = event => { if (!input.parentElement.parentElement.contains(event.target)) closeResults(); };
    input.addEventListener('input', scheduleSearch);
    input.addEventListener('city-search', search);
    input.addEventListener('focus', scheduleSearch);
    input.addEventListener('keydown', onKeyDown);
    document.addEventListener('click', onOutside);
    map?.on('moveend', scheduleUsed); map?.on('zoomend', scheduleUsed);
    if (selectableOnly) map?.on('hotspotclick', chooseHotspot);
    loadUsed();
    return () => {
      stopped = true; ++searchVersion; ++markerVersion; ++hotspotVersion;
      clearTimeout(searchTimer); clearTimeout(markerTimer);
      input.removeEventListener('input', scheduleSearch);
      input.removeEventListener('city-search', search);
      input.removeEventListener('focus', scheduleSearch);
      input.removeEventListener('keydown', onKeyDown);
      document.removeEventListener('click', onOutside);
      map?.off('moveend', scheduleUsed); map?.off('zoomend', scheduleUsed); map?.remove(markers);
      if (selectableOnly) map?.off('hotspotclick', chooseHotspot);
    };
  }
  function route(map, getStatus) {
    if (!map) return { update() {}, destroy() {} };
    let overlays = [], version = 0, timer;
    const status = value => { const el = getStatus(); if (el) el.textContent = value; };
    function clear() { map.remove(overlays); overlays = []; clearTimeout(timer); }
    async function update(points) {
      const current = ++version; clear();
      const coords = await Promise.all(points.map(position));
      if (current !== version) return;
      coords.forEach((coord, i) => {
        const role = i === 0 ? '起点' : i === coords.length - 1 ? '终点' : '途经点';
        const markerButton = document.createElement('button');
        markerButton.type = 'button'; markerButton.className = 'route-number';
        markerButton.setAttribute('aria-label', `${role}：${points[i].pointName}`);
        markerButton.innerHTML = `<span>${i + 1}</span>`;
        const marker = new AMap.Marker({ map, position: coord, title: points[i].pointName,
          content: markerButton, offset: new AMap.Pixel(-15, -15), zIndex: 200 });
        const info = new AMap.InfoWindow({ content: popup(points[i], role), offset: new AMap.Pixel(0, -28) });
        const open = () => info.open(map, coord);
        marker.on('click', open); marker.on('mouseover', open);
        markerButton.addEventListener('focus', open);
        overlays.push(marker);
      });
      if (overlays.length) map.setFitView(overlays, false, [40, 40, 40, 40], 15);
      if (coords.length < 2) { status('选择至少两个点位，按顺序排列'); return; }
      const guide = new AMap.Polyline({ map, path: coords, strokeColor: '#698078', strokeStyle: 'dashed', strokeWeight: 3 });
      overlays.push(guide); status('正在规划步行道路；虚线表示点位顺序。');
      timer = setTimeout(async () => {
        try {
          await new Promise(resolve => AMap.plugin('AMap.Walking', resolve));
          const walking = new AMap.Walking({ hideMarkers: true });
          let distance = 0, duration = 0, paths = [];
          for (let i = 0; i < coords.length - 1; i++) {
            if (current !== version) return;
            const result = await new Promise((resolve, reject) => walking.search(coords[i], coords[i + 1],
              (state, data) => state === 'complete' && data.routes?.[0] ? resolve(data.routes[0]) : reject(new Error('规划失败'))));
            distance += Number(result.distance || 0); duration += Number(result.time || 0);
            for (const step of result.steps || []) if (step.path?.length) paths.push(step.path);
          }
          if (current !== version) return;
          map.remove(guide); overlays = overlays.filter(item => item !== guide);
          paths.forEach(path => overlays.push(new AMap.Polyline({ map, path, strokeColor: '#236c50', strokeWeight: 5 })));
          status(`步行道路规划 · ${(distance / 1000).toFixed(2)} 公里 · 约 ${Math.ceil(duration / 60)} 分钟（仅供参考）`);
        } catch (_) { if (current === version) status('道路规划暂不可用，虚线仅表示点位顺序。'); }
      }, 700);
    }
    return { update, destroy() { ++version; clear(); } };
  }
  return { create, locate, bindPlaces, route, popup, position };
})();
