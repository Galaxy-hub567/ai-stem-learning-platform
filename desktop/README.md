# Orrery Desktop (Tauri v2 轻量桌面端)

## Windows 64 位全量安装包

`desktop/build-full-windows.ps1` 生成 `desktop/dist-full/Orrery-Full-Setup-7.0.2-win-x64.exe`。构建需要 Node.js、已安装项目依赖和 PyInstaller 的 `backend/.venv`，以及 Windows 的 x64 .NET Framework C# 编译器。运行安装包无需另外安装 Python 或 Node.js。它包含网页界面、Python 后端、SQLite、后台任务、PDFium 渲染器与 RapidOCR 中文识别模型（全栈遵循 MIT / Apache-2.0 / BSD 宽松开源协议）。

全量版默认在本机启动，使用系统的 Edge、Chrome 或默认浏览器。数据保存在 `%APPDATA%\Orrery`，升级和卸载保留学习资料。开始菜单里的「Orrery 官网」打开在线版，本机学习数据与在线账号独立保存。外部模型和联网查询需要网络及相应账号或模型配置。

采用 **Tauri v2 (Rust + 系统原生 WebView2 / WKWebView)** 封装 Orrery 前端与本地科学计算后端，相比 Electron (~150 MB+) 安装包体积仅约 **12–20 MB**，启动快、内存占用低，且完全遵循 **MIT / Apache-2.0** 商业友好开源协议。

## 核心桌面端能力

1. **系统级密钥保险箱（OS Keychain）**：
   - 通过 Rust `keyring` crate 直接接入 **Windows Credential Manager / macOS Keychain / Linux Secret Service**。
   - 前端 [`frontend/src/desktopBridge.ts`](../frontend/src/desktopBridge.ts) 自动检测 `window.__TAURI_INTERNALS__`，在桌面端环境下自动将多源模型 API Key 同步加密托管至系统凭据库，Web/PWA 模式下平滑降级零报错。
2. **本地 FastAPI 后端自动拉起与退出清理**：
   - 启动桌面软件时若检测到 `127.0.0.1:8000` 尚未运行，自动拉起同级目录 `backend/.venv` 中的 FastAPI 科学计算服务（SymPy / NumPy RK4 / 化学热力学校验），关闭窗口时自动回收子进程，无僵尸进程残留。
3. **严格 CSP 与静态产物直载**：
   - 生产包直接嵌入 `frontend/dist` 静态产物，无需联网下载前端资源，仅在调用外部大模型 API 时出网。

## Windows 一键打包指南

### 前置依赖（仅首次安装）
1. **Node.js 20+**（当前环境已就绪）
2. **Rust 工具链 (`rustup` + `cargo`)** 与 **Microsoft C++ Build Tools**：
   ```powershell
   winget install Rustlang.Rustup
   ```
   *(Windows 10/11 默认已预装 Microsoft Edge WebView2 Runtime)*

### 运行开发预览或打正式安装包
```powershell
# 开发热重载桌面端窗口
.\desktop\build-desktop.ps1 -Dev

# 生成 Windows .msi / .exe (NSIS) 轻量安装包
.\desktop\build-desktop.ps1
```
打包产物将输出在 `desktop/src-tauri/target/release/bundle/`。
