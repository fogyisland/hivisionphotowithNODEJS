# 部署准备清单（Node.js + Windows）

> 本文面向部署系统：说明运行本服务需要准备哪些环境、端口如何对接、如何验收。
> 端口完全由部署系统通过环境变量注入，应用内部没有默认端口。

## 1. 运行环境

| 项目        | 要求                                                              | 备注                                     |
| :---------- | :---------------------------------------------------------------- | :--------------------------------------- |
| 操作系统    | Windows Server 2019 及以上，或 Windows 10 1809 及以上，x64        | arm64 未验证                             |
| Node.js     | ≥ 20.11.0，64 位（推荐 22 LTS）                                   | `node -v` 验证；需在 PATH 中             |
| npm         | ≥ 10                                                              | 随 Node.js 安装                          |
| VC++ 运行库 | Visual C++ Redistributable 2015–2022（x64）                       | `onnxruntime-node` 的原生模块需要        |
| 磁盘        | 源码与依赖约 500 MB；模型权重 155 MB（默认组合）至 560 MB（全部） |                                          |
| 内存        | 默认模型常驻约 500 MB（`RUN_MODE=beast`）                         | `birefnet-v1-lite` 需约 6 GB，不建议部署 |
| 外网        | 安装依赖（npm）与下载模型（GitHub Releases）需要                  | 离线环境见 2.2                           |

## 2. 部署步骤

### 2.1 标准流程

```bat
npm ci                      :: 按 package-lock.json 安装依赖
npm run download-models     :: 下载默认模型（MODNet ×2 + RetinaFace）
npm run build               :: 编译 TypeScript 到 dist/
npm start                   :: 启动服务（等价于 node dist/server/main.js）
```

启动前必须注入 `PORT`，否则服务会立即退出（见 4.1）。

### 2.2 离线环境

- **依赖**：在有网机器上执行 `npm ci`，把 `node_modules/` 与源码一起拷贝（需同平台、同 Node.js 主版本）。
- **模型**：在有网机器上执行 `npm run download-models`，拷贝 `models/` 目录；或用 `MODELS_DIR` 指向已有的权重目录。

### 2.3 启动方式

```bat
:: cmd
set PORT=8090 && npm start

:: PowerShell
$env:PORT=8090; npm start
```

也可以直接运行 `node dist/server/main.js`，由部署系统注入环境变量。

长期运行时用服务管理器托管。NSSM 示例：

```bat
nssm install HivisionIDPhotos "C:\Program Files\nodejs\node.exe" "D:\app\dist\server\main.js"
nssm set HivisionIDPhotos AppDirectory D:\app
nssm set HivisionIDPhotos AppEnvironmentExtra PORT=8090 RUN_MODE=beast LOG_LEVEL=info
nssm set HivisionIDPhotos AppStdout D:\app\logs\stdout.log
nssm set HivisionIDPhotos AppStderr D:\app\logs\stderr.log
nssm set HivisionIDPhotos AppStopMethodConsole 15000
nssm start HivisionIDPhotos
```

## 3. 环境变量

进程环境变量优先于项目根目录下的 `.env` 文件（`.env` 仅在变量未被注入时生效）。

| 变量                                         | 必填   | 默认值                            | 说明                                                        |
| :------------------------------------------- | :----- | :-------------------------------- | :---------------------------------------------------------- |
| `PORT`                                       | **是** | 无                                | 监听端口，1 ~ 65535 的十进制整数。缺失或非法时启动失败      |
| `HOST`                                       | 否     | `0.0.0.0`                         | 监听地址，默认所有网卡                                      |
| `RUN_MODE`                                   | 否     | `normal`                          | `beast`：模型常驻内存（推荐生产）；`normal`：每次推理后释放 |
| `LOG_LEVEL`                                  | 否     | `info`                            | `debug` / `info` / `warn` / `error` / `silent`              |
| `MODELS_DIR`                                 | 否     | `<项目根>/models`                 | 模型权重目录，支持绝对路径                                  |
| `DECODE_ICC`                                 | 否     | `ignore`                          | 输入图像内嵌 ICC 配置的处理：`ignore` 或 `convert`          |
| `ONNX_EXECUTION_PROVIDERS`                   | 否     | `cpu`                             | 推理后端，按顺序尝试；加载失败自动回退到 CPU                |
| `ONNX_INTRA_OP_THREADS`                      | 否     | `0`                               | 算子内并行线程数，`0` 为运行时默认值                        |
| `MAX_UPLOAD_MB`                              | 否     | `20`                              | 上传文件大小上限                                            |
| `MAX_FIELD_MB`                               | 否     | `10`                              | 表单字段大小上限（base64 走字段）                           |
| `CORS_ORIGIN`                                | 否     | `*`                               | 允许跨域的来源，多个用逗号分隔                              |
| `FACE_PLUS_API_KEY` / `FACE_PLUS_API_SECRET` | 否     | 空                                | 仅使用 Face++ 人脸检测时需要                                |
| `WATERMARK_FONT`                             | 否     | `assets/fonts/watermark-font.ttf` | 水印字体文件                                                |

