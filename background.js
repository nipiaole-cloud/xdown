const ALLOWED_HOSTS = ["twimg.com", "x.com", "twitter.com"];

function isAllowedVideoUrl(rawUrl) {
  if (typeof rawUrl !== "string" || !rawUrl) return false;
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== "https:") return false;
    const host = parsed.hostname.toLowerCase();
    return ALLOWED_HOSTS.some((domain) => host === domain || host.endsWith(`.${domain}`));
  } catch {
    return false;
  }
}

function sanitizeFilename(rawName) {
  const cleaned = String(rawName || "xdown_video.mp4")
    .replace(/[<>:"/\\|?*\x00-\x1f]/g, "_")
    .replace(/^_+|_+$/g, "");
  if (!cleaned) return "xdown_video.mp4";
  return cleaned.toLowerCase().endsWith(".mp4") ? cleaned : `${cleaned}.mp4`;
}

chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
  if (!msg || msg.type !== "DOWNLOAD_VIDEO") return false;

  if (!isAllowedVideoUrl(msg.url)) {
    sendResponse({ ok: false, error: "Invalid video URL" });
    return false;
  }

  const filename = sanitizeFilename(msg.filename);

  chrome.downloads.download(
    {
      url: msg.url,
      filename,
      conflictAction: "uniquify",
    },
    (downloadId) => {
      if (chrome.runtime.lastError) {
        sendResponse({ ok: false, error: chrome.runtime.lastError.message });
      } else {
        sendResponse({ ok: true, downloadId });
      }
    }
  );

  return true;
});
