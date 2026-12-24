<p align="center">
  <img src="./assets/readme/hero.svg" width="100%" alt="DyHub：把抖音直播弹幕收成一种统一事件 DanmakuEvent，再通过 WebSocket、SSE 和 Webhook 分发出去。两个采集内核是浏览器 CDP 与轻量直连。">
</p>

DyHub 是抖音直播弹幕的采集与分发中台。浏览器内核和轻量内核产出同一种 `DanmakuEvent`，弹幕墙、弹幕游戏、AI 助理和数据看板只接 WebSocket、SSE 或 Webhook。抖音改协议，消费端不用改。

<p>
  <img alt="License" src="https://img.shields.io/badge/License-MIT-2B8EC4?style=flat-square" />
  <img alt="Node.js" src="https://img.shields.io/badge/Node.js-%E2%89%A520-339933?style=flat-square&logo=node.js&logoColor=white" />
  <img alt="GitHub Stars" src="https://img.shields.io/github/stars/ymstar/dyhub?style=flat-square" />
</p>

## 跑起来是什么样

控制台同时管账号、房间和事件流。左侧连接直播间，右侧按类型看弹幕、礼物、进场、点赞和关注。

<p align="center">
  <img src="./docs/screenshots/console-monitor.png" width="100%" alt="DyHub 控制台实时监控：左侧是账号和已连接房间，右侧是带时间的弹幕与关注事件">
</p>

对接页给出三条通道的地址和示例，也可以在页面里直接试推送。

<p align="center">
  <img src="./docs/screenshots/console-docs.png" width="100%" alt="DyHub 对接演示：WebSocket、SSE、Webhook 的地址、示例代码，以及页面内的实时测试">
</p>

## 数据怎么走

<p align="center">
  <img src="./assets/readme/flow.svg" width="100%" alt="数据流：浏览器内核与轻量内核进入同一管道，经归一化、去重和事件总线，分成 WebSocket、SSE 和 Webhook。控制面不在主数据流上。">
</p>

两条内核都先变成同一种原始消息，再译成 `DanmakuEvent`。房间号用你连接时填的 web_rid，不用消息体里的内部房间号，所以房间管理和订阅过滤是同一个 id。

生产环境用默认的浏览器内核。轻量内核没有浏览器进程，连接更快，但签名脚本跟不上抖音变更时会失效，随时可以切回 `browser`。

## 先接上一个房间

需要 Node.js ≥ 20。浏览器内核还需要本机的 Chrome 或 Chromium（macOS、Windows 装 Chrome 即可；Linux 用 `DYHUB_CHROME` 指向 Chromium）。

```bash
npm install
npm run build && npm start
```

```bash
open http://localhost:8757

curl -X POST http://localhost:8757/api/rooms/connect \
  -H 'Content-Type: application/json' \
  -d '{"roomId":"708764876300"}'
```

不想在宿主机装浏览器，用 Docker。镜像里已经有 Chromium 和中文字体：

```bash
docker compose up -d --build
```

控制台左侧可以同时连多个房间，用「查看房间」在混流和单房间之间切换。

### 选哪个内核

| | 浏览器内核（默认） | 轻量内核 |
| --- | --- | --- |
| 原理 | 真实 Chrome 打开直播间，CDP 旁观 wss 帧 | 纯代码直连 wss，自己签名、心跳和 ack |
| 稳定性 | 高，页面跟着抖音页面走 | 中，依赖内置签名脚本 |
| 抗风控 | 强，完整浏览器指纹，旁观不发业务请求 | 弱，数据中心或容器 IP 更容易被拦 |
| 资源 | 大约 200MB 内存 / 房间 | 大约 20MB / 房间，没有浏览器进程 |
| 连接 | Chrome 冷启动加页面加载，大约 3–15 秒 | 秒级 |
| 适合 | 长期采集、本机或桌面部署 | 机器小、要快速验证、短期采集 |

```bash
DYHUB_COLLECTOR=lightweight npm run dev   # 轻量内核
DYHUB_COLLECTOR=browser npm start         # 浏览器内核，可省略
```

轻量内核被风控时，用 `DYHUB_COOKIE` 注入从浏览器复制的 Cookie，或直接改回 `browser`。礼物事件只有登录态才推，游客态拿不到，见 [Cookie 配置指南](docs/cookie-guide.md)。

Docker Compose 在 `environment` 里加 `DYHUB_COLLECTOR: lightweight`。`docker run` 则加 `-e DYHUB_COLLECTOR=lightweight`。

无头浏览器需要一次点击才会拉起播放器、建立弹幕连接，程序里已经处理。

### 环境变量

| 变量 | 说明 | 默认 |
| --- | --- | --- |
| `DYHUB_PORT` | 管理端口 | `8757` |
| `DYHUB_HOST` | 监听地址 | `0.0.0.0` |
| `DYHUB_CHROME` | Chrome / Chromium 路径 | 自动探测 |
| `DYHUB_HEADED` | 设为 `1` 或 `true` 才打开有头浏览器 | 无头 |
| `DYHUB_COLLECTOR` | `browser` 或 `lightweight` | `browser` |
| `DYHUB_COOKIE` | 浏览器复制的 Cookie。用于礼物事件，以及绕过容器 IP 风控 | 无，游客态 |
| `DYHUB_CHAT_INTERVAL_MS` | 同一房间两条发送弹幕的最小间隔（毫秒） | `3000` |

