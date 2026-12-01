# 每日任务 · Android

轻量、中文、离线的任务记录应用。按日期记录任务，以日、周、月视图查看计划与每日完成情况。界面保持简洁，无账号、无广告，不申请网络权限。

## 下载与安装

- [下载最新版 APK](https://github.com/weiliang-muxue/daiban-android/releases/latest)
- 本地安装包：`exe/每日任务-v1.1.0.apk`，校验值见 `exe/SHA256SUMS.txt`。
- 支持 Android 7.0（API 24）及以上，目标 API 34，适配小米 13 等手机屏幕；不含原生 ABI 库。
- 现有 v1.0 用户可直接覆盖安装本次发布包。包名保持 `com.tiandy.daiban`，版本号由 1 升为 2，沿用原签名和本地存储键。
- 安装前建议在设置中导出备份。卸载会删除本地任务。任务时间仅作记录，不发送系统提醒。

## 功能

| 功能 | 行为 |
| --- | --- |
| 日 / 周 / 月 | 日期跳转、前后切换、回到今天，显示年份 |
| 任务 | 新建、编辑、删除、搜索标题或备注、待办/完成筛选 |
| 优先级 | 高 / 中 / 低，未完成优先，随后按优先级和时间排序 |
| 进度 | 每条任务可记录 0–100%；有子任务时按完成数量计算 |
| 完成标记 | 勾选完成、日完成率圆环；周/月日历显示无任务、未完成、部分完成、全部完成图标 |
| 子任务 | 分步骤记录，全部完成后自动完成父任务，完成父任务会同步子任务 |
| 重复任务 | 每天 / 每周 / 每月，完成后生成下一次，月底取下月有效日期并保留原日号 |
| 统计 | 近七天完成率、优先级分布、连续达标天数 |
| 主题 | 跟随系统 / 浅色 / 深色，每周可从周一或周日开始 |
| 备份 | Android 系统文件选择器保存/读取 JSON，无需存储权限；兼容 v1 备份 |

日完成率是“已完成任务数 / 任务总数”，单项任务进度另行显示。取消完成不会删除已生成的下一次任务；再次完成也不会重复生成。相同标题的独立任务分别处理。新装为空白清单，升级保留原有任务。

## 界面

<img src="预览/v1.1.0/日视图.png" width="260" alt="日视图"> <img src="预览/v1.1.0/月视图.png" width="260" alt="月视图"> <img src="预览/v1.1.0/深色模式.png" width="260" alt="深色模式">

预览中的任务是测试样例，不会预装到新安装包。

## 源码与构建

```text
源码/webapp/       界面和任务规则（无运行时第三方依赖）
源码/android/      原生 WebView、JSON 文件选择器、Gradle 工程
tests/             Node 核心回归和 Playwright 手机布局/操作验证
测试报告/          核对说明与测试结果
预览/v1.1.0/       当前版本截图
exe/               签名 APK 与 SHA-256
```

准备 JDK 17、Android SDK 34 / Build Tools 34.0.0；Gradle Wrapper 为 8.7。Gradle 直接打包 `源码/webapp`，不再维护容易漏同步的第二份 assets。

本机（保留了原工具与签名备份）执行：

```powershell
.\build.ps1
```

其他环境：设置 `JAVA_HOME`、`ANDROID_HOME`，进入 `源码/android`，执行：

```sh
./gradlew :app:assembleDebug :app:lintRelease
```

发布构建通过环境变量 `DAIBAN_KEYSTORE`、`DAIBAN_STORE_PASSWORD`、`DAIBAN_KEY_ALIAS`、`DAIBAN_KEY_PASSWORD` 指定私有签名，再执行 `:app:assembleRelease`。未提供签名时 release 构建输出未签名包。原版使用 Android Debug 证书，本次为兼容覆盖安装继续使用同一证书；私钥仅保存在本机被忽略的 `签名备份` 目录。其他人自行构建生成的签名与本次发布包不同，不能直接覆盖本次发布包。

## 验证

Node.js 20+，已安装 Google Chrome：

```sh
npm ci
npm test
```

也可运行 `npx playwright install chromium`，设置 `PW_CHANNEL=chromium` 后测试；或以 `PW_CHROMIUM_PATH` 指定浏览器路径。UI 测试采用 Asia/Shanghai 时区及固定测试日期，自动生成预览。

详细结果、原始问题及测试边界见 [核对与测试报告](测试报告/核对与测试报告.md)。GitHub Actions 验证规则、界面和 Android 构建，生成的调试包仅用于开发验证；安装请使用 Releases 中本机签名的发布包。

## 参考

功能组织参考 [Super Productivity](https://github.com/super-productivity/super-productivity) 的离线任务、进度与重复任务思路，以及 [tududi](https://github.com/chrisvel/tududi) 的任务和子任务管理方式。本次未复制这些项目源码。安卓文件备份使用官方 [Storage Access Framework](https://developer.android.com/training/data-storage/shared/documents-files)。
