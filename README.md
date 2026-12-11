# HivisionIDPhotos · Node.js 版

> ⚡️ [HivisionIDPhotos](https://github.com/Zeyi-Lin/HivisionIDPhotos) 的 Node.js / TypeScript 移植版：轻量级 AI 证件照制作（API 服务 + CLI）。
>
> 原项目由 [Zeyi Lin](https://github.com/Zeyi-Lin) 与 SwanLab 团队开发，采用 Apache-2.0 协议；本项目沿用同一协议，详见 [LICENSE](./LICENSE) 与 [NOTICE](./NOTICE)。

## 特性

- **内置 Web 界面**：浏览器里完成上传、选尺寸与底色、生成、换底预览、下载、排版、水印等全部操作，无需写代码。
- **纯 Node.js 推理**：抠图与人脸检测基于 `onnxruntime-node`，图像处理基于 OpenCV.js（WASM）+ sharp，无需 Python 环境。
- **接口与命令行完全对标上游**：`deploy_api.py` 的 7 个接口、`inference.py` 的 5 种推理模式，参数名与返回结构保持一致，可直接替换。
- **与上游逐像素对齐**：核心链路（解码 → 抠图 → 人脸检测 → 裁剪 → 排版 → 换底）已与 Python 参考实现对拍验证，详见[与上游的一致性](#与上游的一致性)。
- **开箱即用**：一条命令下载模型权重，一条命令启动服务。

## 快速开始

### 环境要求

- Node.js >= 20.11（开发与测试使用 Node 22 / 25）
- Windows / Linux / macOS（x64、arm64 均可）

### 安装

```bash
npm install
```

### 下载模型权重

```bash
# 下载默认组合：MODNet ×2 + RetinaFace（约 155MB）
npm run download-models

# 下载全部模型（含 RMBG-1.4、BiRefNet-v1-lite，约 560MB）
npm run download-models -- --models all

# 只下载指定模型 / 查看可下载列表
npm run download-models -- --models rmbg-1.4
npm run download-models -- --list
```

权重会保存到 `models/matting/` 与 `models/face/` 目录（已被 `.gitignore` 忽略）。

> 各模型的资源占用（与上游一致）：MODNet 约 400MB 内存、毫秒级；RetinaFace 秒级；`birefnet-v1-lite` 需要约 6GB 内存、单张 7 秒以上，建议在 16GB 内存以上的机器上使用。

### 启动服务

端口完全由部署系统通过 `PORT` 环境变量注入，应用没有内置默认端口，未注入时启动即失败。

```bash
# 开发模式（热重载）
PORT=8080 npm run dev

# 生产模式（需先 npm run build）
npm run build
PORT=8080 npm start
```

Windows 下：

```bat
:: cmd
set PORT=8080 && npm start

:: PowerShell
$env:PORT=8080; npm start
```

也可以把 `PORT` 写进项目根目录的 `.env`（进程环境变量优先于 `.env`）。完整的部署准备清单见 [DEPLOY.md](./DEPLOY.md)。

服务启动后：

- stdout 会出现一行 `LISTENING http://127.0.0.1:8080`，表示已监听；
- 打开 <http://127.0.0.1:8080> 即进入 Web 界面；
- `GET /health/live`（存活）、`GET /health/ready`（就绪）、`GET /health`（详情）用于健康检查。

### Web 界面

界面由服务直接提供（`public/` 目录下的静态文件，无构建步骤、不依赖外部 CDN），包含七个页签：

| 页签       | 作用                                                                                                      |
| :--------- | :-------------------------------------------------------------------------------------------------------- |
| 证件照制作 | 上传照片 → 选尺寸与底色 → 生成透明底的标准照与高清照 → 随时切换底色 / 渲染模式 → 下载、生成排版照、加水印 |
| 人像抠图   | 单独调用 `/human_matting`                                                                                 |
| 证件照裁剪 | 单独调用 `/idphoto_crop`                                                                                  |
| 透明图换底 | 单独调用 `/add_background`                                                                                |
| 六寸排版   | 单独调用 `/generate_layout_photos`                                                                        |
| 水印       | 单独调用 `/watermark`                                                                                     |
| 设置 KB    | 单独调用 `/set_kb`                                                                                        |

证件照制作页的交互要点：

- **尺寸**：内置一寸、二寸、各类考试与签证等 17 种预设，也可以自定义像素尺寸；界面会按当前 DPI 换算出毫米尺寸。
- **底色**：六种常用底色加自定义取色。纯色底在浏览器端直接合成，切换底色不需要请求服务端；上下渐变与中心渐变由服务端渲染。
- **美颜**：磨皮、瘦脸、美白、亮度、对比度、锐化、饱和度（0 表示关闭）。
- **高级设置**：人脸旋转对齐、抠图与人脸检测模型、头顶留白、人脸占比、DPI、输出 KB。
- **模型可用性**：权重文件不存在的模型（如未下载的 RMBG-1.4）会在下拉框中置灰并标注「未下载」。
- **下载**：在高级设置里填写「输出 KB」后，下载的文件大小会被精确控制到该值（JPEG）。
- 支持拖拽上传与 `Ctrl + V` 粘贴剪贴板图片。

### 命令行推理

```bash
# 1. 制作证件照（输出 idphoto.png 与 idphoto_hd.png，均为透明底）
npm run dev:cli -- -t idphoto -i tests/fixtures/test0.jpg -o tmp/idphoto.png --height 413 --width 295

# 2. 人像抠图
npm run dev:cli -- -t human_matting -i tests/fixtures/test0.jpg -o tmp/matting.png

# 3. 透明图换底（-c 背景色，-r 0 纯色 / 1 上下渐变 / 2 中心渐变，-k 输出 KB）
npm run dev:cli -- -t add_background -i tmp/idphoto.png -o tmp/idphoto_blue.jpg -c 638cce -r 0 -k 50

# 4. 六寸排版照
npm run dev:cli -- -t generate_layout_photos -i tmp/idphoto_blue.jpg -o tmp/layout.jpg --height 413 --width 295

# 5. 证件照裁剪（输入为已抠图的透明 PNG）
npm run dev:cli -- -t idphoto_crop -i tmp/matting.png -o tmp/crop.png --height 413 --width 295

# 6. 制作证件照并开启美颜（--grind_strength 磨皮、--thin_strength 瘦脸，0 ~ 10）
npm run dev:cli -- -t idphoto -i tests/fixtures/test0.jpg -o tmp/idphoto.png --grind_strength 5 --thin_strength 5
```

构建后可直接使用 `node dist/cli/index.js ...` 或 `npx hivision-idphoto ...`。

## API 接口

所有接口均为 `POST`，使用 `multipart/form-data` 提交；图像可通过 `input_image`（文件）或 `input_image_base64`（base64 字符串，可带 `data:image/xxx;base64,` 前缀）传入，**base64 优先**。除文件外的参数也可以放在查询串中。

成功响应统一为 `{ "status": true, ... }`；失败为 `{ "status": false, "error": { "code", "message", "details"? } }`。

> 与上游一致：人脸数量不等于 1 时返回 **HTTP 200** + `status: false`；其余错误返回对应的 4xx / 5xx 状态码。

| 接口                      | 说明                                     | 输入图像 | 返回字段                                                          |
| :------------------------ | :--------------------------------------- | :------- | :---------------------------------------------------------------- |
| `/idphoto`                | 生成证件照（透明底）                     | RGB      | `image_base64_standard`、`image_base64_hd`（`hd=false` 时不返回） |
| `/human_matting`          | 人像抠图                                 | RGB      | `image_base64`                                                    |
| `/idphoto_crop`           | 证件照裁剪                               | RGBA     | `image_base64_standard`、`image_base64_hd`                        |
| `/add_background`         | 透明图添加背景色                         | RGBA     | `image_base64`                                                    |
| `/generate_layout_photos` | 生成六寸排版照                           | RGB      | `image_base64`                                                    |
| `/watermark`              | 添加水印                                 | RGB      | `image_base64`                                                    |
| `/set_kb`                 | 设置图片 KB 大小                         | RGB      | `image_base64`（JPEG）                                            |
| `/health`（GET）          | 健康检查详情：模型是否就绪、已加载的模型 | —        | `status`、`ready`、`models`、`loadedModels`                       |
| `/health/live`（GET）     | 存活探针                                 | —        | 200 即存活                                                        |
| `/health/ready`（GET）    | 就绪探针                                 | —        | 200 可接入流量；503 未就绪并列出缺失模型                          |

### `/idphoto`

| 参数                                    | 类型  | 默认值                                 | 说明                                                                                                |
| :-------------------------------------- | :---- | :------------------------------------- | :-------------------------------------------------------------------------------------------------- |
| `height` / `width`                      | int   | `413` / `295`                          | 标准照尺寸（1 ~ 10000）                                                                             |
| `human_matting_model`                   | str   | `modnet_photographic_portrait_matting` | 抠图模型：`modnet_photographic_portrait_matting`、`hivision_modnet`、`rmbg-1.4`、`birefnet-v1-lite` |
| `face_detect_model`                     | str   | `retinaface-resnet50`                  | 人脸检测模型：`retinaface-resnet50`、`face_plusplus`（`mtcnn` 会自动回退到 RetinaFace）             |
| `hd`                                    | bool  | `true`                                 | 是否返回高清照                                                                                      |
| `dpi`                                   | int   | `300`                                  | 输出 DPI（1 ~ 2400）                                                                                |
| `face_alignment`                        | bool  | `false`                                | 是否进行人脸旋转矫正                                                                                |
| `whitening_strength`                    | int   | `0`                                    | 美白强度（0 ~ 30）                                                                                  |
| `grind_strength`                        | int   | `0`                                    | 磨皮强度（0 ~ 10）                                                                                  |
| `thin_strength`                         | int   | `0`                                    | 瘦脸强度（0 ~ 10）；需要人脸检测模型提供关键点（RetinaFace 支持）                                   |
| `brightness_strength`                   | float | `0`                                    | 亮度（-100 ~ 100）                                                                                  |
| `contrast_strength`                     | float | `0`                                    | 对比度（-100 ~ 100）                                                                                |
| `sharpen_strength`                      | float | `0`                                    | 锐化（0 ~ 10）                                                                                      |
| `saturation_strength`                   | float | `0`                                    | 饱和度（-100 ~ 100）                                                                                |
| `head_measure_ratio`                    | float | `0.2`                                  | 人脸面积与照片面积的比例                                                                            |
| `head_height_ratio`                     | float | `0.45`                                 | 人脸中心在照片高度上的比例                                                                          |
| `top_distance_max` / `top_distance_min` | float | `0.12` / `0.1`                         | 头顶距照片顶部的比例范围                                                                            |

```bash
curl -X POST "http://127.0.0.1:8080/idphoto" \
  -F "input_image=@tests/fixtures/test0.jpg" \
  -F "height=413" -F "width=295" -F "hd=true" -F "dpi=300"
```

### `/human_matting`

| 参数                  | 类型 | 默认值            | 说明     |
| :-------------------- | :--- | :---------------- | :------- |
| `human_matting_model` | str  | `hivision_modnet` | 抠图模型 |
| `dpi`                 | int  | `300`             | 输出 DPI |

### `/idphoto_crop`

参数为 `/idphoto` 的子集：`height`、`width`、`face_detect_model`、`hd`、`dpi`、`head_measure_ratio`、`head_height_ratio`、`top_distance_max`、`top_distance_min`。输入需为已抠图的透明图（没有透明通道时会按不透明处理）。

### `/add_background`

| 参数     | 类型 | 默认值   | 说明                                            |
| :------- | :--- | :------- | :---------------------------------------------- |
| `color`  | str  | `000000` | 背景色 HEX                                      |
| `render` | int  | `0`      | `0` 纯色、`1` 上下渐变、`2` 中心渐变            |
| `kb`     | int  | 不限制   | 传入后输出 JPEG，并把文件大小精确控制为该 KB 值 |
| `dpi`    | int  | `300`    | 输出 DPI                                        |

### `/generate_layout_photos`

| 参数               | 类型 | 默认值         | 说明         |
| :----------------- | :--- | :------------- | :----------- |
| `height` / `width` | int  | `413` / `295`  | 单张照片尺寸 |
| `kb` / `dpi`       | int  | 不限制 / `300` | 同上         |

### `/watermark`

| 参数         | 类型  | 默认值         | 说明                   |
| :----------- | :---- | :------------- | :--------------------- |
| `text`       | str   | `Hello`        | 水印文本               |
| `size`       | int   | `20`           | 字体大小               |
| `opacity`    | float | `0.5`          | 不透明度（0 ~ 1）      |
| `angle`      | float | `30`           | 旋转角度（度，逆时针） |
| `color`      | str   | `#000000`      | 颜色 HEX               |
| `space`      | int   | `25`           | 水印间距               |
| `kb` / `dpi` | int   | 不限制 / `300` | 同上                   |

### `/set_kb`

| 参数  | 类型 | 默认值 | 说明                          |
| :---- | :--- | :----- | :---------------------------- |
| `kb`  | int  | `50`   | 目标文件大小（KB），输出 JPEG |
| `dpi` | int  | `300`  | 输出 DPI                      |

## 作为库使用

```ts
import { readFile, writeFile } from 'node:fs/promises';
import { createIdPhoto, composeBackground, decodeImage, encodePng } from 'hivision-idphoto-node';

const image = await decodeImage(await readFile('photo.jpg'), 'drop');
const result = await createIdPhoto(image, {
  size: [413, 295],
  mattingModel: 'modnet_photographic_portrait_matting',
  faceDetectModel: 'retinaface-resnet50',
});

await writeFile('idphoto.png', await encodePng(result.standard, 300));
await writeFile(
  'idphoto_blue.jpg',
  (await composeBackground(result.standard, { color: '638cce' })).buffer,
);
```

## 配置项

通过环境变量或项目根目录的 `.env` 文件配置（参考 [.env.example](./.env.example)）：

| 环境变量                                     | 默认值                            | 说明                                                                          |
| :------------------------------------------- | :-------------------------------- | :---------------------------------------------------------------------------- |
| `PORT`                                       | **无（必填）**                    | 监听端口，必须由部署系统注入；缺失或非法时启动失败（退出码 1）                |
| `HOST`                                       | `0.0.0.0`                         | 监听地址                                                                      |
| `LOG_LEVEL`                                  | `info`                            | `debug` / `info` / `warn` / `error` / `silent`                                |
| `CORS_ORIGIN`                                | `*`                               | 允许跨域的来源，多个用逗号分隔                                                |
| `MAX_UPLOAD_MB` / `MAX_FIELD_MB`             | `20` / `10`                       | 上传文件与表单字段大小上限                                                    |
| `MODELS_DIR`                                 | `./models`                        | 模型权重目录                                                                  |
| `RUN_MODE`                                   | `normal`                          | `beast`：模型常驻内存，二次推理更快；`normal`：每次推理后释放（上游默认行为） |
| `ONNX_EXECUTION_PROVIDERS`                   | `cpu`                             | 推理后端，按顺序尝试，如 `cuda,cpu`；加载失败会自动回退到 CPU                 |
| `ONNX_INTRA_OP_THREADS`                      | `0`                               | 算子内并行线程数，`0` 表示使用默认值                                          |
| `DECODE_ICC`                                 | `ignore`                          | `ignore`：忽略图像内嵌的 ICC 色彩配置（与上游一致）；`convert`：转换到 sRGB   |
| `FACE_PLUS_API_KEY` / `FACE_PLUS_API_SECRET` | 空                                | 使用 `face_plusplus` 人脸检测时必填                                           |
| `WATERMARK_FONT`                             | `assets/fonts/watermark-font.ttf` | 水印字体文件                                                                  |

> 生产环境建议设置 `RUN_MODE=beast`，否则每次请求都要重新加载模型（birefnet-v1-lite 约 224MB）。

## 与上游的一致性

移植时使用上游 Python 版（OpenCV 5.0 + onnxruntime）作为参考实现，对同一张输入（`tests/fixtures/test0.jpg`，内嵌 Adobe RGB 色彩配置）做了逐像素对拍：

| 环节                                  | 结果                             |
| :------------------------------------ | :------------------------------- |
| 图像解码                              | 完全一致                         |
| MODNet 抠图（两个权重）               | 完全一致                         |
| RetinaFace 人脸检测（人脸框、偏转角） | 完全一致                         |
| 裁剪、标准照、高清照、排版参数        | 完全一致                         |
| 换底（纯色 / 上下渐变 / 中心渐变）    | 完全一致                         |
| 六寸排版照                            | 完全一致                         |
| 美白、亮度、对比度                    | 完全一致                         |
| hivision_modnet 的孔洞修补            | 约 0.1% 的 alpha 像素相差 ≤ 4 级 |
| 锐化                                  | 约 0.24% 的像素相差 1 级         |
| 饱和度                                | 部分像素相差 1 ~ 3 级            |
| 人脸旋转对齐                          | 15 个像素相差 1 级               |
| 磨皮                                  | 44 万像素中 1 个像素相差 2 级    |

存在差异的四个环节都来自 OpenCV.js（WASM）与原生 OpenCV 的实现差别，而不是移植逻辑：

- 孔洞修补：2 像素粗线的 `cvRound` 舍入方式不同（WASM 没有 SSE2），导致轮廓线在个别位置差 1 像素；
- 锐化：`filter2D` 输出饱和时的舍入方式不同；
- 饱和度：`HSV2RGB` 在原生构建中走 SIMD 分支，WASM 走标量分支；
- 人脸对齐：旋转后二次检测的人脸框在第 4 位小数上不同。

这些差异肉眼不可见；上游 Python 版在不同 CPU 架构（x86 / ARM）上同样会出现类似差别。

> **未对拍的两条路径**：`rmbg-1.4`（权重托管在 Hugging Face，测试环境无法下载）与 `birefnet-v1-lite`（推理需要约 6GB 内存，测试机内存不足）没有与参考实现做逐像素对比。两者共用的 PIL 兼容重采样实现（`src/image/pil-resize.ts`）有单元测试覆盖，模型加载与预处理能够正常运行，但结果一致性尚未验证。

## 与上游的差异

| 项目                           | 上游 Python 版             | Node.js 版                                                                                 |
| :----------------------------- | :------------------------- | :----------------------------------------------------------------------------------------- |
| 监听端口                       | 固定 8080（uvicorn）       | 由 `PORT` 环境变量注入，没有默认值                                                         |
| 人脸检测默认模型               | MTCNN（`mtcnn-runtime`）   | RetinaFace（Node 生态没有 MTCNN 的等价实现）；传入 `mtcnn` 会自动回退并打印告警            |
| `mnn_hivision_modnet` 抠图模型 | 支持                       | 不支持（依赖 MNN 引擎），传入会返回 400                                                    |
| 图像编解码                     | OpenCV（`imdecode` / PIL） | sharp（libvips）。PNG 的 DPI 写入 pHYs，JPEG 写入 EXIF 分辨率；JPEG 体积会与 PIL 略有不同  |
| ICC 色彩配置                   | 忽略                       | 默认同样忽略；可通过 `DECODE_ICC=convert` 启用转换                                         |
| 参数校验                       | 基本不校验                 | 使用 zod 做类型与边界校验，非法参数返回 400 与字段明细                                     |
| 未知模型名                     | 回退到默认模型             | 返回 400，避免误用                                                                         |
| data URL 前缀                  | 始终为 `data:image/png`    | 按实际格式返回 `image/png` 或 `image/jpeg`                                                 |
| 3 位 HEX 颜色                  | `fff` → (15, 15, 15)       | 保持一致（未做 CSS 式展开）                                                                |
| 磨皮                           | 已实现但未接入主流程       | 已移植并接入（`grind_strength`），算法与上游逐算子对应                                     |
| 瘦脸                           | 需要 68 点关键点，未接入   | 已移植并接入（`thin_strength`）；算法与上游一致，关键点改用 RetinaFace 的 5 点加人脸框近似 |
| 演示界面                       | Gradio（`app.py`）         | 内置 Web 界面（`public/`，由 API 服务直接提供），覆盖全部 7 个接口                         |

## 项目结构

```
src/
├── config.ts              # 环境变量解析与校验
├── errors.ts              # 统一错误体系
├── logger.ts              # 结构化日志
├── types.ts               # 参数、结果、上下文类型
├── image/                 # 图像层：RGBA 表示、OpenCV 封装、编解码、换底、水印、KB 控制
├── matting/               # 抠图：MODNet / RMBG / BiRefNet、孔洞修补、ONNX 会话管理
├── face/                  # 人脸检测：RetinaFace（先验框 / 解码 / NMS）、Face++
├── beauty/                # 美颜：磨皮、瘦脸、美白 LUT、亮度 / 对比度 / 锐化 / 饱和度
├── core/                  # 核心流程：IDCreator、裁剪调整、排版计算、旋转矫正
├── services/              # 业务编排（API 与 CLI 共用）
├── server/                # Fastify 服务：路由、参数校验、错误处理、静态资源
└── cli/                   # 命令行入口
public/                    # Web 界面（HTML / CSS / 原生 ES 模块，无构建步骤）
scripts/download-models.ts # 模型权重下载
tests/                     # 单元测试与集成测试
DEPLOY.md                  # 部署准备清单（Node.js + Windows）
```

## 开发

```bash
npm run lint        # ESLint
npm run typecheck   # TypeScript 类型检查
npm run check:ui    # 前端脚本语法检查
npm test            # 单元测试 + 集成测试（未下载模型时自动跳过需要模型的用例）
npm run verify      # 依次执行以上四项
npm run build       # 编译到 dist/
npm run format      # Prettier 格式化
```

## Docker 部署

```bash
# 先在宿主机下载模型到 ./models（或把权重文件拷进去）
npm run download-models

# 端口必须显式传入
PORT=8080 docker compose up -d --build
```

镜像基于 `node:22-bookworm-slim`，模型目录通过卷挂载到 `/app/models`。

## 作者与仓库

- 作者：徐鹏 <10853913@qq.com>
- 仓库：<https://github.com/fogyisland/hivisionphotowithNODEJS>
- 许可证：Apache-2.0（沿用上游项目 [Zeyi-Lin/HivisionIDPhotos](https://github.com/Zeyi-Lin/HivisionIDPhotos)）

## 致谢

- [HivisionIDPhotos](https://github.com/Zeyi-Lin/HivisionIDPhotos) —— 本项目的算法与流程来源
- [MODNet](https://github.com/ZHKKKe/MODNet)、[RMBG-1.4](https://huggingface.co/briaai/RMBG-1.4)、[BiRefNet](https://github.com/ZhengPeng7/BiRefNet)、[RetinaFace](https://github.com/deepinsight/insightface) —— 模型权重
- [OpenCV.js](https://docs.opencv.org/5.x/opencv.js)、[onnxruntime-node](https://onnxruntime.ai/docs/get-started/with-javascript.html)、[sharp](https://sharp.pixelplumbing.com/)、[Fastify](https://fastify.dev/) —— 运行时依赖