## 接到你的程序

三条通道看到的是同一种 JSON。`roomId` 选填，不传就是全部房间。`types` 选填，逗号分隔。加上 `roomStatus` 就能知道正在连、开播、下播、出错或停止，不用轮询管理接口。

### WebSocket

```js
const ws = new WebSocket('ws://localhost:8757/ws?roomId=708764876300&types=chat,gift,member');

ws.onmessage = (m) => {
  const ev = JSON.parse(m.data);
  if (ev.type === '__hello') return;
  console.log(ev.user?.nickname, ev.data?.content ?? ev.type);
};
```

### SSE

```js
const es = new EventSource('http://localhost:8757/api/events?types=chat,gift');

es.onmessage = (e) => {
  console.log(JSON.parse(e.data));
};
```

### Webhook

```bash
curl -X POST http://localhost:8757/api/webhooks \
  -H 'Content-Type: application/json' \
  -d '{"roomId":"708764876300","url":"https://your-server/hook","secret":"your-secret"}'
```

事件 POST 到你的地址，签名在 `X-DyHub-Signature: sha256=<HMAC-SHA256(secret, body)>`。

## 事件长什么样

下面是字段示例，不是某一次真实推送：

```json
{
  "id": "7681626144000791846",
  "roomId": "708764876300",
  "platform": "douyin",
  "type": "chat",
  "ts": 1788517960528,
  "receivedAt": 1788517960528,
  "user": {
    "id": "101652211600",
    "nickname": "观众甲",
    "avatar": "https://p3.douyinpic.com/aweme/100x100/...",
    "secUid": "MS4wLjAB...",
    "payLevel": 23,
    "fansClub": { "name": "甄选", "level": 12, "status": 1, "anchorId": "..." },
    "badges": ["V年", "粉丝团等级12级勋章"]
  },
  "data": { "content": "这条弹幕的文本" }
}
```

`user.payLevel` 是财富等级，`user.fansClub` 是粉丝团名称和等级。消息里没有就缺省；没加入粉丝团就没有 `fansClub`。粉丝团一般是本场主播的，可以用 `anchorId` 核对。`user.badges` 是昵称旁的勋章：月会员记为 `V`，年会员记为 `V年`，其余用勋章文字。没有勋章就没有这个字段。

| type | 含义 | data 里常用的字段 |
| --- | --- | --- |
| `chat` | 弹幕，含会员表情和大表情 | `content` / `parts` / `sticker` |
| `gift` | 礼物，需要登录态 | `giftName` / `diamondCount` / `repeatCount` / `comboCount` / `groupCount` / `repeatEnd` / `groupId` / `combo` |
| `member` | 进场 | `memberCount` |
| `like` | 点赞 | `count` / `total` |
| `follow` | 关注 | `action` |
| `room` | 直播间统计 | `total` / `popularity` / `totalUser` |
| `roomStatus` | 房间状态 | `status`（connecting / live / closed / error / stopped）/ `message` |
| `unknown` | 没认出的消息，原样透传 | `method` |

表情：`content` 里常见 `[比心]` 这种占位。有富文本时优先按 `parts` 的顺序渲染，每一段是 `{ "type": "text", "text" }`、`{ "type": "emote", "url", "name" }` 或 `{ "type": "mention", "text": "@昵称", "userId" }`。整条是一张大表情时仍是 `chat`，`sticker` 为 `true`，`content` 只是文字替代。表情图在抖音 CDN 上，图片标签要加 `referrerpolicy="no-referrer"`。

礼物：同一次送礼会推多条，`msgId` 不同、`groupId` 相同，去重不会把它们收成一条。按 `giftId + groupId` 合并，用 `repeatCount` 的增量计数，并忽略已经见过的分组的收尾消息。

## 多房间、多账号

抖音同一个账号同一时间只适合待在一个直播间。多个房间共用一个登录态会互相抢，礼物可能丢掉。每个账号一份 Cookie，连接房间时选定账号。数据在 `data/accounts/`，Docker 重新部署可以恢复。

同一个房间不能被两个账号同时订阅，再连会返回 409。要换账号，先断开再连。

浏览器内核还可以用已登录的账号做三件旁路的事：发一条弹幕、拿播放器正在拉的流地址、截一张直播画面。轻量内核没有这三项。

## 管理接口

