import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import nunjucks from "nunjucks";
import { formatNotification } from "./printf-format.js";

const templateEnv = new nunjucks.Environment(null, {
  autoescape: false,
  throwOnUndefined: false,
});

const defaultTemplatesDir = path.join(
  path.dirname(fileURLToPath(import.meta.url)),
  "..",
  "templates",
);
const templateCache = new Map();

const statusLabels = {
  FR: {
    PENDING: "En attente",
    IN_REVIEW: "En review",
    APPROVED: "Approuvee",
    CHANGES_REQUESTED: "Modifications demandees",
    CLOSED: "Done",
  },
  EN: {
    PENDING: "Pending",
    IN_REVIEW: "In review",
    APPROVED: "Approved",
    CHANGES_REQUESTED: "Changes requested",
    CLOSED: "Done",
  },
};

function normalizeLocale(locale) {
  return String(locale ?? "FR").toUpperCase() === "EN" ? "EN" : "FR";
}

function asString(value) {
  return typeof value === "string" && value.trim() ? value.trim() : null;
}

function reviewTitle(payload) {
  return (
    asString(payload.title) ??
    asString(payload.gitwebTitle) ??
    asString(payload.reviewId) ??
    "Review"
  );
}

function reviewUrl(payload, frontendUrl) {
  const reviewId = asString(payload.reviewId);
  if (reviewId) {
    const url = `${frontendUrl}/review/${encodeURIComponent(reviewId)}`;
    return Number.isInteger(payload.commentNumber)
      ? `${url}?comment=${payload.commentNumber}`
      : url;
  }

  const snippetId = asString(payload.snippetId);
  if (snippetId) {
    return `${frontendUrl}/snippet/${encodeURIComponent(snippetId)}`;
  }

  return asString(payload.gitwebUrl);
}

function statusLabel(locale, status) {
  const key = asString(status);
  return key ? (statusLabels[locale][key] ?? key) : null;
}

function eventView(event, options) {
  const locale = normalizeLocale(event.user?.locale);
  const payload =
    event.payload && typeof event.payload === "object" ? event.payload : {};
  const frontendUrl = options.frontendUrl.replace(/\/$/, "");
  const url = reviewUrl(payload, frontendUrl);
  const gitwebUrl = asString(payload.gitwebUrl);

  return {
    app: "git-web-review",
    locale,
    type: event.type,
    notificationId: event.notificationId,
    createdAt: event.createdAt,
    user: event.user,
    payload,
    title: reviewTitle(payload),
    url,
    gitwebUrl,
    hasUrl: !!url,
    hasGitwebUrl: !!gitwebUrl,
    showGitwebUrl: !!gitwebUrl && gitwebUrl !== url,
    actor: asString(payload.actorNickname) ?? asString(payload.actorEmail),
    ownerEmail: asString(payload.ownerEmail),
    message: asString(payload.message),
    commentExcerpt: asString(payload.commentExcerpt),
    previousStatus: asString(payload.previousStatus),
    nextStatus: asString(payload.nextStatus),
    previousStatusLabel: statusLabel(locale, payload.previousStatus),
    nextStatusLabel: statusLabel(locale, payload.nextStatus),
    sourceProject: asString(payload.sourceProject),
    sourceBranch: asString(payload.sourceBranch),
    sourceCommit: asString(payload.sourceCommit),
    rawPayload: JSON.stringify(payload),
  };
}

/**
 * The type and locale come from the Redis event and are used to build a file
 * path, which is then rendered as a template. The backend only ever puts values
 * from its own enum there, but the relay must not depend on another service's
 * discipline to avoid reading an arbitrary file.
 */
const KNOWN_TEMPLATE_TYPES = new Set([
  "TEXT",
  "REVIEW_PENDING",
  "REVIEW_STATUS_CHANGED",
  "COMMENT_RECEIVED",
  "COMMENT_MENTION",
  "COMMIT_REVIEWED",
  "REVIEW_NEW_VERSION",
  "COMMENT_RESOLVED",
  "COMMIT_ACKED",
  "DEFAULT",
]);

const KNOWN_LOCALES = new Set(["FR", "EN"]);

async function readTemplate(templatesDir, locale, type) {
  if (!KNOWN_LOCALES.has(locale) || !KNOWN_TEMPLATE_TYPES.has(type)) {
    const error = new Error(`Unknown notification template ${locale}/${type}`);
    error.code = "ENOENT";
    throw error;
  }

  const filePath = path.join(templatesDir, locale, `${type}.njk`);
  const cacheKey = filePath;
  if (templateCache.has(cacheKey)) {
    return templateCache.get(cacheKey);
  }

  const template = await fs.readFile(filePath, "utf8");
  templateCache.set(cacheKey, template);
  return template;
}

async function loadTemplate(event, templatesDir) {
  const locale = normalizeLocale(event.user?.locale);
  const type = asString(event.type) ?? "DEFAULT";
  const candidates = [
    [locale, type],
    ["FR", type],
    [locale, "DEFAULT"],
    ["FR", "DEFAULT"],
  ];

  for (const [candidateLocale, candidateType] of candidates) {
    try {
      return await readTemplate(templatesDir, candidateLocale, candidateType);
    } catch (error) {
      if (error?.code !== "ENOENT") {
        throw error;
      }
    }
  }

  throw new Error(`No notification template found for ${locale}/${type}`);
}

export async function renderIrcNotification(event, options) {
  const view = eventView(event, options);
  const format = asString(event.user?.ircFormat);
  const rendered = format
    ? formatNotification(format, view)
    : templateEnv.renderString(
        await loadTemplate(event, options.templatesDir ?? defaultTemplatesDir),
        view,
      );
  return rendered
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean)
    .join(" - ");
}
