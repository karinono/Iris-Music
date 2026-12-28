<p align="center">
  <img src="./src/assets/icon.png" width="112" height="112" alt="Iris Music Logo" />
</p>

<h1 align="center">Iris Music</h1>

<p align="center">
  <b>纯净、轻盈、随光律动的 Windows 桌面音乐播放器</b><br/>
  <i>A pure, luminous, glassmorphic Windows desktop music player with 10 audio visualizers &amp; 7 desktop lyrics themes.</i>
</p>

<p align="center">
  Crafted by <b>Karin Ono</b> · v1.0.0 · Bilingual UI (中文 / English)
</p>

---

## ✨ 核心亮点 / Key Features

### 🎵 本地无损音乐库 / Local Lossless Library
- 支持 `FLAC / MP3 / WAV / M4A / OGG / OPUS / AAC`，跨盘符递归扫描导入；
- **智能乱码修复**：自动识别并修复老旧 MP3/FLAC 的 GBK/GB18030 标签乱码，支持一键对调歌名与歌手；
- **多源联网搜词与补封面**：内置 4 源在线歌词搜索（网易云 / QQ 音乐 / 酷狗 / LRCLIB）与 3 源高清专辑封面自动匹配，支持保存同目录 `.lrc` 与手动微调时间偏移；
- **10 段实时均衡器（EQ）**：内置原声 / 流行 / 摇滚 / 人声 / 重低音 / 古典 / 电音预设与自定义调节。

### 🌐 多平台生态与无损下载 / Multi-Platform & Lossless Download
- **网易云音乐 / QQ 音乐 / Bilibili 音乐 / YouTube Music**：支持免登录探索与官方扫码登录同步个人歌单；
- **洛雪自定义音源（`.js`）沙盒引擎**：兼容常见洛雪自定义音源脚本，即插即用；
- **无损封装下载管理**：自动写入专辑封面、标签元数据与同目录 `.lrc` 歌词并自动入库。

### 🎨 10 套播放视觉舞台 + 全屏沉浸模式 / 10 Visualizers & Immersive Mode
在播放页右上角点击视觉按钮即可弹出快捷选择面板，所有特效均支持一键全屏沉浸模式：
1. **经典封面 / Cover Art**
2. **黑胶唱片 / Vinyl Record**
3. **霓虹光球 / Neon Orb**（流动霓虹球 + 高潮音符爆发 + 全彩流光歌词）
4. **霓虹光条 / Neon Bars**（蓝粉分层已唱/待唱歌词）
5. **流体声波 / Neon Wave**（白芯高亮霓虹灯管频谱 + 镜像倒影）
6. **像素方块 / Pixel Tetris**（网格步进掉落 + 暂停彩色像素 `PAUSE`）
7. **霓虹公路 / Neon Highway**（第一人称复古霓虹公路 + 自动变道音符小车）
8. **花火大会 / Fireworks**（升空像素礼花 + 像素线条顺序熄灭 + 高潮齐射）
9. **太阳系 / Solar System**（3D 近大远小八大行星高精度自转贴图 + 动态渐隐尾迹 + 星云银河 + 每首歌首尾**哈雷彗星**彩蛋）
10. **海底世界 / Ocean World**（写实深海光影、热带鱼、水母、螃蟹贝壳 + 偶尔路过的**抹香鲸大战大王乌贼**）

### 📝 7 套可记忆悬浮桌面歌词 / 7 Desktop Lyrics Themes
- **极客终端**（可自定义荧光色）、**午夜细雨**、**复古游戏机**、**霓虹公路**、**花火大会**、**太阳系（银河绕框）**、**海底鱼缸（3 扇贝气泡 + 写实小海龟）**；
- 支持自由拖拽、8 方向缩放、精准宽高输入、透明度与字体调节、**一键锁定鼠标穿透**，关闭后自动记忆位置与外观。

### 🖥️ 桌面体验细节 / Desktop Polish
- **深色 / 浅色毛玻璃主题** + 内置樱花默认壁纸 + 自由导入自定义图片背景；
- **中 / 英双语界面切换**（外观与设置中一键切换）；
- **系统托盘常驻 + 全局多媒体快捷键**（支持键盘播放/暂停、上一首/下一首，托盘一键开关/解锁桌面歌词）。

---

## 📦 下载与运行 / Download & Installation

- **安装版（推荐）**：双击 `Iris Music Setup 1.0.0.exe`，可自定义安装路径，自动创建桌面快捷方式与开始菜单入口。
- **绿色便携版**：解压 `Iris-Music-v1.0.0-Windows-Portable.zip`，直接双击 `Iris Music.exe` 即可运行。

> **隐私说明 / Privacy Note**：所有个人歌单、本地曲库与第三方平台登录 Cookie 仅保存在您本机 `%APPDATA%\olbyine-desktop\` 目录中，绝不上传第三方服务器。

---

## 🛠️ 本地开发与构建 / Development

```bash
npm install
npm start
```

打包 Windows 版本：
```bash
npm run dist
```

---

## ⚖️ 免责声明 / Disclaimer

本项目仅作为开源本地音乐播放器与个人学习研究工具，不提供任何受版权保护的音频内容存储或分发服务。用户通过自定义音源或登录个人账号获取的音频流，请严格遵守对应平台的服务条款与当地法律法规。

---

## 📄 开源协议与联系 / License & Contact

- **Producer**: Karin Ono (`karinono@proton.me`)
- **License**: [MIT License](./LICENSE) © 2026 Karin Ono
