# PerfSight 介绍

<callout emoji="rocket" background-color="light-green" border-color="green">
PerfSight 是一个面向 Android 长稳测试与性能巡检场景的本地观测工具。它把 CPU、PSS、Java Heap、HPROF Dump、simpleperf CPU 录制这些常用能力整合到一个统一的命令行 / Web UI 工作流里。
</callout>

## 1. 是什么，能做什么事情

### 1.1 PerfSight 是什么

PerfSight 是一个基于 `adb` 的 Android 本地性能观测工具，适合以下场景：

- 长时间稳定性测试
- 内存上涨趋势排查
- 泄漏怀疑场景定位
- CPU 热点录制与回放分析
- Perfetto 帧率、渲染与调度 Trace 录制
- 自动化巡检过程中的性能留痕

它不是替代 Android Studio 的全量分析平台，而是更偏向“持续跑、持续看、持续留证据”的轻量哨兵工具。

### 1.2 它能做什么

PerfSight 当前主要提供四类能力：

#### 实时性能观测

- 采集 App CPU
- 采集 Total PSS
- 展示内存结构拆分，例如 Java Heap、Native Heap 等
- 同时支持命令行模式和 Web 模式

#### 泄漏检测与自动 Dump

- 支持通过 `--enable-leak-capture` 开启自动检测
- 基于 Java Heap 水位和结构规则进行判断
- 触发后自动执行 HPROF dump
- 记录 dump manifest，方便后续分析来源和上下文

#### 手动抓取与导出

- Web UI 支持手动 `Dump Memory`
- Web UI 支持手动 `Start Recording / Stop Recording`
- simpleperf 录制结果可以直接导出 `perf.data`
- 如果 Gecko 转换成功，可以直接跳转 Firefox Profiler 打开

#### 运行留痕与结果归档

- 每次运行都会保存 session 数据
- 保留 CSV、session 元信息、HTML report、日志、dump、simpleperf 产物
- 支持按包清理旧产物，避免目录越来越乱

## 2. Quick Start

### 2.1 安装

```bash
npm install -g @sireai/perfsight
```

也可以直接通过 `npx` 使用：

```bash
npx @sireai/perfsight text com.example.app
```

### 2.2 最常用的两种运行模式

#### 命令行模式

```bash
perfsight text com.example.app
```

适合：

- 挂在终端里长期跑
- 远程机器或 SSH 环境
- 自动化脚本集成

#### Web 模式

```bash
perfsight web com.example.app
```

默认会启动本地页面：

```text
http://127.0.0.1:8765
```

适合：

- 实时观察趋势图
- 手动触发 dump
- 手动录制 CPU profile
- 应用未启动时提前开始 Perfetto Trace，覆盖后续启动过程
- 查看最近 dump 和录制历史

### 2.3 开启自动泄漏检测

```bash
perfsight text com.example.app --enable-leak-capture
perfsight web com.example.app --enable-leak-capture
```

### 2.4 指定输出目录并清理当前包旧产物

```bash
perfsight text com.example.app --output-dir ./data --reset-output-dir
```

这会在新一轮运行前，只清理当前包在 `output-dir` 下的受管产物，不会误删其他文件。

### 2.5 静默采样输出

如果你希望 `text` 模式更安静，只保留关键事件输出：

```bash
perfsight text com.example.app --enable-leak-capture
```

这个模式下：

- 不再持续打印每条采样行
- 启动信息、错误信息仍保留
- 自动触发 dump 的事件仍会打印

### 2.6 通过 npm 脚本从源码运行

```bash
npm run text -- com.example.app
npm run web -- com.example.app
```

如果要继续向 CLI 转发额外参数，需要使用第二个 `--`：

```bash
npm run text -- com.example.app --enable-leak-capture -- --output-dir /tmp/perfsight-output
```

### 2.7 自动化抓取一次产物

自动化脚本使用 `--capture` 选择一种能力。PerfSight 等待应用进程可用，完成抓取后自动退出：

