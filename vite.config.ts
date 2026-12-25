import { defineConfig } from 'vite';

// GitHub Pages 项目站点部署在 /ebikeking/ 子路径下：
// 构建时使用相对 base（./），本地开发与 E2E 测试仍使用根路径 '/'。
export default defineConfig(({ command }) => ({
  base: command === 'build' ? './' : '/',
}));
