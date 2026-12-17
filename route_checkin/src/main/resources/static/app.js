(() => {
  'use strict';

  const root = document.querySelector('#view-root');
  const hero = document.querySelector('#hero');
  const navTrigger = document.querySelector('#nav-trigger');
  const sidebar = document.querySelector('#sidebar');
  const authDialog = document.querySelector('#auth-dialog');
  const detailDialog = document.querySelector('#detail-dialog');
  const state = { view: 'routes', me: null, routes: [], products: [], points: [], keywords: [], selectedPoints: [], selectedKeywords: [], favoriteRouteIds: new Set(), page: 0, size: 10, sort: 'newest', totalPages: 0, totalRoutes: 0, query: '', keyword: '', authMode: 'login', map: null, mapMarker: null };
  let routeRequest = 0, routeObserver = null, routeLoading = false;
  let toastTimer, publishRouteMap, detailMap, detailRouteMap, stopSearch;
  let draftCoverUrl = '', draftPreview = '', activeDetailId = null, reviewMode = false;
  let pointContents = {}, editingRoute = null, pendingUploads = 0, statsData = null, statsFrom = '', statsTo = '', statsMetric = 'checkins';
  let reviewVersions = {}, pointMapTimer;
  const slideNames = ['金秋 · 抬头遇见好风景', '金秋 · 抬头遇见好风景', '金秋 · 抬头遇见好风景'];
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
    if (false) {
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
  const heading = (kicker, title, description = '', count = '') => `<div class="section-heading"><div><h2>${h(title)}</h2></div>${count !== '' ? `<span class="count-label">${h(count)}</span>` : ''}</div>`;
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
    document.querySelector('#reward-section-title').textContent = official ? '活动积分' : '积分悬赏';
    const reward = form.elements.checkinBonusPoints;
    document.querySelector('#event-fields').classList.toggle('hidden', !official);
    form.elements.bountyEnabled.hidden = official;
    document.querySelector('.reward-panel').hidden = !official && !funded;
    document.querySelector('#reward-fields').classList.toggle('hidden', !official && !funded);
    document.querySelector('#bounty-settings').classList.toggle('hidden', !funded);
    document.querySelectorAll('#event-fields input').forEach(el => { el.required = official; el.disabled = !official; });
    reward.required = official || funded; reward.min = official || funded ? '1' : '0';
    if ((official || funded) && !Number(reward.value)) reward.value = official ? '100' : '10';
    reward.disabled = !official && !funded;
    document.querySelector('#reward-days').disabled = !funded;
    document.querySelector('#reward-label').innerHTML = '<span class="required-mark">*</span>每人积分';
    document.querySelector('#reward-help').textContent = official ? '由平台发放，不扣发布者余额；发布者自己的打卡不发积分。' : '按份数预扣总额，前几位在截止时间前打卡的其他用户领取，领完或到期后仍可打卡但不发悬赏。';
    for (const key of ['rewardTotalSlots','rewardDeadline']) { form.elements[key].required = funded; form.elements[key].disabled = !funded; }
    updateBountyBudget();
  }
  function updateBountyBudget() {
    const form = document.querySelector('#publish-form'), box = document.querySelector('#bounty-budget'); if (!form || !box) return;
    const total = Number(form.elements.checkinBonusPoints.value) * Number(form.elements.rewardTotalSlots.value);
    const summary=document.querySelector('#reward-summary');
    if(summary)summary.textContent=`${num(form.elements.rewardTotalSlots.value)} 个名额 · 每人 ${num(form.elements.checkinBonusPoints.value)} 积分`;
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
  function needLogin() { if (state.me) return true; if (!authDialog.open) authDialog.show(); toast('登录后即可继续操作'); return false; }
  async function refreshMe() {
    try { state.me = await api('/auth/me'); }
    catch (error) { state.me = null; syncAccount(); throw error; }
    syncAccount();
  }
  authDialog.addEventListener('cancel', event => { if (!state.me) event.preventDefault(); });
  function syncAccount() {
    document.body.classList.toggle('auth-screen', !state.me);
    if (!state.me && !authDialog.open) authDialog.show();
    if (state.me && authDialog.open) authDialog.close();
    refreshReviewCount();
    document.querySelector('#account-button').textContent = state.me ? `${state.me.nickname || state.me.username}` : '登录 / 注册';
    const balance = document.querySelector('#balance-pill');
    balance.classList.toggle('hidden', !state.me);
    balance.querySelector('b').textContent = num(state.me?.pointsBalance);
    balance.title = state.me?.platformRewardsUnlimited ? '管理员可由平台发放活动积分，不受个人余额限制；此处显示真实个人余额' : '个人可用积分';
    document.querySelectorAll('.admin-only').forEach(el => el.classList.toggle('hidden', !state.me?.roles?.includes('ADMIN')));
  }

  async function navigate(view) {
    if(view==='map')view='rankings';
    if(view==='statistics'){view='admin';adminTab='reports';}
    if (!state.me) { syncAccount(); stopSlideshow(); return; }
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

  function coverMarkup(url, alt, glyph) {
    const image = safeImage(url);
    const placeholder = `<span class="cover-placeholder"${image ? ' hidden' : ''} aria-hidden="true">${icon(glyph)}</span>`;
    return image ? `<img src="${h(image)}" alt="${h(alt)}" loading="lazy" onerror="this.hidden=true;this.nextElementSibling.hidden=false">${placeholder}` : placeholder;
  }

  function routeCard(r) {
    const routeId = Number(r.routeId);
    const cover = coverMarkup(r.coverUrl, r.title, 'route');
    if (r.routeStatus && r.routeStatus !== 'PUBLISHED') {
      return `<article class="route-card"><div class="route-photo">${cover}</div><div class="route-body"><strong>${h(r.title)}</strong><span class="personal-status">${h(status(r.routeStatus))}</span></div></article>`;
    }
    const official = r.routeKind === 'OFFICIAL_EVENT'
      ? `<span class="route-cover-badge">官方活动</span>` : '';
    const tags = (r.keywords || []).length
      ? `<span class="route-card-tags" aria-label="路线标签">${r.keywords.slice(0, 3).map(keyword => `<span>${h(keyword)}</span>`).join('')}${r.keywords.length > 3 ? `<span class="route-card-tag-more">+${r.keywords.length - 3}</span>` : ''}</span>` : '';
    const favorited = state.favoriteRouteIds.has(routeId);
    return `<article class="route-card" data-route-open="${routeId}" tabindex="0" aria-label="查看路线：${h(r.title)}"><div class="route-photo"><button type="button" class="route-photo-open" data-action="detail" data-id="${routeId}" aria-label="查看路线：${h(r.title)}">${cover}${official}</button></div><div class="route-body"><button type="button" class="route-title" data-action="detail" data-id="${routeId}" title="${h(r.title)}">${h(r.title)}</button>${r.description?`<p class="route-description">${h(r.description)}</p>`:''}${tags}<div class="route-meta route-interaction-buttons" aria-label="路线互动"><button type="button" class="route-like ${state.likedRouteIds?.has(routeId)?'selected':''}" data-action="card-like" data-id="${routeId}" aria-pressed="${!!state.likedRouteIds?.has(routeId)}">${icon('heart')}<span>点赞 ${num(r.likeCount)}</span></button><button type="button" class="route-save ${favorited?'selected':''}" data-action="card-save" data-id="${routeId}" aria-pressed="${favorited}">${icon('star')}<span>收藏 ${num(r.favoriteCount)}</span></button><button type="button" class="route-check ${state.checkedRouteIds?.has(routeId)?'selected':''}" data-action="checkin" data-id="${routeId}" ${state.checkedRouteIds?.has(routeId)?'disabled':''}>${icon('check')}<span>${state.checkedRouteIds?.has(routeId)?'已打卡':checkinLabel(r,false)} ${num(r.checkinCount)}</span></button></div></div></article>`;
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
      const routes = result.content.map(route => ({
        ...route, isFavorited: state.favoriteRouteIds.has(Number(route.routeId))
      }));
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

  function routeGridColumns() {
    return Math.max(1, Math.min(10, Math.floor((root.clientWidth + 24) / 254)));
  }

  function routeGridPageSize(columns) {
    return columns * Math.max(1, Math.round(10 / columns));
  }

  new ResizeObserver(() => {
    const list = root.querySelector('#route-list');
    if (state.view !== 'routes' || !list) return;
    const columns = routeGridColumns();
    list.style.setProperty('--route-columns', columns);
    const size = routeGridPageSize(columns);
    if (size !== state.size) {
      renderRoutes(Math.floor(state.page * state.size / size)).catch(showError);
    }
  }).observe(root);

  async function renderRoutes(page = 0) {
    const columns = routeGridColumns();
    state.size = routeGridPageSize(columns);
    const request = ++routeRequest;
    routeObserver?.disconnect(); routeObserver = null; routeLoading = true;
    state.page = page;
    const [result, keywords, interactions] = await Promise.all([
      api(`/route-page?${routePageParams(page)}`, { auth: false }),
      api('/keywords', { auth: false }),
      state.me ? api('/my/interactions') : Promise.resolve(null)
    ]);
    if (state.view !== 'routes' || request !== routeRequest) return;
    state.favoriteRouteIds = new Set((interactions?.favorites || []).map(route => Number(route.routeId)));
    state.likedRouteIds=new Set((interactions?.likes||[]).map(r=>Number(r.routeId)));state.checkedRouteIds=new Set((interactions?.checkins||[]).map(r=>Number(r.routeId)));
    const routes = result.content.map(route => ({
      ...route, isFavorited: state.favoriteRouteIds.has(Number(route.routeId))
    }));
    if (state.view !== 'routes' || request !== routeRequest) return;
    state.page = result.page; state.totalPages = result.totalPages; state.totalRoutes = result.totalElements;
    state.routes = routes;
    state.keywords = keywords;
    const heroSearchInput = hero.querySelector('input[name="q"]');
    if (document.activeElement !== heroSearchInput) heroSearchInput.value = state.query;
    root.innerHTML = heading('EXPLORE ROUTES', state.query ? '搜索结果' : '推荐路线', '', state.query ? `共 ${num(state.totalRoutes)} 条路线` : '') +
      `<form id="search-form" class="route-filters"><label class="filter-field"><span>路线主题</span><select name="keyword" aria-label="按标签筛选"><option value="">全部标签</option>${keywords.map(k => `<option value="${h(k.keywordName)}" ${k.keywordName === state.keyword ? 'selected' : ''}>${h(k.keywordName)}</option>`).join('')}</select></label><label class="filter-field"><span>排列方式</span><select name="sort" aria-label="路线排序">${[['newest','最新发布'],['favorites','收藏最多'],['checkins','打卡最多']].map(([value,label]) => `<option value="${value}" ${state.sort === value ? 'selected' : ''}>${label}</option>`).join('')}</select></label></form>` +
      (routes.length ? `<div id="route-list" style="--route-columns:${columns}" class="card-grid route-library ${routes.length === 1 ? 'single-route' : routes.length === 2 ? 'two-routes' : ''}">${routes.map(routeCard).join('')}</div>` : empty('还没有符合条件的路线', '换个标签试试，或发布第一条路线。')) +
      `<form id="route-pagination" class="route-pagination"><button type="button" data-page="0" ${state.page===0?'disabled':''}>首页</button><button type="button" data-page="${state.page-1}" ${state.page===0?'disabled':''}>上一页</button><span>第 ${state.totalPages?state.page+1:0} / ${state.totalPages} 页</span><button type="button" data-page="${state.page+1}" ${state.page+1>=state.totalPages?'disabled':''}>下一页</button><button type="button" data-page="${state.totalPages-1}" ${state.page+1>=state.totalPages?'disabled':''}>末页</button><label>跳至<input name="page" type="number" min="1" max="${Math.max(1,state.totalPages)}" value="${state.page+1}" required></label><button ${!state.totalPages?'disabled':''}>跳转</button></form>`;
    routeLoading = false;
  }
  document.addEventListener('click', async e => { const b=e.target.closest('[data-page]'); if(b) { try { await renderRoutes(Number(b.dataset.page)); } catch(err) { showError(err); } } });
  document.addEventListener('submit', async e => { if(e.target.id==='route-pagination') { e.preventDefault(); try { await renderRoutes(Number(e.target.elements.page.value)-1); } catch(err) { showError(err); } } });

  function checkinLabel(r,own){if(r.routeKind==='OFFICIAL_EVENT')return '活动打卡';return !own&&Number(r.rewardTotalSlots)>0&&Number(r.rewardEscrowPoints)>=Number(r.checkinBonusPoints)&&new Date(r.rewardDeadline)>new Date()?'悬赏打卡':'普通打卡';}
  function rewardDetail(r,own){if(r.routeKind==='OFFICIAL_EVENT')return `<section class="route-reward"><div><h3>官方活动奖励</h3><strong>${num(r.checkinBonusPoints)} <small>积分 / 人</small></strong></div><p>由平台发放${own?'，发布者本人打卡不领取奖励':''}</p></section>`;if(!Number(r.rewardTotalSlots))return '';const eligible=new Date(r.rewardDeadline)>new Date();const left=eligible?Math.max(0,Math.floor(Number(r.rewardEscrowPoints||0)/Math.max(1,Number(r.checkinBonusPoints)))):0;return `<section class="route-reward"><div><h3>限量悬赏</h3><strong>${num(r.checkinBonusPoints)} <small>积分 / 人</small></strong></div><dl><div><dt>剩余名额</dt><dd>${left} / ${num(r.rewardTotalSlots)}</dd></div><div><dt>截止时间</dt><dd>${h(date(r.rewardDeadline))}</dd></div></dl><p>${own?'发布者本人打卡不占名额、不领取悬赏':left?'按打卡顺序领取，名额用完后仍可普通打卡':'悬赏已结束，仍可普通打卡'}</p></section>`;}
  document.addEventListener('click',async e=>{const c=e.target.closest('[data-route-open]');if(!c||e.target.closest('button,a,input,select,textarea'))return;try{await showDetail(Number(c.dataset.routeOpen));}catch(err){showError(err);}});
  document.addEventListener('keydown',async e=>{if(!e.target.matches('[data-route-open]')||!['Enter',' '].includes(e.key))return;e.preventDefault();try{await showDetail(Number(e.target.dataset.routeOpen));}catch(err){showError(err);}});
  async function showDetail(id, admin = false) {
    const r = await api(admin ? `/admin/routes/${id}` : `/routes/${id}`, { auth: admin });
    const interaction = !admin && state.me ? await api(`/routes/${id}/interaction`) : {};
    detailRouteMap?.destroy(); detailMap?.destroy();
    detailMap = null; detailRouteMap = null; activeDetailId = id; reviewMode = admin;
    const points = r.points || [];
    if (admin) reviewVersions[id] = r.version;
    const own = interaction.ownRoute;
    const cover = safeImage(r.coverUrl);
    const author = r.publisherNickname || r.publisherId;
    const official = r.routeKind === 'OFFICIAL_EVENT';
    detailDialog.setAttribute('aria-labelledby', 'route-post-title');
    document.querySelector('#detail-content').innerHTML = `<article class="route-post">
      <header class="route-post-header">
        <h2 id="route-post-title">${h(r.title)}</h2>
        <div class="route-post-meta">${author ? `<span>${h(author)}${admin && r.publisherUsername ? ` <small>@${h(r.publisherUsername)}</small>` : ''}</span>` : ''}${r.publishedAt ? `<time datetime="${h(r.publishedAt)}">${h(date(r.publishedAt))}</time>` : ''}${official ? '<span class="route-post-official">官方活动</span>' : ''}</div>
        ${r.keywords?.length ? `<ul class="route-post-tags" aria-label="路线主题">${r.keywords.map(k => `<li>${h(k)}</li>`).join('')}</ul>` : ''}
      </header>
      <div class="detail-inner route-post-body">
      ${cover ? `<figure class="route-post-image"><img src="${h(cover)}" alt="${h(r.title)}的封面" onerror="this.parentElement.hidden=true"></figure>` : ''}
      ${r.description ? `<section class="route-post-section"><h3>路线介绍</h3><p class="route-post-copy">${h(r.description)}</p></section>` : ''}
      ${rewardDetail(r, own)}
      ${r.availableFrom || r.availableUntil ? `<div class="route-post-time"><span>打卡时间</span><strong>${r.availableFrom ? h(date(r.availableFrom)) : '不限'} 至 ${r.availableUntil ? h(date(r.availableUntil)) : '不限'}</strong></div>` : ''}
      ${admin ? `<dl class="route-post-audit"><div><dt>状态</dt><dd>${h(status(r.routeStatus))}</dd></div><div><dt>创建时间</dt><dd>${h(date(r.createdAt))}</dd></div><div><dt>审核时间</dt><dd>${h(date(r.reviewedAt))}</dd></div></dl>` : `<div class="route-post-counts" aria-label="路线互动数据"><span>${icon('heart')} ${num(r.likeCount)} 点赞</span><span>${icon('star')} ${num(r.favoriteCount)} 收藏</span><span>${icon('check')} ${num(r.checkinCount)} 打卡</span></div>`}
      <section class="route-post-section"><h3>路线地图</h3><div id="detail-map" class="map-canvas detail-map"></div><p id="detail-map-status" class="help"></p></section>
      <section class="route-post-section"><h3>沿途点位</h3><div class="timeline">${points.map((p, i) => `<div class="timeline-row"><span class="timeline-dot">${i + 1}</span><div><strong>${i === 0 ? '起点' : i === points.length - 1 ? '终点' : '途经点'} · ${h(p.pointName)}</strong><small>${h(p.addressText || '')} · ${h(p.latitude)}, ${h(p.longitude)}</small>${p.note ? `<p>${h(p.note)}</p>` : ''}${p.stayMinutes != null ? `<small>停留 ${num(p.stayMinutes)} 分钟</small>` : ''}${p.pointDescription || p.description ? `<p class="route-description">${h(p.pointDescription || p.description)}</p>` : ''}${safeImage(p.imageUrl) ? `<img class="point-image" src="${h(safeImage(p.imageUrl))}" alt="${h(p.pointName)} 配图" loading="lazy">` : ''}</div></div>`).join('')}</div></section>
      <div class="detail-actions">${admin ? (r.routeStatus === 'PENDING' ? button('通过审核', 'route-approve', id, 'primary-button') + button('拒绝', 'route-reject', id, 'danger-button') : '') :
        `${button(interaction.liked ? '♥ 已点赞 · 取消' : '♡ 点赞', interaction.liked ? 'unlike' : 'like', id, 'subtle-button') + button(interaction.favorited ? '★ 已收藏 · 取消' : '☆ 收藏', interaction.favorited ? 'unfavorite' : 'favorite', id, 'subtle-button')}
        <button type="button" class="primary-button ${interaction.checkedIn ? 'completed-stamp' : ''}" data-action="checkin" data-id="${id}" ${interaction.checkedIn ? 'disabled' : ''}>${interaction.checkedIn?'✓ 已打卡':checkinLabel(r,own)}</button>`}</div>
      </div></article>`;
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

  let poiSelection=0,poiPhotos=[],poiPhotoIndex=0,rankingMarker=null;
  const poiGalleryCache=new Map();
  async function galleryFor(p){const k=(p.provider||'AMAP')+':'+p.poiId;if(!poiGalleryCache.has(k))poiGalleryCache.set(k,await api('/pois/'+encodeURIComponent(p.poiId)+'/gallery?provider='+encodeURIComponent(p.provider||'AMAP'),{auth:false}));return poiGalleryCache.get(k);}
  function drawPoiPhoto(){const box=document.querySelector('#poi-photo');if(!box||!poiPhotos.length)return;const photo=poiPhotos[poiPhotoIndex];box.innerHTML=`<img src="${h(safeImage(photo.imageUrl))}" alt="点位照片"><div class="poi-photo-caption"><span>${h(photo.author||'')} · ${poiPhotoIndex+1}/${poiPhotos.length}</span>${poiPhotos.length>1?'<div><button type="button" data-poi-photo="-1" aria-label="上一张">‹</button><button type="button" data-poi-photo="1" aria-label="下一张">›</button></div>':''}</div>`;}
  document.addEventListener('click',e=>{const b=e.target.closest('[data-poi-photo]');if(b){poiPhotoIndex=(poiPhotoIndex+Number(b.dataset.poiPhoto)+poiPhotos.length)%poiPhotos.length;drawPoiPhoto();}});
  async function showPoiRoutes(p){const box=document.querySelector('#poi-routes');if(!box)return;const version=++poiSelection;box.innerHTML='<p class="help">正在加载点位…</p>';try{const [gallery,routes]=await Promise.all([galleryFor(p),api(`/pois/${encodeURIComponent(p.poiId)}/routes?provider=${encodeURIComponent(p.provider||'AMAP')}`,{auth:false})]);if(version!==poiSelection||!box.isConnected)return;const rows=gallery.entries||[],point=rows[0]||p;poiPhotos=[...new Map(rows.filter(r=>safeImage(r.imageUrl)).map(r=>[r.imageUrl,r])).values()];poiPhotoIndex=0;
    box.innerHTML=`<div class="poi-detail-heading"><span>点位详情</span><h3>${h(point.pointName||p.pointName)}</h3>${point.addressText?`<p>${h(point.addressText)}</p>`:''}</div>${poiPhotos.length?'<div id="poi-photo" class="poi-photo"></div>':''}${rows.find(r=>r.description)?`<p class="poi-description">${h(rows.find(r=>r.description).description)}</p>`:''}<h4>途经路线 <small>${routes.length}</small></h4>`+(routes.length?routes.map(r=>`<button type="button" class="poi-route-card" data-action="detail" data-id="${Number(r.routeId)}">${safeImage(r.coverUrl)?`<img src="${h(safeImage(r.coverUrl))}" alt="">`:''}<span>${h(r.title)}</span>${icon('arrow')}</button>`).join(''):empty('暂无公开路线'));drawPoiPhoto();
    if(state.map&&point.longitude!=null){let coord=[Number(point.longitude),Number(point.latitude)];if(point.coordinateSystem==='WGS84')coord=await new Promise(resolve=>AMap.convertFrom(coord,'gps',(status,result)=>resolve(status==='complete'?result.locations[0]:coord)));if(version!==poiSelection)return;state.map.setZoomAndCenter(15,coord);if(rankingMarker)state.map.remove(rankingMarker);rankingMarker=new AMap.Marker({position:coord,map:state.map,title:point.pointName||p.pointName,zIndex:300});}
    document.querySelectorAll('[data-ranking-point]').forEach(b=>{const r=rankingRows[Number(b.dataset.rankingPoint)];b.closest('.ranking-entry')?.classList.toggle('is-map-selected',r?.poiId===p.poiId&&(r.provider||'AMAP')===(p.provider||'AMAP'));});
  }catch(err){if(version===poiSelection&&box.isConnected)box.textContent=err.message;}}
  async function renderMap(target=root) {
    clearMap();
    if (!['map','rankings'].includes(state.view)) return;
    target.innerHTML =
      `<div class="map-layout"><div class="panel"><div class="poi-search"><label>搜索城市或地点<input id="map-search" placeholder="例如：北京 奥林匹克公园" autocomplete="off"></label><div id="map-results" class="search-results" role="listbox" aria-label="地点搜索结果"></div></div><div id="map-canvas" class="map-canvas"></div><p class="help">地图 © 高德地图</p></div><div class="map-sidebar"><div class="panel" id="poi-routes"><h3>途经路线</h3><p class="help">选择地图或榜单中的点位</p></div></div></div>`;
    const map = await CityMaps.create('map-canvas');
    if (!['map','rankings'].includes(state.view)) { map?.destroy(); return; }
    state.map = map;
    stopSearch = CityMaps.bindPlaces('map-search', 'map-results', state.map, showPoiRoutes);
  }

  function selectedPointMarkup() {
    const box = document.querySelector('#selected-points');
    if (!box) return;
    box.innerHTML = state.selectedPoints.length ? state.selectedPoints.map((id, i) => {
      const p = state.points.find(item => Number(item.pointId) === id), content = pointContents[id] || {};
      return `<div class="point-editor"><div class="selected-item"><span><strong>${i + 1}. ${h(p?.pointName || id)}</strong><small> ${i === 0 ? '起点' : i === state.selectedPoints.length - 1 ? '终点' : '途经点'}</small></span><span>${i ? button('设为起点', 'point-first', id) : ''}${button('↑', 'point-up', id)}${button('↓', 'point-down', id)}${button('移除', 'point-remove', id)}</span></div>
        <details><summary>点位图片与描述${content.description || content.imageUrl ? ' · 已填写' : ''}</summary>
        <label>点位介绍<textarea data-point-description="${id}" maxlength="2000" placeholder="介绍景色、打卡建议或停留提示">${h(content.description || '')}</textarea></label>
        <label>图片网址<input type="url" maxlength="500" data-point-image="${id}" value="${h(content.imageUrl || '')}" placeholder="https://..."></label>
        <label>或上传图片（PNG/JPEG，最大5MB）<input type="file" accept="image/png,image/jpeg" data-point-file="${id}"></label>
        <div class="point-preview" data-point-preview="${id}">${safeImage(content.imageUrl) ? `<img class="point-image" src="${h(safeImage(content.imageUrl))}" alt="点位配图预览">` : ''}</div>
        <button class="text-button" type="button" data-action="point-clear-image" data-id="${id}">移除配图</button></details></div>`;
    }).join('') : '';
    publishRouteMap?.update(selectedMapPoints());
  }

  document.addEventListener('click', async e=>{
    const mode=e.target.closest('[data-cover-mode]');if(mode){const upload=mode.dataset.coverMode==='file';document.querySelector('#cover-file-pane').hidden=!upload;document.querySelector('#cover-url-pane').hidden=upload;document.querySelectorAll('[data-cover-mode]').forEach(b=>b.setAttribute('aria-pressed',String(b===mode)));const f=document.querySelector('#publish-form');if(upload){f.elements.coverUrl.value='';draftCoverUrl='';}else{f.elements.coverFile.value='';if(draftPreview)URL.revokeObjectURL(draftPreview);draftPreview='';}previewCover();return;}
    const button=e.target.closest('[data-publish-action]');
    if(!button)return;
    const action=button.dataset.publishAction;
    if(action==='search'){
      document.querySelector('#publish-search').dispatchEvent(new Event('city-search'));

    }
  });
  document.addEventListener('change',e=>{if(e.target.id==='reward-days'&&e.target.value){const days=Number(e.target.value);if(!e.target.reportValidity())return;const dt=new Date(Date.now()+days*86400000);dt.setMinutes(dt.getMinutes()-dt.getTimezoneOffset());document.querySelector('#publish-form').elements.rewardDeadline.value=dt.toISOString().slice(0,16);}});
  function tagMarkup() {
    const box = document.querySelector('#keyword-chips');
    if (box) box.innerHTML = state.keywords.map(k => `<button aria-pressed="${state.selectedKeywords.includes(Number(k.keywordId))}" class="chip ${state.selectedKeywords.includes(Number(k.keywordId)) ? 'selected' : ''}" type="button" data-action="keyword-toggle" data-id="${Number(k.keywordId)}"># ${h(k.keywordName)}</button>`).join('') || '<span class="help">暂无可选标签，请联系管理员添加</span>';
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
    root.innerHTML = heading('SHARE A JOURNEY', edit ? '编辑路线并重新审核' : '发布一条路线', '') +
      `${edit ? `<div class="edit-notice">正在编辑路线 #${Number(edit.routeId)}。提交后将暂时退出公开列表，审核通过后重新展示；已有互动记录保留。只改内容不重扣；更改悬赏设置会先退旧余额再预扣新总额。<button type="button" class="subtle-button" data-view="my">取消编辑</button></div>` : ''}
      <div class="two-col publish-layout"><div class="panel"><h3>路线信息</h3><form id="publish-form" class="form-grid">
      <label class="wide"><span class="field-title"><span class="required-mark">*</span>路线名称</span><input name="title" required maxlength="120" placeholder="例如：老城午后漫步"></label>
      <label class="wide">简要介绍<textarea name="description" maxlength="5000" placeholder="沿途风景、行程建议、注意事项…"></textarea></label>
      <label><span class="field-title"><span class="required-mark">*</span>路线类型</span><select name="routeKind" id="route-kind" required><option value="NORMAL">普通路线</option>${official ? '<option value="OFFICIAL_EVENT">官方限时活动</option>' : ''}</select></label>
      <details class="wide publish-section"><summary>路线配图</summary><div class="cover-picker"><label>图片网址<input name="coverUrl" aria-label="图片网址" type="url" maxlength="500" placeholder="https://..."></label><label>或上传图片（PNG/JPEG，最大5MB）<input name="coverFile" id="cover-file" type="file" accept="image/png,image/jpeg"></label><div id="cover-preview" class="cover-preview"></div><button class="text-button" type="button" data-action="clear-cover">移除配图</button></div></details>
      <details class="wide publish-section"><summary>路线标签</summary><div class="chips" id="keyword-chips"></div></details>
      <section class="wide publish-section reward-section"><label class="reward-toggle"><input type="checkbox" role="switch" name="bountyEnabled" id="bounty-enabled"><span id="reward-section-title">积分悬赏</span></label><div class="reward-panel" hidden>
      <div id="reward-fields" class="wide hidden"><label><span id="reward-label" class="field-title"><span class="required-mark">*</span>每人积分</span><input name="checkinBonusPoints" type="number" min="0" max="1000" value="0"></label><p id="reward-help" hidden></p><div id="bounty-settings" class="form-grid hidden"><label><span class="field-title"><span class="required-mark">*</span>打卡名额</span><input name="rewardTotalSlots" type="number" min="1" max="10000" step="1" value="5" disabled></label><label>有效天数<input id="reward-days" type="number" min="1" max="365" placeholder="设置后计算截止时间"></label><label class="wide"><span class="field-title"><span class="required-mark">*</span>截止时间</span><input name="rewardDeadline" type="datetime-local" disabled></label><p id="reward-summary" class="reward-summary wide"></p><p id="bounty-budget" class="help wide"></p></div></div>
      </div></section>
      <div id="event-fields" class="wide form-grid hidden"><label><span class="field-title"><span class="required-mark">*</span>开始时间</span><input name="availableFrom" type="datetime-local"></label><label><span class="field-title"><span class="required-mark">*</span>结束时间</span><input name="availableUntil" type="datetime-local"></label></div>
      <button class="primary-button wide" type="submit">${edit ? '保存修改并重新提交审核' : '提交路线审核 ↗'}</button></form></div>
      <div class="panel"><h3>选择沿途点位</h3><div class="poi-search"><div class="publish-search-bar"><input id="publish-search" aria-label="搜索地点" autocomplete="off" placeholder="输入城市和地点名称"><button type="button" data-publish-action="search">搜索地点</button></div><div id="publish-results" class="search-results" role="listbox" aria-label="地点搜索结果"></div></div>
      <div id="publish-map" class="map-canvas"></div><p id="publish-map-status" class="help">选择至少两个点位后预览路线。</p>
      <div id="selected-points" class="selected-list"></div>
      </div></div>`;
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
      for (const key of ['title', 'description', 'checkinBonusPoints']) form.elements[key].value = edit[key] ?? '';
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

  let shopQuery='',shopSort='default',shopAvailability='all',shopPage=0,redeemProduct=null;
  async function renderShop() {
    const products=await api('/products',{auth:false});if(state.view!=='shop')return;state.products=products;
    root.innerHTML=`<section class="marketplace"><header class="market-header"><h2>积分商城</h2><form id="shop-search" role="search"><input name="q" aria-label="搜索商品" placeholder="搜索商品名称、介绍" value="${h(shopQuery)}"><button type="submit">搜索</button></form><button type="button" class="subtle-button" data-my-orders>兑换记录</button></header><div class="market-filterbar"><div class="shop-categories" role="group" aria-label="商品筛选">${[['all','全部商品'],['available','可兑换'],['soldout','已兑完']].map(([k,t])=>`<button type="button" data-shop-availability="${k}" aria-pressed="${shopAvailability===k}">${t}</button>`).join('')}</div><div class="market-sort"><label>排列方式<select id="shop-sort">${[['default','默认排序'],['priceAsc','积分从低到高'],['priceDesc','积分从高到低'],['stockDesc','库存从多到少'],['stockAsc','库存从少到多']].map(([v,t])=>`<option value="${v}" ${v===shopSort?'selected':''}>${t}</option>`).join('')}</select></label></div></div><div id="shop-products"></div><div id="shop-pagination"></div></section>`;renderShopCards();
  }
  function renderShopCards(){const products=state.products.filter(p=>(shopAvailability==='all'||(shopAvailability==='soldout'?Number(p.stockQuantity)<=0:Number(p.stockQuantity)>0&&Number(p.pointsPrice)<=Number(state.me?.pointsBalance||0)))&&(p.productName+' '+(p.description||'')).toLowerCase().includes(shopQuery.toLowerCase()));const cmp={priceAsc:(a,b)=>a.pointsPrice-b.pointsPrice,priceDesc:(a,b)=>b.pointsPrice-a.pointsPrice,stockDesc:(a,b)=>b.stockQuantity-a.stockQuantity,stockAsc:(a,b)=>a.stockQuantity-b.stockQuantity};if(cmp[shopSort])products.sort((a,b)=>cmp[shopSort](a,b)||a.productId-b.productId);
    const pageSize=15,total=products.length,totalPages=Math.ceil(total/pageSize);shopPage=Math.max(0,Math.min(shopPage,Math.max(0,totalPages-1)));const visible=products.slice(shopPage*pageSize,(shopPage+1)*pageSize);
    document.querySelector('#shop-products').innerHTML=products.length?`<div class="card-grid shop-grid">${visible.map(p=>`<article class="product-card"><button type="button" class="product-art" data-action="redeem" data-id="${Number(p.productId)}" aria-label="查看商品：${h(p.productName)}">${safeImage(p.imageUrl)?`<img src="${h(safeImage(p.imageUrl))}" alt="${h(p.productName)}" loading="lazy" onerror="this.hidden=true;this.nextElementSibling.hidden=false"><span class="market-no-image" hidden>${icon('bag')}</span>`:`<span class="market-no-image">${icon('bag')}</span>`}</button><h3><button type="button" data-action="redeem" data-id="${Number(p.productId)}">${h(p.productName)}</button></h3><p class="product-description">${h(p.description||'')}</p><div class="product-foot"><span class="price">${num(p.pointsPrice)} <small>积分</small></span>${p.stockQuantity<=0?'<span class="market-soldout">已兑完</span>':''}</div></article>`).join('')}</div>`:empty('没有匹配的商品');
    document.querySelector('#shop-pagination').innerHTML=`<form id="shop-page-form" class="shop-pagination"><button type="button" data-shop-page="0" ${shopPage===0?'disabled':''}>首页</button><button type="button" data-shop-page="${shopPage-1}" ${shopPage===0?'disabled':''}>上一页</button><span>第 ${totalPages?shopPage+1:0} / ${totalPages} 页</span><button type="button" data-shop-page="${shopPage+1}" ${shopPage+1>=totalPages?'disabled':''}>下一页</button><button type="button" data-shop-page="${totalPages-1}" ${shopPage+1>=totalPages?'disabled':''}>末页</button><label>跳至<input name="page" aria-label="商品页码" type="number" min="1" max="${Math.max(1,totalPages)}" value="${shopPage+1}" required></label><button ${!totalPages?'disabled':''}>跳转</button></form>`;
  }
  document.addEventListener('click',e=>{const filter=e.target.closest('[data-shop-availability]');if(filter){shopAvailability=filter.dataset.shopAvailability;shopPage=0;document.querySelectorAll('[data-shop-availability]').forEach(el=>el.setAttribute('aria-pressed',String(el===filter)));renderShopCards();return;}const b=e.target.closest('[data-shop-page]');if(b){shopPage=Number(b.dataset.shopPage);renderShopCards();}});
  document.addEventListener('submit',e=>{if(e.target.id==='shop-page-form'){e.preventDefault();shopPage=Number(e.target.elements.page.value)-1;renderShopCards();}});
  const redeemDialog=document.createElement('dialog');redeemDialog.id='redeem-dialog';redeemDialog.className='modal redeem-dialog';document.body.append(redeemDialog);
  function openRedemption(p){redeemProduct=p;const max=Math.min(Number(p.stockQuantity),Math.floor(Number(state.me.pointsBalance)/Number(p.pointsPrice)),100,Math.floor(2147483647/Number(p.pointsPrice)));redeemDialog.setAttribute('aria-labelledby','redeem-product-title');redeemDialog.innerHTML=`<button type="button" class="modal-close" data-close="redeem-dialog" aria-label="关闭">×</button><div class="order-product-row"><span class="order-label">商品信息</span><div class="order-thumbnail">${safeImage(p.imageUrl)?`<img src="${h(safeImage(p.imageUrl))}" alt="${h(p.productName)}" onerror="this.hidden=true;this.nextElementSibling.hidden=false"><span class="order-no-image" hidden>${icon('bag')}</span>`:`<span class="order-no-image">${icon('bag')}</span>`}</div><div class="redeem-product-info"><h2 id="redeem-product-title">${h(p.productName)}</h2>${p.description?`<p class="redeem-description">${h(p.description)}</p>`:''}<p class="redeem-price"><span>单价</span> ${num(p.pointsPrice)} 积分</p></div></div><form id="redeem-form"><div class="redeem-quantity-row"><label class="order-label" for="redeem-quantity">兑换数量</label><div class="quantity-control"><button type="button" data-quantity-step="-1" aria-label="减少数量">−</button><input id="redeem-quantity" name="quantity" type="number" min="1" max="${Math.max(1,max)}" step="1" value="1" required><button type="button" data-quantity-step="1" aria-label="增加数量">+</button></div><span class="redeem-availability">库存：${num(p.stockQuantity)}</span></div><div class="redeem-total-row"><span class="order-label">积分消耗</span><p id="redeem-total"></p></div><p id="redeem-error" role="alert"></p><div class="redeem-footer"><button class="subtle-button" type="button" data-close="redeem-dialog">取消</button><button id="redeem-confirm" class="primary-button" ${max<1?'disabled':''}>确认下单</button></div></form>`;redeemDialog.dataset.max=max;updateRedemption();redeemDialog.showModal();}
  function updateRedemption(){const f=document.querySelector('#redeem-form');if(!f)return;const q=Number(f.elements.quantity.value),max=Number(redeemDialog.dataset.max);const valid=Number.isInteger(q)&&q>=1&&q<=max;f.querySelector('[data-quantity-step="-1"]').disabled=q<=1;f.querySelector('[data-quantity-step="1"]').disabled=q>=max||max<1;document.querySelector('#redeem-total').textContent=`${num(Number.isFinite(q)&&q>0?q*redeemProduct.pointsPrice:0)} 积分`;document.querySelector('#redeem-confirm').disabled=!valid;document.querySelector('#redeem-error').textContent=max<1?'积分不足或商品已兑完':!valid?`请输入1至${max}的整数`:'';}
  document.addEventListener('input',e=>{if(e.target.id==='redeem-quantity')updateRedemption();});
  document.addEventListener('change',e=>{if(e.target.id==='shop-sort'){shopSort=e.target.value;shopPage=0;renderShopCards();}});
  document.addEventListener('click',e=>{const b=e.target.closest('[data-quantity-step]');if(!b)return;const i=document.querySelector('#redeem-quantity'),max=Number(redeemDialog.dataset.max);i.value=Math.max(1,Math.min(max,Number(i.value||1)+Number(b.dataset.quantityStep)));updateRedemption();});
  document.addEventListener('submit',async e=>{if(e.target.id==='shop-search'){e.preventDefault();shopQuery=e.target.elements.q.value.trim();shopPage=0;renderShopCards();return;}if(e.target.id!=='redeem-form')return;e.preventDefault();const q=Number(e.target.elements.quantity.value);if(!Number.isInteger(q)||q<1||q>Number(redeemDialog.dataset.max))return;const b=document.querySelector('#redeem-confirm');b.disabled=true;try{await api(`/products/${redeemProduct.productId}/redemptions`,{method:'POST',body:{quantity:q}});redeemDialog.close();await refreshMe();if(state.view==='shop')await renderShop();toast('兑换成功，请到我的足迹查看领取码');}catch(err){document.querySelector('#redeem-error').textContent=err.message;}finally{b.disabled=false;}});

  let rankingTab='points',rankingRows=[],rankingVersion=0;
  const rankingKinds={points:['热门点位榜','pointName','次打卡'],routes:['路线收藏榜','title','次收藏'],users:['用户积分榜','nickname','积分']};
  async function renderRankings(){
    clearMap();const version=++rankingVersion;root.innerHTML=heading('','城市榜单')+`<section id="ranking-map-host" class="ranking-map-host"></section><section class="ranking-board" data-ranking-kind="${rankingTab}"><div class="ranking-tabs" role="tablist" aria-label="城市榜单">${Object.entries(rankingKinds).map(([key,v])=>`<button id="rank-tab-${key}" type="button" role="tab" aria-controls="ranking-content" aria-selected="${rankingTab===key}" data-ranking-tab="${key}">${icon(key==='points'?'pin':key==='routes'?'route':'coin')}<span>${h(v[0])}</span></button>`).join('')}</div><div id="ranking-content" role="tabpanel" aria-labelledby="rank-tab-${rankingTab}">正在加载…</div></section>`;
    try{const rows=await api('/rankings/'+rankingTab,{auth:false});if(version!==rankingVersion||state.view!=='rankings')return;rankingRows=rows;drawRankings();await renderMap(document.querySelector('#ranking-map-host'));}catch(err){if(version===rankingVersion&&state.view==='rankings')document.querySelector('#ranking-content').innerHTML=empty(err.message);}
  }
  function drawRankings(){const [label,field,unit]=rankingKinds[rankingTab];const max=Math.max(1,...rankingRows.map(r=>Number(r.score)));document.querySelector('#ranking-content').innerHTML=rankingRows.length?`<div class="ranking-column-head"><span>排名</span><span>${rankingTab==='points'?'点位':rankingTab==='routes'?'路线':'用户'}</span><span>${rankingTab==='users'?'积分':'热度'}</span><span></span></div>${rankingRows.map((r,i)=>`<div class="ranking-entry"><div class="ranking-line"><span class="ranking-place place-${i+1}">${String(i+1).padStart(2,'0')}</span><div class="ranking-subject"><strong>${h(r[field])}</strong><div class="ranking-meter" role="img" aria-label="${h(r[field])} ${num(r.score)} ${unit}"><span style="width:${Math.max(0,Number(r.score))/max*100}%"></span></div></div><span class="ranking-value">${num(r.score)}<small>${unit}</small></span>${rankingTab==='routes'?`<button class="subtle-button" data-action="detail" data-id="${Number(r.routeId)}">查看路线</button>`:rankingTab==='points'?`<button class="subtle-button" data-ranking-point="${i}" aria-expanded="false" aria-controls="ranking-links-${i}">地图查看</button>`:'<span></span>'}</div>${rankingTab==='points'?`<div id="ranking-links-${i}" class="ranking-links" hidden></div>`:''}</div>`).join('')}`:empty('榜单暂无数据');}
  document.addEventListener('click',async e=>{const tab=e.target.closest('[data-ranking-tab]');if(tab){rankingTab=tab.dataset.rankingTab;await renderRankings();return;}const b=e.target.closest('[data-ranking-point]');if(!b)return;const row=rankingRows[Number(b.dataset.rankingPoint)];if(!row)return;b.disabled=true;try{await showPoiRoutes(row);document.querySelector('#ranking-map-host')?.scrollIntoView({behavior:reducedMotion.matches?'auto':'smooth',block:'start'});}finally{b.disabled=false;}});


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
    if (!statsData || state.view !== 'admin' || !document.querySelector('#trend-graphic')) return;
    const labels = { users: '新增用户', routes: '新增路线', checkins: '打卡次数', orders: '兑换订单' };
    document.querySelector('#trend-title').textContent = labels[statsMetric] + '趋势';
    document.querySelector('#trend-graphic').innerHTML = trendChart(statsData.daily, statsMetric, labels[statsMetric]);
  }

  async function renderStatistics() {
    if (!state.me?.roles?.includes('ADMIN')) return;
    const params = new URLSearchParams(); if (statsFrom) params.set('from', statsFrom); if (statsTo) params.set('to', statsTo);
    const result = await api('/admin/statistics?' + params);
    if(state.view!=='admin')return;const host=document.querySelector('#admin-statistics');if(!host)return;
    statsData = result; statsFrom = result.from; statsTo = result.to;
    const cards = [['users', '新增用户'], ['routes', '新增路线'], ['checkins', '打卡次数'], ['orders', '兑换订单'], ['redeemedPoints', '未取消订单积分']];
    host.innerHTML =
      `<form id="stats-filter" class="stats-filter panel"><label>开始日期<input name="from" type="date" required value="${h(statsFrom)}"></label><label>结束日期<input name="to" type="date" required value="${h(statsTo)}"></label><button class="primary-button" type="submit">应用筛选</button><button class="subtle-button" type="button" data-action="download-statistics">导出当前统计 Word</button></form>
      <div class="stats-presets">${[7, 30, 90].map(n => `<button class="chip" type="button" data-action="stats-period" data-id="${n}">近${n}天</button>`).join('')}</div>
      <p class="help">当前统计区间：${h(statsFrom)} 至 ${h(statsTo)}。新增路线包含待审核等状态；订单状态按当前状态显示。</p>
      <div class="stats-summary">${cards.map(([k, label]) => `<div class="stat"><strong>${num(result.summary[k])}</strong><span>${h(label)}</span></div>`).join('')}</div>
      <div class="panel"><div class="chart-heading"><h3 id="trend-title"></h3><label>趋势指标<select id="stats-metric">${cards.slice(0, 4).map(([k, label]) => `<option value="${k}" ${statsMetric === k ? 'selected' : ''}>${h(label)}</option>`).join('')}</select></label></div><div id="trend-graphic"></div>
      <details><summary>查看每日数据明细</summary>${table(['日期', '新增用户', '新增路线', '打卡', '兑换订单'], result.daily.map(d => `<tr><td>${h(d.day)}</td><td>${num(d.users)}</td><td>${num(d.routes)}</td><td>${num(d.checkins)}</td><td>${num(d.orders)}</td></tr>`))}</details></div>
      <div class="two-col stats-charts"><div class="panel"><h3>热门点位 Top 10</h3>${horizontalChart(result.points, '次')}<p class="help"></p></div><div class="panel"><h3>路线打卡 Top 10</h3>${horizontalChart(result.routes, '次')}</div></div>
      <div class="panel"><h3>区间内兑换订单的当前状态</h3>${horizontalChart(result.orderStates, '单', true)}</div>`;
    renderStatsCharts();
    renderTools('drill',host);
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

  let myTab='routes',myFilter='',myQuery='',myPage=0,myData={};
  const myTabs={routes:'我的路线',checkins:'打卡记录',orders:'兑换记录',likes:'我的点赞',favorites:'我的收藏'};
  async function renderMy(){if(!needLogin())return;await refreshMe();const [routes,orders,interactions]=await Promise.all([api('/my/routes'),api('/my/redemptions'),api('/my/interactions')]);if(state.view!=='my')return;myData={routes,orders,...interactions};
    state.favoriteRouteIds=new Set((interactions.favorites||[]).map(r=>Number(r.routeId)));
    state.likedRouteIds=new Set((interactions.likes||[]).map(r=>Number(r.routeId)));
    state.checkedRouteIds=new Set((interactions.checkins||[]).map(r=>Number(r.routeId)));
    root.innerHTML=heading('','个人中心')+`<section class="profile-header"><div class="profile-avatar">${h((state.me.nickname||state.me.username).slice(0,1))}</div><div><h2>${h(state.me.nickname||state.me.username)}</h2><span class="profile-account">登录账号：${h(state.me.username)}</span><div class="profile-roles">${(state.me.roles||[]).map(r=>`<span>${h(({ADMIN:'管理员',OFFICIAL:'官方人员',USER:'普通用户'})[r]||r)}</span>`).join('')}</div></div><div class="profile-balance">${icon('coin')}<strong>${num(state.me.pointsBalance)}</strong><span>积分</span></div></section><section class="personal-board"><div class="personal-tabs" role="tablist">${Object.entries(myTabs).map(([key,title])=>`<button type="button" role="tab" data-my-tab="${key}" aria-selected="${myTab===key}" aria-controls="personal-content">${title}<small>${(myData[key]||[]).length}</small></button>`).join('')}</div><div class="personal-toolbar"><label>状态<select id="my-filter"></select></label><form id="my-search"><input name="q" aria-label="搜索个人记录" value="${h(myQuery)}" placeholder="搜索当前记录"><button class="subtle-button">搜索</button></form><button class="primary-button" data-view="publish">发布路线</button></div><div id="personal-content" role="tabpanel"></div><div id="my-pagination"></div></section>`;drawMy();
  }
  function drawMy(){const rows=myData[myTab]||[],isOrder=myTab==='orders';const filter=document.querySelector('#my-filter');const states=[...new Set(rows.map(r=>isOrder?r.orderStatus:r.routeStatus))];filter.innerHTML='<option value="">全部状态</option>'+states.map(v=>`<option value="${h(v)}" ${myFilter===v?'selected':''}>${h(status(v))}</option>`).join('');if(!states.includes(myFilter))myFilter='';const matched=rows.filter(r=>(!myFilter||(isOrder?r.orderStatus:r.routeStatus)===myFilter)&&String(isOrder?r.productName:r.title).toLowerCase().includes(myQuery.toLowerCase()));const pages=Math.ceil(matched.length/10);myPage=Math.max(0,Math.min(myPage,Math.max(0,pages-1)));const items=matched.slice(myPage*10,(myPage+1)*10);
    const content = document.querySelector('#personal-content');
    const cards = myTab === 'favorites' || myTab === 'likes';
    content.classList.toggle('personal-card-view', cards);
    content.classList.toggle('personal-order-view', isOrder);
    if (!items.length) {
      content.innerHTML = empty('暂无匹配记录');
    } else if (cards) {
      content.innerHTML = `<div class="card-grid route-library">${items.map(routeCard).join('')}</div>`;
    } else if (isOrder) {
      content.innerHTML = table(['商品','订单号','数量','积分','兑换时间','状态','领取信息'], items.map(order => {
        const pending = order.orderStatus === 'PENDING_PICKUP';
        return `<tr><td><div class="personal-item"><div class="personal-thumb">${coverMarkup(order.imageUrl, '', 'bag')}</div><strong>${h(order.productName)}</strong></div></td><td>#${h(order.redemptionId)}</td><td>${num(order.quantity)} 件</td><td>${num(Number(order.unitPoints)*Number(order.quantity))}</td><td>${h(date(order.redeemedAt))}</td><td><span class="personal-status status-${h(order.orderStatus)}">${h(status(order.orderStatus))}</span></td><td>${pending?`<span class="pickup-code">领取码 ${h(order.pickupCode||'待生成')}</span>${button('取消兑换','cancel-order',order.redemptionId)}`:''}</td></tr>`;
      }));
    } else {
      content.innerHTML = table(['路线',myTab==='checkins'?'打卡时间':'创建时间','状态','操作'], items.map(route => {
        const published = route.routeStatus === 'PUBLISHED';
        const actions = published ? button('查看路线','detail',route.routeId) : '';
        const manage = myTab==='routes' ? button('编辑','edit-route',route.routeId)+(published?button('关闭','close-route',route.routeId):'') : '';
        return `<tr><td><div class="personal-item"><div class="personal-thumb">${coverMarkup(route.coverUrl,'','route')}</div><strong>${h(route.title)}</strong></div></td><td>${h(date(myTab==='routes'?route.createdAt:route.interactedAt))}</td><td><span class="personal-status status-${h(route.routeStatus)}">${h(status(route.routeStatus))}</span></td><td><div class="personal-actions">${actions}${manage}</div></td></tr>`;
      }));
    }
    document.querySelector('#my-pagination').innerHTML=`<span>共 ${matched.length} 条</span><button type="button" data-my-page="${myPage-1}" ${myPage===0?'disabled':''}>上一页</button><span>${pages?myPage+1:0} / ${pages}</span><button type="button" data-my-page="${myPage+1}" ${myPage+1>=pages?'disabled':''}>下一页</button>`;
  }
  document.addEventListener('click',async e=>{const entry=e.target.closest('[data-my-orders]');if(entry){myTab='orders';myFilter='';myQuery='';myPage=0;await navigate('my');return;}const t=e.target.closest('[data-my-tab]');if(t){myTab=t.dataset.myTab;myFilter='';myPage=0;document.querySelectorAll('[data-my-tab]').forEach(b=>b.setAttribute('aria-selected',String(b===t)));drawMy();}const p=e.target.closest('[data-my-page]');if(p){myPage=Number(p.dataset.myPage);drawMy();}});
  document.addEventListener('change',e=>{if(e.target.id==='my-filter'){myFilter=e.target.value;myPage=0;drawMy();}});
  document.addEventListener('submit',e=>{if(e.target.id==='my-search'){e.preventDefault();myQuery=e.target.elements.q.value.trim();myPage=0;drawMy();}});

  function table(headers, rows) { return `<div class="table-wrap"><table class="data-table"><thead><tr>${headers.map(x => `<th>${h(x)}</th>`).join('')}</tr></thead><tbody>${rows.join('') || `<tr><td colspan="${headers.length}">暂无数据</td></tr>`}</tbody></table></div>`; }
  function adminState(value) {
    return `<span class="personal-status status-${h(value)}">${h(status(value))}</span>`;
  }

  function pendingUserTable(users) {
    return table(['ID', '账号', '昵称', '状态', '注册时间', '操作'], users.map(user => `
      <tr><td>${num(user.userId)}</td><td>${h(user.username)}</td><td>${h(user.nickname)}</td>
      <td>${adminState(user.accountStatus)}</td><td>${h(date(user.registeredAt))}</td>
      <td>${button('通过', 'user-approve', user.userId)}${button('拒绝', 'user-reject', user.userId)}</td></tr>`));
  }

  function pendingRouteTable(routes) {
    return table(['路线', '发布者', '提交时间', '操作'], routes.map(route => `
      <tr><td><div class="admin-route-preview">
        <div class="admin-route-cover">${coverMarkup(route.coverUrl, '', 'route')}</div>
        <div><strong>${h(route.title)}</strong>${route.description ? `<p>${h(route.description)}</p>` : ''}</div>
      </div></td><td>${h(route.publisherNickname || `#${route.publisherId}`)}</td><td>${h(date(route.createdAt))}</td>
      <td>${button('查看完整信息', 'review-detail', route.routeId)}${button('通过', 'route-approve', route.routeId)}${button('拒绝', 'route-reject', route.routeId)}</td></tr>`));
  }

  function adminProductTable(products) {
    return table(['商品', '积分价格', '库存', '状态', '操作'], products.map(product => `
      <tr><td>${h(product.productName)}</td><td>${num(product.pointsPrice)}</td><td>${num(product.stockQuantity)}</td>
      <td>${adminState(product.productStatus)}</td><td>${button('补货', 'restock', product.productId)}${product.productStatus !== 'OFF_SALE' ? button('下架', 'off-sale', product.productId) : ''}</td></tr>`));
  }

  function adminOrderTable(orders) {
    return table(['订单号', '用户', '商品', '数量', '积分消耗', '兑换时间', '状态', '操作'], orders.map(order => `
      <tr><td>#${h(order.redemptionId)}</td><td>${h(order.nickname)}</td><td>${h(order.productName)}</td>
      <td>${num(order.quantity)}</td><td>${num(Number(order.unitPointsSnapshot)*Number(order.quantity))}</td>
      <td>${h(date(order.redeemedAt))}</td><td>${adminState(order.orderStatus)}</td>
      <td>${order.orderStatus === 'PENDING_PICKUP' ? button('确认发放', 'fulfill', order.redemptionId) : ''}</td></tr>`));
  }

  async function renderAdmin() {
    if (!state.me?.roles?.includes('ADMIN')) return;
    const [pendingUsers, pendingRoutes, users, products, orders, labels, points, pendingOrders] = await Promise.all(['/admin/users/pending', '/admin/routes/pending', '/admin/users', '/admin/products', '/admin/redemptions', '/admin/keywords', '/admin/map-points', '/admin/redemptions/pending-count'].map(path => api(path)));
    if (state.view !== 'admin') return;
    reviewVersions = Object.fromEntries(pendingRoutes.map(r => [r.routeId, r.version]));
    root.innerHTML = heading('ADMIN WORKSPACE', '管理中心', '审核、积分和商城运营。') + `<div class="admin-stack"><div class="two-col"><div class="panel"><h3>待审核用户 · ${pendingUsers.length}</h3>${pendingUserTable(pendingUsers)}</div><div class="panel"><h3>待审核路线 · ${pendingRoutes.length}</h3>${pendingRouteTable(pendingRoutes)}</div></div><div class="admin-actions"><div class="panel"><h3>添加标签</h3><form id="keyword-form" class="inline-form"><label>标签<input name="name" required maxlength="50" placeholder="例如：自然风景"></label><button class="primary-button">添加</button></form></div><div class="panel"><h3>添加商品</h3><form id="product-form" class="form-grid"><label>名称<input name="name" required maxlength="120"></label><label>积分价格<input name="pointsPrice" type="number" min="1" required></label><label>库存<input name="stock" type="number" min="0" required></label><label>描述<input name="description"></label><details class="wide publish-section"><summary>商品配图</summary><label>图片网址<input name="imageUrl" type="url" placeholder="https://..."></label><label>或上传图片（PNG/JPEG，最大5MB）<input name="imageFile" type="file" accept="image/png,image/jpeg"></label></details><button class="primary-button wide">上架商品</button></form></div></div><div class="panel"><h3>用户管理</h3>${table(['昵称','登录账号','状态','角色','注册时间','操作'], users.map(u=>`<tr><td><strong>${h(u.nickname)}</strong></td><td>${h(u.username)}</td><td><span class="personal-status status-${h(u.accountStatus)}">${h(status(u.accountStatus))}</span></td><td>${h(u.roleNames)}</td><td>${h(date(u.registeredAt))}</td><td><div class="personal-actions">${button('发放积分','grant-points',u.userId)}${button('授予官方角色','grant-official',u.userId)}</div></td></tr>`))}</div><div class="panel"><h3>商品管理</h3>${adminProductTable(products)}</div><div class="panel"><h3>兑换订单 <span data-order-count></span></h3>${adminOrderTable(orders)}</div><div class="panel"><h3>课程报告</h3><p class="panel-sub">导出路线、用户和点位排行榜 Word 报告。</p><button class="subtle-button" data-action="download-report">下载报告 .docx</button></div></div>`;
    root.insertAdjacentHTML('beforeend', `<div class="panel catalog-manager"><h3>标签管理</h3><p class="help">停用后不再供新路线选择，已有路线和历史记录保留；可随时恢复。</p>${table(['标签', '状态', '引用路线数', '操作'], labels.map(k => `<tr><td>${h(k.keywordName)}</td><td>${Number(k.active) ? '启用' : '已停用'}</td><td>${num(k.routeCount)}</td><td>${button(Number(k.active) ? '停用' : '恢复', Number(k.active) ? 'label-disable' : 'label-enable', k.keywordId)}</td></tr>`))}</div><div class="panel catalog-manager"><h3>路线使用的点位</h3><p class="help">这里只列出路线实际用过的 POI；停用后从搜索结果中隐藏，历史路线仍保留。</p>${table(['点位', '状态', '引用路线数', '操作'], points.map(p => `<tr><td>${h(p.pointName)}<br><small>${h(p.provider)} · ${h(p.poiId)}</small></td><td>${h(status(p.pointStatus))}</td><td>${num(p.routeCount)}</td><td><button class="mini-button" type="button" data-action="${p.pointStatus === 'ACTIVE' ? 'point-disable' : 'point-enable'}" data-provider="${h(p.provider)}" data-poi-id="${h(p.poiId)}">${p.pointStatus === 'ACTIVE' ? '停用' : '恢复'}</button></td></tr>`))}</div>`);

    renderTools('admin');
    renderBatchTools();
    organizeAdminTabs();
    setAdminCounts(pendingUsers.length + pendingRoutes.length, pendingOrders.count);
    if(adminTab==='reports')await renderStatistics();
  }


  function setAdminCounts(reviewCount, orderCount) {
    function setBadge(selector, count, label) {
      document.querySelectorAll(selector).forEach(element => {
        element.querySelector('.review-count')?.remove();
        if (count > 0) {
          element.insertAdjacentHTML('beforeend', `<span class="review-count" aria-label="${count} 项${label}">${count}</span>`);
        }
      });
    }
    setBadge('[data-view="admin"]', reviewCount + orderCount, '待办');
    setBadge('[data-admin-tab="review"]', reviewCount, '待审核');
    setBadge('[data-admin-tab="commerce"],[data-order-count]', orderCount, '待发放');
  }

  async function refreshReviewCount() {
    if (!state.me?.roles?.includes('ADMIN')) return;
    try {
      const [users, routes, orders] = await Promise.all([
        api('/admin/users/pending'), api('/admin/routes/pending'), api('/admin/redemptions/pending-count')
      ]);
      if (state.me?.roles?.includes('ADMIN')) {
        setAdminCounts(users.length + routes.length, orders.count);
      }
    } catch (_) {}
  }
  setInterval(()=>{if(!document.hidden)refreshReviewCount();},60000);
  document.addEventListener('visibilitychange',()=>{if(!document.hidden)refreshReviewCount();});
  let adminTab='review';
  function organizeAdminTabs(){
    const groups=[['review','审核中心'],['users','用户管理'],['commerce','商品与订单'],['catalog','标签与点位'],['batch','批量导入'],['audit','审计日志'],['reports','统计报表']];
    const panels=[...root.querySelectorAll('.panel')];
    const mapping={'待审核用户':'review','待审核路线':'review','添加标签':'catalog','添加商品':'commerce','用户管理':'users','商品管理':'commerce','兑换订单':'commerce','课程报告':'reports','标签管理':'catalog','路线使用的点位':'catalog','商品数据导入导出':'batch','访问与操作审计':'audit','批量数据与图片库':'batch'};
    const board=document.createElement('section');board.className='admin-workspace';board.innerHTML=`<div class="admin-tabbar" role="tablist" aria-label="管理模块">${groups.map(([k,t])=>`<button id="admin-tab-${k}" type="button" data-admin-tab="${k}" role="tab" aria-controls="admin-pane-${k}" aria-selected="${adminTab===k}">${icon(({review:'check',users:'book',commerce:'bag',catalog:'pin',batch:'plus',audit:'search',reports:'chart'})[k])}<span>${t}</span></button>`).join('')}</div>${groups.map(([k])=>`<div class="admin-tabpane" id="admin-pane-${k}" role="tabpanel" aria-labelledby="admin-tab-${k}" ${adminTab===k?'':'hidden'}></div>`).join('')}`;
    for(const panel of panels){const title=panel.querySelector('h3')?.textContent||'';const key=Object.keys(mapping).find(k=>title.startsWith(k));if(key)board.querySelector('#admin-pane-'+mapping[key]).append(panel);}
    const heading=root.querySelector(':scope > .section-heading');root.replaceChildren(...(heading?[heading]:[]),board);
    board.querySelector('#admin-pane-reports').insertAdjacentHTML('afterbegin','<div id="admin-statistics"></div>');
  }
  document.addEventListener('click',async e=>{const b=e.target.closest('[data-admin-tab]');if(!b)return;adminTab=b.dataset.adminTab;document.querySelectorAll('[data-admin-tab]').forEach(t=>t.setAttribute('aria-selected',String(t===b)));document.querySelectorAll('.admin-tabpane').forEach(p=>p.hidden=p.id!=='admin-pane-'+adminTab);if(adminTab==='reports'&&!document.querySelector('#stats-filter')){try{await renderStatistics();}catch(err){showError(err);}}});
  function renderBatchTools(){root.insertAdjacentHTML('beforeend',`<section class="panel batch-panel"><h3>批量数据与图片库</h3><div class="two-col">${[['routes','路线'],['products','商品']].map(([key,label])=>`<div><h4>${label}</h4><button type="button" class="subtle-button" data-batch-template="${key}">下载${label}Excel模板</button><form data-batch-import="${key}"><label>Excel文件<input name="file" type="file" accept=".xlsx" required></label><button class="primary-button">导入${label}</button></form><details><summary>${label}图片库</summary><form data-library-upload="${key}"><label>编号命名的图片<input name="files" type="file" accept="image/png,image/jpeg" multiple required></label><button class="subtle-button">上传图片</button></form><button type="button" class="text-button" data-library-view="${key}">查看图片编号</button><div id="library-${key}" class="library-grid"></div></details></div>`).join('')}</div><details><summary>路线地点与标签ID参考</summary><button class="text-button" type="button" data-batch-reference>查看已有地点和标签</button><div id="batch-references"></div></details><p id="batch-status" role="status"></p></section>`);}
  document.addEventListener('submit',async e=>{const f=e.target;if(!f.matches('[data-batch-import],[data-library-upload]'))return;e.preventDefault();const b=f.querySelector('button');b.disabled=true;const box=document.querySelector('#batch-status');let uploaded=0;try{
    if(f.dataset.libraryUpload){const files=[...f.elements.files.files];if(files.length>100)throw Error('一次最多选择100张图片');for(const file of files){const fd=new FormData();fd.append('files',file);const res=await sessionFetch('/api/admin/batch/images?category='+f.dataset.libraryUpload,{method:'POST',body:fd});const d=await res.json();if(!res.ok)throw Error(d.detail||'图片上传失败');uploaded++;box.textContent=`已上传 ${uploaded} / ${files.length} 张`;}}
    else {const res=await sessionFetch('/api/admin/batch/'+f.dataset.batchImport+'/import',{method:'POST',body:new FormData(f)});const d=await res.json();if(!res.ok)throw Error(d.detail||'导入失败');box.textContent=`成功导入 ${d.imported} 条${f.dataset.batchImport==='routes'?'路线，等待审核':'商品'}`;}f.reset();
  }catch(err){box.textContent=(uploaded?`已有 ${uploaded} 张图片上传成功；`:'')+err.message;toast(err.message,true);}finally{b.disabled=false;}});
  document.addEventListener('click',async e=>{const b=e.target.closest('[data-batch-template],[data-library-view],[data-batch-reference]');if(!b)return;try{
    if(b.dataset.batchTemplate){const res=await sessionFetch('/api/admin/batch/'+b.dataset.batchTemplate+'/template');if(!res.ok)throw Error('模板下载失败');const url=URL.createObjectURL(await res.blob());const a=document.createElement('a');a.href=url;a.download=b.dataset.batchTemplate+'-template.xlsx';a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);}
    else if(b.dataset.libraryView){const rows=await api('/admin/batch/images?category='+b.dataset.libraryView);document.querySelector('#library-'+b.dataset.libraryView).innerHTML=rows.map(r=>`<figure><img src="${h(safeImage(r.url))}" alt="图片${h(r.code)}"><figcaption>${h(r.code)}</figcaption></figure>`).join('')||empty('暂无图片');}
    else {const d=await api('/admin/batch/references');document.querySelector('#batch-references').innerHTML='<h4>地点ID</h4>'+toolTable(d.pois)+'<h4>标签ID</h4>'+toolTable(d.keywords);}
  }catch(err){toast(err.message,true);}});
  function renderTools(kind, target=root) {
    if(!state.me?.roles?.includes('ADMIN')) return;
    if(kind==='admin') target.insertAdjacentHTML('beforeend', `<section class="panel"><h3>商品数据导入导出</h3><p>支持 Excel（.xlsx）和 XML。导入只新增商品，最多1000行、2MB；整批校验，名称重复时拒绝导入。</p><button data-tool-download="xlsx">导出Excel</button> <button data-tool-download="xml">导出XML</button> <button data-tool-download="template">下载Excel模板</button><form id="tool-import"><label>选择商品文件<input type="file" name="file" accept=".xlsx,.xml" required></label><button>校验并导入</button></form><p id="import-result" role="status"></p></section><section class="panel"><h3>访问与操作审计</h3><form id="audit-filter" class="filter-bar"><label>用户<input name="username"></label><label>方法<select name="method"><option value="">全部</option><option>GET</option><option>POST</option><option>PUT</option><option>DELETE</option></select></label><label>路径<input name="path"></label><label>开始<input type="date" name="from"></label><label>结束<input type="date" name="to"></label><button>查询日志</button></form><div id="audit-results"></div></section>`);
    else target.insertAdjacentHTML('beforeend', `<section class="panel"><h3>统计钻取与关联明细</h3><p></p><form id="drill-filter" class="filter-bar"><label>指标<select name="metric"><option value="checkins">打卡</option><option value="users">用户</option><option value="routes">路线</option><option value="orders">兑换订单</option></select></label><label>开始<input type="date" name="from" value="${h(statsFrom)}" required></label><label>结束<input type="date" name="to" value="${h(statsTo)}" required></label><button>开始钻取</button></form><div id="drill-results"></div></section>`);
  }
  let auditQuery=null, drillQuery=null, drillHistory=[];
  const toolColumns={log_id:'日志编号',occurred_at:'时间',username:'用户',method:'方法',request_path:'路径',response_status:'状态码',total:'数量',failed:'失败数',id:'记录编号',name:'关联信息',state:'状态',eventTime:'事件时间',routeId:'路线编号'};
  const toolTable=rows=> rows.length?table(Object.keys(rows[0]).map(k=>toolColumns[k]||k),rows.map(r=>'<tr>'+Object.values(r).map(v=>`<td>${h(v)}</td>`).join('')+'</tr>')):empty('没有匹配记录');
  async function queryAudit(page=0){if(!auditQuery)return;const q=new URLSearchParams(auditQuery);q.set('page',page);const d=await api('/admin/tools/audit?'+q);document.querySelector('#audit-results').innerHTML=`<p>共 ${num(d.total)} 条，当前第 ${page+1} 页。failed 为HTTP状态码≥400的次数。</p>`+toolTable(d.summary)+toolTable(d.rows)+`<button data-audit-page="${page-1}" ${page===0?'disabled':''}>上一页</button><button data-audit-page="${page+1}" ${(page+1)*30>=d.total?'disabled':''}>下一页</button>`;}
  async function queryDrill(q,push=true){if(push&&drillQuery)drillHistory.push({...drillQuery});drillQuery={...q};const d=await api('/admin/tools/drill?'+new URLSearchParams(q));document.querySelector('#drill-results').innerHTML=`<p>${h(q.from)} 至 ${h(q.to)} · ${h(({year:'年',month:'月',day:'日',records:'记录'})[q.level])}</p><button data-drill-back ${!drillHistory.length?'disabled':''}>返回上一级</button>`+(q.level==='records'?toolTable(d.rows)+`<p>共 ${num(d.total)} 条</p><button data-drill-page="${Number(q.page||0)-1}" ${!Number(q.page||0)?'disabled':''}>上一页</button><button data-drill-page="${Number(q.page||0)+1}" ${(Number(q.page||0)+1)*30>=d.total?'disabled':''}>下一页</button>`:d.rows.length?table(['时间','数量','操作'],d.rows.map(r=>`<tr><td>${h(r.period)}</td><td>${num(r.total)}</td><td><button data-drill-period="${h(r.period)}">查看下一级</button></td></tr>`)):empty('该范围没有事件'));}
  document.addEventListener('submit',async e=>{
    const f=e.target;if(!['tool-import','audit-filter','drill-filter'].includes(f.id))return;e.preventDefault();const b=f.querySelector('button[type="submit"],button');b.disabled=true;
    try{if(f.id==='tool-import'){const res=await sessionFetch('/api/admin/tools/products/import',{method:'POST',body:new FormData(f)});const d=await res.json();if(!res.ok)throw Error(d.detail||'导入失败');document.querySelector('#import-result').textContent=`成功新增 ${d.imported} 件商品，重新进入管理中心可查看。`;f.reset();}
    else {const q=Object.fromEntries(new FormData(f));Object.keys(q).forEach(k=>{if(!q[k])delete q[k];});if(f.id==='audit-filter'){auditQuery=q;await queryAudit();}else{drillHistory=[];drillQuery=null;await queryDrill({...q,level:'year',page:0});}}}catch(err){toast(err.message,true);}finally{b.disabled=false;}
  });
  document.addEventListener('click',async e=>{const b=e.target.closest('[data-tool-download],[data-audit-page],[data-drill-period],[data-drill-back],[data-drill-page]');if(!b)return;try{
    if(b.dataset.toolDownload){const format=b.dataset.toolDownload;const res=await sessionFetch('/api/admin/tools/products/export?format='+(format==='xml'?'xml':'xlsx')+'&template='+(format==='template'));if(!res.ok)throw Error('导出失败');const url=URL.createObjectURL(await res.blob());const a=document.createElement('a');a.href=url;a.download='products.'+(format==='xml'?'xml':'xlsx');a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);}
    else if(b.hasAttribute('data-audit-page'))await queryAudit(Number(b.dataset.auditPage));
    else if(b.hasAttribute('data-drill-back')){const q=drillHistory.pop();if(q)await queryDrill(q,false);}
    else if(b.hasAttribute('data-drill-page'))await queryDrill({...drillQuery,page:Number(b.dataset.drillPage)},false);
    else {const p=b.dataset.drillPeriod;let from,to,level;if(p.length===4){from=p+'-01-01';to=p+'-12-31';level='month';}else if(p.length===7){from=p+'-01';const [y,m]=p.split('-').map(Number);to=p+'-'+new Date(y,m,0).getDate();level='day';}else{from=to=p;level='records';}from=from<drillQuery.from?drillQuery.from:from;to=to>drillQuery.to?drillQuery.to:to;await queryDrill({...drillQuery,from,to,level,page:0});}
  }catch(err){toast(err.message,true);}});

  async function downloadReport() {
    const response = await sessionFetch('/api/admin/reports/rankings.docx');
    if (!response.ok) throw new Error(`报告下载失败（${response.status}）`);
    const url = URL.createObjectURL(await response.blob());
    const link = document.createElement('a');
    link.href = url; link.download = '城市路线排行榜.docx';
    document.body.append(link); link.click(); link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  function uiDialog(message,input=false){return new Promise(resolve=>{const d=document.createElement('dialog');d.className='modal interaction-dialog';d.innerHTML=`<form method="dialog"><h2>${input?'填写信息':'确认操作'}</h2><p>${h(message)}</p>${input?'<input name="value" aria-label="填写内容" autocomplete="off" required>':''}<div class="interaction-actions"><button type="button" class="subtle-button" data-dismiss>取消</button><button type="submit" class="primary-button">确认</button></div></form>`;document.body.append(d);let result=input?null:false;d.querySelector('[data-dismiss]').onclick=()=>d.close();d.querySelector('form').onsubmit=e=>{e.preventDefault();result=input?d.querySelector('input').value:true;d.close();};d.addEventListener('close',()=>{d.remove();resolve(result);},{once:true});d.showModal();});}
  const uiConfirm=message=>uiDialog(message),uiPrompt=message=>uiDialog(message,true);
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
    if (action === 'login') { if (!authDialog.open) authDialog.show(); return; }
    if (action === 'load-more-routes') { await loadMoreRoutes(); return; }
    if (action === 'detail') { await showDetail(id); return; }
    if(action==='card-like'||action==='card-save'){if(!needLogin())return;const endpoint=action==='card-like'?'like':'favorite';const current=await api(`/routes/${id}/interaction`);const selected=endpoint==='like'?current.liked:current.favorited;await api(`/routes/${id}/${endpoint}`,{method:selected?'DELETE':'POST'});if(state.view==='my')await renderMy();else if(state.view==='routes')await renderRoutes(state.page);return;}
    if (['label-disable', 'label-enable'].includes(action)) {
      if (!needLogin()) return;
      const active = action.endsWith('-enable');
      if (!active && !await uiConfirm('确定停用这个标签吗？已有路线保留，新路线不可再选择。')) return;
      await api(`/admin/keywords/${id}/status`, { method: 'PATCH', body: { active } });
      await renderAdmin(); toast(active ? '已恢复，可重新选择' : '已停用，历史路线保留'); return;
    }
    if (['point-disable', 'point-enable'].includes(action)) {
      const active = action === 'point-enable';
      if (!active && !await uiConfirm('确定停用这个点位吗？历史路线保留，新路线不可再选择。')) return;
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
      const result=await api(`/routes/${id}/checkins`,{method:'POST',body:{note:null}});await refreshMe();if(state.view==='routes')await renderRoutes(state.page);else if(state.view==='my')await renderMy();if(detailDialog.open)await showDetail(id);toast(result.pointsAwarded>0?`打卡成功，获得 ${num(result.pointsAwarded)} 积分`:'打卡成功');return;
    }
    if (action === 'redeem') {if(!needLogin())return;await refreshMe();const products=await api('/products',{auth:false});const p=products.find(p=>Number(p.productId)===id);if(!p)throw Error('商品已下架');openRedemption(p);return;}
    if (action === 'close-route' && await uiConfirm('确定关闭这条路线吗？')) { await api(`/routes/${id}/close`, { method: 'POST' }); await renderMy(); toast('路线已关闭'); return; }
    if (action === 'cancel-order' && await uiConfirm('确定取消兑换并退回积分吗？')) { await api(`/redemptions/${id}/cancel`, { method: 'POST' }); await refreshMe(); await renderMy(); toast('兑换已取消，积分已退回'); return; }
    if (action.endsWith('-approve') || action.endsWith('-reject')) {
      const [target, decision] = action.split('-');
      if (!await uiConfirm(`确认${decision === 'approve' ? '通过' : '拒绝'}该${target === 'user' ? '用户' : '路线'}吗？`)) return;
      await api(`/admin/${target === 'user' ? 'users' : 'routes'}/${id}/review?approve=${decision === 'approve'}${target === 'route' && reviewVersions[id] != null ? `&version=${reviewVersions[id]}` : ''}`, { method: 'POST' });
      if (detailDialog.open) detailDialog.close();
      await renderAdmin(); toast('审核已完成'); return;
    }
    if (action === 'grant-points') {
      const points = Number(await uiPrompt('输入发放积分数量（1到100000）：'));
      if (!Number.isInteger(points) || points < 1 || points > 100000) return toast('请输入1到100000的整数', true);
      const reason = '管理员发放积分';
      if (!reason?.trim()) return toast('需要填写原因', true);
      await api(`/admin/users/${id}/points`, { method: 'POST', body: { points, reason: reason.trim() } });
      toast('积分已调整'); return;
    }
    if (action === 'grant-official' && await uiConfirm('确认授予该用户官方人员角色吗？')) { await api(`/admin/users/${id}/roles`, { method: 'POST', body: { role: 'OFFICIAL' } }); toast('角色已授予'); return; }
    if (action === 'restock') {
      const quantity = Number(await uiPrompt('输入补货数量：'));
      if (!Number.isInteger(quantity) || quantity < 1) return toast('请输入正整数', true);
      await api(`/admin/products/${id}/restock`, { method: 'POST', body: { quantity } }); await renderAdmin(); toast('补货完成'); return;
    }
    if (action === 'off-sale' && await uiConfirm('确定下架该商品吗？')) { await api(`/admin/products/${id}/off-sale`, { method: 'POST' }); await renderAdmin(); toast('商品已下架'); return; }
    if (action === 'fulfill' && await uiConfirm('确认奖品已发放给用户吗？')) { await api(`/admin/redemptions/${id}/fulfill`, { method: 'POST' }); await renderAdmin(); toast('订单已完成'); return; }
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

  const accountButton = document.querySelector('#account-button'), accountMenu = document.querySelector('#account-menu');
  function closeAccountMenu() { accountMenu.hidden=true; accountButton.setAttribute('aria-expanded','false'); }
  accountButton.addEventListener('click', () => { if(!state.me) { if(!authDialog.open)authDialog.show();return; } accountMenu.hidden=!accountMenu.hidden;accountButton.setAttribute('aria-expanded',String(!accountMenu.hidden)); });
  document.addEventListener('click', async e => {
    if(!e.target.closest('.account-menu-wrap'))closeAccountMenu();
    const item=e.target.closest('[data-account]');if(!item)return;
    closeAccountMenu();
    try { await api('/auth/logout',{method:'POST'});state.me=null;setAuthMode('login');document.querySelector('#auth-form').reset();syncAccount();await refreshCsrf();
      if(detailDialog.open)detailDialog.close();state.view='routes';await navigate('routes');
      if(item.dataset.account==='switch')document.querySelector('#auth-form').elements.username.focus();
    }catch(err){showError(err);}
  });
  document.addEventListener('keydown',e=>{if(e.key==='Escape')closeAccountMenu();});
  document.querySelector('#login-tab').addEventListener('click', () => setAuthMode('login'));
  document.querySelector('#register-tab').addEventListener('click', () => setAuthMode('register'));
  function setAuthMode(mode) {
    state.authMode = mode;
    document.querySelector('#auth-form').setAttribute('action',mode==='register'?'/api/auth/register':'/api/auth/login');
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

  async function offerBrowserPasswordSave(username,password) {
    if (!window.isSecureContext || !window.PasswordCredential || !navigator.credentials?.store) return;
    try { await navigator.credentials.store(new PasswordCredential({id:username,password,name:username})); }
    catch (_) { /* The browser or user may decline password storage. */ }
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
        await offerBrowserPasswordSave(data.username.trim(),data.password);
        const username = data.username.trim(); form.reset(); setAuthMode('login'); form.elements.username.value = username; formFeedback(form, '注册成功，管理员审核通过后即可登录。', true); toast('注册成功，等待管理员审核后登录');
      } else {
        state.me = await api('/auth/login', { method: 'POST', body: { username: data.username.trim(), password: data.password } });
        await offerBrowserPasswordSave(data.username.trim(),data.password);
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
    if (event.target.closest('#search-form')) {
      const form=document.querySelector('#search-form');state.keyword=form.elements.keyword.value;state.sort=form.elements.sort.value;
      try { await renderRoutes(); } catch(err) { showError(err); } return;
    }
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
    if (!['route-kind', 'bounty-enabled'].includes(event.target.id)) return;
    syncRewardFields();
  });

  document.addEventListener('submit', async event => {
    if(event.target.closest('.interaction-dialog'))return;
    if (event.target.matches('[data-batch-import],[data-library-upload]') || ['auth-form','route-pagination','tool-import','audit-filter','drill-filter','shop-search','redeem-form','shop-page-form','my-search'].includes(event.target.id)) return;
    event.preventDefault();
    const form = event.target;
    const submit = form.querySelector('[type="submit"],button:not([type])');
    const restore = submit ? pendingButton(submit, '处理中…') : () => {};
    if (form.id !== 'hero-search') formFeedback(form);
    try {
      const data = Object.fromEntries(new FormData(form));
      if (form.id === 'hero-search') {
        state.query = data.q.trim(); state.page = 0;
        await renderRoutes();
        root.scrollIntoView({ behavior: reducedMotion.matches ? 'auto' : 'smooth', block: 'start' });
      }
      else if (form.id === 'checkin-form') {
        if (!needLogin()) return;
        const id = Number(form.dataset.routeId);
        const result = await api(`/routes/${id}/checkins`, { method: 'POST', body: { note: null } });
        document.querySelector('#checkin-dialog').close(); form.reset(); await refreshMe(); if (state.view === 'my') await renderMy();else if(state.view==='routes')await renderRoutes(state.page);if(detailDialog.open)await showDetail(id);
        toast(result.pointsAwarded > 0 ? `打卡成功，获得 ${num(result.pointsAwarded)} 积分` : '打卡成功，已记录足迹（本次未发放积分）');
      }
      else if (form.id === 'stats-filter') { statsFrom = data.from; statsTo = data.to; await renderStatistics(); }
      else if (form.id === 'search-form') { state.keyword = data.keyword; state.sort = data.sort; state.page = 0; await renderRoutes(); }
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
        const result = await api(editId ? `/routes/${editId}` : '/routes', { method: editId ? 'PUT' : 'POST', body: { title: data.title.trim(), description: data.description.trim(), coverUrl, routeKind: data.routeKind, availableFrom: official ? data.availableFrom : null, availableUntil: official ? data.availableUntil : null, checkinBonusPoints: official || funded ? Number(data.checkinBonusPoints) : 0, keywordIds: state.selectedKeywords,
          points: state.selectedPoints.map(pointId => { const p = state.points.find(x => x.pointId === pointId); return { provider: p.provider, poiId: p.poiId, description: pointContents[pointId]?.description || null, imageUrl: pointContents[pointId]?.imageUrl || null }; }), expectedVersion: editingRoute?.version ?? null,
          rewardTotalSlots: funded ? Number(data.rewardTotalSlots) : null, rewardDeadline: funded ? data.rewardDeadline : null } });
        await refreshMe(); await navigate('my'); toast(`路线 #${result.routeId} 已提交，等待管理员审核${funded ? '；悬赏积分已预扣' : ''}`);
      } else if (form.id === 'keyword-form') { await api('/admin/keywords', { method: 'POST', body: { name: data.name.trim() } }); await renderAdmin(); toast('标签已添加'); }
      else if (form.id === 'product-form') { let imageUrl=data.imageUrl?.trim()||null;const imageFile=form.elements.imageFile.files[0];if(imageFile)imageUrl=await uploadImage(imageFile);await api('/admin/products', { method: 'POST', body: { name: data.name.trim(), description: data.description.trim(), pointsPrice: Number(data.pointsPrice), stock: Number(data.stock),imageUrl } }); await renderAdmin(); toast('商品已上架'); }
    } catch (error) { if (form.isConnected) formFeedback(form,error.message); showError(error); }
    finally { if (submit?.isConnected) restore(); }
  });

  document.addEventListener('invalid', event => {
    const field = event.target; field.closest('details')?.setAttribute('open','');const dlg=field.closest('dialog');if(dlg&&!dlg.open)dlg.showModal();field.setAttribute('aria-invalid','true');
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
