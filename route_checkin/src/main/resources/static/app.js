(() => {
  'use strict';

  const root = document.querySelector('#view-root');
  const hero = document.querySelector('#hero');
  const navTrigger = document.querySelector('#nav-trigger');
  const sidebar = document.querySelector('#sidebar');
  const authDialog = document.querySelector('#auth-dialog');
  const detailDialog = document.querySelector('#detail-dialog');
  const state = { view: 'routes', me: null, routes: [], products: [], points: [], keywords: [], selectedPoints: [], selectedKeywords: [], page: 0, size: 9, sort: 'newest', totalPages: 0, totalRoutes: 0, query: '', keyword: '', authMode: 'login', map: null, mapMarker: null };
  let routeRequest = 0, routeObserver = null, routeLoading = false;
  let toastTimer, publishRouteMap, detailMap, detailRouteMap, stopSearch;
  let draftCoverUrl = '', draftPreview = '', activeDetailId = null, reviewMode = false;
  let pointContents = {}, editingRoute = null, pendingUploads = 0, statsData = null, statsFrom = '', statsTo = '', statsMetric = 'checkins';
  let reviewVersions = {}, pointMapTimer;
  const slideNames = ['天坛 · 星光下的北京', '金秋 · 抬头遇见好风景', '北京 · 城市天际线'];
  const slideTrack = hero.querySelector('.hero-slide-track');
  const slideDots = [...hero.querySelectorAll('[data-slide-to]')];
  const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
  let slideIndex = 0, slideTimer;
  function showSlide(index) {
    slideIndex = (index + slideNames.length) % slideNames.length;
    slideTrack.style.transform = `translate3d(-${slideIndex * 100}%,0,0)`;
    hero.querySelector('#hero-slide-index').textContent = `${String(slideIndex + 1).padStart(2, '0')} / 03`;
    hero.querySelector('#hero-slide-name').textContent = slideNames[slideIndex];
    slideDots.forEach((dot, i) => dot.setAttribute('aria-current', i === slideIndex ? 'true' : 'false'));
  }
  function stopSlideshow() { clearInterval(slideTimer); slideTimer = null; }
  function startSlideshow() {
    stopSlideshow();
    if (state.view === 'routes' && !reducedMotion.matches && !document.hidden) {
      slideTimer = setInterval(() => showSlide(slideIndex + 1), 6000);
    }
  }
  function setNavOpen(open) {
    document.body.classList.toggle('nav-open', open);
    navTrigger.setAttribute('aria-expanded', String(open));
    navTrigger.setAttribute('aria-label', open ? '收起导航栏' : '展开导航栏');
  }
  function syncHeroScrollState() {
    document.body.classList.toggle('past-hero', state.view === 'routes' && window.scrollY >= hero.offsetHeight - 90);
  }
  window.addEventListener('scroll', syncHeroScrollState, { passive: true });
  navTrigger.addEventListener('mouseenter', () => setNavOpen(true));
  navTrigger.addEventListener('mouseleave', event => { if (!sidebar.contains(event.relatedTarget)) setNavOpen(false); });
  sidebar.addEventListener('mouseenter', () => setNavOpen(true));
  sidebar.addEventListener('mouseleave', event => { if (!navTrigger.contains(event.relatedTarget)) setNavOpen(false); });
  navTrigger.addEventListener('focus', () => { if (navTrigger.matches(':focus-visible')) setNavOpen(true); });
  navTrigger.addEventListener('blur', event => { if (!sidebar.contains(event.relatedTarget)) setNavOpen(false); });
  navTrigger.addEventListener('click', event => {
    if (event.detail === 0 || window.matchMedia('(hover: none)').matches) setNavOpen(!document.body.classList.contains('nav-open'));
  });
  document.addEventListener('keydown', event => { if (event.key === 'Escape') setNavOpen(false); });
  document.addEventListener('visibilitychange', () => document.hidden ? stopSlideshow() : startSlideshow());
  hero.addEventListener('mouseenter', stopSlideshow);
  hero.addEventListener('mouseleave', startSlideshow);
  hero.addEventListener('focusin', stopSlideshow);
  hero.addEventListener('focusout', event => { if (!hero.contains(event.relatedTarget)) startSlideshow(); });
  hero.querySelectorAll('[data-slide-step]').forEach(button => button.addEventListener('click', () => {
    showSlide(slideIndex + Number(button.dataset.slideStep)); startSlideshow();
  }));
  slideDots.forEach(button => button.addEventListener('click', () => {
    showSlide(Number(button.dataset.slideTo)); startSlideshow();
  }));
  const selectedMapPoints = () => state.selectedPoints.map(id => {
    const p = state.points.find(p => Number(p.pointId) === id);
    return p ? { ...p, pointDescription: pointContents[id]?.description || '', imageUrl: pointContents[id]?.imageUrl || '' } : null;
  }).filter(Boolean);
  async function uploadImage(file) {
    if (!['image/png', 'image/jpeg'].includes(file.type) || file.size > 5 * 1024 * 1024) throw new Error('请选择5MB以内的PNG/JPEG图片');
    const upload = new FormData(); upload.append('file', file);
    const response = await sessionFetch('/api/media', { method: 'POST', body: upload });
    if (!response.ok) { let info = {}; try { info = await response.json(); } catch (_) {} throw new Error(info.detail || '图片上传失败，请重新选择'); }
    return (await response.json()).url;
  }
  const safeImage = value => /^(https?:\/\/|\/media\/[a-f0-9-]+\.png$)/i.test(value || '') ? value : '';
  function clearMap() {
    clearTimeout(pointMapTimer);
    stopSearch?.(); stopSearch = null;
    publishRouteMap?.destroy(); publishRouteMap = null;
    if (state.map) state.map.destroy();
    state.map = null; state.mapMarker = null;
  }
  authDialog.addEventListener('close', () => {
    const form = document.querySelector('#auth-form');
    form.elements.password.value = ''; form.elements.confirmPassword.value = '';
    form.elements.password.type = 'password'; form.elements.confirmPassword.type = 'password';
    const toggle = form.querySelector('.password-toggle'); toggle.textContent = '显示密码'; toggle.setAttribute('aria-pressed','false');
  });
  detailDialog.addEventListener('close' , () => {
    detailRouteMap?.destroy(); detailRouteMap = null;
    detailMap?.destroy(); detailMap = null; activeDetailId = null;
  });

  const h = value => String(value ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
  const num = value => Number(value || 0).toLocaleString('zh-CN');
  const date = value => value ? String(value).replace('T', ' ').slice(0, 16) : '未设置';
  const status = value => ({ PENDING: '待审核', ACTIVE: '正常', REJECTED: '已拒绝', PUBLISHED: '已发布', CLOSED: '已关闭', OFF_SALE: '已下架', PENDING_PICKUP: '待领取', DISABLED: '停用', ON_SALE: '在售', FULFILLED: '已领取', CANCELLED: '已取消' })[value] || value || '—';
  const iconPaths = {"route": "<path d=\"M5 19h5a4 4 0 0 0 0-8H9a4 4 0 0 1 0-8h10\"/><circle cx=\"5\" cy=\"19\" r=\"2\"/><circle cx=\"19\" cy=\"3\" r=\"2\"/>", "pin": "<path d=\"M19 10c0 5-7 11-7 11S5 15 5 10a7 7 0 1 1 14 0Z\"/><circle cx=\"12\" cy=\"10\" r=\"2.5\"/>", "plus": "<path d=\"M12 5v14M5 12h14\"/>", "bag": "<path d=\"M5 7h14l1 14H4L5 7Z\"/><path d=\"M8 8V6a4 4 0 0 1 8 0v2\"/>", "rank": "<path d=\"M4 21V11h5v10M9 21V4h6v17M15 21V8h5v13\"/>", "book": "<path d=\"M12 5c-3-2-6-2-10-1v15c4-1 7-1 10 1 3-2 6-2 10-1V4c-4-1-7-1-10 1Zm0 0v15\"/>", "chart": "<path d=\"M4 3v17h17M8 15l4-5 4 2 5-7\"/>", "settings": "<circle cx=\"12\" cy=\"12\" r=\"3\"/><path d=\"m9 3-1 3-3 1-2 3 2 2-1 3 3 2 2 3h4l2-3 3-1 2-3-2-2 1-3-3-2-2-3H9Z\"/>", "search": "<circle cx=\"10.5\" cy=\"10.5\" r=\"6.5\"/><path d=\"m16 16 5 5\"/>", "clock": "<circle cx=\"12\" cy=\"12\" r=\"9\"/><path d=\"M12 7v5l3 2\"/>", "heart": "<path d=\"M20 5c-3-3-6-1-8 1-2-2-5-4-8-1-5 5 3 11 8 15 5-4 13-10 8-15Z\"/>", "check": "<path d=\"m5 12 4 4L19 6\"/>", "arrow": "<path d=\"M4 12h16m-6-6 6 6-6 6\"/>", "coin": "<circle cx=\"12\" cy=\"12\" r=\"9\"/><path d=\"m12 7 5 5-5 5-5-5 5-5Z\"/>"};
  iconPaths.star = '<path d="m12 2.8 2.85 5.78 6.38.93-4.62 4.5 1.1 6.35L12 17.36l-5.71 3 1.1-6.35-4.62-4.5 6.38-.93L12 2.8Z"/>';
  const icon = name => `<svg class="ui-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${iconPaths[name] || iconPaths.route}</svg>`;
  const heading = (kicker, title, description = '', count = '') => `<div class="section-heading"><div><h2>${h(title)}</h2>${description ? `<p>${h(description)}</p>` : ''}</div>${count !== '' ? `<span class="count-label">${h(count)}</span>` : ''}</div>`;
  const empty = (title, detail = '') => `<div class="empty"><span class="empty-icon">${icon('route')}</span><strong>${h(title)}</strong><p>${h(detail)}</p></div>`;
  const button = (label, action, id, cls = 'mini-button') => `<button class="${cls}" type="button" data-action="${action}" data-id="${Number(id)}">${h(label)}</button>`;

  function toast(message, error = false) {
    const el = document.querySelector('#toast');
    el.textContent = message;
    el.classList.toggle('error', error);
    el.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => el.classList.remove('show'), 4200);
  }

  let csrfToken = null;
  async function refreshCsrf() {
    const response = await fetch('/api/auth/csrf', { credentials: 'same-origin', cache: 'no-store' });
    if (!response.ok) throw new Error('登录服务暂不可用，请确认已重启服务');
    csrfToken = await response.json();
  }
  async function sessionFetch(url, options = {}) {
    const headers = new Headers(options.headers || {});
    const unsafe = !['GET','HEAD','OPTIONS'].includes((options.method || 'GET').toUpperCase());
    if (unsafe) { if (!csrfToken) await refreshCsrf(); headers.set(csrfToken.headerName, csrfToken.token); }
    let response = await fetch(url, { ...options, headers, credentials: 'same-origin' });
    if (unsafe && response.status === 403) {
      const info = await response.clone().json().catch(() => ({}));
      if ((info.detail || '').includes('页面验证')) {
        await refreshCsrf(); headers.set(csrfToken.headerName, csrfToken.token);
        response = await fetch(url, { ...options, headers, credentials: 'same-origin' });
      }
    }
    return response;
  }
  function formFeedback(form, message = '', success = false) {
    let box = form.querySelector(':scope > .form-feedback');
    if (!box) { box = document.createElement('p'); box.className = 'form-feedback'; box.setAttribute('role','alert'); form.prepend(box); }
    box.textContent = message; box.classList.toggle('hidden', !message); box.classList.toggle('success', success);
  }
  function pendingButton(button, text) {
    const label = button.textContent; button.disabled = true; button.textContent = text; button.setAttribute('aria-busy','true');
    return () => { button.disabled = false; button.textContent = label; button.removeAttribute('aria-busy'); };
  }
  function validatePasswords() {
    const form = document.querySelector('#auth-form'), password = form.elements.password, confirmation = form.elements.confirmPassword;
    password.setCustomValidity(state.authMode === 'register' && new TextEncoder().encode(password.value).length > 72 ? '密码过长，请缩短后再试' : '');
    confirmation.setCustomValidity(state.authMode === 'register' && confirmation.value && confirmation.value !== password.value ? '两次输入的密码不一致' : '');
  }
  function syncRewardFields() {
    const form = document.querySelector('#publish-form'); if (!form) return;
    const official = form.elements.routeKind.value === 'OFFICIAL_EVENT';
    const funded = !official && form.elements.bountyEnabled.checked;
    const reward = form.elements.checkinBonusPoints;
    document.querySelector('#event-fields').classList.toggle('hidden', !official);
    document.querySelector('#bounty-option').classList.toggle('hidden', official);
    document.querySelector('#reward-fields').classList.toggle('hidden', !official && !funded);
    document.querySelector('#bounty-settings').classList.toggle('hidden', !funded);
    document.querySelectorAll('#event-fields input').forEach(el => { el.required = official; });
    reward.required = official || funded; reward.min = official || funded ? '1' : '0';
    if (!official && !funded) reward.value = '0'; else if (!Number(reward.value)) reward.value = official ? '100' : '10';
    document.querySelector('#reward-label').textContent = official ? '官方活动奖励（每人1～1000积分）' : '悬赏每份积分（1～1000）';
    document.querySelector('#reward-help').textContent = official ? '由平台发放，不扣发布者余额；发布者自己的打卡不发积分。' : '按份数预扣总额，前几位在截止时间前打卡的其他用户领取，领完或到期后仍可打卡但不发悬赏。';
    for (const key of ['rewardTotalSlots','rewardDeadline']) { form.elements[key].required = funded; form.elements[key].disabled = !funded; }
    updateBountyBudget();
  }
  function updateBountyBudget() {
    const form = document.querySelector('#publish-form'), box = document.querySelector('#bounty-budget'); if (!form || !box) return;
    const total = Number(form.elements.checkinBonusPoints.value) * Number(form.elements.rewardTotalSlots.value);
    box.textContent = `本次悬赏总额：${num(total)} 积分；当前可用：${num(state.me?.pointsBalance)} 积分。${editingRoute ? '只改内容不重扣，更改悬赏设置会先退旧余额，再按新设置预扣。' : '提交时一次性扣除，审核拒绝、关闭或到期后，未领部分退回。'}`;
  }
  function bountyDescription(route) {
    if (route.routeKind === 'OFFICIAL_EVENT') return `官方活动奖励：${num(route.checkinBonusPoints)} 积分／人，由平台发放；发布者自己的打卡不发积分。`;
    if (!Number(route.rewardTotalSlots)) return '本路线未设置悬赏，打卡只记录足迹。点赞、收藏不发放积分。';
    const expired = !route.rewardDeadline || new Date(route.rewardDeadline) <= new Date();
    const pending = route.routeStatus && route.routeStatus !== 'PUBLISHED';
    const remaining = expired || pending ? 0 : Math.floor(Number(route.rewardEscrowPoints || 0) / Math.max(1,Number(route.checkinBonusPoints)));
    const reason = route.rewardRefundReason;
    const stateText = reason ? `未领积分已退回（${({EXPIRED:'到期',CLOSED:'路线关闭',REJECTED:'审核拒绝',EDITED:'修改悬赏'})[reason] || reason}）` : expired && Number(route.rewardEscrowPoints) > 0 ? '已到期，未领积分等待自动退回' : pending && Number(route.rewardEscrowPoints) > 0 ? '待审核，积分已预扣，审核通过后可领取' : !remaining ? '名额已领完' : '领取中';
    return `限量悬赏：每份 ${num(route.checkinBonusPoints)} 积分 · 已领取 ${num(route.rewardClaimedSlots)}/${num(route.rewardTotalSlots)} 份 · 当前可领 ${remaining} 份。截止 ${date(route.rewardDeadline)}。${stateText}。到期或领完后仍可打卡，自己打卡不占名额。`;
  }
  function syncPublishPermissions() {
    const form = document.querySelector('#publish-form'); if (!form) return;
    if (state.me?.roles?.some(role => ['ADMIN','OFFICIAL'].includes(role)) && ![...form.elements.routeKind.options].some(o=>o.value==='OFFICIAL_EVENT'))
      form.elements.routeKind.add(new Option('官方限时活动','OFFICIAL_EVENT'));
    syncRewardFields();
  }

  async function api(path, options = {}) {
    const headers = { Accept: 'application/json' };
    if (options.body !== undefined) headers['Content-Type'] = 'application/json';
    const response = await sessionFetch(`/api${path}`, { method: options.method || 'GET', headers, body: options.body === undefined ? undefined : JSON.stringify(options.body) });
    if (!response.ok) {
      let info = {};
      try { info = await response.json(); } catch (_) { /* empty response */ }
      const message = info.detail || info.message || info.error || (response.status === 401 ? '请先登录，或检查账号密码和审核状态' : response.status === 403 ? '当前账号没有操作权限' : `请求失败（${response.status}）`);
      const error = new Error(message); error.status = response.status;
      if (response.status === 401 && state.me) { state.me = null; syncAccount(); }
      throw error;
    }
    if (response.status === 204 || response.headers.get('content-length') === '0') return null;
    const raw = await response.text();
    return raw ? JSON.parse(raw) : null;
  }

  function showError(error) { toast(error.message || '操作失败，请稍后重试', true); }
  function needLogin() { if (state.me) return true; authDialog.showModal(); toast('登录后即可继续操作'); return false; }
  async function refreshMe() {
    try { state.me = await api('/auth/me'); }
    catch (error) { state.me = null; syncAccount(); throw error; }
    syncAccount();
  }
  function syncAccount() {
    document.querySelector('#account-button').textContent = state.me ? `${state.me.nickname || state.me.username} · 退出` : '登录 / 注册';
    const balance = document.querySelector('#balance-pill');
    balance.classList.toggle('hidden', !state.me);
    balance.querySelector('b').textContent = num(state.me?.pointsBalance);
    balance.title = state.me?.platformRewardsUnlimited ? '管理员可由平台发放活动积分，不受个人余额限制；此处显示真实个人余额' : '个人可用积分';
    document.querySelectorAll('.admin-only').forEach(el => el.classList.toggle('hidden', !state.me?.roles?.includes('ADMIN')));
  }

  async function navigate(view) {
    if (['admin', 'statistics'].includes(view) && !state.me?.roles?.includes('ADMIN')) return;
    routeObserver?.disconnect(); routeObserver = null; ++routeRequest;
    clearMap();
    state.view = view;
    setNavOpen(false);
    document.body.classList.toggle('home-view', view === 'routes');
    syncHeroScrollState();
    if (view === 'routes') startSlideshow(); else stopSlideshow();
    try { sessionStorage.setItem('city-current-view', view); } catch (_) {}
    document.querySelectorAll('[data-view]').forEach(el => el.classList.toggle('active', el.dataset.view === view));
    hero.classList.toggle('hidden', view !== 'routes');
    root.innerHTML = `<div class="empty">正在加载…</div>`;
    window.scrollTo({ top: 0, behavior: 'smooth' });
    try {
      if (view === 'routes') await renderRoutes();
      else if (view === 'map') await renderMap();
      else if (view === 'publish') await renderPublish();
      else if (view === 'shop') await renderShop();
      else if (view === 'rankings') await renderRankings();
      else if (view === 'my') await renderMy();
      else if (view === 'admin') await renderAdmin();
      else if (view === 'statistics') await renderStatistics();
    } catch (error) {
      root.innerHTML = heading('CONNECTION', '加载遇到问题') + empty(error.message || '请确认后端与数据库已启动', '确认后刷新页面重试。');
      showError(error);
    }
  }

  function routeConceptCover() {
    return `<img class="route-concept-image" src="/vendor/leaflet/city-trails/route-concept.png" alt="" loading="lazy">`;
  }

  function coverShape(url) {
    const source = safeImage(url);
    if (!source) return Promise.resolve({ format: 'landscape', ratio: 1.45 });
    return new Promise(resolve => {
      const image = new Image();
      let settled = false;
      const finish = ratio => {
        if (settled) return;
        settled = true;
        clearTimeout(timeout);
        const value = Math.max(0.62, Math.min(2.3, ratio || 1.45));
        resolve({ format: value >= 1.7 ? 'wide' : value >= 1.2 ? 'landscape' : value >= 0.8 ? 'square' : 'portrait', ratio: value });
      };
      const timeout = setTimeout(() => finish(1.45), 1200);
      image.onload = () => finish(image.naturalWidth / image.naturalHeight);
      image.onerror = () => finish(1.45);
      image.src = source;
    });
  }

  function routeCard(r) {
    const cover = safeImage(r.coverUrl)
      ? `<img src="${h(safeImage(r.coverUrl))}" alt="" loading="lazy">`
      : routeConceptCover();
    const shape = r.coverShape || { format: 'landscape', ratio: 1.45 };
    const coverWidth = Math.max(225, Math.min(650, Math.round(shape.ratio * 308)));
    const preview = /^\/api\/routes\/\d+\/preview-map\?v=\d+$/.test(r.previewUrl || '')
      ? `<img class="route-silhouette-image" src="${h(r.previewUrl)}" alt="" loading="lazy">` : '';
    return `<button type="button" class="route-card" style="--cover-width:${coverWidth}px;--cover-grow:${shape.ratio.toFixed(3)}" data-action="detail" data-id="${Number(r.routeId)}" aria-label="查看${h(r.title)}路线详情"><span class="route-cover">${cover}${preview ? `<span class="route-silhouette" aria-hidden="true">${preview}</span>` : ''}</span><span class="route-body"><span class="route-caption"><span class="route-title" title="${h(r.title)}">${h(r.title)}</span><small class="route-author">${h(r.publisherNickname || '匿名用户')}</small></span><span class="route-meta"><span aria-label="${num(r.likeCount)} 人点赞">${icon('heart')}${num(r.likeCount)}</span><span aria-label="${num(r.favoriteCount)} 人收藏">${icon('star')}${num(r.favoriteCount)}</span><span aria-label="${num(r.checkinCount)} 人打卡">${icon('check')}${num(r.checkinCount)}</span></span></span></button>`;
  }

  function routePageParams(page) {
    const params = new URLSearchParams({ page: String(page), size: String(state.size), sort: state.sort });
    if (state.query) params.set('q', state.query);
    if (state.keyword) params.set('keyword', state.keyword);
    return params;
  }

  async function loadMoreRoutes(request = routeRequest) {
    if (routeLoading || request !== routeRequest || state.view !== 'routes' || state.page + 1 >= state.totalPages) return;
    const status = document.querySelector('#route-load-status');
    const list = document.querySelector('#route-list');
    if (!status || !list) return;
    routeLoading = true;
    status.textContent = '正在加载更多路线…';
    status.disabled = true;
    try {
      const result = await api(`/route-page?${routePageParams(state.page + 1)}`, { auth: false });
      if (request !== routeRequest || state.view !== 'routes') return;
      const routes = await Promise.all(result.content.map(async route => ({
        ...route, coverShape: await coverShape(route.coverUrl)
      })));
      if (request !== routeRequest || state.view !== 'routes') return;
      const seen = new Set(state.routes.map(route => Number(route.routeId)));
      const added = routes.filter(route => !seen.has(Number(route.routeId)));
      list.insertAdjacentHTML('beforeend', added.map(routeCard).join(''));
      state.routes.push(...added);
      state.page = result.page;
      state.totalPages = result.totalPages;
      state.totalRoutes = result.totalElements;
      status.textContent = state.page + 1 < state.totalPages
        ? `已加载 ${state.routes.length} / ${state.totalRoutes} 条 · 继续下滑加载更多`
        : `已显示全部 ${state.routes.length} 条路线`;
      status.disabled = state.page + 1 >= state.totalPages;
      if (!status.disabled && status.getBoundingClientRect().top < innerHeight + 500) {
        requestAnimationFrame(() => loadMoreRoutes(request));
      }
    } catch (error) {
      if (request === routeRequest) {
        status.textContent = '加载失败，点击重试';
        status.disabled = false;
      }
    } finally {
      if (request === routeRequest) routeLoading = false;
    }
  }

  async function renderRoutes() {
    const request = ++routeRequest;
    routeObserver?.disconnect(); routeObserver = null; routeLoading = true;
    state.page = 0;
    const [result, keywords] = await Promise.all([api(`/route-page?${routePageParams(0)}`, { auth: false }), api('/keywords', { auth: false })]);
    if (state.view !== 'routes' || request !== routeRequest) return;
    const routes = await Promise.all(result.content.map(async route => ({
      ...route, coverShape: await coverShape(route.coverUrl)
    })));
    if (state.view !== 'routes' || request !== routeRequest) return;
    state.page = result.page; state.totalPages = result.totalPages; state.totalRoutes = result.totalElements;
    state.routes = routes;
    state.keywords = keywords;
    const heroSearchInput = hero.querySelector('input[name="q"]');
    if (document.activeElement !== heroSearchInput) heroSearchInput.value = state.query;
    root.innerHTML = heading('EXPLORE ROUTES', '推荐路线', '', `共 ${num(state.totalRoutes)} 条路线`) +
      `<form id="search-form" class="filter-bar"><label class="filter-field filter-query"><span>${icon('search')}搜索路线</span><input name="q" aria-label="搜索路线" placeholder="路线名称或介绍" value="${h(state.query)}"></label><label class="filter-field"><span>路线主题</span><select name="keyword" aria-label="按标签筛选"><option value="">全部标签</option>${keywords.map(k => `<option value="${h(k.keywordName)}" ${k.keywordName === state.keyword ? 'selected' : ''}>${h(k.keywordName)}</option>`).join('')}</select></label><label class="filter-field"><span>排列方式</span><select name="sort" aria-label="路线排序">${[['newest','最新发布'],['favorites','收藏最多'],['checkins','打卡最多'],['duration','时长最短']].map(([value,label]) => `<option value="${value}" ${state.sort === value ? 'selected' : ''}>${label}</option>`).join('')}</select></label><button class="primary-button">搜索路线</button></form>` +
      (routes.length ? `<div id="route-list" class="card-grid route-library ${routes.length === 1 ? 'single-route' : routes.length === 2 ? 'two-routes' : ''}">${routes.map(routeCard).join('')}</div>` : empty('还没有符合条件的路线', '换个标签试试，或发布第一条路线。')) +
      (routes.length ? `<button id="route-load-status" class="route-load-status" type="button" data-action="load-more-routes" ${state.page + 1 >= state.totalPages ? 'disabled' : ''}>${state.page + 1 < state.totalPages ? `已加载 ${routes.length} / ${state.totalRoutes} 条 · 继续下滑加载更多` : `已显示全部 ${routes.length} 条路线`}</button>` : '');
    routeLoading = false;
    const status = document.querySelector('#route-load-status');
    if (status && state.page + 1 < state.totalPages && 'IntersectionObserver' in window) {
      routeObserver = new IntersectionObserver(entries => {
        if (entries[0]?.isIntersecting) loadMoreRoutes(request);
      }, { rootMargin: '500px 0px' });
      routeObserver.observe(status);
    }
  }

  async function showDetail(id, admin = false) {
    const r = await api(admin ? `/admin/routes/${id}` : `/routes/${id}`, { auth: admin });
    const interaction = !admin && state.me ? await api(`/routes/${id}/interaction`) : {};
    detailRouteMap?.destroy(); detailMap?.destroy();
    detailMap = null; detailRouteMap = null; activeDetailId = id; reviewMode = admin;
    const points = r.points || [];
    if (admin) reviewVersions[id] = r.version;
    const own = interaction.ownRoute;
    document.querySelector('#detail-content').innerHTML = `<div class="detail-cover"><span class="eyebrow">路线 #${Number(r.routeId)}</span><h2>${h(r.title)}</h2></div><div class="detail-inner">
      ${safeImage(r.coverUrl) ? `<img class="detail-image" src="${h(safeImage(r.coverUrl))}" alt="路线图片">` : ''}
      <div class="detail-meta"><span class="pill">${r.routeKind === 'OFFICIAL_EVENT' ? '官方活动' : '普通路线'}</span><span class="pill">${num(r.recommendedMinutes)} 分钟</span>${(r.keywords || []).map(k => `<span class="pill"># ${h(k)}</span>`).join('')}</div>
      <p class="route-description">${h(r.description || '发布者未填写介绍')}</p><p>发布者：${h(r.publisherNickname || r.publisherId)}${admin ? `（${h(r.publisherUsername)} / #${num(r.publisherId)}）` : ''}</p>
      <p>${h(bountyDescription(r))}</p>
      <p>可打卡时间：${h(date(r.availableFrom))} ～ ${h(date(r.availableUntil))}（未设置表示不限）</p>
      ${admin ? `<p>状态：${h(status(r.routeStatus))} · 创建：${h(date(r.createdAt))} · 审核：${h(date(r.reviewedAt))}</p>` : `<p>♡ ${num(r.likeCount)} 点赞 · ☆ ${num(r.favoriteCount)} 收藏 · ✓ ${num(r.checkinCount)} 打卡</p>`}
      <h3>路线地图</h3><div id="detail-map" class="map-canvas detail-map"></div><p id="detail-map-status" class="help"></p>
      <h3>沿途点位</h3><div class="timeline">${points.map((p, i) => `<div class="timeline-row"><span class="timeline-dot">${i + 1}</span><div><strong>${i === 0 ? '起点' : i === points.length - 1 ? '终点' : '途经点'} · ${h(p.pointName)}</strong><small>${h(p.addressText || '')} · ${h(p.latitude)}, ${h(p.longitude)}</small>${p.note ? `<p>${h(p.note)}</p>` : ''}${p.stayMinutes != null ? `<small>停留 ${num(p.stayMinutes)} 分钟</small>` : ''}${p.pointDescription || p.description ? `<p class="route-description">${h(p.pointDescription || p.description)}</p>` : ''}${safeImage(p.imageUrl) ? `<img class="point-image" src="${h(safeImage(p.imageUrl))}" alt="${h(p.pointName)} 配图" loading="lazy">` : ''}</div></div>`).join('')}</div>
      <div class="detail-actions">${admin ? (r.routeStatus === 'PENDING' ? button('通过审核', 'route-approve', id, 'primary-button') + button('拒绝', 'route-reject', id, 'danger-button') : '') :
        `${own ? '<span class="help">这是你发布的路线</span>' : ''}${button(interaction.liked ? '♥ 已点赞 · 取消' : '♡ 点赞', interaction.liked ? 'unlike' : 'like', id, 'subtle-button') + button(interaction.favorited ? '★ 已收藏 · 取消' : '☆ 收藏', interaction.favorited ? 'unfavorite' : 'favorite', id, 'subtle-button')}
        <button type="button" class="primary-button ${interaction.checkedIn ? 'completed-stamp' : ''}" data-action="checkin" data-id="${id}" ${interaction.checkedIn ? 'disabled' : ''}>${interaction.checkedIn ? '✓ 已打卡' : '完成打卡'}</button>`}</div>
      </div>`;
    if (!detailDialog.open) detailDialog.showModal();
    const map = await CityMaps.create('detail-map');
    if (!detailDialog.open || activeDetailId !== id) { map?.destroy(); return; }
    detailMap = map;
    detailRouteMap = CityMaps.route(detailMap, () => document.querySelector('#detail-map-status'));
    detailRouteMap.update(points);
  }

  function addSelectedPoi(p) {
    if (!needLogin()) return;
    const existing = state.points.find(x => x.provider === p.provider && x.poiId === p.poiId);
    if (existing && state.selectedPoints.includes(existing.pointId)) return toast('同一条路线不能重复添加点位', true);
    const point = existing || { ...p, pointId: state.points.length + 1 };
    if (!existing) state.points.push(point);
    state.selectedPoints.push(point.pointId);
    selectedPointMarkup();
    toast('点位已加入路线，可填写描述和图片');
  }

  async function showPoiRoutes(p) {
    const box = document.querySelector('#poi-routes');
    if (!box) return;
    box.innerHTML = `<h3>${h(p.pointName)}</h3><p class="help">${h(p.addressText || '')}</p><p class="help">正在查找途经路线…</p>`;
    try {
      const routes = await api(`/pois/${encodeURIComponent(p.poiId)}/routes?provider=${encodeURIComponent(p.provider)}`, { auth: false });
      if (!box.isConnected) return;
      box.innerHTML = `<h3>${h(p.pointName)}</h3><p class="help">${h(p.addressText || '')}</p>` +
        (routes.length ? routes.map(r => `<button type="button" class="search-result" data-action="detail" data-id="${Number(r.routeId)}"><strong>${h(r.title)}</strong><small>查看路线</small></button>`).join('') : '<p class="help">暂无经过此点位的已发布路线。</p>');
    } catch (error) { if (box.isConnected) box.textContent = error.message; }
  }

  async function renderMap() {
    clearMap();
    if (state.view !== 'map') return;
    root.innerHTML = heading('MAP POINTS', '发现沿途点位', '地图标记展示已发布路线用过的点位，点击可查看途经路线。') +
      `<div class="map-layout"><div class="panel"><div class="poi-search"><label>搜索城市或地点<input id="map-search" placeholder="例如：北京 奥林匹克公园" autocomplete="off"></label><div id="map-results" class="search-results" role="listbox" aria-label="地点搜索结果"></div></div><button type="button" class="subtle-button" data-action="locate">使用当前位置</button><div id="map-canvas" class="map-canvas"></div><p class="help">移动或放大地图查看已有路线点位；需要找新地点时可主动搜索。地图 © 高德地图。</p></div><div class="map-sidebar"><div class="panel" id="poi-routes"><h3>途经路线</h3><p class="help">选择一个地图点位查看关联路线。</p></div></div></div>`;
    const map = await CityMaps.create('map-canvas');
    if (state.view !== 'map') { map?.destroy(); return; }
    state.map = map;
    stopSearch = CityMaps.bindPlaces('map-search', 'map-results', state.map, showPoiRoutes);
  }

  function selectedPointMarkup() {
    const box = document.querySelector('#selected-points');
    if (!box) return;
    box.innerHTML = state.selectedPoints.length ? state.selectedPoints.map((id, i) => {
      const p = state.points.find(item => Number(item.pointId) === id), content = pointContents[id] || {};
      return `<div class="point-editor"><div class="selected-item"><span><strong>${i + 1}. ${h(p?.pointName || id)}</strong><small> ${i === 0 ? '起点' : i === state.selectedPoints.length - 1 ? '终点' : '途经点'}</small></span><span>${i ? button('设为起点', 'point-first', id) : ''}${button('↑', 'point-up', id)}${button('↓', 'point-down', id)}${button('移除', 'point-remove', id)}</span></div>
        <details><summary>点位图片与描述（可选）${content.description || content.imageUrl ? ' · 已填写' : ''}</summary>
        <label>这个点位的介绍<textarea data-point-description="${id}" maxlength="2000" placeholder="介绍景色、打卡建议或停留提示">${h(content.description || '')}</textarea></label>
        <label>图片网址（可选）<input type="url" maxlength="500" data-point-image="${id}" value="${h(content.imageUrl || '')}" placeholder="https://..."></label>
        <label>或上传图片（PNG/JPEG，最大5MB）<input type="file" accept="image/png,image/jpeg" data-point-file="${id}"></label>
        <div class="point-preview" data-point-preview="${id}">${safeImage(content.imageUrl) ? `<img class="point-image" src="${h(safeImage(content.imageUrl))}" alt="点位配图预览">` : ''}</div>
        <button class="text-button" type="button" data-action="point-clear-image" data-id="${id}">移除配图</button></details></div>`;
    }).join('') : '<p class="help">按行程顺序添加至少两个不重复的点位。</p>';
    publishRouteMap?.update(selectedMapPoints());
  }

  function tagMarkup() {
    const box = document.querySelector('#keyword-chips');
    if (box) box.innerHTML = state.keywords.map(k => `<button class="chip ${state.selectedKeywords.includes(Number(k.keywordId)) ? 'selected' : ''}" type="button" data-action="keyword-toggle" data-id="${Number(k.keywordId)}"># ${h(k.keywordName)}</button>`).join('') || '<span class="help">暂无可选标签，请联系管理员添加</span>';
  }

  function previewCover() {
    const box = document.querySelector('#cover-preview');
    if (box) box.innerHTML = draftPreview || safeImage(draftCoverUrl) ? `<img src="${h(draftPreview || safeImage(draftCoverUrl))}" alt="路线图片预览">` : '';
  }

  async function renderPublish(edit = null) {
    clearMap();
    if (state.me) await refreshMe();
    const keywords = await api('/keywords', { auth: false });
    if (state.view !== 'publish') return;
    state.points = []; state.keywords = keywords; state.selectedPoints = []; state.selectedKeywords = []; pointContents = {}; editingRoute = edit;
    if (draftPreview) URL.revokeObjectURL(draftPreview);
    draftPreview = ''; draftCoverUrl = '';
    const official = state.me?.roles?.some(role => ['OFFICIAL','ADMIN'].includes(role));
    root.innerHTML = heading('SHARE A JOURNEY', edit ? '编辑路线并重新审核' : '发布一条路线', '选起点、途经点和终点，再填写路线信息。带“可选”的内容可以留空。') +
      `${edit ? `<div class="edit-notice">正在编辑路线 #${Number(edit.routeId)}。提交后将暂时退出公开列表，审核通过后重新展示；已有互动记录保留。只改内容不重扣；更改悬赏设置会先退旧余额再预扣新总额。<button type="button" class="subtle-button" data-view="my">取消编辑</button></div>` : ''}
      <div class="two-col publish-layout"><div class="panel"><h3>路线信息</h3><form id="publish-form" class="form-grid">
      <label class="wide">路线名称（必填）<input name="title" required maxlength="120" placeholder="例如：老城午后漫步"></label>
      <label class="wide">简要介绍（可选）<textarea name="description" maxlength="5000" placeholder="沿途风景、行程建议、注意事项…"></textarea></label>
      <label>推荐时长（分钟，可选）<input name="recommendedMinutes" type="number" min="1" max="100000" placeholder="默认60分钟"></label>
      <label>路线类型<select name="routeKind" id="route-kind"><option value="NORMAL">普通路线</option>${official ? '<option value="OFFICIAL_EVENT">官方限时活动</option>' : ''}</select></label>
      <label class="wide">路线图片（可选，PNG/JPEG，最大5MB）<input name="coverFile" id="cover-file" type="file" accept="image/png,image/jpeg"></label>
      <label class="wide">或填写图片网址（可选）<input name="coverUrl" type="url" maxlength="500" placeholder="https://..."></label><div id="cover-preview" class="cover-preview wide"></div><button class="text-button" type="button" data-action="clear-cover">移除路线配图</button>
      <label id="bounty-option" class="wide checkbox-label"><input type="checkbox" name="bountyEnabled" id="bounty-enabled">为普通路线设置限量积分悬赏（可选，使用自己的积分）</label>
      <div id="reward-fields" class="wide hidden"><label><span id="reward-label">每份积分</span><input name="checkinBonusPoints" type="number" min="0" max="1000" value="0"></label><p id="reward-help" class="help"></p>
      <div id="bounty-settings" class="form-grid hidden"><label>奖励份数（1～10000）<input name="rewardTotalSlots" type="number" min="1" max="10000" step="1" value="5" disabled></label><label>悬赏截止时间<input name="rewardDeadline" type="datetime-local" disabled></label><p id="bounty-budget" class="help wide"></p></div></div><p class="help wide">点赞、收藏不发积分。普通路线可自费悬赏；官方活动由平台发奖。</p>
      <div id="event-fields" class="wide form-grid hidden"><label>开始时间（官方活动必填）<input name="availableFrom" type="datetime-local"></label><label>结束时间（官方活动必填）<input name="availableUntil" type="datetime-local"></label></div>
      <div class="wide"><label>标签（可选，最多20个）</label><div class="chips" id="keyword-chips"></div><p class="help">标签由管理员统一维护，点击选择或取消。</p></div>
      <button class="primary-button wide" type="submit">${edit ? '保存修改并重新提交审核' : '提交路线审核 ↗'}</button></form></div>
      <div class="panel"><h3>选择沿途点位</h3><div class="poi-search"><label>搜索地点<input id="publish-search" autocomplete="off" placeholder="输入城市和地点名称"></label><div id="publish-results" class="search-results" role="listbox" aria-label="地点搜索结果"></div></div>
      <button class="subtle-button" type="button" data-action="locate">使用当前位置</button><div id="publish-map" class="map-canvas"></div><p id="publish-map-status" class="help">选择至少两个点位后预览路线。</p>
      <div id="selected-points" class="selected-list"></div>
      <p class="help">可点击地图上的地点名称或已有路线点位标记，也可搜索地点。点位顺序决定起点和终点。</p></div></div>`;
    tagMarkup(); syncRewardFields();
    const map = await CityMaps.create('publish-map');
    if (state.view !== 'publish') { map?.destroy(); return; }
    state.map = map;
    publishRouteMap = CityMaps.route(state.map, () => document.querySelector('#publish-map-status'));
    selectedPointMarkup();
    stopSearch = CityMaps.bindPlaces('publish-search', 'publish-results', state.map, addSelectedPoi,
      { selectableOnly: true, onError: message => toast(message, true) });
    if (edit) {
      const form = document.querySelector('#publish-form');
      for (const key of ['title', 'description', 'recommendedMinutes', 'checkinBonusPoints']) form.elements[key].value = edit[key] ?? '';
      if (edit.routeKind === 'OFFICIAL_EVENT' && !official) {
        const option = new Option('官方限时活动（需官方角色）', 'OFFICIAL_EVENT'); form.elements.routeKind.add(option);
      }
      form.elements.routeKind.value = edit.routeKind;
      form.elements.bountyEnabled.checked = edit.routeKind === 'NORMAL' && Number(edit.rewardTotalSlots) > 0;
      form.elements.rewardTotalSlots.value = edit.rewardTotalSlots || 5;
      form.elements.rewardDeadline.value = (edit.rewardDeadline || '').slice(0,16);
      form.elements.routeKind.dispatchEvent(new Event('change', { bubbles: true }));
      form.elements.availableFrom.value = (edit.availableFrom || '').slice(0, 16);
      form.elements.availableUntil.value = (edit.availableUntil || '').slice(0, 16);
      draftCoverUrl = edit.coverUrl || '';
      if (/^https?:/.test(draftCoverUrl)) form.elements.coverUrl.value = draftCoverUrl;
      previewCover();
      state.selectedPoints = edit.points.map((p, i) => i + 1);
      edit.points.forEach((p, i) => {
        state.points.push({ ...p, pointId: i + 1 });
        pointContents[i + 1] = { description: p.pointDescription || '', imageUrl: p.imageUrl || '' };
      });
      const previousLabels = edit.keywordIds || state.keywords.filter(k => edit.keywords.includes(k.keywordName)).map(k => Number(k.keywordId));
      state.selectedKeywords = previousLabels.filter(id => state.keywords.some(k => Number(k.keywordId) === Number(id)));
      if (state.selectedKeywords.length !== previousLabels.length) document.querySelector('#keyword-chips').insertAdjacentHTML('beforebegin', '<p class="help">原路线有已停用标签，已取消选择，请选择可用标签后提交。</p>');
      selectedPointMarkup(); tagMarkup();
    }
  }

  async function renderShop() {
    const products = await api('/products', { auth: false });
    if (state.view !== 'shop') return;
    state.products = products;
    root.innerHTML = heading('POINTS STORE', '积分商城', '走过的路，可以换成一份城市纪念。', `${products.length} 件商品`) + (state.me ? `<div class="stat-strip"><div class="stat"><strong>${num(state.me.pointsBalance)}</strong><span>当前可用积分</span></div><div class="stat"><strong>${products.length}</strong><span>上架商品</span></div><div class="stat"><strong>1</strong><span>每次默认兑换数量</span></div></div>` : '') + (products.length ? `<div class="card-grid">${products.map((p, i) => `<article class="product-card"><div class="product-art">${['✳', '◇', '▣', '✿'][i % 4]}</div><h3>${h(p.productName)}</h3><p>${h(p.description || '城市探索纪念礼品')}</p><div class="product-foot"><span class="price">${num(p.pointsPrice)} <small>积分</small></span>${button(p.stockQuantity > 0 ? '立即兑换' : '已兑完', 'redeem', p.productId, 'primary-button')}</div><p class="help">库存 ${num(p.stockQuantity)} 件</p></article>`).join('')}</div>` : empty('商城还没有上架商品', '管理员添加商品后会在这里显示。'));
    root.querySelectorAll('[data-action="redeem"]').forEach(el => { if (Number(state.products.find(p => Number(p.productId) === Number(el.dataset.id))?.stockQuantity) <= 0) el.disabled = true; });
  }

  async function renderRankings() {
    const kinds = [['points', '热门点位榜', 'pointName'], ['routes', '路线收藏榜', 'title'], ['users', '用户积分榜', 'nickname']];
    const lists = await Promise.all(kinds.map(k => api(`/rankings/${k[0]}`, { auth: false })));
    if (state.view !== 'rankings') return;
    root.innerHTML = heading('POPULAR PLACES', '热门点位', '按经过该点位的路线打卡次数统计热度，不代表 GPS 实际到访次数。') + `<div class="rank-grid">${kinds.map((k, index) => `<div class="rank-card"><h3>${h(k[1])}</h3><div class="rank-list">${lists[index].length ? lists[index].map((row, i) => `<div class="rank-row"><span class="rank-number">${i + 1}</span><span class="rank-name">${h(row[k[2]])}</span><span class="rank-score">${num(row.score)}${k[0] === 'points' ? ' 次' : ''}</span></div>`).join('') : '<p class="help">榜单暂无数据</p>'}</div></div>`).join('')}</div>`;
  }

  function trendChart(rows, key, label) {
    const width = 900, height = 260, left = 45, bottom = 225, span = 830;
    const maximum = Math.max(1, ...rows.map(r => Number(r[key] || 0)));
    const step = span / Math.max(1, rows.length);
    const ticks = new Set([0, rows.length - 1]);
    for (let i = 0; i < rows.length; i += Math.max(1, Math.ceil(rows.length / 6))) ticks.add(i);
    return `<svg class="trend-chart" role="img" aria-label="${h(label)}每日柱状图，下方提供完整数据表" viewBox="0 0 ${width} ${height}">
      <line x1="${left}" y1="${bottom}" x2="880" y2="${bottom}" stroke="#9aac9f"/><line x1="${left}" y1="25" x2="880" y2="25" stroke="#e0e9e2"/>
      <text x="8" y="30">${maximum}</text><text x="18" y="${bottom}">0</text>
      ${rows.map((r, i) => { const value = Number(r[key] || 0), bar = value / maximum * 190;
        return `<rect x="${left + i * step + step * .1}" y="${bottom - bar}" width="${Math.max(.5, step * .8)}" height="${bar}" fill="#236c50"><title>${h(r.day)} ${h(label)} ${value}</title></rect>`;
      }).join('')}
      ${[...ticks].filter(i => rows[i]).map(i => `<text x="${left + i * step + step / 2}" y="248" text-anchor="${i === 0 ? 'start' : i === rows.length - 1 ? 'end' : 'middle'}">${h(rows[i].day.slice(5))}</text>`).join('')}</svg>`;
  }

  function horizontalChart(rows, unit, translate = false) {
    if (!rows.length) return '<p class="help">所选日期暂无记录</p>';
    const maximum = Math.max(1, ...rows.map(r => Number(r.total)));
    return `<div class="metric-bars">${rows.map(row => `<div class="metric-bar"><div><span>${h(translate ? status(row.name) : row.name)}</span><strong>${num(row.total)} ${h(unit)}</strong></div><div class="bar-track"><span style="width:${Number(row.total) / maximum * 100}%"></span></div></div>`).join('')}</div>`;
  }

  function renderStatsCharts() {
    if (!statsData || state.view !== 'statistics') return;
    const labels = { users: '新增用户', routes: '新增路线', checkins: '打卡次数', orders: '兑换订单' };
    document.querySelector('#trend-title').textContent = labels[statsMetric] + '趋势';
    document.querySelector('#trend-graphic').innerHTML = trendChart(statsData.daily, statsMetric, labels[statsMetric]);
  }

  async function renderStatistics() {
    if (!state.me?.roles?.includes('ADMIN')) return;
    const params = new URLSearchParams(); if (statsFrom) params.set('from', statsFrom); if (statsTo) params.set('to', statsTo);
    const result = await api('/admin/statistics?' + params);
    if (state.view !== 'statistics') return;
    statsData = result; statsFrom = result.from; statsTo = result.to;
    const cards = [['users', '新增用户'], ['routes', '新增路线'], ['checkins', '打卡次数'], ['orders', '兑换订单'], ['redeemedPoints', '未取消订单积分']];
    root.innerHTML = heading('STATISTICS', '统计分析', '按事件发生日期汇总；开始日和结束日均计入，最多选择366天。') +
      `<form id="stats-filter" class="stats-filter panel"><label>开始日期<input name="from" type="date" required value="${h(statsFrom)}"></label><label>结束日期<input name="to" type="date" required value="${h(statsTo)}"></label><button class="primary-button" type="submit">应用筛选</button><button class="subtle-button" type="button" data-action="download-statistics">导出当前统计 Word</button></form>
      <div class="stats-presets">${[7, 30, 90].map(n => `<button class="chip" type="button" data-action="stats-period" data-id="${n}">近${n}天</button>`).join('')}</div>
      <p class="help">当前统计区间：${h(statsFrom)} 至 ${h(statsTo)}。新增路线包含待审核等状态；订单状态按当前状态显示。</p>
      <div class="stats-summary">${cards.map(([k, label]) => `<div class="stat"><strong>${num(result.summary[k])}</strong><span>${h(label)}</span></div>`).join('')}</div>
      <div class="panel"><div class="chart-heading"><h3 id="trend-title"></h3><label>趋势指标<select id="stats-metric">${cards.slice(0, 4).map(([k, label]) => `<option value="${k}" ${statsMetric === k ? 'selected' : ''}>${h(label)}</option>`).join('')}</select></label></div><div id="trend-graphic"></div>
      <details><summary>查看每日数据明细</summary>${table(['日期', '新增用户', '新增路线', '打卡', '兑换订单'], result.daily.map(d => `<tr><td>${h(d.day)}</td><td>${num(d.users)}</td><td>${num(d.routes)}</td><td>${num(d.checkins)}</td><td>${num(d.orders)}</td></tr>`))}</details></div>
      <div class="two-col stats-charts"><div class="panel"><h3>热门点位 Top 10</h3>${horizontalChart(result.points, '次')}<p class="help">按打卡时的点位快照汇总，不代表GPS实地到访。</p></div><div class="panel"><h3>路线打卡 Top 10</h3>${horizontalChart(result.routes, '次')}</div></div>
      <div class="panel"><h3>区间内兑换订单的当前状态</h3>${horizontalChart(result.orderStates, '单', true)}</div>`;
    renderStatsCharts();
  }

  async function downloadStatistics() {
    if (!statsData) return;
    const params = new URLSearchParams({ from: statsData.from, to: statsData.to });
    const response = await sessionFetch('/api/admin/reports/statistics.docx?' + params);
    if (!response.ok) throw new Error('统计导出失败，请检查日期并重试');
    const url = URL.createObjectURL(await response.blob()); const link = document.createElement('a');
    link.href = url; link.download = `统计分析_${statsData.from}_${statsData.to}.docx`; document.body.append(link); link.click(); link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000); toast('当前日期范围的统计报告已下载');
  }

  async function renderMy() {
    if (!state.me) { root.innerHTML = heading('MY JOURNEY', '我的足迹') + empty('登录后查看你的路线和兑换记录', '发布路线、打卡和兑换都从这里开始。') + '<div class="field-actions"><button class="primary-button" data-action="login">立即登录</button></div>'; return; }
    await refreshMe();
    const [routes, orders, interactions] = await Promise.all([api('/my/routes'), api('/my/redemptions'), api('/my/interactions')]);
    if (state.view !== 'my') return;
    root.innerHTML = heading('MY JOURNEY', '我的足迹', `你好，${state.me.nickname || state.me.username}。`) + `<div class="stat-strip"><div class="stat"><strong>${num(state.me.pointsBalance)}</strong><span>积分余额</span></div><div class="stat"><strong>${routes.length}</strong><span>发布路线</span></div><div class="stat"><strong>${orders.length}</strong><span>兑换订单</span></div></div><div class="two-col"><div class="panel"><h3>我发布的路线</h3><div class="plain-list">${routes.length ? routes.map(r => `<div class="plain-item"><span><strong>${h(r.title)}</strong><br><small>${status(r.routeStatus)} · ${date(r.createdAt)}</small>${Number(r.rewardTotalSlots) ? `<p class="help">${h(bountyDescription(r))}</p>` : ''}</span><span>${button('编辑并重新审核', 'edit-route', r.routeId)}${r.routeStatus === 'PUBLISHED' ? button('查看详情', 'detail', r.routeId) + button('关闭路线', 'close-route', r.routeId) : ''}</span></div>`).join('') : '<p class="help">还没有发布路线。</p>'}</div></div><div class="panel"><h3>兑换记录</h3><div class="plain-list">${orders.length ? orders.map(o => `<div class="plain-item"><span><strong>${h(o.productName)} × ${num(o.quantity)}</strong><br><small>${status(o.orderStatus)} · ${date(o.redeemedAt)} · 领取码 ${h(o.pickupCode || '待生成')}</small></span>${o.orderStatus === 'PENDING_PICKUP' ? button('取消兑换', 'cancel-order', o.redemptionId) : ''}</div>`).join('') : '<p class="help">还没有兑换记录。</p>'}</div></div></div>`;
    root.insertAdjacentHTML('beforeend', `<div class="journey-records">${[
      ['favorites', '我的收藏', '收藏的路线会显示在这里。'],
      ['likes', '点赞记录', '点赞过的路线会显示在这里。'],
      ['checkins', '打卡记录', '完成打卡后，在这里回顾你的足迹。']
    ].map(([key, title, hint]) => {
      const rows = interactions[key] || [];
      return `<section class="panel" id="my-${key}"><h3>${title} <small>（${rows.length}）</small></h3><div class="plain-list">${rows.length ? rows.map(r => `<div class="plain-item journey-record">${safeImage(r.coverUrl) ? `<img class="journey-thumbnail" src="${h(safeImage(r.coverUrl))}" alt="路线封面" loading="lazy">` : ''}<span><strong>${h(r.title)}</strong><br><small>${h(status(r.routeStatus))} · ${h(date(r.interactedAt))}</small>${r.note ? `<p class="help route-description">${h(r.note)}</p>` : ''}</span>${r.routeStatus === 'PUBLISHED' ? button('查看路线', 'detail', r.routeId) : '<small class="help">路线暂不可查看</small>'}</div>`).join('') : `<p class="help">${hint}</p>`}</div></section>`;
    }).join('')}</div>`);

  }

  function table(headers, rows) { return `<div class="table-wrap"><table class="data-table"><thead><tr>${headers.map(x => `<th>${h(x)}</th>`).join('')}</tr></thead><tbody>${rows.join('') || `<tr><td colspan="${headers.length}">暂无数据</td></tr>`}</tbody></table></div>`; }
  async function renderAdmin() {
    if (!state.me?.roles?.includes('ADMIN')) return;
    const [pendingUsers, pendingRoutes, users, products, orders, labels, points] = await Promise.all(['/admin/users/pending', '/admin/routes/pending', '/admin/users', '/admin/products', '/admin/redemptions', '/admin/keywords', '/admin/map-points'].map(path => api(path)));
    if (state.view !== 'admin') return;
    reviewVersions = Object.fromEntries(pendingRoutes.map(r => [r.routeId, r.version]));
    root.innerHTML = heading('ADMIN WORKSPACE', '管理中心', '审核、积分和商城运营。') + `<div class="admin-stack"><div class="two-col"><div class="panel"><h3>待审核用户 · ${pendingUsers.length}</h3>${table(['账号 / ID', '昵称 / 状态', '注册时间', '操作'], pendingUsers.map(u => `<tr><td>${h(u.username)} / #${num(u.userId)}</td><td>${h(u.nickname)} · ${h(status(u.accountStatus))}</td><td>${h(date(u.registeredAt))}</td><td>${button('通过', 'user-approve', u.userId)}${button('拒绝', 'user-reject', u.userId)}</td></tr>`))}</div><div class="panel"><h3>待审核路线 · ${pendingRoutes.length}</h3>${table(['路线', '发布者 ID', '操作'], pendingRoutes.map(r => `<tr><td>${h(r.title)}</td><td>${h(r.publisherId)}</td><td>${button('查看完整信息', 'review-detail', r.routeId)}${button('通过', 'route-approve', r.routeId)}${button('拒绝', 'route-reject', r.routeId)}</td></tr>`))}</div></div><div class="admin-actions"><div class="panel"><h3>添加标签</h3><form id="keyword-form" class="inline-form"><label>标签<input name="name" required maxlength="50" placeholder="例如：自然风景"></label><button class="primary-button">添加</button></form></div><div class="panel"><h3>添加商品</h3><form id="product-form" class="form-grid"><label>名称<input name="name" required maxlength="120"></label><label>积分价格<input name="pointsPrice" type="number" min="1" required></label><label>库存<input name="stock" type="number" min="0" required></label><label>描述<input name="description"></label><button class="primary-button wide">上架商品</button></form></div></div><div class="panel"><h3>用户管理</h3>${table(['ID / 用户', '状态 / 角色 / 时间', '积分与角色'], users.map(u => `<tr><td>#${h(u.userId)} ${h(u.nickname)} <small>(${h(u.username)})</small></td><td>${h(status(u.accountStatus))}<br>${h(u.roleNames)}<br><small>注册 ${h(date(u.registeredAt))}<br>审核 ${h(date(u.reviewedAt))}</small></td><td>${button('发放积分', 'grant-points', u.userId)}${button('授予官方角色', 'grant-official', u.userId)}</td></tr>`))}</div><div class="panel"><h3>商品管理</h3>${table(['商品', '价格 / 库存', '操作'], products.map(p => `<tr><td>${h(p.productName)} <small>(${status(p.productStatus)})</small></td><td>${num(p.pointsPrice)} / ${num(p.stockQuantity)}</td><td>${button('补货', 'restock', p.productId)}${p.productStatus !== 'OFF_SALE' ? button('下架', 'off-sale', p.productId) : ''}</td></tr>`))}</div><div class="panel"><h3>兑换订单</h3>${table(['订单', '用户 / 商品', '状态', '操作'], orders.map(o => `<tr><td>#${h(o.redemptionId)}</td><td>${h(o.nickname)} · ${h(o.productName)} × ${num(o.quantity)}</td><td>${status(o.orderStatus)}</td><td>${o.orderStatus === 'PENDING_PICKUP' ? button('确认发放', 'fulfill', o.redemptionId) : ''}</td></tr>`))}</div><div class="panel"><h3>课程报告</h3><p class="panel-sub">导出路线、用户和点位排行榜 Word 报告。</p><button class="subtle-button" data-action="download-report">下载报告 .docx</button></div></div>`;
    root.insertAdjacentHTML('beforeend', `<div class="panel catalog-manager"><h3>标签管理</h3><p class="help">停用后不再供新路线选择，已有路线和历史记录保留；可随时恢复。</p>${table(['标签', '状态', '引用路线数', '操作'], labels.map(k => `<tr><td>${h(k.keywordName)}</td><td>${Number(k.active) ? '启用' : '已停用'}</td><td>${num(k.routeCount)}</td><td>${button(Number(k.active) ? '停用' : '恢复', Number(k.active) ? 'label-disable' : 'label-enable', k.keywordId)}</td></tr>`))}</div><div class="panel catalog-manager"><h3>路线使用的点位</h3><p class="help">这里只列出路线实际用过的 POI；停用后从搜索结果中隐藏，历史路线仍保留。</p>${table(['点位', '状态', '引用路线数', '操作'], points.map(p => `<tr><td>${h(p.pointName)}<br><small>${h(p.provider)} · ${h(p.poiId)}</small></td><td>${h(status(p.pointStatus))}</td><td>${num(p.routeCount)}</td><td><button class="mini-button" type="button" data-action="${p.pointStatus === 'ACTIVE' ? 'point-disable' : 'point-enable'}" data-provider="${h(p.provider)}" data-poi-id="${h(p.poiId)}">${p.pointStatus === 'ACTIVE' ? '停用' : '恢复'}</button></td></tr>`))}</div>`);

  }

  async function downloadReport() {
    const response = await sessionFetch('/api/admin/reports/rankings.docx');
    if (!response.ok) throw new Error(`报告下载失败（${response.status}）`);
    const url = URL.createObjectURL(await response.blob());
    const link = document.createElement('a');
    link.href = url; link.download = '城市路线排行榜.docx';
    document.body.append(link); link.click(); link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  async function act(action, id, trigger) {
    if (action === 'toggle-password') {
      const form = document.querySelector('#auth-form'), reveal = form.elements.password.type === 'password';
      form.elements.password.type = reveal ? 'text' : 'password'; form.elements.confirmPassword.type = reveal ? 'text' : 'password';
      const button = form.querySelector('.password-toggle'); button.textContent = reveal ? '隐藏密码' : '显示密码'; button.setAttribute('aria-pressed', String(reveal)); return;
    }
    if (action === 'clear-cover') {
      if (draftPreview) URL.revokeObjectURL(draftPreview);
      draftPreview = ''; draftCoverUrl = '';
      const form = document.querySelector('#publish-form'); form.elements.coverFile.value = ''; form.elements.coverUrl.value = ''; previewCover(); return;
    }
    if (action === 'edit-route') {
      if (!needLogin()) return;
      const edit = await api(`/my/routes/${id}`);
      clearMap(); state.view = 'publish'; hero.classList.add('hidden');
      document.querySelectorAll('[data-view]').forEach(el => el.classList.toggle('active', el.dataset.view === 'publish'));
      await renderPublish(edit); window.scrollTo({ top: 0 }); return;
    }
    if (action === 'stats-period') {
      const end = new Date(), start = new Date(); start.setDate(end.getDate() - id + 1);
      const localDate = d => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
      statsFrom = localDate(start); statsTo = localDate(end); await renderStatistics(); return;
    }
    if (action === 'download-statistics') { await downloadStatistics(); return; }
    if (action === 'point-clear-image') {
      const content = pointContents[id] ||= {}; content.imageUrl = '';
      const input = document.querySelector(`[data-point-image="${id}"]`); if (input) input.value = '';
      const file = document.querySelector(`[data-point-file="${id}"]`); if (file) file.value = '';
      document.querySelector(`[data-point-preview="${id}"]`)?.replaceChildren(); publishRouteMap?.update(selectedMapPoints()); return;
    }
    if (action === 'locate') { CityMaps.locate(state.map, message => toast(message, true)); return; }
    if (action === 'review-detail') { await showDetail(id, true); return; }
    if (action === 'login') { authDialog.showModal(); return; }
    if (action === 'load-more-routes') { await loadMoreRoutes(); return; }
    if (action === 'detail') { await showDetail(id); return; }
    if (['label-disable', 'label-enable'].includes(action)) {
      if (!needLogin()) return;
      const active = action.endsWith('-enable');
      if (!active && !confirm('确定停用这个标签吗？已有路线保留，新路线不可再选择。')) return;
      await api(`/admin/keywords/${id}/status`, { method: 'PATCH', body: { active } });
      await renderAdmin(); toast(active ? '已恢复，可重新选择' : '已停用，历史路线保留'); return;
    }
    if (['point-disable', 'point-enable'].includes(action)) {
      const active = action === 'point-enable';
      if (!active && !confirm('确定停用这个点位吗？历史路线保留，新路线不可再选择。')) return;
      await api(`/admin/map-points/${encodeURIComponent(trigger.dataset.provider)}/${encodeURIComponent(trigger.dataset.poiId)}/status`,
        { method: 'PATCH', body: { active } });
      await renderAdmin(); toast(active ? '点位已恢复' : '点位已停用'); return;
    }
    if (action.startsWith('point-')) {
      const index = state.selectedPoints.indexOf(id);
      if (index < 0) return;
      if (action === 'point-first') { state.selectedPoints.splice(index, 1); state.selectedPoints.unshift(id); }
      else if (action === 'point-remove') { state.selectedPoints.splice(index, 1); delete pointContents[id]; }
      else if (action === 'point-up' && index > 0) [state.selectedPoints[index - 1], state.selectedPoints[index]] = [state.selectedPoints[index], state.selectedPoints[index - 1]];
      else if (action === 'point-down' && index < state.selectedPoints.length - 1) [state.selectedPoints[index + 1], state.selectedPoints[index]] = [state.selectedPoints[index], state.selectedPoints[index + 1]];
      selectedPointMarkup(); return;
    }
    if (action === 'keyword-toggle') {
      const index = state.selectedKeywords.indexOf(id);
      if (index >= 0) state.selectedKeywords.splice(index, 1); else { if (state.selectedKeywords.length >= 20) return toast('最多选择20个标签', true); state.selectedKeywords.push(id); }
      document.querySelector(`[data-action="keyword-toggle"][data-id="${id}"]`)?.classList.toggle('selected', index < 0);
      return;
    }
    if (!needLogin()) return;
    const routeAction = { like: ['POST', 'like'], unlike: ['DELETE', 'like'], favorite: ['POST', 'favorite'], unfavorite: ['DELETE', 'favorite'] }[action];
    if (routeAction) { await api(`/routes/${id}/${routeAction[1]}`, { method: routeAction[0] }); await refreshMe(); if (state.view === 'my') await renderMy(); await showDetail(id); toast('操作成功'); return; }
    if (action === 'checkin') {
      const form = document.querySelector('#checkin-form'); form.dataset.routeId = id; formFeedback(form);
      document.querySelector('#checkin-dialog').showModal(); return;
    }
    if (action === 'redeem') {
      const p = state.products.find(item => Number(item.productId) === id);
      if (!confirm(`确认用 ${num(p?.pointsPrice)} 积分兑换「${p?.productName || '该商品'}」一件吗？`)) return;
      await api(`/products/${id}/redemptions`, { method: 'POST', body: { quantity: 1 } });
      await refreshMe(); await renderShop(); toast('兑换成功，请到“我的足迹”查看领取码'); return;
    }
    if (action === 'close-route' && confirm('确定关闭这条路线吗？')) { await api(`/routes/${id}/close`, { method: 'POST' }); await renderMy(); toast('路线已关闭'); return; }
    if (action === 'cancel-order' && confirm('确定取消兑换并退回积分吗？')) { await api(`/redemptions/${id}/cancel`, { method: 'POST' }); await refreshMe(); await renderMy(); toast('兑换已取消，积分已退回'); return; }
    if (action.endsWith('-approve') || action.endsWith('-reject')) {
      const [target, decision] = action.split('-');
      if (!confirm(`确认${decision === 'approve' ? '通过' : '拒绝'}该${target === 'user' ? '用户' : '路线'}吗？`)) return;
      await api(`/admin/${target === 'user' ? 'users' : 'routes'}/${id}/review?approve=${decision === 'approve'}${target === 'route' && reviewVersions[id] != null ? `&version=${reviewVersions[id]}` : ''}`, { method: 'POST' });
      if (detailDialog.open) detailDialog.close();
      await renderAdmin(); toast('审核已完成'); return;
    }
    if (action === 'grant-points') {
      const points = Number(prompt('输入发放积分数量（1到100000）：'));
      if (!Number.isInteger(points) || points < 1 || points > 100000) return toast('请输入1到100000的整数', true);
      const reason = prompt('填写积分调整原因：');
      if (!reason?.trim()) return toast('需要填写原因', true);
      await api(`/admin/users/${id}/points`, { method: 'POST', body: { points, reason: reason.trim() } });
      toast('积分已调整'); return;
    }
    if (action === 'grant-official' && confirm('确认授予该用户官方人员角色吗？')) { await api(`/admin/users/${id}/roles`, { method: 'POST', body: { role: 'OFFICIAL' } }); toast('角色已授予'); return; }
    if (action === 'restock') {
      const quantity = Number(prompt('输入补货数量：'));
      if (!Number.isInteger(quantity) || quantity < 1) return toast('请输入正整数', true);
      await api(`/admin/products/${id}/restock`, { method: 'POST', body: { quantity } }); await renderAdmin(); toast('补货完成'); return;
    }
    if (action === 'off-sale' && confirm('确定下架该商品吗？')) { await api(`/admin/products/${id}/off-sale`, { method: 'POST' }); await renderAdmin(); toast('商品已下架'); return; }
    if (action === 'fulfill' && confirm('确认奖品已发放给用户吗？')) { await api(`/admin/redemptions/${id}/fulfill`, { method: 'POST' }); await renderAdmin(); toast('订单已完成'); return; }
    if (action === 'download-report') { await downloadReport(); toast('报告已开始下载'); }
  }

  document.addEventListener('click', async event => {
    if (!sidebar.contains(event.target) && !navTrigger.contains(event.target)) setNavOpen(false);
    const close = event.target.closest('[data-close]');
    if (close) { document.getElementById(close.dataset.close)?.close(); return; }
    const nav = event.target.closest('[data-view]');
    if (nav) { setNavOpen(false); await navigate(nav.dataset.view); return; }
    const trigger = event.target.closest('[data-action]');
    if (trigger) {
      trigger.disabled = true;
      try { await act(trigger.dataset.action, Number(trigger.dataset.id), trigger); }
      catch (error) { showError(error); }
      finally { if (trigger.isConnected) trigger.disabled = false; }
    }
  });

  document.querySelector('#account-button').addEventListener('click', async () => {
    if (!state.me) { authDialog.showModal(); return; }
    try { await api('/auth/logout', { method: 'POST' }); state.me = null; syncAccount(); await refreshCsrf();
      if (detailDialog.open) detailDialog.close();
      await navigate(['admin','statistics'].includes(state.view) ? 'routes' : state.view); toast('已退出登录');
    } catch (error) { showError(error); }
  });
  document.querySelector('#notifications-button').addEventListener('click', () => toast('通知入口暂未接入'));
  document.querySelector('#login-tab').addEventListener('click', () => setAuthMode('login'));
  document.querySelector('#register-tab').addEventListener('click', () => setAuthMode('register'));
  function setAuthMode(mode) {
    state.authMode = mode;
    const form = document.querySelector('#auth-form'); formFeedback(form);
    form.elements.nickname.disabled = mode !== 'register';
    form.elements.confirmPassword.disabled = mode !== 'register'; form.elements.confirmPassword.required = mode === 'register';
    document.querySelector('#confirm-password-field').classList.toggle('hidden', mode !== 'register');
    form.elements.password.minLength = mode === 'register' ? 8 : 1;
    form.elements.password.autocomplete = mode === 'register' ? 'new-password' : 'current-password';
    validatePasswords();
    document.querySelector('#login-tab').classList.toggle('selected', mode === 'login');
    document.querySelector('#register-tab').classList.toggle('selected', mode === 'register');
    document.querySelector('#nickname-field').classList.toggle('hidden', mode !== 'register');
    document.querySelector('#nickname-field input').required = mode === 'register';
    document.querySelector('#auth-heading').textContent = mode === 'login' ? '登录城迹' : '加入城迹';
    document.querySelector('#auth-submit').textContent = mode === 'login' ? '登录' : '提交注册';
  }

  document.querySelector('#auth-form').addEventListener('submit', async event => {
    event.preventDefault();
    const form = event.currentTarget;
    const submit = form.querySelector('[type="submit"]');
    const restore = pendingButton(submit, state.authMode === 'register' ? '注册中…' : '登录中…'); formFeedback(form);
    const data = Object.fromEntries(new FormData(form));
    try {
      if (state.authMode === 'register') {
        await api('/auth/register', { method: 'POST', body: { username: data.username.trim(), password: data.password, nickname: data.nickname.trim() }, auth: false });
        const username = data.username.trim(); form.reset(); setAuthMode('login'); form.elements.username.value = username; formFeedback(form, '注册成功，管理员审核通过后即可登录。', true); toast('注册成功，等待管理员审核后登录');
      } else {
        state.me = await api('/auth/login', { method: 'POST', body: { username: data.username.trim(), password: data.password } });
        syncAccount(); await refreshCsrf();
        authDialog.close(); form.reset();
        if (detailDialog.open && activeDetailId) await showDetail(activeDetailId, reviewMode);
        else if (state.view === 'publish' && document.querySelector('#publish-form')) syncPublishPermissions();
        else await navigate(state.view);
        toast('登录成功');
      }
    } catch (error) { formFeedback(form,error.message); showError(error); }
    finally { restore(); submit.textContent = state.authMode === 'register' ? '提交注册' : '登录'; }
  });

  document.addEventListener('input', event => {
    const field = event.target;
    field.removeAttribute('aria-invalid'); field.parentElement?.querySelector('.field-error')?.remove();
    if (field.closest('#auth-form')) validatePasswords();
    if (['checkinBonusPoints','rewardTotalSlots'].includes(field.name)) updateBountyBudget();
    if (field.name === 'availableFrom' && document.querySelector('#publish-form')) document.querySelector('#publish-form').elements.availableUntil.min = field.value;

    const id = Number(event.target.dataset.pointDescription);
    if (!id) return;
    (pointContents[id] ||= {}).description = event.target.value;
    clearTimeout(pointMapTimer); pointMapTimer = setTimeout(() => publishRouteMap?.update(selectedMapPoints()), 450);
  });

  document.addEventListener('change', async event => {
    if (event.target.name === 'sort' && event.target.closest('#search-form')) {
      const form = document.querySelector('#search-form'); state.query = form.elements.q.value.trim(); state.keyword = form.elements.keyword.value;
      state.sort = form.elements.sort.value;
      state.page = 0; try { await renderRoutes(); } catch (error) { showError(error); } return;
    }
    if (event.target.id === 'bounty-enabled') { syncRewardFields(); return; }
    if (event.target.id === 'stats-metric') { statsMetric = event.target.value; renderStatsCharts(); return; }
    const pointId = Number(event.target.dataset.pointImage || event.target.dataset.pointFile);
    if (pointId) {
      const content = pointContents[pointId] ||= {};
      const field = event.target;
      if (field.dataset.pointFile) {
        if (!field.files[0]) return;
        if (!needLogin()) { field.value = ''; return; }
        pendingUploads++; field.disabled = true;
        const uploadingPreview = document.querySelector(`[data-point-preview="${pointId}"]`); if (uploadingPreview) uploadingPreview.textContent = '图片上传中…';
        try {
          const url = await uploadImage(field.files[0]);
          if (!state.selectedPoints.includes(pointId) || state.view !== 'publish' || pointContents[pointId] !== content) return;
          content.imageUrl = url;
          const input = document.querySelector(`[data-point-image="${pointId}"]`); if (input) input.value = url;
        } catch (error) { showError(error); field.value = ''; }
        finally { pendingUploads--; field.disabled = false; }
      } else content.imageUrl = field.value.trim();
      const preview = document.querySelector(`[data-point-preview="${pointId}"]`);
      if (preview) preview.innerHTML = safeImage(content.imageUrl) ? `<img class="point-image" src="${h(safeImage(content.imageUrl))}" alt="点位图片预览">` : '';
      publishRouteMap?.update(selectedMapPoints()); return;
    }
    if (event.target.id === 'cover-file') {
      if (draftPreview) URL.revokeObjectURL(draftPreview);
      draftPreview = '';
      const file = event.target.files[0];
      if (file && (!['image/png', 'image/jpeg'].includes(file.type) || file.size > 5 * 1024 * 1024)) { event.target.value = ''; toast('请选择5MB以内的PNG或JPEG图片', true); }
      else if (file) draftPreview = URL.createObjectURL(file);
      previewCover(); return;
    }
    if (event.target.name === 'coverUrl') { draftCoverUrl = event.target.value.trim(); previewCover(); return; }
    if (event.target.id !== 'route-kind') return;
    syncRewardFields();
  });

  document.addEventListener('submit', async event => {
    if (event.target.id === 'auth-form') return;
    event.preventDefault();
    const form = event.target;
    const submit = form.querySelector('[type="submit"],button:not([type])');
    const restore = submit ? pendingButton(submit, '处理中…') : () => {};
    if (form.id !== 'hero-search') formFeedback(form);
    try {
      const data = Object.fromEntries(new FormData(form));
      if (form.id === 'hero-search') {
        state.query = data.q.trim(); state.keyword = ''; state.page = 0;
        await renderRoutes();
        root.scrollIntoView({ behavior: reducedMotion.matches ? 'auto' : 'smooth', block: 'start' });
      }
      else if (form.id === 'checkin-form') {
        if (!needLogin()) return;
        const id = Number(form.dataset.routeId);
        const result = await api(`/routes/${id}/checkins`, { method: 'POST', body: { note: data.note.trim() } });
        document.querySelector('#checkin-dialog').close(); form.reset(); await refreshMe(); if (state.view === 'my') await renderMy(); await showDetail(id);
        toast(result.pointsAwarded > 0 ? `打卡成功，获得 ${num(result.pointsAwarded)} 积分` : '打卡成功，已记录足迹（本次未发放积分）');
      }
      else if (form.id === 'stats-filter') { statsFrom = data.from; statsTo = data.to; await renderStatistics(); }
      else if (form.id === 'search-form') { state.query = data.q.trim(); state.keyword = data.keyword; state.sort = data.sort; state.page = 0; await renderRoutes(); }
      else if (form.id === 'publish-form') {
        if (!needLogin()) { formFeedback(form, '请先登录，已填写内容会保留。'); return; }
        if (state.selectedPoints.length < 2) return toast('请至少选择两个点位', true);
        if (pendingUploads) return toast('点位图片正在上传，请完成后再提交', true);
        const official = data.routeKind === 'OFFICIAL_EVENT';
        const funded = !official && form.elements.bountyEnabled.checked;
        if (official && new Date(data.availableUntil) <= new Date(data.availableFrom)) return toast('结束时间必须晚于开始时间', true);
        let coverUrl = data.coverUrl.trim() || (editingRoute && draftCoverUrl.startsWith('/media/') ? draftCoverUrl : null);
        const file = form.elements.coverFile.files[0];
        if (file) coverUrl = await uploadImage(file);
        const editId = editingRoute?.routeId;
        const result = await api(editId ? `/routes/${editId}` : '/routes', { method: editId ? 'PUT' : 'POST', body: { title: data.title.trim(), description: data.description.trim(), coverUrl, routeKind: data.routeKind, recommendedMinutes: data.recommendedMinutes ? Number(data.recommendedMinutes) : 60, availableFrom: official ? data.availableFrom : null, availableUntil: official ? data.availableUntil : null, checkinBonusPoints: Number(data.checkinBonusPoints), keywordIds: state.selectedKeywords,
          points: state.selectedPoints.map(pointId => { const p = state.points.find(x => x.pointId === pointId); return { provider: p.provider, poiId: p.poiId, description: pointContents[pointId]?.description || null, imageUrl: pointContents[pointId]?.imageUrl || null }; }), expectedVersion: editingRoute?.version ?? null,
          rewardTotalSlots: funded ? Number(data.rewardTotalSlots) : null, rewardDeadline: funded ? data.rewardDeadline : null } });
        await refreshMe(); await navigate('my'); toast(`路线 #${result.routeId} 已提交，等待管理员审核${funded ? '；悬赏积分已预扣' : ''}`);
      } else if (form.id === 'keyword-form') { await api('/admin/keywords', { method: 'POST', body: { name: data.name.trim() } }); await renderAdmin(); toast('标签已添加'); }
      else if (form.id === 'product-form') { await api('/admin/products', { method: 'POST', body: { name: data.name.trim(), description: data.description.trim(), pointsPrice: Number(data.pointsPrice), stock: Number(data.stock) } }); await renderAdmin(); toast('商品已上架'); }
    } catch (error) { if (form.isConnected) formFeedback(form,error.message); showError(error); }
    finally { if (submit?.isConnected) restore(); }
  });

  document.addEventListener('invalid', event => {
    const field = event.target; field.setAttribute('aria-invalid','true');
    let error = field.parentElement.querySelector('.field-error');
    if (!error) { error = document.createElement('small'); error.className = 'field-error'; field.insertAdjacentElement('afterend',error); }
    error.textContent = field.validationMessage;
  }, true);
  async function initialize() {
    setAuthMode('login');
    try { await refreshCsrf(); await refreshMe(); }
    catch (error) { if (error.status !== 401) showError(error); }
    let view = 'routes'; try { view = sessionStorage.getItem('city-current-view') || 'routes'; } catch (_) {}
    if (!['routes','map','publish','shop','rankings','my','admin','statistics'].includes(view)) view = 'routes';
    if (!state.me && ['admin','statistics'].includes(view)) view = 'routes';
    await navigate(view);
  }
  initialize();
})();
