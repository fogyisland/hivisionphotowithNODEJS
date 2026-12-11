/**
 * Hivision 证件照 · 界面逻辑
 *
 * 证件照制作流程：/idphoto 得到透明底的标准照与高清照 → 纯色底在浏览器端直接合成，
 * 渐变底调用 /add_background → 下载、排版、水印都基于同一份合成结果。
 */
import { ApiError, callApi, downloadDataUrl, extensionOf } from './api.js';
import { canvasToDataUrl, drawOnColor, loadImage } from './canvas.js';
import {
  COLOR_PRESETS,
  FACE_MODELS,
  MATTING_MODELS,
  RENDER_MODES,
  SIZE_PRESETS,
  TOOLS,
} from './presets.js';

const $ = (selector, root = document) => root.querySelector(selector);
const $$ = (selector, root = document) => Array.from(root.querySelectorAll(selector));

const state = {
  tab: 'idphoto',
  file: null,
  /** /idphoto 返回的透明底图片：{ standard, hd } */
  result: null,
  color: COLOR_PRESETS[0].hex,
  render: 0,
  modelsReady: false,
  /** 权重文件不存在的模型名（来自 /health） */
  unavailableModels: new Set(),
  busy: false,
  layout: null,
  watermark: null,
  toolFile: null,
};

let idphotoZone = null;
let toolZone = null;
let previewTimer = null;
let previewToken = 0;
let toastTimer = null;

// ---------- 通用工具 ----------

function showToast(message, kind = 'error') {
  const toast = $('#toast');
  toast.textContent = message;
  toast.dataset.kind = kind;
  toast.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(
    () => {
      toast.hidden = true;
    },
    kind === 'error' ? 8000 : 3500,
  );
}

function describeError(error) {
  if (error instanceof ApiError && error.code === 'FACE_ERROR') {
    return '没有检测到人脸，或者检测到多张人脸。请换一张只有一张人脸的照片。';
  }
  if (error instanceof ApiError && Array.isArray(error.details?.issues)) {
    return `参数有误：${error.details.issues.map((issue) => `${issue.field} ${issue.message}`).join('；')}`;
  }
  return error instanceof Error ? error.message : String(error);
}

function reportError(error) {
  console.error(error);
  showToast(describeError(error));
}

function positiveInt(value, fallback) {
  const parsed = Number.parseInt(value, 10);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
}

function dpi() {
  return positiveInt($('#opt-dpi').value, 300);
}

function kb() {
  const value = $('#opt-kb').value.trim();
  return value === '' ? undefined : positiveInt(value, undefined);
}

function fillSelect(selector, options) {
  const select = $(selector);
  for (const option of options) {
    select.append(new Option(option.label, option.value));
  }
}

/** 给下拉框当前的默认选项加上「（默认）」标记 */
function markDefault(select) {
  const option = select.selectedOptions[0];
  if (option && !option.textContent.endsWith('（默认）')) {
    option.textContent += '（默认）';
  }
}

/** 把权重文件不存在的模型在下拉框中置灰并标注，避免选了才发现用不了 */
function markUnavailableModels(select) {
  for (const option of select.options) {
    if (!state.unavailableModels.has(option.value)) {
      continue;
    }
    option.disabled = true;
    if (!option.textContent.endsWith('（未下载）')) {
      option.textContent += '（未下载）';
    }
  }
}

/**
 * 绑定上传区：点击、拖拽、键盘回车都可选择文件。
 */
function setupDropzone({ root, input, empty, preview, thumb, name, reset, onFile }) {
  const show = (file) => {
    thumb.src = URL.createObjectURL(file);
    name.textContent = `${file.name} · ${Math.max(1, Math.round(file.size / 1024))} KB`;
    empty.hidden = true;
    preview.hidden = false;
  };
  const clear = () => {
    input.value = '';
    thumb.removeAttribute('src');
    name.textContent = '';
    empty.hidden = false;
    preview.hidden = true;
  };

  thumb.addEventListener('load', () => {
    if (thumb.src.startsWith('blob:')) {
      URL.revokeObjectURL(thumb.src);
    }
  });

  root.addEventListener('click', (event) => {
    if (!event.target.closest('button')) {
      input.click();
    }
  });
  root.addEventListener('keydown', (event) => {
    if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault();
      input.click();
    }
  });
  root.addEventListener('dragover', (event) => {
    event.preventDefault();
    root.classList.add('is-dragover');
  });
  root.addEventListener('dragleave', () => root.classList.remove('is-dragover'));
  root.addEventListener('drop', (event) => {
    event.preventDefault();
    root.classList.remove('is-dragover');
    const file = event.dataTransfer?.files?.[0];
    if (file) {
      show(file);
      onFile(file);
    }
  });
  input.addEventListener('change', () => {
    const file = input.files?.[0];
    if (file) {
      show(file);
      onFile(file);
    }
  });
  reset.addEventListener('click', (event) => {
    event.stopPropagation();
    clear();
    onFile(null);
  });

  return { show, clear };
}

