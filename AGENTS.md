# AGENTS.md

杭州西湖实时探索 3D 网页：Vite + TypeScript + three.js 0.187。地理数据在构建期烘焙进 `public/data/`，运行时不访问任何外部网络。

## Setup commands

- 安装依赖：`npm install`
- 开发服务器：`npm run dev`（默认 http://localhost:5173）
- 构建：`npm run build`（产物在 `dist/`）
- 预览构建产物：`npm run preview`
- 单元测试：`npm test`（vitest，当前 68 项）
- 类型检查：`npx tsc --noEmit`（仓库没有 typecheck 脚本）
- 烘焙数据校验：`npm run data:check`
- 端到端验证：`npm run verify`（需先 `npm run build`）

需要 Node.js `^20.19.0 || >=22.12.0`（Vite 8 的要求）。

## Project layout

- `index.html` — 页面入口
- `src/main.ts` — 启动、渲染循环、画质切换、URL 参数
- `src/config.ts`、`src/world.json` — 世界常量与画质档位、坐标原点与世界尺寸
- `src/data/loader.ts` — 烘焙数据的加载与二进制解析
- `src/camera/`、`src/ui/` — 相机控制、侧栏与面板
- `src/world/` — 地形、水面、天空与环境、道路、建筑、植被、地标（`landmarks/`）、历史建筑（`heritage/`）
- `scripts/` — 数据抓取（`fetch-*.mjs`）、烘焙（`bake.mjs` 等）、校验（`check-data.mjs`）、端到端验证（`verify.mjs`）
- `public/data/` — 烘焙产物，运行时唯一的数据来源
- `tests/` — vitest 单元测试
- `data-cache/`、`verification/`、`dist/`、`node_modules/` — 本地产物，已在 `.gitignore`，不入库

## Code style

- TypeScript 严格模式（`tsconfig.json` `strict: true`），ESM（`package.json` `"type": "module"`），运行时依赖只有 three.js
- 仓库没有 ESLint / Prettier 配置：沿用现有写法——2 空格缩进、单引号、分号，注释与提交信息用中文
- 文件头用一两句说明模块职责；注释写"为什么"与形制依据，不复述代码

## Domain conventions

- 坐标系：原点 (30.2375°N, 120.1325°E)，+X 向东、+Z 向南、+Y 向上，单位米
- 运行时只读 `public/data/`；新增数据须经 `scripts/` 的抓取与烘焙流程产出，不要在运行时请求外部网络
- 历史建筑（`src/world/heritage/`）按走廊接管 OSM 轮廓并返回 `taken`，`createBuildings` 据此跳过——每个轮廓只能渲染一次
- 带名历史建筑在 `specs.ts` 里逐栋声明，`basis` 字段必须写明形制依据
- `verify.mjs` 机位带 `veg: false` 时只隐藏植被用于取景，不改产品行为

## Testing instructions

- 单元测试覆盖配置、几何、高度场、环境、解析器、场景构建、地标、历史建筑、相机；新增行为在 `tests/` 下补测试
- 改动 `scripts/` 或 `public/data/` 后跑 `npm run data:check`
- 改动渲染或场景后跑 `npm run verify`（无头 Chrome，路径不在默认位置时用 `CHROME_PATH` 指定；截图输出到 `verification/`）
- 提交前 `npx tsc --noEmit` 与 `npm test` 必须通过

## PR & commit conventions

- 默认分支 `main`，远端 `origin`（GitHub）
- 提交信息用 conventional commits + 中文描述，如 `feat: 西湖 3D 场景首次开源发布`
- 仓库未配置 CI：提交前自行跑完上述检查；推送需用户明确要求

## Security

- 不要提交密钥：`.env*`、`.npmrc`、`*.pem`、`*.key` 等已在 `.gitignore`
- `public/data/` 不属于 MIT 授权范围，包含 OpenStreetMap（ODbL 1.0）与 SRTM 数据；再分发须保留署名并遵循 ODbL
- 页面须常驻显示数据署名（见 README「数据来源与许可」）
