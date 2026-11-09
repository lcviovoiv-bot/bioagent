# syntax=docker/dockerfile:1.7
# ─────────────────────────────────────────────────────────────────────────────
# BioGenius × Biomni 1:1 parity —— 像素对比捕获环境
#
# 构建（上下文必须是仓库根目录）：
#   docker build -f docs/biomni-parity/pixel-env/Dockerfile -t biogenius-pixel-env:2026-11-09 .
#
# 为什么需要这个镜像（手册 §4.3）：Windows 本机字体渲染与 Linux 容器不同，
# 不能作为验收环境。基线与当前截图必须在同一镜像里抓，像素比较才有意义。
#
# 固定项：
#   - Node 24.19.0（与本仓库开发机一致）
#   - Playwright 1.49.1（只用来下载它锁定的 Chromium；捕获脚本走裸 CDP，不依赖 playwright 运行时）
#   - Chromium 版本由 Playwright 版本锁定，实际版本写入 /opt/pixel-env/versions.txt，
#     每次 capture 的 JSON 里也会记录 Browser.getVersion 结果，便于审计
#   - Noto CJK / Noto Core / Noto Emoji / Liberation / DejaVu 字体 + fontconfig 固定 hinting
#   - TZ=Asia/Shanghai、LANG=zh_CN.UTF-8
#   - 视口 1680x1050（默认）+ 390x844（390 宽档）
#
# 注意：本 Dockerfile 在 WP1-c 内未实际构建（会下载 ~130MB Chromium，超出任务时间预算），
# 未验证声明与构建后检查清单见 docs/biomni-parity/pixel-env/README.md。
# ─────────────────────────────────────────────────────────────────────────────

ARG NODE_IMAGE=node:24.19.0-bookworm-slim
FROM ${NODE_IMAGE}

ARG PLAYWRIGHT_VERSION=1.49.1
ARG PIXEL_ENV_VERSION=2026-11-09
ARG DEBIAN_FRONTEND=noninteractive

LABEL org.opencontainers.image.title="biogenius-pixel-env"
LABEL org.opencontainers.image.description="Fixed Chromium + Noto CJK fonts + Asia/Shanghai capture environment for BioGenius/Biomni pixel parity"
LABEL org.opencontainers.image.version="${PIXEL_ENV_VERSION}"
LABEL org.opencontainers.image.source="https://github.com/lcviovoiv-bot/BioGenius"

SHELL ["/bin/bash", "-o", "pipefail", "-c"]

ENV TZ=Asia/Shanghai \
    LANG=zh_CN.UTF-8 \
    LANGUAGE=zh_CN:zh \
    LC_ALL=zh_CN.UTF-8 \
    PLAYWRIGHT_BROWSERS_PATH=/opt/ms-playwright \
    PIXEL_ENV_VERSION=${PIXEL_ENV_VERSION} \
    PIXEL_VIEWPORT=1680x1050 \
    PIXEL_VIEWPORT_MOBILE=390x844 \
    PIXEL_TZ=Asia/Shanghai \
    PIXEL_LOCALE=zh-CN \
    PIXEL_DIFF_DIR=/opt/pixel-diff

# 系统依赖：Chromium 运行库 + 字体 + 时区/语言。
# 这里手工装 Playwright 的依赖，而不是 build 时跑 `playwright install-deps`，
# 保证镜像内容只由本文件决定（可审查、可复现）。
RUN apt-get update \
 && apt-get install -y --no-install-recommends \
      ca-certificates curl tzdata locales fontconfig \
      fonts-noto-cjk fonts-noto-core fonts-noto-color-emoji \
      fonts-liberation fonts-dejavu-core \
      libnss3 libnspr4 libatk1.0-0 libatk-bridge2.0-0 libcups2 libdrm2 \
      libdbus-1-3 libxkbcommon0 libxcomposite1 libxdamage1 libxfixes3 \
      libxrandr2 libgbm1 libxshmfence1 libx11-6 libx11-xcb1 libxcb1 \
      libxext6 libxrender1 libxi6 libxtst6 libxss1 libglib2.0-0 \
      libpango-1.0-0 libcairo2 libasound2 libatspi2.0-0 \
 && sed -i 's/^# *\(zh_CN\.UTF-8 UTF-8\)$/\1/' /etc/locale.gen \
 && locale-gen \
 && ln -snf "/usr/share/zoneinfo/${TZ}" /etc/localtime \
 && echo "${TZ}" > /etc/timezone \
 && rm -rf /var/lib/apt/lists/*

# 固定字体的匹配顺序与渲染参数（fontconfig 层面去 hinting、灰度抗锯齿）。
COPY docs/biomni-parity/pixel-env/fonts.conf /etc/fonts/conf.d/99-biogenius-pixel.conf

# 安装固定版本 Playwright，并只下载它锁定的 Chromium（不装 firefox/webkit）。
RUN mkdir -p /opt/pixel-env /opt/ms-playwright \
 && fc-cache -f \
 && npm install --global --no-fund --no-audit --loglevel=error "playwright@${PLAYWRIGHT_VERSION}" \
 && playwright install chromium \
 && npm cache clean --force \
 && CHROME_BIN="$(find /opt/ms-playwright -type f -name chrome -print -quit)" \
 && test -n "${CHROME_BIN}" \
 && { \
      echo "pixel-env-version=${PIXEL_ENV_VERSION}"; \
      echo "node=$(node --version)"; \
      echo "playwright=$(playwright --version)"; \
      echo "chromium-bin=${CHROME_BIN}"; \
      echo "chromium=$("${CHROME_BIN}" --version 2>&1 || echo unknown)"; \
      echo "tzdata=$(dpkg-query -W -f='${Version}' tzdata 2>/dev/null || echo unknown)"; \
      echo "fonts-noto-cjk=$(dpkg-query -W -f='${Version}' fonts-noto-cjk 2>/dev/null || echo unknown)"; \
      echo "fonts-noto-core=$(dpkg-query -W -f='${Version}' fonts-noto-core 2>/dev/null || echo unknown)"; \
      echo "fontconfig=$(dpkg-query -W -f='${Version}' fontconfig 2>/dev/null || echo unknown)"; \
    } > /opt/pixel-env/versions.txt \
 && cat /opt/pixel-env/versions.txt

# 捕获脚本 + 入口。脚本本身无第三方依赖，镜像里放一份只读副本。
COPY scripts/pixel-diff/ /opt/pixel-diff/
COPY docs/biomni-parity/pixel-env/entrypoint.sh /usr/local/bin/pixel-entrypoint

RUN chmod 0755 /usr/local/bin/pixel-entrypoint \
 && chown -R node:node /opt/pixel-diff /opt/pixel-env /opt/ms-playwright

USER node
WORKDIR /opt/pixel-diff

# 默认只做环境自检，不会真的抓图。
# 抓图：docker run --rm -v ... biogenius-pixel-env:2026-11-09 capture --plan /work/plan.json --out /work/out
ENTRYPOINT ["/usr/local/bin/pixel-entrypoint"]
CMD ["check-env"]