// ---------- 证件照制作 ----------

function currentSize() {
  const value = $('#size-preset').value;
  if (value === 'custom') {
    return {
      name: '自定义',
      height: positiveInt($('#size-height').value, 413),
      width: positiveInt($('#size-width').value, 295),
    };
  }
  return SIZE_PRESETS[Number(value)] ?? SIZE_PRESETS[0];
}

function updateSpec() {
  const { name, height, width } = currentSize();
  const mmHeight = ((height / dpi()) * 25.4).toFixed(1);
  const mmWidth = ((width / dpi()) * 25.4).toFixed(1);
  $('#size-note').textContent = `约 ${mmWidth} × ${mmHeight} mm（按 ${dpi()} DPI 计算）`;
  $('#spec-readout').textContent =
    `${name} · ${width} × ${height} px · ${mmWidth} × ${mmHeight} mm · ${dpi()} DPI`;
}

function setStage(stage, note = '') {
  const table = $('#lighttable');
  table.dataset.state = stage;
  table.dataset.hasResult = String(state.result !== null);
  const busyNote = $('#busy-note');
  busyNote.textContent = note;
  busyNote.hidden = stage !== 'busy';
  state.busy = stage === 'busy';
  updateGenerateButton();
}

function updateGenerateButton() {
  $('#btn-generate').disabled = state.busy || state.file === null || !state.modelsReady;
}

