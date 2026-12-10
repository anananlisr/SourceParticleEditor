# Design System: MeowParticle (Blender Dark × Stitch Taste Standard)

## 1. Visual Atmosphere & Dials
- **Density**: `8 / 10` (Cockpit-Dense — 专业 3D 粒子与模型工作台，紧凑高信息密度但不拥挤)
- **Variance**: `5 / 10` (Asymmetric 3-Quadrant PET Workspace — 右侧超大 3D 视口，左上微缩图网格，左下双栏管线与参数)
- **Motion**: `4 / 10` (Restrained Precision — 120–160ms `cubic-bezier(0.2, 0.8, 0.2, 1)` 硬件加速微交互，无剧场式弹跳)
- **Surface Language**: Blender 5.x 中性炭灰工业风，配合克制的 `4px / 3px / 2px` 精密小圆角与微浮雕/凹槽触感。

## 2. Calibrated Color Palette (Single Neutral Family + Single Accent)
- **Void Seam** (`#141414` / `#181818`) — 工作区最底缝隙与分割槽，永不用纯黑 `#000000`
- **Chrome Bar** (`#1D1D1D`) — 顶部工具栏、底部状态栏与凹陷输入槽
- **Sub Surface** (`#262626` / `#282828`) — 折叠内容区、列表内底、微缩图底槽
- **Panel Charcoal** (`#2F2F2F` / `#303030`) — 主工作区面板
- **Header Strip** (`#383838`) — 折叠分组标题条
- **Control Neutral** (`#474747` → hover `#565656` → active `#3A3A3A`) — 标准交互按钮
- **Whisper Border** (`#3A3A3A` / `rgba(255,255,255,0.08)`) — 1px 精密描边与磨砂玻璃边
- **Singular Accent — Blender Steel Blue** (`#4772B3` → hover `#5680C2` → down `#3B629D`，饱和度 43%) — 主操作按钮、选中态、滑块填充、信息卡左侧 3px 指示条
- **Text Hierarchy**: Primary `#ECECEC` / Secondary `#B4B4B4` / Tertiary `#848484`

## 3. Geometry & Elevation
- **Workspace Panels**: `4px` radius, `1px` crisp border
- **Controls / Inputs / Cards**: `3px` radius
- **Badges / Micro Tags**: `2px` radius
- **Tactile Micro-Bevel**: Buttons carry `inset 0 1px 0 rgba(255,255,255,0.06)` top rim; inputs carry `inset 0 1px 2px rgba(0,0,0,0.38)` recessed depth; viewport HUD overlays use `backdrop-filter: blur(8px)`.

## 4. Anti-Patterns Strictly Banned
- 禁止 AI 霓虹紫/蓝外发光阴影
- 禁止在同一界面混用冷蓝灰与暖炭灰
- 禁止无意义的 12px–16px 膨胀大圆角浪费 3D 工作区面积
- 禁止用大块高饱和色底淹没高密度参数阅读区