| 方法 | 路径 | 说明 |
| --- | --- | --- |
| GET | `/` | 控制台 |
| GET | `/api/rooms` | 已连接的直播间 |
| POST | `/api/rooms/connect` | 连接，`{roomId, accountId?}` |
| POST | `/api/rooms/:roomId/disconnect` | 停止采集，房间还在 |
| DELETE | `/api/rooms/:roomId` | 删除房间 |
| GET | `/api/rooms/:roomId` | 单个房间 |
| POST | `/api/rooms/:roomId/chat` | 发一条弹幕 `{text}`，要浏览器内核和登录态 |
| GET | `/api/rooms/:roomId/stream` | 当前拉流地址，要浏览器内核 |
| GET | `/api/rooms/:roomId/screenshot` | 直播画面 JPEG，要浏览器内核 |
| GET | `/api/stats` | 连接数、房间数、事件量 |
| GET / POST | `/api/accounts` | 账号列表，或新建 `{name}` |
| POST | `/api/accounts/:id/login` | 弹出浏览器扫码。没有图形界面会失败，改用导入 Cookie |
| DELETE | `/api/accounts/:id/login` | 取消登录 |
| GET / POST / DELETE | `/api/accounts/:id/cookie` | 查看、导入或清除 Cookie |
| DELETE | `/api/accounts/:id` | 删除账号 |
| GET | `/api/events` | SSE |
| GET / POST / DELETE | `/api/webhooks` | Webhook |

## Docker

Compose 已经带了 `--shm-size=2g`。Chromium 要用 `/dev/shm`，Docker 默认 64MB，页面会崩。自己 `docker run` 时加上同样的参数。

```bash
docker build -t dyhub .
docker run -d --name dyhub -p 8757:8757 --shm-size=2g dyhub
```

容器里保持无头，不要设 `DYHUB_HEADED`。Chrome 路径是镜像里的 `/usr/bin/chromium`。改端口时同时改映射。健康检查每 30 秒请求一次 `/api/stats`。

## 常见问题

**一直停在 `connecting`，帧数是 0。** 第一次拉起浏览器要等页面和播放器，通常 10–30 秒，控制台有分步进度。还是不进 `live`，就看直播间是否在播，以及 `DYHUB_CHROME` 指向的浏览器。

**采集页崩了、或长时间没有新事件。** 浏览器内核会监听采集页面崩溃；`live` 状态下超过 90 秒没有收到新的推送帧也会按假死处理。两种情况都会自动重连当前房间，间隔从 3 秒开始指数退避，最长 60 秒一次。手动断开或直播间已结束时不会重连。

**会不会被风控。** 默认是真实浏览器被动旁观，不发业务请求，比纯 HTTP 逆向稳。仍然要守平台规则，只采自己的或已授权的直播间，并控制规模。

**没有礼物。** 未登录的连接收不到礼物。扫码登录，或注入带 `sessionid_ss` 的 `DYHUB_COOKIE`。见 [Cookie 配置指南](docs/cookie-guide.md)。

**`npm run build` 报缺少 `@typescript/typescript-darwin-x64`。** TypeScript 7 按安装时的 CPU 架构装原生包。运行 `tsc` 的 Node 和安装时的架构不一致就会缺包。统一 Node 版本后重新 `npm install`。

## 合规

只采集自己的或已经获授权的直播间。遵守抖音平台规则和相关法律。控制并发。接口会变，浏览器内核因为跟着页面走，通常比纯逆向耐变更。

## 用它做出的东西

采集和分发只是前半段。弹幕墙、弹幕游戏、礼物动效、AI 回复、数据看板，都是消费这些事件做出来的。

做出来了，欢迎到 [Issue #15](https://github.com/ymstar/dyhub/issues/15) 留一条：项目是什么、用了哪条内核和哪条通道、链接。几行原型和已经跑着的服务都算。

也可以先在控制台的「对接演示」里把三条通道试通。

## 项目结构

```text
src/
├── index.ts                  # 装配采集、管道、分发和 API
├── types/events.ts           # DanmakuEvent，消费端只依赖它
├── proto/douyin.proto.ts     # protobuf 解码
├── collector/                # 浏览器内核、轻量内核、账号、房间会话
├── pipeline/                 # 归一化、去重、事件总线
├── dispatch/                 # WebSocket、SSE、Webhook
├── api/server.ts             # 管理 API
└── ui/dashboard.html         # 控制台
```

新平台写一个 collector，复用同一套事件和分发。新事件类型加在 `types/events.ts` 和归一化里。新通道订阅事件总线即可。

## Star History

<a href="https://www.star-history.com/?repos=ymstar%2Fdyhub&type=date&legend=top-left">
 <picture>
   <source media="(prefers-color-scheme: dark)" srcset="https://api.star-history.com/chart?repos=ymstar/dyhub&type=date&theme=dark&legend=top-left" />
   <source media="(prefers-color-scheme: light)" srcset="https://api.star-history.com/chart?repos=ymstar/dyhub&type=date&legend=top-left" />
   <img alt="DyHub 的 Star History" src="https://api.star-history.com/chart?repos=ymstar/dyhub&type=date&legend=top-left" />
 </picture>
</a>

## License

[MIT](./LICENSE)

## 致谢

- [skmcj/dycast](https://github.com/skmcj/dycast)
- [saermart/DouyinLiveWebFetcher](https://github.com/saermart/DouyinLiveWebFetcher)（AGPL-3.0）
