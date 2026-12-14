# LiveChat

基于 [LiveTalking](https://github.com/lipku/LiveTalking) 的数字人语音对话客户端（Web + Electron）。

- 麦克风采集 → 流式 ASR（FunASR / 腾讯云 / 阿里云 Fun-ASR）→ 文本
- 浏览器直连 OpenAI 兼容大模型（流式）
- 回复逐句发送给 LiveTalking 播报（本地引擎 `/human` 或云服务 `/stream/human`）
- 通过 LLM 首行 `AVATAR:<id>` 在对话中自适应切换形象/动作
- 支持本地 LiveTalking 与云服务两种模式

## 效果演示

[![LiveChat 效果演示](./assets/livechat.png)](https://www.bilibili.com/video/BV1pok6zyEpx/)

▶ [在 B 站观看完整演示视频](https://www.bilibili.com/video/BV1pok6zyEpx/)

## 运行

```bash
cd livechat
npm install
npm run dev          # http://localhost:5180
npm run dev:electron # 桌面端（Vite + Electron）
```

构建：

```bash
npm run build          # Web 产物在 dist/
npm run build:electron # 桌面安装包在 release/
npm run type-check
```

## 使用

1. 打开「系统配置」：
   - **服务连接**：选择本地 LiveTalking（默认 `http://127.0.0.1:8010`）或云服务（API 地址 + Token）。
   - **大模型**：填写 OpenAI 兼容的 Base URL / API Key / 模型名，可点「测试连接」。
   - **ASR**：选择 FunASR / 腾讯云 / 阿里云并填写对应参数。
   - **对话**：编辑人设提示词、记忆轮数、字幕开关。
   - 点击「保存配置」。
2. 在「形象管理」上传/查看形象；在「动作编排」创建含多个可切换角色的编排。
3. 回到「对话控制」：
   - 选择形象或动作编排 → 「连接数字人」。
   - 点击「开始对话」并允许麦克风授权；说出内容后，数字人会依次思考与播报。
   - 数字人播报时说出唤醒词（默认「你好」）可打断。
   - 也可以在右侧输入文字直接发送，便于无麦调试。

## 说明

- 所有配置保存在浏览器 `localStorage`（键名 `livechat.settings.v1`），不会上传到任何服务器；云平台 Token、大模型与 ASR 密钥也仅存在本机。
- 浏览器直连外部服务，需对方允许跨域（LiveTalking 默认开启 CORS）。部分大模型供应商可能不允许浏览器跨域，此时无法「获取模型」或直接对话。
- FunASR 需要另行启动 FunASR websocket 服务（默认端口 10095）。
- 腾讯云 / 阿里云的密钥会下发到浏览器用于建立 WebSocket，请仅在可信设备上使用。

---

| 社区 | 链接 |
|------|------|
| 微信 | wxwubug (加群请备注) |
| X | <https://x.com/livetalking_ai> |
| Telegram | <https://t.me/livetalking> |
| Bilibili | <https://space.bilibili.com/349778507> |
| Youtube | <https://www.youtube.com/@lipku> |


<img src="./assets/qrcode-wechat.jpg" align="middle" />