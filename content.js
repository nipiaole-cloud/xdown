(function () {
  "use strict";

  if (window.__XVD_CONTENT_INIT__) return;
  window.__XVD_CONTENT_INIT__ = true;

  const MAX_CACHE = 2000;
  const MEDIA_ID_RE =
    /(?:ext_tw_video_thumb|amplify_video_thumb|tweet_video_thumb|ext_tw_video|amplify_video|tweet_video)\/(\d+)/;

  const byMediaId = new Map();
  const byTweetId = new Map();

  let activeMenu = null;
  let activeTriggerBtn = null;
  let scanScheduled = false;

  function setWithCap(map, key, val) {
    if (!key) return;
    if (map.has(key)) {
      map.delete(key);
    } else if (map.size >= MAX_CACHE) {
      const oldestKey = map.keys().next().value;
      if (oldestKey !== undefined) map.delete(oldestKey);
    }
    map.set(key, val);
  }

  function normalizePosterUrl(url) {
    if (typeof url !== "string" || !url) return "";
    try {
      const u = new URL(url);
      return u.origin + u.pathname.replace(/\.[a-z0-9]+$/i, "");
    } catch {
      return "";
    }
  }

  function extractMediaId(url) {
    if (typeof url !== "string" || !url) return "";
    const m = url.match(MEDIA_ID_RE);
    return m ? m[1] : "";
  }

  function indexItems(items) {
    if (!Array.isArray(items)) return;

    for (const item of items) {
      if (!item || !Array.isArray(item.variants) || item.variants.length === 0) continue;

      if (Array.isArray(item.mediaIds)) {
        for (const id of item.mediaIds) {
          setWithCap(byMediaId, id, item);
        }
      }

      const normPoster = normalizePosterUrl(item.posterUrl);
      if (normPoster) {
        setWithCap(byMediaId, normPoster, item);
      }

      if (item.tweetId) {
        const existing = byTweetId.get(item.tweetId) || [];
        const sig = item.variants[0].url;
        if (!existing.some((x) => x.variants?.[0]?.url === sig)) {
          existing.push(item);
          setWithCap(byTweetId, item.tweetId, existing);
        }
      }
    }
  }

  window.addEventListener("message", (event) => {
    if (event.source !== window || !event.data) return;
    if (event.data.source === "XVD_EXT" && event.data.type === "MEDIA_DATA") {
      indexItems(event.data.items);
    }
  });

  function sendReady() {
    try {
      window.postMessage({ source: "XVD_EXT", type: "READY" }, "*");
    } catch {
      // Ignore
    }
  }

  sendReady();
  document.addEventListener("DOMContentLoaded", sendReady, { once: true });

  function extractStatusIdFromHref(href) {
    if (!href) return "";
    const m = href.match(/\/status\/(\d+)/);
    return m ? m[1] : "";
  }

  function findTweetIdFromElement(videoEl) {
    // Check if inside a quoted tweet container first
    const quoteContainer = videoEl.closest('[role="link"][tabindex="0"]');
    if (quoteContainer) {
      const qTimeLink = quoteContainer.querySelector('a[href*="/status/"] time')?.closest("a");
      if (qTimeLink) {
        const qId = extractStatusIdFromHref(qTimeLink.getAttribute("href"));
        if (qId) return qId;
      }
      const qLink = quoteContainer.querySelector('a[href*="/status/"]');
      if (qLink) {
        const qId = extractStatusIdFromHref(qLink.getAttribute("href"));
        if (qId) return qId;
      }
    }

    const tweetEl = videoEl.closest('[data-testid="tweet"], article');
    if (tweetEl) {
      const timeLink = tweetEl.querySelector('a[href*="/status/"] time')?.closest("a");
      if (timeLink) {
        const id = extractStatusIdFromHref(timeLink.getAttribute("href"));
        if (id) return id;
      }
      const anyStatusLink = tweetEl.querySelector('a[href*="/status/"]');
      if (anyStatusLink) {
        const id = extractStatusIdFromHref(anyStatusLink.getAttribute("href"));
        if (id) return id;
      }
    }

    const pageMatch = location.pathname.match(/\/status\/(\d+)/);
    return pageMatch ? pageMatch[1] : "";
  }

  function resolveVideoItem(videoEl) {
    // 1. Poster lookup
    const poster = videoEl.poster || videoEl.getAttribute("poster") || "";
    if (poster) {
      const norm = normalizePosterUrl(poster);
      if (norm && byMediaId.has(norm)) return byMediaId.get(norm);

      const posterId = extractMediaId(poster);
      if (posterId && byMediaId.has(posterId)) return byMediaId.get(posterId);
    }

    // 2. Src / source lookup
    const src =
      videoEl.currentSrc || videoEl.src || videoEl.querySelector("source")?.src || "";
    if (src) {
      const srcId = extractMediaId(src);
      if (srcId && byMediaId.has(srcId)) return byMediaId.get(srcId);
    }

    // 3. Tweet ID lookup
    const tweetId = findTweetIdFromElement(videoEl);
    if (tweetId && byTweetId.has(tweetId)) {
      const list = byTweetId.get(tweetId);
      if (list && list.length > 0) {
        return list[0];
      }
    }

    // 4. Direct mp4 fallback
    if (src && /^https:\/\/.+\.mp4(\?|$)/i.test(src)) {
      return {
        tweetId,
        screenName: "",
        posterUrl: poster,
        mediaIds: [],
        variants: [
          {
            url: src,
            label: "原画",
            sublabel: "MP4",
            width: 0,
            height: 0,
            bitrate: 0,
          },
        ],
      };
    }

    return null;
  }

  function closeMenu() {
    if (activeMenu) {
      activeMenu.remove();
      activeMenu = null;
    }
    if (activeTriggerBtn) {
      activeTriggerBtn.classList.remove("xvd-btn-active");
      activeTriggerBtn = null;
    }
  }

  function flashButtonStatus(btn, text) {
    const labelEl = btn.querySelector(".xvd-btn-label");
    if (!labelEl) return;
    const orig = labelEl.textContent;
    labelEl.textContent = text;
    setTimeout(() => {
      if (labelEl.isConnected) {
        labelEl.textContent = orig;
      }
    }, 1800);
  }

  function sanitizeNamePart(str) {
    return String(str || "")
      .replace(/[<>:"/\\|?*\s]+/g, "_")
      .replace(/^_+|_+$/g, "");
  }

  function positionMenu(menu, btn) {
    const rect = btn.getBoundingClientRect();
    const menuRect = menu.getBoundingClientRect();
    const gap = 8;
    const margin = 8;

    let top = rect.top - menuRect.height - gap;
    if (top < margin) {
      top = rect.bottom + gap;
    }
    if (top + menuRect.height > window.innerHeight - margin) {
      top = Math.max(margin, window.innerHeight - menuRect.height - margin);
    }

    let left = rect.right - menuRect.width;
    if (left < margin) left = margin;
    if (left + menuRect.width > window.innerWidth - margin) {
      left = Math.max(margin, window.innerWidth - menuRect.width - margin);
    }

    menu.style.top = `${Math.round(top)}px`;
    menu.style.left = `${Math.round(left)}px`;
  }

  function openMenuForVideo(videoEl, btn) {
    if (activeTriggerBtn === btn && activeMenu) {
      closeMenu();
      return;
    }

    closeMenu();

    const item = resolveVideoItem(videoEl);
    const menu = document.createElement("div");
    menu.className = "xvd-menu";

    const stopEvents = (e) => {
      e.stopPropagation();
    };
    menu.addEventListener("pointerdown", stopEvents);
    menu.addEventListener("mousedown", stopEvents);
    menu.addEventListener("mouseup", stopEvents);
    menu.addEventListener("click", stopEvents);

    const header = document.createElement("div");
    header.className = "xvd-menu-header";
    header.textContent = "选择清晰度";
    menu.appendChild(header);

    if (!item || !item.variants || item.variants.length === 0) {
      const empty = document.createElement("div");
      empty.className = "xvd-menu-empty";
      empty.textContent = "未捕获到视频源，请刷新页面后重试";
      menu.appendChild(empty);
    } else {
      for (const variant of item.variants) {
        const opt = document.createElement("button");
        opt.type = "button";
        opt.className = "xvd-menu-item";

        const left = document.createElement("span");
        left.className = "xvd-menu-quality";
        left.textContent = variant.label;

        const right = document.createElement("span");
        right.className = "xvd-menu-res";
        right.textContent = variant.sublabel;

        opt.appendChild(left);
        opt.appendChild(right);

        opt.addEventListener("click", (e) => {
          e.preventDefault();
          e.stopPropagation();

          const userPart = sanitizeNamePart(item.screenName) || "video";
          const idPart = sanitizeNamePart(item.tweetId) || String(Date.now());
          const qualityPart = sanitizeNamePart(variant.label) || "mp4";
          const filename = `xdown_${userPart}_${idPart}_${qualityPart}.mp4`;

          closeMenu();
          flashButtonStatus(btn, "下载中...");

          try {
            chrome.runtime.sendMessage(
              {
                type: "DOWNLOAD_VIDEO",
                url: variant.url,
                filename,
              },
              (resp) => {
                if (chrome.runtime.lastError || !resp || !resp.ok) {
                  flashButtonStatus(btn, "失败");
                } else {
                  flashButtonStatus(btn, "已下载");
                }
              }
            );
          } catch {
            flashButtonStatus(btn, "失败");
          }
        });

        menu.appendChild(opt);
      }
    }

    document.body.appendChild(menu);
    positionMenu(menu, btn);

    activeMenu = menu;
    activeTriggerBtn = btn;
    btn.classList.add("xvd-btn-active");
  }

  function createDownloadIcon() {
    const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    svg.setAttribute("viewBox", "0 0 24 24");
    svg.setAttribute("width", "14");
    svg.setAttribute("height", "14");
    svg.setAttribute("fill", "none");
    svg.setAttribute("stroke", "currentColor");
    svg.setAttribute("stroke-width", "2.2");
    svg.setAttribute("stroke-linecap", "round");
    svg.setAttribute("stroke-linejoin", "round");
    svg.setAttribute("aria-hidden", "true");

    const path = document.createElementNS("http://www.w3.org/2000/svg", "path");
    path.setAttribute("d", "M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4M7 10l5 5 5-5M12 15V3");
    svg.appendChild(path);
    return svg;
  }

  function injectButtonForVideo(videoEl) {
    const container =
      videoEl.closest('[data-testid="videoPlayer"]') ||
      videoEl.closest('[data-testid="videoComponent"]') ||
      videoEl.parentElement;

    if (!container) return;

    // Avoid duplicate injection on same container
    for (let i = 0; i < container.children.length; i++) {
      if (container.children[i].classList.contains("xvd-btn-wrap")) {
        return;
      }
    }

    const pos = getComputedStyle(container).position;
    if (pos === "static") {
      container.style.position = "relative";
    }

    const wrap = document.createElement("div");
    wrap.className = "xvd-btn-wrap";

    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "xvd-btn";
    btn.title = "xdown 下载视频";

    btn.appendChild(createDownloadIcon());

    const label = document.createElement("span");
    label.className = "xvd-btn-label";
    label.textContent = "下载";
    btn.appendChild(label);

    const blockPropagation = (e) => {
      e.preventDefault();
      e.stopPropagation();
    };
    wrap.addEventListener("pointerdown", blockPropagation);
    wrap.addEventListener("mousedown", blockPropagation);
    wrap.addEventListener("mouseup", blockPropagation);
    wrap.addEventListener("click", (e) => {
      e.preventDefault();
      e.stopPropagation();
      openMenuForVideo(videoEl, btn);
    });

    wrap.appendChild(btn);
    container.appendChild(wrap);
  }

  function scanVideos() {
    scanScheduled = false;
    const videos = document.querySelectorAll("video");
    for (let i = 0; i < videos.length; i++) {
      injectButtonForVideo(videos[i]);
    }
  }

  function scheduleScan() {
    if (scanScheduled) return;
    scanScheduled = true;
    requestAnimationFrame(scanVideos);
  }

  function setupGlobalMenuDismiss() {
    document.addEventListener(
      "pointerdown",
      (e) => {
        if (!activeMenu) return;
        const target = e.target;
        if (
          activeMenu.contains(target) ||
          (activeTriggerBtn && activeTriggerBtn.contains(target))
        ) {
          return;
        }
        closeMenu();
      },
      true
    );

    document.addEventListener(
      "keydown",
      (e) => {
        if (e.key === "Escape" && activeMenu) {
          closeMenu();
        }
      },
      true
    );

    window.addEventListener(
      "scroll",
      () => {
        if (activeMenu) closeMenu();
      },
      true
    );

    window.addEventListener("resize", () => {
      if (activeMenu) closeMenu();
    });
  }

  function initObserver() {
    if (!document.body) return false;
    setupGlobalMenuDismiss();
    scanVideos();

    const observer = new MutationObserver((mutations) => {
      for (let i = 0; i < mutations.length; i++) {
        if (mutations[i].addedNodes.length > 0) {
          scheduleScan();
          break;
        }
      }
    });

    observer.observe(document.body, {
      childList: true,
      subtree: true,
    });
    return true;
  }

  if (!initObserver()) {
    const bootObserver = new MutationObserver(() => {
      if (initObserver()) {
        bootObserver.disconnect();
      }
    });
    bootObserver.observe(document.documentElement, { childList: true });
  }
})();
