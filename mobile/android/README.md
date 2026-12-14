# AT Pet Android 观察原型

[规范](../../docs/mobile-android-spec.md)。只验证 B 站官方 Android App 首页推荐的当前屏是否能提供足够的识别证据，和自动策略在合成数据上的行为。不是正式版，也不会修改 B 站推荐。

## 构建 / 安装

需要 JDK 17+、Android SDK 35 / Build Tools 35.0.0 和 Gradle 8.9。用 Android Studio 打开本目录，或在配置好 Android SDK 的环境执行：

```sh
gradle :app:assembleDebug
adb install -r app/build/outputs/apk/debug/app-debug.apk
```

如果 Gradle 依赖下载不可用，也可在 Bash 环境用已安装的 Android SDK 离线构建：
```sh
bash build-with-sdk.sh
adb install -r build/standalone/atpet-observer-debug.apk
```
两种构建可能使用不同调试签名；切换构建产物时如签名不匹配，需要先卸载旧版（会清除本地设置）。

1. 打开 AT Pet，先点「运行离线样例」。会看到模拟反馈、重复跳过、身份不明跳过、不命中，不会访问 B 站。
2. 保存临时关键词，打开「允许本地观察」，然后在系统无障碍设置启用 AT Pet。
3. 打开 B 站官方 App，进入首页推荐，滑动并停下，再回 AT Pet 看 60 秒内的结果。空结果说明这个原型没拿到足够证据，不代表该屏没有视频。标题和坐标不等于视频 ID。
4. 测完关闭开关并在系统设置禁用服务。可随时清空预览。

仅本地策略测试（只需要 JDK 17+，不需要 Android SDK）：

```sh
bash tests/run.sh
```
