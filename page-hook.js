(function () {
  "use strict";

  if (window.__XVD_HOOKED__) return;
  window.__XVD_HOOKED__ = true;

  const API_URL_RE = /\/i\/api\/|graphql|api\.x\.com|api\.twitter\.com|syndication/i;
  const DIM_RE = /\/vid\/(?:avc1\/)?(\d+)x(\d+)\//;
  const DIM_FALLBACK_RE = /\/(\d{2,4})x(\d{2,4})\//;
  const MEDIA_ID_RE =
    /(?:ext_tw_video_thumb|amplify_video_thumb|tweet_video_thumb|ext_tw_video|amplify_video|tweet_video)\/(\d+)/;

  const MAX_BUFFER = 500;
  const bufferedItems = [];

  function normalizePosterPath(url) {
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

  function parseDimensions(url) {
    let m = url.match(DIM_RE);
    if (!m) m = url.match(DIM_FALLBACK_RE);
    if (!m) return { width: 0, height: 0 };
    return {
      width: parseInt(m[1], 10) || 0,
      height: parseInt(m[2], 10) || 0,
    };
  }

  function buildVariants(rawVariants) {
    const seen = new Set();
    const list = [];

    for (const v of rawVariants) {
      if (!v || v.content_type !== "video/mp4" || typeof v.url !== "string" || !v.url) {
        continue;
      }
      if (seen.has(v.url)) continue;
      seen.add(v.url);

      const { width, height } = parseDimensions(v.url);
      const bitrate = typeof v.bitrate === "number" ? v.bitrate : 0;

      let label = "原画";
      if (width > 0 && height > 0) {
        label = `${Math.min(width, height)}p`;
      } else if (bitrate > 0) {
        label = `${Math.round(bitrate / 1000)}kbps`;
      }

      const sublabel = width > 0 && height > 0 ? `${width}×${height}` : "MP4";

      list.push({
        url: v.url,
        bitrate,
        width,
        height,
        label,
        sublabel,
      });
    }

    list.sort((a, b) => {
      const areaDiff = b.width * b.height - a.width * a.height;
      if (areaDiff !== 0) return areaDiff;
      return b.bitrate - a.bitrate;
    });

    return list;
  }

  function isTweetLike(node) {
    return (
      node &&
      typeof node === "object" &&
      (node.__typename === "Tweet" ||
        node.legacy ||
        node.core ||
        node.full_text !== undefined ||
        node.extended_entities !== undefined ||
        node.entities !== undefined)
    );
  }

  function extractUserScreenName(node) {
    return (
      node?.core?.user_results?.result?.legacy?.screen_name ||
      node?.core?.user_results?.result?.core?.screen_name ||
      ""
    );
  }

  function extractTweetId(node) {
    if (!isTweetLike(node)) return "";
    if (typeof node.rest_id === "string" && /^\d+$/.test(node.rest_id)) {
      return node.rest_id;
    }
    if (typeof node.legacy?.id_str === "string" && /^\d+$/.test(node.legacy.id_str)) {
      return node.legacy.id_str;
    }
    if (typeof node.id_str === "string" && /^\d+$/.test(node.id_str)) {
      return node.id_str;
    }
    return "";
  }

  function extractVideosFromJson(root) {
    const results = [];
    const visited = new WeakSet();

    function walk(node, tweetId, screenName) {
      if (node === null || node === undefined) return;

      if (typeof node === "string") {
        if (node.length > 20 && node.charCodeAt(0) === 123 && node.includes('"video_info"')) {
          try {
            const parsed = JSON.parse(node);
            walk(parsed, tweetId, screenName);
          } catch {
            // Ignore non-JSON strings
          }
        }
        return;
      }

      if (typeof node !== "object") return;
      if (visited.has(node)) return;
      visited.add(node);

      if (Array.isArray(node)) {
        for (let i = 0; i < node.length; i++) {
          walk(node[i], tweetId, screenName);
        }
        return;
      }

      const nextTweetId = extractTweetId(node) || tweetId;
      const nextScreenName = extractUserScreenName(node) || screenName;

      if (node.video_info && Array.isArray(node.video_info.variants)) {
        const variants = buildVariants(node.video_info.variants);
        if (variants.length > 0) {
          const posterUrl = typeof node.media_url_https === "string" ? node.media_url_https : "";
          const mediaIdsSet = new Set();

          const posterId = extractMediaId(posterUrl);
          if (posterId) mediaIdsSet.add(posterId);

          const normalizedPoster = normalizePosterPath(posterUrl);
          if (normalizedPoster) mediaIdsSet.add(normalizedPoster);

          for (const v of variants) {
            const vid = extractMediaId(v.url);
            if (vid) mediaIdsSet.add(vid);
          }

          if (typeof node.id_str === "string" && node.id_str) {
            mediaIdsSet.add(node.id_str);
          }

          results.push({
            tweetId: nextTweetId,
            screenName: nextScreenName,
            posterUrl,
            mediaIds: Array.from(mediaIdsSet),
            variants,
          });
        }
      }

      const keys = Object.keys(node);
      for (let i = 0; i < keys.length; i++) {
        walk(node[keys[i]], nextTweetId, nextScreenName);
      }
    }

    walk(root, "", "");
    return results;
  }

  function pushAndBroadcast(items) {
    if (!items || items.length === 0) return;

    for (const item of items) {
      if (bufferedItems.length >= MAX_BUFFER) {
        bufferedItems.shift();
      }
      bufferedItems.push(item);
    }

    try {
      window.postMessage({ source: "XVD_EXT", type: "MEDIA_DATA", items }, "*");
    } catch {
      // Ignore postMessage failures
    }
  }

  function processPayloadText(text) {
    if (!text || !text.includes("video_info")) return;
    try {
      const json = JSON.parse(text);
      const items = extractVideosFromJson(json);
      pushAndBroadcast(items);
    } catch {
      // Ignore parse failures
    }
  }

  window.addEventListener("message", (event) => {
    if (event.source !== window || !event.data) return;
    if (event.data.source === "XVD_EXT" && event.data.type === "READY") {
      if (bufferedItems.length > 0) {
        try {
          window.postMessage(
            { source: "XVD_EXT", type: "MEDIA_DATA", items: bufferedItems.slice() },
            "*"
          );
        } catch {
          // Ignore
        }
      }
    }
  });

  // Hook window.fetch
  const origFetch = window.fetch;
  if (typeof origFetch === "function") {
    window.fetch = function (...args) {
      const resPromise = origFetch.apply(this, args);
      try {
        const req = args[0];
        const url = typeof req === "string" ? req : req && req.url ? req.url : "";
        if (API_URL_RE.test(url)) {
          resPromise
            .then((response) => {
              try {
                if (!response || !response.ok) return;
                const cloned = response.clone();
                cloned.text().then(processPayloadText).catch(() => {});
              } catch {
                // Ignore clone errors
              }
            })
            .catch(() => {});
        }
      } catch {
        // Never disrupt X's fetch
      }
      return resPromise;
    };
  }

  // Hook XMLHttpRequest
  const origOpen = XMLHttpRequest.prototype.open;
  const origSend = XMLHttpRequest.prototype.send;

  XMLHttpRequest.prototype.open = function (method, url, ...rest) {
    try {
      this.__xvdUrl = typeof url === "string" ? url : String(url || "");
    } catch {
      this.__xvdUrl = "";
    }
    return origOpen.call(this, method, url, ...rest);
  };

  XMLHttpRequest.prototype.send = function (...args) {
    try {
      if (this.__xvdUrl && API_URL_RE.test(this.__xvdUrl)) {
        this.addEventListener("load", function () {
          try {
            if (this.responseType === "" || this.responseType === "text") {
              processPayloadText(this.responseText);
            } else if (this.responseType === "json" && this.response) {
              const items = extractVideosFromJson(this.response);
              pushAndBroadcast(items);
            }
          } catch {
            // Ignore XHR inspection errors
          }
        });
      }
    } catch {
      // Never disrupt X's XHR
    }
    return origSend.apply(this, args);
  };
})();