## 4. 端口对接方式

### 4.1 约定

1. 应用只在启动时读取一次 `PORT`，**没有内置默认端口**。
2. `PORT` 缺失或非法时：向 stderr 输出一行 `配置错误：…`，以**退出码 1** 结束，不监听任何端口。
3. 监听 `HOST:PORT`（`HOST` 默认 `0.0.0.0`）。
4. 监听成功后，向 stdout 输出一行固定格式的启动标志：

   ```
   LISTENING http://127.0.0.1:8090
   ```

   端口取自实际监听结果（`HOST=0.0.0.0` 时地址显示为 `127.0.0.1`），部署系统可据此判断服务已就绪并解析端口。

5. 同一时刻还会输出一行结构化日志：`… [INFO] HivisionIDPhotos API 服务已启动 {"address":"http://127.0.0.1:8090","host":"0.0.0.0","port":8090,…}`。

### 4.2 健康检查

| 用途 | 接口                | 判定                                                                                                           |
| :--- | :------------------ | :------------------------------------------------------------------------------------------------------------- |
| 存活 | `GET /health/live`  | 返回 200 即存活                                                                                                |
| 就绪 | `GET /health/ready` | 200：可接入流量；503：未就绪，响应体 `checks.missingModels` 列出缺失模型、`checks.opencv` 表示图像库是否初始化 |
| 详情 | `GET /health`       | 200，含各模型文件是否存在、已加载的模型、运行模式                                                              |

- 就绪的判定条件：OpenCV.js 已初始化，且 `models/matting/modnet_photographic_portrait_matting.onnx` 与 `models/face/retinaface-resnet50.onnx` 存在。
- 建议参数：存活探针 30 秒间隔、失败阈值 3；就绪探针 10 秒间隔、失败阈值 3；就绪为 503 时不接入流量并告警。

### 4.3 优雅退出

收到 `SIGINT`、`SIGTERM`（Windows 上还有 `SIGBREAK`）后，服务依次：停止接收新请求 → 等待在途请求结束 → 释放模型 → 以**退出码 0** 退出。建议部署系统给 10 ~ 30 秒退出超时后再强制结束。

NSSM 默认发送 Ctrl+C；`taskkill /PID <pid>`（不带 `/F`）也会触发优雅退出。

### 4.4 请求限制

- 上传文件不超过 `MAX_UPLOAD_MB`（默认 20 MB），表单字段不超过 `MAX_FIELD_MB`（默认 10 MB），超出返回 413。
- 业务接口均为 `POST`，`multipart/form-data` 提交；图像可用文件字段 `input_image` 或 base64 字段 `input_image_base64`。

## 5. 验收清单

- [ ] `node -v` ≥ 20.11.0
- [ ] `npm ci` 成功
- [ ] `models/matting/modnet_photographic_portrait_matting.onnx`、`models/face/retinaface-resnet50.onnx` 存在
- [ ] `npm run build` 成功，`dist/server/main.js` 存在
- [ ] 不设置 `PORT` 直接启动：退出码为 1，stderr 有 `配置错误` 提示
- [ ] 注入 `PORT` 后启动：stdout 出现 `LISTENING http://…`
- [ ] `GET /health/live` 返回 200
- [ ] `GET /health/ready` 返回 200
- [ ] `POST /idphoto` 上传一张单人人脸照片：返回 200 且 `status: true`
- [ ] 浏览器打开 `http://<host>:<port>/`：Web 界面可用
- [ ] 发送 Ctrl+C：进程在数秒内退出，退出码 0

## 6. Windows 常见问题

- **端口被占用**：`netstat -ano | findstr :8090` 查出占用进程，在任务管理器中结束。
- **防火墙**：需要在防火墙放行入站端口，否则外部访问不到。
- **内存不足**：不要启用 `birefnet-v1-lite`（约 6 GB）；页面文件保持系统托管。
- **模型下载失败**：`npm run download-models` 自带重试；仍失败时在有网机器下载后拷贝 `models/`。

## 7. 容器部署（可选）

镜像内同样不设默认端口，必须传入 `PORT`：

```bash
docker build -t hivision-idphoto-node .
docker run -d -e PORT=8080 -p 8080:8080 -v ./models:/app/models hivision-idphoto-node
```

或使用 `docker compose`：先在宿主机设置 `PORT`，再执行 `docker compose up -d --build`。