```bash
perfsight text com.example.app --capture memory --output-dir ./artifacts
perfsight text com.example.app --capture cpu --duration 30 --output-dir ./artifacts
perfsight text com.example.app --capture trace --duration 15 --output-dir ./artifacts
```

`memory` 导出 HPROF，需要 debuggable 应用或 root；`cpu` 导出 simpleperf 录制，需要 profileable 应用或 root；`trace` 使用设备自带 Perfetto 录制帧率、渲染、输入和调度时间线。CPU 与 Trace 默认录制 30 秒。
`--capture` 是一次性抓取，不能与 `--enable-leak-capture` 同时使用。

## 3. 更多信息详解

### 3.1 两种模式分别适合什么

<grid cols="2">
<column>

#### Text Mode

- 更适合长期后台运行
- 适合脚本、CI、终端巡检
- 更容易通过日志和 grep 过滤关键事件

</column>
<column>

#### Web Mode

- 更适合人工观察趋势
- 适合手动 dump 和手动 CPU 录制
- 更方便查看最近的 dump / CPU recording 历史

</column>
</grid>

### 3.2 自动 Dump 的触发方式

当前自动 dump 主要依赖两类规则：

- Java Heap 水位规则
- 结构规则（例如 Activities 与 ViewRootImpl 的差值）

启用方式：

```bash
--enable-leak-capture
```

常用调节参数：

- `--leak-java-max-heap-mb`
- `--leak-java-watch-ratio`
- `--leak-java-dump-ratio`
- `--leak-dump-threshold-mb`
- `--leak-cooldown-sec`

默认场景下，如果自动触发 dump，控制台仍会输出关键字。传入 `--show-samples` 后才会额外打印每条周期采样：

- `hprof dumped:`
- `hprof dump failed:`

### 3.3 输出目录结构

PerfSight 会把产物按包和 session 组织起来：

```text
<output-dir>/
  sessions/<package>/<timestamp>/
    samples.csv
    session.json
    report.html
  captures/<package>/
  simpleperf/<package>/
  perfetto/<package>/
  logs/<package>/
```

这套结构的好处是：

- 单次运行的主产物集中在一个 session 目录
- HPROF、simpleperf 和 Perfetto Trace 结果单独归档
- 运行日志按包隔离
- 后续查问题时更容易定位“这一次跑”的完整证据

### 3.4 Web UI 里可以做什么

Web UI 不只是看图，还可以做交互式操作：

- 观察 App CPU 趋势
- 观察 Total PSS 与内存结构变化
- 查看当前 leak snapshot
- 手动触发 `Dump Memory`
- 手动开始 / 结束 simpleperf 录制
- 下载 HPROF、manifest、`perf.data`、Gecko profile
- 直接打开 Firefox Profiler

### 3.5 simpleperf 录制能力

在 Web 模式下，PerfSight 支持设备侧 simpleperf 录制。

录制流程通常是：

1. 点击 `Start Recording`
2. 按实际需要操作 App
3. 点击 `Stop Recording`
4. 等待录制文件准备完成
5. 自动打开 Firefox Profiler（如果 Gecko profile 可用）

同时，录制结果也会保存在本地输出目录下，便于后续手工导出和复查。

### 3.6 日志与排查

PerfSight 会生成运行日志，用于定位：

- 设备重连问题
- 自动 dump 触发情况
- simpleperf 录制与导出情况
- Gecko profile 转换失败原因

日志保留策略：

- 运行日志按包归档
- 默认保留 7 天
- 过期日志会自动清理

### 3.7 进一步阅读

如果需要更深入了解实现和规则，可以继续查看：

- `README.md`
- `docs/development_maintenance.md`
- `docs/leak_capture_design.md`
- `docs/npm_architecture.md`

<callout emoji="bulb" background-color="light-blue" border-color="blue">
如果你的核心诉求是“长期挂着跑、自动留痕、关键时刻自动抓证据”，优先从 `text + --enable-leak-capture` 这组开始；如果需要持续观察每条采样，再加 `--show-samples`。如果你的核心诉求是“边观察边操作”，优先从 `web + --enable-leak-capture` 开始。
</callout>
