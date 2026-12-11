/**
 * 界面用到的预设数据。
 *
 * 尺寸与底色取自上游项目的 demo/assets/size_list_CN.csv、color_list_CN.csv。
 */

/** 证件照尺寸（单位 px，按 300 DPI） */
export const SIZE_PRESETS = [
  { name: '一寸', height: 413, width: 295 },
  { name: '小一寸', height: 378, width: 260 },
  { name: '大一寸', height: 567, width: 390 },
  { name: '二寸', height: 626, width: 413 },
  { name: '小二寸', height: 531, width: 413 },
  { name: '五寸', height: 1499, width: 1050 },
  { name: '教师资格证', height: 413, width: 295 },
  { name: '国家公务员考试', height: 413, width: 295 },
  { name: '初级会计考试', height: 413, width: 295 },
  { name: '英语四六级考试', height: 192, width: 144 },
  { name: '计算机等级考试', height: 567, width: 390 },
  { name: '研究生考试', height: 709, width: 531 },
  { name: '社保卡', height: 441, width: 358 },
  { name: '电子驾驶证', height: 378, width: 260 },
  { name: '美国签证', height: 600, width: 600 },
  { name: '日本签证', height: 413, width: 295 },
  { name: '韩国签证', height: 531, width: 413 },
];

/** 常用底色 */
export const COLOR_PRESETS = [
  { name: '蓝色', hex: '628bce' },
  { name: '白色', hex: 'ffffff' },
  { name: '红色', hex: 'd74532' },
  { name: '深蓝色', hex: '4b6190' },
  { name: '浅灰色', hex: 'f2f0f0' },
  { name: '黑色', hex: '000000' },
];

/** 底色渲染模式 */
export const RENDER_MODES = [
  { value: 0, label: '纯色' },
  { value: 1, label: '上下渐变' },
  { value: 2, label: '中心渐变' },
];

export const MATTING_MODELS = [
  { value: 'modnet_photographic_portrait_matting', label: 'MODNet 官方权重' },
  { value: 'hivision_modnet', label: 'Hivision MODNet（纯色换底优化）' },
  { value: 'rmbg-1.4', label: 'RMBG-1.4' },
  { value: 'birefnet-v1-lite', label: 'BiRefNet-v1-lite（需 6GB 内存）' },
];

export const FACE_MODELS = [
  { value: 'retinaface-resnet50', label: 'RetinaFace' },
  { value: 'face_plusplus', label: 'Face++（联网）' },
];

const dpiField = {
  name: 'dpi',
  label: 'DPI',
  type: 'number',
  value: 300,
  min: 1,
  max: 2400,
  step: 1,
};
const kbField = {
  name: 'kb',
  label: '输出 KB（可不填）',
  type: 'number',
  value: '',
  min: 1,
  max: 102400,
  step: 1,
};
const heightField = {
  name: 'height',
  label: '高（px）',
  type: 'number',
  value: 413,
  min: 1,
  max: 10000,
  step: 1,
};
const widthField = {
  name: 'width',
  label: '宽（px）',
  type: 'number',
  value: 295,
  min: 1,
  max: 10000,
  step: 1,
};

/**
 * 通用工具定义：界面根据 fields 自动生成表单，提交到 endpoint。
 */
export const TOOLS = {
  matting: {
    title: '人像抠图',
    action: '开始抠图',
    endpoint: '/human_matting',
    intro: '上传一张照片，得到透明底的人像图。',
    hint: '结果会显示在棋盘格背景上，可以直接下载。',
    fields: [
      {
        name: 'human_matting_model',
        label: '抠图模型',
        type: 'select',
        options: MATTING_MODELS,
        value: 'hivision_modnet',
      },
      dpiField,
    ],
  },
  crop: {
    title: '证件照裁剪',
    action: '开始裁剪',
    endpoint: '/idphoto_crop',
    intro: '上传已经抠好图的透明 PNG，按证件照规格裁剪出标准照和高清照。',
    hint: '裁剪结果会显示在这里。',
    fields: [
      heightField,
      widthField,
      {
        name: 'face_detect_model',
        label: '人脸检测',
        type: 'select',
        options: FACE_MODELS,
        value: 'retinaface-resnet50',
      },
      { name: 'hd', label: '同时输出高清照', type: 'checkbox', value: true },
      dpiField,
    ],
  },
  background: {
    title: '透明图换底',
    action: '合成背景',
    endpoint: '/add_background',
    intro: '上传透明 PNG，合成纯色或渐变背景。',
    hint: '合成结果会显示在这里。',
    fields: [
      { name: 'color', label: '背景色', type: 'color', value: '#628bce' },
      {
        name: 'render',
        label: '渲染模式',
        type: 'select',
        options: RENDER_MODES.map((mode) => ({ value: String(mode.value), label: mode.label })),
        value: '0',
      },
      kbField,
      dpiField,
    ],
  },
  layout: {
    title: '六寸排版',
    action: '生成排版照',
    endpoint: '/generate_layout_photos',
    intro: '上传一张证件照（建议先换好底色），生成六寸排版照。',
    hint: '排版照会显示在这里。',
    fields: [heightField, widthField, kbField, dpiField],
  },
  watermark: {
    title: '水印',
    action: '添加水印',
    endpoint: '/watermark',
    intro: '上传一张照片，叠加斜向重复的文字水印。',
    hint: '带水印的照片会显示在这里。',
    fields: [
      { name: 'text', label: '水印文字', type: 'text', value: '仅供办理使用', maxLength: 200 },
      { name: 'size', label: '字体大小', type: 'number', value: 20, min: 1, max: 2000, step: 1 },
      {
        name: 'opacity',
        label: '不透明度（0 ~ 1）',
        type: 'number',
        value: 0.5,
        min: 0,
        max: 1,
        step: 0.05,
      },
      {
        name: 'angle',
        label: '角度（度）',
        type: 'number',
        value: 30,
        min: -360,
        max: 360,
        step: 1,
      },
      { name: 'color', label: '颜色', type: 'color', value: '#000000' },
      { name: 'space', label: '间距', type: 'number', value: 25, min: 0, max: 5000, step: 1 },
      kbField,
    ],
  },
  setkb: {
    title: '设置 KB',
    action: '压缩到指定大小',
    endpoint: '/set_kb',
    intro: '上传一张照片，把文件大小精确控制到指定的 KB 值（输出 JPEG）。',
    hint: '压缩结果会显示在这里。',
    fields: [
      { name: 'kb', label: '目标 KB', type: 'number', value: 50, min: 1, max: 102400, step: 1 },
      dpiField,
    ],
  },
};
