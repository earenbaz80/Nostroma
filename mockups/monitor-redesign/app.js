(() => {
  const $ = (selector, root = document) => root.querySelector(selector);
  const $$ = (selector, root = document) => [...root.querySelectorAll(selector)];
  const clamp = (value, min, max) => Math.min(max, Math.max(min, value));
  const fmt1 = new Intl.NumberFormat('es-ES', { minimumFractionDigits: 1, maximumFractionDigits: 1 });
  const fmt0 = new Intl.NumberFormat('es-ES', { maximumFractionDigits: 0 });
  const app = $('#app');
  const stage = $('#stage');
  const chartWrap = $('#chartWrap');
  const chart = $('#speedChart');
  const chartTip = $('#chartTip');
  const liveBtn = $('#liveBtn');
  const liveLabel = $('#liveLabel');
  const liveIcon = $('#liveIcon');
  const phase = $('#phase');
  const phaseLabel = $('#phaseLabel');
  const nowTitle = $('#nowTitle');
  const progressFill = $('#progressFill');
  const progressBar = $('.progress-track');

  const RANGE_LABELS = {
    60: ['hace 60 s', 'hace 40 s', 'hace 20 s', 'ahora'],
    300: ['hace 5 min', 'hace 3 min', 'hace 1 min', 'ahora'],
    900: ['hace 15 min', 'hace 10 min', 'hace 5 min', 'ahora'],
  };

  let currentRange = 60;
  let data = [];
  let speed = 109.4;
  let prefill = 44;
  let tokens = 268;
  let progress = 72;
  let live = true;
  let toastTimer = 0;
  let chartGeometry = null;

  function sampleSeries(seconds) {
    const count = 31;
    return Array.from({ length: count }, (_, index) => {
      const p = index / (count - 1);
      const gen = 94 + Math.sin(index * 0.62) * 8 + Math.cos(index * 0.27) * 5 + p * 8;
      const pre = 34 + Math.sin(index * 0.43 + 1) * 6 + Math.cos(index * 0.2) * 4;
      return { gen: clamp(gen, 78, 124), pre: clamp(pre, 24, 56) };
    }).map((point, index, all) => index === all.length - 1 ? { gen: 109.4, pre: 44 } : point);
  }

  function setNumber(id, value, digits = 1) {
    const node = document.getElementById(id);
    if (node) node.textContent = (digits ? fmt1 : fmt0).format(value);
  }

  function updateReadings() {
    setNumber('liveSpeed', speed);
    setNumber('liveTokens', tokens, 0);
    setNumber('heroDecode', speed);
    setNumber('heroPrefill', prefill);
    const percent = Math.round(progress);
    progressFill.style.width = `${percent}%`;
    progressBar.setAttribute('aria-valuenow', String(percent));
    $('#progressText').textContent = `${percent}% · 5,3 s`;
  }

  function loadSeries(seconds) {
    currentRange = seconds;
    data = sampleSeries(seconds);
    speed = data.at(-1).gen;
    prefill = data.at(-1).pre;
    updateReadings();
    renderChart();
  }

  function pathFor(values, x, y) {
    return values.map((value, index) => `${index ? 'L' : 'M'}${x(index).toFixed(2)},${y(value).toFixed(2)}`).join(' ');
  }

  function renderChart() {
    if (!data.length || !chartWrap) return;
    const width = Math.max(280, Math.round(chartWrap.clientWidth || 680));
    const height = Math.max(120, Math.round(chartWrap.clientHeight || 190));
    const pad = { left: 34, right: 10, top: 12, bottom: 22 };
    const plotWidth = width - pad.left - pad.right;
    const plotHeight = height - pad.top - pad.bottom;
    const maxY = 130;
    const x = index => pad.left + (index / (data.length - 1)) * plotWidth;
    const y = value => pad.top + (1 - value / maxY) * plotHeight;
    const genValues = data.map(point => point.gen);
    const preValues = data.map(point => point.pre);
    const genPath = pathFor(genValues, x, y);
    const prePath = pathFor(preValues, x, y);
    const areaPath = `${genPath} L${x(data.length - 1).toFixed(2)},${y(0).toFixed(2)} L${x(0).toFixed(2)},${y(0).toFixed(2)} Z`;
    const gridLines = [0, 50, 100].map(value => {
      const lineY = y(value).toFixed(2);
      return `<line x1="${pad.left}" x2="${width - pad.right}" y1="${lineY}" y2="${lineY}" style="stroke:var(--line);stroke-width:1"/>` +
        `<text x="${pad.left - 7}" y="${Number(lineY) + 3}" text-anchor="end">${value}</text>`;
    }).join('');
    const xLabels = RANGE_LABELS[currentRange].map((label, index) => {
      const pointIndex = Math.round(index * (data.length - 1) / 3);
      const anchor = index === 0 ? 'start' : index === 3 ? 'end' : 'middle';
      return `<text x="${x(pointIndex).toFixed(2)}" y="${height - 3}" text-anchor="${anchor}">${label}</text>`;
    }).join('');
    const last = data.at(-1);
    chart.setAttribute('viewBox', `0 0 ${width} ${height}`);
    chart.setAttribute('preserveAspectRatio', 'none');
    chart.setAttribute('aria-label', `Velocidad de generación ${fmt1.format(last.gen)} tokens por segundo y de entrada ${fmt1.format(last.pre)} tokens por segundo. ${RANGE_LABELS[currentRange][0]} hasta ahora.`);
    chart.innerHTML = `
      <defs>
        <linearGradient id="chartArea" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stop-color="var(--accent)" stop-opacity="0.19"></stop>
          <stop offset="1" stop-color="var(--accent)" stop-opacity="0"></stop>
        </linearGradient>
      </defs>
      ${gridLines}
      <path d="${areaPath}" fill="url(#chartArea)"></path>
      <path d="${prePath}" fill="none" style="stroke:var(--info);stroke-width:1.25;stroke-linecap:round;stroke-linejoin:round;opacity:.78"></path>
      <path d="${genPath}" fill="none" style="stroke:var(--accent);stroke-width:1.9;stroke-linecap:round;stroke-linejoin:round"></path>
      <g id="chartHover" visibility="hidden">
        <line id="chartHoverLine" y1="${pad.top}" y2="${height - pad.bottom}" style="stroke:var(--ink);stroke-width:1;opacity:.22"></line>
        <circle id="chartHoverGen" r="3.2" style="fill:var(--accent);stroke:var(--surface);stroke-width:2"></circle>
        <circle id="chartHoverPre" r="2.7" style="fill:var(--info);stroke:var(--surface);stroke-width:2"></circle>
      </g>
      ${xLabels}
    `;
    chartGeometry = { width, height, pad, plotWidth, plotHeight, x, y };
    chartTip.hidden = true;
  }

  function hideTip() {
    chartTip.hidden = true;
    const hover = $('#chartHover');
    if (hover) hover.setAttribute('visibility', 'hidden');
  }

  function showTip(event) {
    if (!chartGeometry || !data.length) return;
    const rect = chart.getBoundingClientRect();
    const localX = ((event.clientX - rect.left) / rect.width) * chartGeometry.width;
    const { pad, plotWidth } = chartGeometry;
    const index = Math.round(((localX - pad.left) / plotWidth) * (data.length - 1));
    if (index < 0 || index >= data.length) {
      hideTip();
      return;
    }
    const point = data[index];
    const pointX = chartGeometry.x(index);
    const pointY = chartGeometry.y(point.gen);
    const preY = chartGeometry.y(point.pre);
    const hover = $('#chartHover');
    if (!hover) return;
    hover.setAttribute('visibility', 'visible');
    const line = $('#chartHoverLine');
    line.setAttribute('x1', pointX.toFixed(2));
    line.setAttribute('x2', pointX.toFixed(2));
    const genDot = $('#chartHoverGen');
    genDot.setAttribute('cx', pointX.toFixed(2));
    genDot.setAttribute('cy', pointY.toFixed(2));
    const preDot = $('#chartHoverPre');
    preDot.setAttribute('cx', pointX.toFixed(2));
    preDot.setAttribute('cy', preY.toFixed(2));
    const labelIndex = currentRange === 60
      ? `${Math.max(0, 60 - Math.round(index * 2))} s`
      : `${Math.max(0, currentRange / 60 - Math.round(index * (currentRange / 60) / 30))} min`;
    chartTip.innerHTML = `<strong>${fmt1.format(point.gen)} tok/s</strong>
      <span>Generación <b>${fmt1.format(point.gen)}</b></span>
      <span>Entrada <b>${fmt1.format(point.pre)}</b></span>
      <span>${index === data.length - 1 ? 'ahora' : `hace ${labelIndex}`}</span>`;
    chartTip.style.left = `${(pointX / chartGeometry.width) * 100}%`;
    chartTip.style.top = `${(Math.min(pointY, preY) / chartGeometry.height) * 100}%`;
    chartTip.hidden = false;
  }

  function tick() {
    if (!live) return;
    const last = data.at(-1);
    const nextGen = clamp(last.gen + (Math.random() - 0.47) * 7, 82, 122);
    const nextPre = clamp(last.pre + (Math.random() - 0.5) * 5, 27, 56);
    data.shift();
    data.push({ gen: nextGen, pre: nextPre });
    speed = nextGen;
    prefill = nextPre;
    tokens += Math.floor(4 + Math.random() * 7);
    progress = Math.min(94, progress + 0.35);
    updateReadings();
    renderChart();
  }

  function setLive(next) {
    live = next;
    app.classList.toggle('is-paused', !live);
    liveBtn.setAttribute('aria-pressed', String(live));
    liveIcon.setAttribute('href', live ? '#i-pause' : '#i-play');
    liveLabel.textContent = live ? 'Pausar' : 'Reanudar';
    phase.textContent = live ? 'Generando' : 'Pausado';
    phaseLabel.textContent = live ? 'Generando' : 'Pausado';
    nowTitle.textContent = live ? 'Respuesta en curso' : 'Actualización en pausa';
  }

  function showToast(message) {
    const toast = $('#toast');
    toast.textContent = message;
    toast.classList.add('is-visible');
    window.clearTimeout(toastTimer);
    toastTimer = window.setTimeout(() => toast.classList.remove('is-visible'), 2400);
  }

  function setTheme(theme) {
    document.documentElement.dataset.theme = theme;
    $$('[data-theme-set]').forEach(button => {
      const active = button.dataset.themeSet === theme;
      button.classList.toggle('is-active', active);
      button.setAttribute('aria-pressed', String(active));
    });
    requestAnimationFrame(renderChart);
  }

  function setDevice(device) {
    stage.dataset.device = device;
    $$('.device-seg [data-device]').forEach(button => {
      const active = button.dataset.device === device;
      button.classList.toggle('is-active', active);
      button.setAttribute('aria-pressed', String(active));
    });
    window.setTimeout(() => renderChart(), 40);
  }

  function setDrawer(open) {
    app.classList.toggle('is-drawer-open', open);
    const drawer = $('#detailsDrawer');
    drawer.setAttribute('aria-hidden', String(!open));
    $('#drawerScrim').hidden = !open;
    if (open) $('#closeDrawer').focus();
  }

  function setNav(open) {
    app.classList.toggle('is-nav-open', open);
    $('#menuBtn').setAttribute('aria-expanded', String(open));
    $('#navScrim').hidden = !open;
  }

  function setFocus(on) {
    app.classList.toggle('is-focus', on);
    $('#focusBtn').setAttribute('aria-pressed', String(on));
    $('#focusBtn span').textContent = on ? 'Salir' : 'Foco';
    window.setTimeout(() => renderChart(), 40);
    showToast(on ? 'Modo foco: solo Ahora y salud' : 'Vista normal');
  }

  $$('[data-range]').forEach(button => button.addEventListener('click', () => {
    $$('[data-range]').forEach(item => item.classList.toggle('is-active', item === button));
    loadSeries(Number(button.dataset.range));
  }));

  $$('[data-filter]').forEach(button => button.addEventListener('click', () => {
    $$('[data-filter]').forEach(item => item.classList.toggle('is-active', item === button));
    const onlyErrors = button.dataset.filter === 'errors';
    $$('.req').forEach(row => row.classList.toggle('is-hidden', onlyErrors && row.dataset.status !== 'error'));
  }));

  $$('.req-head').forEach(button => button.addEventListener('click', () => {
    const row = button.closest('.req');
    const open = row.classList.toggle('is-open');
    button.setAttribute('aria-expanded', String(open));
  }));

  $$('[data-theme-set]').forEach(button => button.addEventListener('click', () => setTheme(button.dataset.themeSet)));
  $$('.device-seg [data-device]').forEach(button => button.addEventListener('click', () => setDevice(button.dataset.device)));
  liveBtn.addEventListener('click', () => setLive(!live));

  $('#focusBtn').addEventListener('click', () => setFocus(!app.classList.contains('is-focus')));
  $('#detailsBtn').addEventListener('click', () => setDrawer(true));
  $('#healthDetails').addEventListener('click', () => setDrawer(true));
  $('#closeDrawer').addEventListener('click', () => setDrawer(false));
  $('#drawerScrim').addEventListener('click', () => setDrawer(false));
  $('#menuBtn').addEventListener('click', () => setNav(!app.classList.contains('is-nav-open')));
  $('#navScrim').addEventListener('click', () => setNav(false));
  $('#captureBtn').addEventListener('click', () => showToast('Captura guardada (ejemplo)'));
  $('#activityMore').addEventListener('click', () => showToast('Vista completa de solicitudes (ejemplo)'));
  $('#gpuSelect').addEventListener('click', () => showToast('Selector de GPU (ejemplo)'));
  $('#copyModel').addEventListener('click', () => showToast('Nombre del modelo copiado'));
  $('#mcpSettings').addEventListener('click', () => showToast('Ajustes de herramientas (ejemplo)'));

  $$('.drawer-tabs [data-panel]').forEach(button => button.addEventListener('click', () => {
    $$('.drawer-tabs [data-panel]').forEach(item => {
      const active = item === button;
      item.classList.toggle('is-active', active);
      item.setAttribute('aria-selected', String(active));
    });
    $$('.drawer-panel').forEach(panel => panel.classList.toggle('is-active', panel.dataset.panel === button.dataset.panel));
  }));

  $$('.sidebar .nav-item').forEach(link => link.addEventListener('click', event => {
    if (link.getAttribute('href') !== '#') return;
    event.preventDefault();
    setNav(false);
    if (!link.classList.contains('is-active')) showToast('Este prototipo muestra solo Monitor');
  }));

  chartWrap.addEventListener('pointermove', showTip);
  chartWrap.addEventListener('pointerleave', hideTip);

  document.addEventListener('keydown', event => {
    if (event.key !== 'Escape') return;
    if (app.classList.contains('is-drawer-open')) setDrawer(false);
    else if (app.classList.contains('is-nav-open')) setNav(false);
    else if (app.classList.contains('is-focus')) setFocus(false);
  });

  if ('ResizeObserver' in window) {
    new ResizeObserver(() => renderChart()).observe(chartWrap);
  } else {
    window.addEventListener('resize', renderChart);
  }

  loadSeries(60);
  updateReadings();
  window.setInterval(tick, 2600);
})();
