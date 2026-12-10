# MeowParticle

在 Windows 桌面或浏览器中编辑 Source 粒子系统。界面采用 MeowToon 深色配色与圆角卡片，包含六套预设、七类粒子管线、中文参数说明和实时 3D 预览。

## Windows 桌面版

- **便携单文件版**可直接双击 `release/MeowParticle-便携版.exe`。可单独分发这个 EXE，启动时会临时解包运行环境。
- **绿色目录版**通过 `release/win-unpacked/MeowParticle.exe` 启动。迁移或分发时请复制整个 `win-unpacked` 目录，保留 DLL、资源与许可证。
- 两种版本均自带 Electron。启动后会打开桌面窗口，本地资源服务使用随机回环端口。重复启动会聚焦已有窗口，关闭最后一个窗口后服务退出。`F12` 或 `Ctrl+Shift+I` 切换开发者工具。
- 「本地粒子库」默认位于启动的 EXE 旁的 `particle_library`。首次打开粒子库会创建五个分类。目录不可写时使用当前用户应用数据目录下的 `particle_library`，实际位置可从粒子库查看。备份或搬迁时复制整个库目录，包括隐藏的元数据文件。以只读方式挂载的外部粒子文件夹需要另行备份，复制导入的文件已包含在库中。

## 浏览器版启动

双击 **启动编辑器.cmd**。脚本检查 Node.js 和项目依赖，启动本地编辑器，并在两秒后打开浏览器。首次使用时，如果缺少依赖，请在项目目录运行 `npm install`。

也可在项目目录执行 `npm run dev -- --port 5173 --strictPort`，再访问 `http://localhost:5173`。

## 编辑和预览

- 从工具栏选择预设，或用「打开 PCF」导入二进制粒子文件。左栏可新建空白系统，并维护系统和模块的顺序、启用状态与子系统引用。
- 单击模块打开右侧检视器。中文、英文原键名、作用说明均可搜索。滑动参数可在预览中即时更新，初始化参数在新粒子出生时生效。
- 拖动视口旋转镜头，滚轮缩放。播放区支持单步、循环、倍速、CP0 运动路径及 CP0/CP1 坐标。
- 按 **空格**播放或暂停，按 **R** 重新发射。编辑历史使用 **Ctrl+Z** 撤销、**Ctrl+Y** 重做。输入框聚焦时保留输入控件的快捷键。

## 本机 GMod 资源与导出

- 在「游戏目录」填入包含 `particles` 和 `materials` 的 `garrysmod` 目录。可同时指定一个已存在的自定义导出目录。设置随本地服务进程生效。
- 「本机 GMod PCF」和「浏览本机贴图」直接读取散装文件及已挂载的 Source VPK v1/v2。散装文件优先，列表显示磁盘或包名。游戏目录弹窗可查看挂载清单。
- 「导出 PCF」下载二进制文件。相邻的下拉按钮可将文件写入游戏的 `particles` 或已配置的导出目录，支持相对路径。写入前需确认是否允许覆盖同名文件。
- 「导入 / 导出 JSON」支持往返编辑器导出的 DMX JSON。程序化贴图和上传贴图用于预览。导出到游戏时请在材质字段使用游戏能解析的 VMT 路径。
- 浏览器预览基于已支持的起源算子。扩展模块和部分宿主属性保留其数据，实际效果以 GMod 为准。

## 验证

运行 `npm run test` 执行测试，运行 `npm run build` 生成生产构建。

## 重新打包 Windows x64

在项目目录安装开发依赖后运行 `npm run pack:exe`。此命令会构建前端、使用 esbuild 编译 `dist-electron/main.cjs`，然后用 electron-builder 生成上述两种产物。仅需编译桌面代码时使用 `npm run build:electron`。

打包脚本从本机 Electron 缓存查找 `electron-v44.3.0-win32-x64.zip`，并用 Electron npm 包提供的 SHA-256 校验。首次安装时，也可在 PowerShell 中显式指定已有的 ZIP。

```powershell
$env:SPE_ELECTRON_ZIP = 'D:\cache\electron-v44.3.0-win32-x64.zip'
$env:ELECTRON_SKIP_BINARY_DOWNLOAD = '1'
npm install --no-package-lock
npm run pack:exe
```

首次打包需要取得 electron-builder 的 Windows 工具。工具缓存位于本项目的 `node_modules/.cache/spe-desktop`。重新打包前请关闭正在使用的桌面版。