function setColor(hex, syncInput = true) {
  state.color = hex.replace(/^#/, '');
  for (const swatch of $$('.swatch')) {
    swatch.setAttribute('aria-checked', String(swatch.dataset.hex === state.color));
  }
  if (syncInput) {
    $('#color-custom').value = `#${state.color}`;
  }
  schedulePreview();
}

function initIdPhoto() {
  const preset = $('#size-preset');
  SIZE_PRESETS.forEach((item, index) => {
    preset.append(new Option(`${item.name}（${item.height} × ${item.width} px）`, String(index)));
  });
  preset.append(new Option('自定义尺寸', 'custom'));
  preset.addEventListener('change', () => {
    $('#custom-size').hidden = preset.value !== 'custom';
    updateSpec();
  });
  for (const selector of ['#size-height', '#size-width', '#opt-dpi']) {
    $(selector).addEventListener('input', updateSpec);
  }

  const swatches = $('#color-swatches');
  for (const color of COLOR_PRESETS) {
    const swatch = document.createElement('button');
    swatch.type = 'button';
    swatch.className = 'swatch';
    swatch.style.background = `#${color.hex}`;
    swatch.dataset.hex = color.hex;
    swatch.title = color.name;
    swatch.setAttribute('role', 'radio');
    swatch.setAttribute('aria-label', color.name);
    swatch.setAttribute('aria-checked', String(color.hex === state.color));
    swatch.addEventListener('click', () => setColor(color.hex));
    swatches.append(swatch);
  }
  $('#color-custom').addEventListener('input', (event) => setColor(event.target.value, false));

  const modes = $('#render-modes');
  for (const mode of RENDER_MODES) {
    const label = document.createElement('label');
    const input = document.createElement('input');
    input.type = 'radio';
    input.name = 'render';
    input.value = String(mode.value);
    input.checked = mode.value === 0;
    input.addEventListener('change', () => {
      if (input.checked) {
        state.render = mode.value;
        schedulePreview();
      }
    });
    label.append(input, document.createTextNode(mode.label));
    modes.append(label);
  }

  fillSelect('#opt-matting', MATTING_MODELS);
  fillSelect('#opt-face', FACE_MODELS);
  markDefault($('#opt-matting'));
  markDefault($('#opt-face'));

  for (const input of $$('.range input[type="range"]')) {
    input.addEventListener('input', () => {
      input.nextElementSibling.textContent = input.value;
    });
  }

  $('#btn-generate').addEventListener('click', () => generate().catch(reportError));
  $('#btn-download-standard').addEventListener('click', () =>
    downloadPhoto('standard').catch(reportError),
  );
  $('#btn-download-hd').addEventListener('click', () => downloadPhoto('hd').catch(reportError));
  $('#btn-layout').addEventListener('click', () => makeLayout().catch(reportError));
  $('#btn-watermark').addEventListener('click', () => makeWatermark().catch(reportError));
  $('#btn-download-layout').addEventListener('click', () => {
    if (state.layout)
      downloadDataUrl(
        state.layout,
        `排版照_${currentSize().width}x${currentSize().height}.${extensionOf(state.layout)}`,
      );
  });
  $('#btn-download-watermark').addEventListener('click', () => {
    if (state.watermark)
      downloadDataUrl(state.watermark, `证件照_水印.${extensionOf(state.watermark)}`);
  });

  updateSpec();
}

async function generate() {
  if (state.file === null || state.busy) {
    return;
  }
  const size = currentSize();
  setStage('busy', '正在抠图并检测人脸…');
  try {
    const data = await callApi('/idphoto', {
      file: state.file,
      fields: {
        height: size.height,
        width: size.width,
        hd: true,
        dpi: dpi(),
        face_alignment: $('#opt-face-align').checked,
        grind_strength: $('#opt-grind').value,
        thin_strength: $('#opt-thin').value,
        whitening_strength: $('#opt-whitening').value,
        brightness_strength: $('#opt-brightness').value,
        contrast_strength: $('#opt-contrast').value,
        sharpen_strength: $('#opt-sharpen').value,
        saturation_strength: $('#opt-saturation').value,
        human_matting_model: $('#opt-matting').value,
        face_detect_model: $('#opt-face').value,
        top_distance_max: $('#opt-top-max').value,
        top_distance_min: $('#opt-top-min').value,
        head_measure_ratio: $('#opt-head-measure').value,
        head_height_ratio: $('#opt-head-height').value,
      },
    });
    state.result = {
      standard: data.image_base64_standard,
      hd: data.image_base64_hd ?? data.image_base64_standard,
    };
    state.layout = null;
    state.watermark = null;
    $('#result-actions').hidden = false;
    $('#watermark-form').hidden = false;
    $('#extras').hidden = true;
    $('#extra-layout').hidden = true;
    $('#extra-watermark').hidden = true;
    setStage('busy', '正在合成底色…');
    await refreshPreview();
  } catch (error) {
    setStage(state.result === null ? 'empty' : 'ready');
    throw error;
  }
}

/** 把透明底图片画到预览区：纯色在本地合成，渐变交给服务端 */
async function paintFigure(kind, transparentUrl) {
  const canvas = $(`#canvas-${kind}`);
  const image = $(`#img-${kind}`);
  if (state.render === 0) {
    drawOnColor(canvas, await loadImage(transparentUrl), state.color);
    canvas.hidden = false;
    image.hidden = true;
    return;
  }
  const data = await callApi('/add_background', {
    fields: {
      input_image_base64: transparentUrl,
      color: state.color,
      render: state.render,
      dpi: dpi(),
    },
  });
  image.src = data.image_base64;
  image.hidden = false;
  canvas.hidden = true;
}

async function refreshPreview() {
  if (state.result === null) {
    return;
  }
  // 连续切换底色时，只接受最后一次请求的结果
  const token = ++previewToken;
  setStage('busy', '正在合成底色…');
  try {
    await Promise.all([
      paintFigure('standard', state.result.standard),
      paintFigure('hd', state.result.hd),
    ]);
    if (token === previewToken) {
      setStage('ready');
    }
  } catch (error) {
    if (token === previewToken) {
      setStage('ready');
    }
    throw error;
  }
}

function schedulePreview() {
  if (state.result === null) {
    return;
  }
  clearTimeout(previewTimer);
  previewTimer = setTimeout(() => {
    refreshPreview().catch(reportError);
  }, 120);
}

/** 当前底色下的标准照（data URL），供排版与水印使用 */
async function compositedStandard() {
  if (state.render === 0) {
    const canvas = $('#canvas-standard');
    drawOnColor(canvas, await loadImage(state.result.standard), state.color);
    return canvasToDataUrl(canvas);
  }
  const data = await callApi('/add_background', {
    fields: {
      input_image_base64: state.result.standard,
      color: state.color,
      render: state.render,
      dpi: dpi(),
    },
  });
  return data.image_base64;
}

async function downloadPhoto(kind) {
  const size = currentSize();
  const data = await callApi('/add_background', {
    fields: {
      input_image_base64: state.result[kind],
      color: state.color,
      render: state.render,
      dpi: dpi(),
      kb: kb(),
    },
  });
  const label = kind === 'hd' ? '高清' : '标准';
  downloadDataUrl(
    data.image_base64,
    `证件照_${size.width}x${size.height}_${label}.${extensionOf(data.image_base64)}`,
  );
  showToast(`已下载${label}照`, 'info');
}

async function makeLayout() {
  const size = currentSize();
  setStage('busy', '正在排版…');
  try {
    const standard = await compositedStandard();
    const data = await callApi('/generate_layout_photos', {
      fields: {
        input_image_base64: standard,
        height: size.height,
        width: size.width,
        dpi: dpi(),
        kb: kb(),
      },
    });
    state.layout = data.image_base64;
    $('#img-layout').src = data.image_base64;
    $('#extra-layout').hidden = false;
    $('#extras').hidden = false;
    showToast('排版照已生成', 'info');
  } finally {
    setStage('ready');
  }
}

async function makeWatermark() {
  setStage('busy', '正在添加水印…');
  try {
    const standard = await compositedStandard();
    const data = await callApi('/watermark', {
      fields: {
        input_image_base64: standard,
        text: $('#wm-text').value,
        size: $('#wm-size').value,
        opacity: $('#wm-opacity').value,
        angle: $('#wm-angle').value,
        color: $('#wm-color').value,
        space: $('#wm-space').value,
        dpi: dpi(),
      },
    });
    state.watermark = data.image_base64;
    $('#img-watermark').src = data.image_base64;
    $('#extra-watermark').hidden = false;
    $('#extras').hidden = false;
    showToast('水印已添加', 'info');
  } finally {
    setStage('ready');
  }
}

// ---------- 通用工具 ----------

function renderToolForm(tool) {
  const form = $('#tool-form');
  form.replaceChildren();
  for (const field of tool.fields) {
    const id = `tool-${field.name}`;
    let control;
    if (field.type === 'select') {
      control = document.createElement('select');
      for (const option of field.options) {
        control.append(new Option(option.label, option.value));
      }
      control.value = field.value;
      markDefault(control);
      markUnavailableModels(control);
    } else if (field.type === 'checkbox') {
      control = document.createElement('input');
      control.type = 'checkbox';
      control.checked = field.value;
    } else {
      control = document.createElement('input');
      control.type = field.type;
      control.value = field.value;
      if (field.min !== undefined) control.min = String(field.min);
      if (field.max !== undefined) control.max = String(field.max);
      if (field.step !== undefined) control.step = String(field.step);
      if (field.maxLength !== undefined) control.maxLength = field.maxLength;
    }
    control.id = id;
    control.name = field.name;

    const label = document.createElement('label');
    if (field.type === 'checkbox') {
      label.className = 'check';
      label.append(control, document.createTextNode(field.label));
    } else {
      const caption = document.createElement('span');
      caption.textContent = field.label;
      label.append(caption, control);
    }
    form.append(label);
  }
}

function collectToolFields(tool) {
  const fields = {};
  for (const field of tool.fields) {
    const control = $(`#tool-${field.name}`);
    fields[field.name] = field.type === 'checkbox' ? control.checked : control.value;
  }
  return fields;
}

function setToolBusy(busy, note = '') {
  const table = $('#tool-table');
  const hasResult = $('#tool-results').childElementCount > 0;
  table.dataset.hasResult = String(hasResult);
  table.dataset.state = busy ? 'busy' : hasResult ? 'ready' : 'empty';
  const busyNote = $('#tool-busy');
  busyNote.textContent = note;
  busyNote.hidden = !busy;
  const button = $('#btn-tool');
  button.disabled = busy || state.toolFile === null;
  button.textContent = busy ? '处理中…' : TOOLS[state.tab].action;
}

function renderToolResults(data) {
  const container = $('#tool-results');
  container.replaceChildren();
  const items = [
    ['image_base64', '结果'],
    ['image_base64_standard', '标准照'],
    ['image_base64_hd', '高清照'],
  ];
  for (const [key, label] of items) {
    const url = data[key];
    if (typeof url !== 'string') {
      continue;
    }
    const figure = document.createElement('figure');
    const image = document.createElement('img');
    image.src = url;
    image.alt = label;
    const caption = document.createElement('figcaption');
    const text = document.createElement('span');
    text.textContent = label;
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'link-button';
    button.textContent = '下载';
    button.addEventListener('click', () =>
      downloadDataUrl(url, `${TOOLS[state.tab].title}.${extensionOf(url)}`),
    );
    caption.append(text, button);
    figure.append(image, caption);
    container.append(figure);
  }
}

async function runTool() {
  const tool = TOOLS[state.tab];
  if (!tool || state.toolFile === null) {
    return;
  }
  setToolBusy(true, '正在处理…');
  try {
    const data = await callApi(tool.endpoint, {
      file: state.toolFile,
      fields: collectToolFields(tool),
    });
    renderToolResults(data);
    showToast(`${tool.title}完成`, 'info');
  } finally {
    setToolBusy(false);
  }
}

// ---------- 导航与状态 ----------

const PANEL_IDS = ['panel-idphoto', 'panel-tool', 'panel-help', 'panel-about'];

function selectTab(tab) {
  state.tab = tab;
  for (const button of $$('.tabs button')) {
    button.setAttribute('aria-selected', String(button.dataset.tab === tab));
  }

  // 证件照制作、六个工具、帮助、关于各占一个面板
  const tool = TOOLS[tab];
  const activePanel = tab === 'idphoto' ? 'panel-idphoto' : tool ? 'panel-tool' : `panel-${tab}`;
  for (const id of PANEL_IDS) {
    $(`#${id}`).hidden = id !== activePanel;
  }
  if (!tool) {
    return;
  }

  $('#panel-tool').setAttribute('aria-labelledby', `tab-${tab}`);
  $('#tool-intro').textContent = tool.intro;
  $('#tool-empty-hint').textContent = tool.hint;
  $('#tool-results').replaceChildren();
  renderToolForm(tool);
  setToolBusy(false);
}

async function checkHealth() {
  const status = $('#model-status');
  const setStatus = (stateName, text) => {
    status.dataset.state = stateName;
    $('.status-text', status).textContent = text;
  };
  try {
    const response = await fetch('/health');
    if (!response.ok) {
      throw new Error(`HTTP ${response.status}`);
    }
    const data = await response.json();
    const matting = Object.entries(data.models?.matting ?? {});
    const face = Object.entries(data.models?.face ?? {});
    state.unavailableModels = new Set(
      [...matting, ...face].filter(([, available]) => !available).map(([name]) => name),
    );
    markUnavailableModels($('#opt-matting'));
    markUnavailableModels($('#opt-face'));
    if (TOOLS[state.tab]) {
      // 健康检查晚于页签切换完成时，重新渲染工具表单以应用可用性标记
      renderToolForm(TOOLS[state.tab]);
    }
    if (typeof data.version === 'string') {
      $('#about-version').textContent = data.version;
    }

    const missing = ['modnet_photographic_portrait_matting', 'hivision_modnet'].filter(
      (model) => !data.models?.matting?.[model],
    );
    if (!data.models?.face?.['retinaface-resnet50']) {
      missing.push('retinaface-resnet50');
    }
    state.modelsReady = missing.length === 0;
    if (state.modelsReady) {
      setStatus('ok', '模型就绪 · MODNet + RetinaFace');
    } else {
      setStatus(
        'error',
        `缺少模型：${missing.join('、')}。运行 npm run download-models 后刷新页面。`,
      );
    }
  } catch {
    state.modelsReady = false;
    setStatus('error', '无法连接服务');
  }
  updateGenerateButton();
}

function init() {
  idphotoZone = setupDropzone({
    root: $('#idphoto-dropzone'),
    input: $('#idphoto-file'),
    empty: $('.dropzone-empty', $('#idphoto-dropzone')),
    preview: $('.dropzone-preview', $('#idphoto-dropzone')),
    thumb: $('#idphoto-thumb'),
    name: $('#idphoto-name'),
    reset: $('#idphoto-reset'),
    onFile: (file) => {
      state.file = file;
      updateGenerateButton();
    },
  });
  toolZone = setupDropzone({
    root: $('#tool-dropzone'),
    input: $('#tool-file'),
    empty: $('.dropzone-empty', $('#tool-dropzone')),
    preview: $('.dropzone-preview', $('#tool-dropzone')),
    thumb: $('#tool-thumb'),
    name: $('#tool-name'),
    reset: $('#tool-reset'),
    onFile: (file) => {
      state.toolFile = file;
      setToolBusy(false);
    },
  });

  initIdPhoto();
  for (const button of $$('.tabs button')) {
    button.addEventListener('click', () => selectTab(button.dataset.tab));
  }
  $('#btn-tool').addEventListener('click', () => runTool().catch(reportError));
  selectTab('idphoto');

  // 支持直接粘贴剪贴板里的图片
  window.addEventListener('paste', (event) => {
    const file = event.clipboardData?.files?.[0];
    if (!file || !file.type.startsWith('image/')) {
      return;
    }
    if (state.tab === 'idphoto') {
      idphotoZone.show(file);
      state.file = file;
      updateGenerateButton();
    } else if (TOOLS[state.tab]) {
      toolZone.show(file);
      state.toolFile = file;
      setToolBusy(false);
    }
  });

  void checkHealth();
}

init();
