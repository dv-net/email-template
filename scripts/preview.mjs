import { spawn } from "node:child_process";
import { readdirSync, readFileSync } from "node:fs";
import { createServer } from "node:http";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = dirname(dirname(fileURLToPath(import.meta.url)));
const templatesDir = join(root, "mustache", "templates");
const commonDir = join(root, "mustache", "common");
const i18nDir = join(root, "i18n");
const port = Number(process.env.PORT) || 4173;

const titles = {
  user_verification: ["verification_email_title", "verification_email_subject"],
  user_change_email: ["change_email_title", "change_email_subject"],
  user_access_key_changed: ["user_access_key_changed_email_title", "user_access_key_changed_email_subject"],
  user_authorization_from_new_device: [
    "user_authorization_from_new_device_email_title",
    "user_authorization_from_new_device_email_subject",
  ],
  user_forgot_password: ["user_forgot_password_email_title", "user_forgot_password_email_subject"],
  user_registration: ["user_registration_email_title", "user_registration_email_subject"],
  external_wallet_requested: ["external_wallet_requested_email_title", "external_wallet_requested_email_subject"],
  user_password_reset: ["user_password_changed_email_title", "user_password_changed_email_subject"],
  user_email_reset: ["user_email_reset_email_title", "user_email_reset_email_subject"],
  user_remind_verification: ["remind_verification_email_title", "remind_verification_email_subject"],
  user_update_setting_verification: [
    "setting_update_verification_email_title",
    "setting_update_verification_email_subject",
  ],
  user_test_email: ["user_test_email_title", "user_test_email_subject"],
  two_factor_authentication: ["two_factor_authentication_email_title", "two_factor_authentication_email_subject"],
  user_crypto_receipt: ["user_crypto_receipt.email.title", "user_crypto_receipt.email.subject"],
  refund_verification_code: ["refund_verification_code_email_title", "refund_verification_code_email_subject"],
  user_invite: ["invite_user_email_title", "invite_user_email_subject"],
  deposit_aml_blocked: ["deposit_aml_blocked.email.title", "deposit_aml_blocked.email.subject"],
  aml_refund: ["aml_refund.email.title", "aml_refund.email.subject"],
};

function listTemplates() {
  return readdirSync(templatesDir)
    .filter((name) => name.endsWith(".mustache"))
    .map((name) => name.slice(0, -".mustache".length))
    .sort();
}

function listLocales() {
  return readdirSync(i18nDir)
    .filter((name) => name.endsWith(".json"))
    .map((name) => name.slice(0, -5))
    .sort((a, b) => Number(b === "ru") - Number(a === "ru") || a.localeCompare(b));
}

function readJson(path) {
  return JSON.parse(readFileSync(path, "utf8"));
}

function snakeToCamel(key) {
  return key.replace(/_([a-z])/g, (_, letter) => letter.toUpperCase());
}

function camelize(value) {
  if (Array.isArray(value)) return value.map(camelize);
  if (value && typeof value === "object") {
    const out = {};
    for (const [key, item] of Object.entries(value)) out[snakeToCamel(key)] = camelize(item);
    return out;
  }
  return value;
}

function getPath(source, path) {
  return path.split(".").reduce((current, key) => current?.[key], source);
}

function expandPartials(template, stack = new Set()) {
  return template.replace(/\{\{>\s*([A-Za-z0-9_-]+)\s*\}\}/g, (_, name) => {
    if (stack.has(name)) return "";
    const file = join(commonDir, `${name}.mustache`);
    stack.add(name);
    const partial = expandPartials(readFileSync(file, "utf8"), stack);
    stack.delete(name);
    return partial;
  });
}

function isSectionTruthy(value) {
  if (Array.isArray(value)) return value.length > 0;
  return Boolean(value);
}

function escapeRegExp(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function findSectionEnd(template, from, name) {
  let depth = 1;
  let i = from;
  const token = escapeRegExp(name);
  const open = new RegExp(`\\{\\{\\s*[#^]\\s*${token}\\s*\\}\\}`, "y");
  const close = new RegExp(`\\{\\{\\s*/\\s*${token}\\s*\\}\\}`, "y");
  while (i < template.length) {
    const next = template.indexOf("{{", i);
    if (next === -1) break;
    open.lastIndex = next;
    close.lastIndex = next;
    if (open.test(template)) {
      depth += 1;
      i = open.lastIndex;
      continue;
    }
    if (close.test(template)) {
      depth -= 1;
      if (depth === 0) return { start: next, end: close.lastIndex };
      i = close.lastIndex;
      continue;
    }
    const end = template.indexOf("}}", next);
    i = end === -1 ? template.length : end + 2;
  }
  throw new Error(`Unclosed section {{#${name}}}`);
}

function lookup(data, name) {
  if (Object.prototype.hasOwnProperty.call(data, name)) return data[name];
  if (!name.includes(".")) return undefined;
  let current = data;
  for (const part of name.split(".")) {
    if (current == null || typeof current !== "object") return undefined;
    current = current[part];
  }
  return current;
}

function escapeHtml(value) {
  return String(value)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

function renderMustache(template, data, escapeValues) {
  let out = "";
  let i = 0;
  while (i < template.length) {
    const open = template.indexOf("{{", i);
    if (open === -1) {
      out += template.slice(i);
      break;
    }
    out += template.slice(i, open);
    const close = template.indexOf("}}", open);
    if (close === -1) {
      out += template.slice(open);
      break;
    }
    const raw = template.slice(open + 2, close).trim();
    const end = close + 2;
    const unescaped = raw.startsWith("{") || raw.startsWith("&");
    const tag = unescaped ? raw.replace(/^[{&]\s*/, "").replace(/\s*\}$/, "") : raw;
    if (tag.startsWith("#") || tag.startsWith("^")) {
      const name = tag.slice(1).trim();
      const section = findSectionEnd(template, end, name);
      const inner = template.slice(end, section.start);
      const value = lookup(data, name);
      const show = tag.startsWith("^") ? !isSectionTruthy(value) : isSectionTruthy(value);
      if (show) {
        if (tag.startsWith("#") && Array.isArray(value)) {
          for (const item of value) {
            const ctx = item && typeof item === "object" ? { ...data, ...item } : data;
            out += renderMustache(inner, ctx, escapeValues);
          }
        } else {
          out += renderMustache(inner, data, escapeValues);
        }
      }
      i = section.end;
    } else if (tag.startsWith("/") || tag.startsWith(">") || tag.startsWith("!")) {
      i = end;
    } else {
      const value = lookup(data, tag);
      const text = value == null ? "" : String(value);
      out += escapeValues && !unescaped ? escapeHtml(text) : text;
      i = end;
    }
  }
  return out;
}

function render(template, data) {
  const expanded = expandPartials(template);
  // Locale strings can contain {{placeholders}}, same as the second backend pass.
  return renderMustache(renderMustache(expanded, data, true), data, true);
}

function withPreviewPageBackground(html) {
  const style = "<style>body, body > center { background: #fff !important; background-color: #fff !important; }</style>";
  return html.includes("</body>") ? html.replace("</body>", `${style}</body>`) : `${html}${style}`;
}

function previewData(slug, locale) {
  const copy = readJson(join(i18nDir, `${locale}.json`));
  const data = camelize(copy);
  const [titlePath, subjectPath] = titles[slug] ?? [];
  const title = titlePath ? getPath(copy, titlePath) : slug;
  const subject = subjectPath ? getPath(copy, subjectPath) : title;
  data.emailTitle = title ?? data.emailTitle;

  Object.assign(data, samplesFor(slug, data));
  return { title: title || slug, subject: subject || title || slug, data };
}

function samplesFor(slug, data) {
  const wallets = [
    {
      walletCurrency: "USDT.Tron",
      walletCurrencyName: "USDT",
      walletBlockchain: "tron",
      walletBlockchainName: "Tron",
      walletAddress: "TXYZopYRdj2D9XRtbG411XZZ3kM5VkAeBf",
      walletIsFirst: true,
      showBlockchain: true,
    },
    {
      walletCurrency: "TRX.Tron",
      walletCurrencyName: "TRX",
      walletBlockchain: "tron",
      walletBlockchainName: "Tron",
      walletAddress: "TXYZopYRdj2D9XRtbG411XZZ3kM5VkAeBf",
      walletIsFirst: false,
      showBlockchain: true,
    },
  ];

  const shared = {
    user_verification: { verifyEmailCode: "482913" },
    user_forgot_password: { userForgotPasswordCode: "482913" },
    user_change_email: { changeEmailCode: "482913" },
    user_update_setting_verification: { code: "482913" },
    refund_verification_code: { refundVerificationCode: "482913" },
    user_email_reset: { newEmail: "new@example.com" },
    user_invite: {
      inviteUserRole: "Admin",
      InviteUserRole: "Admin",
      inviteUserLink: "https://my.dv.net/invite/preview",
    },
    user_authorization_from_new_device: {
      newAuthorizationAccountEmail: "user@example.com",
      newAuthorizationLocation: "Berlin, DE",
      newAuthorizationIP: "203.0.113.10",
      newAuthorizationTimestamp: "8 Dec 2026, 12:04 UTC",
    },
    two_factor_authentication: { isEnabled: true },
    external_wallet_requested: { notificationHash: "8f3c1a9e", wallets },
    user_crypto_receipt: {
      tokenAmount: "125.50",
      tokenSymbol: "USDT",
      usdAmount: "125.50",
      blockchainName: "Tron",
      blockchainCurrencyId: "USDT.Tron",
      transactionHash: "9f2c6a1b0e44d7c8a5b3f1d0e6c7a8b9",
      senderWallet: "TXYZopYRdj2D9XRtbG411XZZ3kM5VkAeBf",
      paymentDate: "8 Dec 2026, 12:00 UTC",
      isCompleted: true,
      isPending: false,
      isFailed: false,
      paymentStatusText: data.userCryptoReceipt?.paymentStatus?.completed ?? "Completed",
    },
    deposit_aml_blocked: {
      tokenAmount: "100.5",
      tokenSymbol: "USDT",
      usdAmount: "100.49",
      blockchainName: "TRON",
      blockchainCurrencyId: "USDT.Tron",
      transactionHash: "0xabc123",
      toAddress: "TXyz",
      paymentDate: "2026-11-12 10:00:00",
      blockedTransactionId: "11111111-2222-3333-4444-555555555555",
      riskScore: "87",
      riskLevelText: data.depositAmlBlocked?.riskLevels?.high ?? "High",
      hasBlockReasons: true,
      blockReasons: [
        { isTotalRiskScore: true, value: "87" },
        { isRiskLevel: true, value: "3" },
        { isSignal: true, signalLabel: "Sanctions", value: "28" },
        { isSignal: true, value: "5" },
      ],
    },
    aml_refund: {
      usdAmount: "$34",
      tokenSymbol: "USDT",
      blockchainName: "Tron",
      paymentDate: "15.12.2026, 14:32",
      timezone: "UTC",
      transactionHash: "0x8F3A91C7D4E28B76",
      transactionUrl: "https://tronscan.org/#/transaction/preview",
      blockReason: "Risk Fraud 33%",
      refundUrl: "https://my.dv.net/refund/preview",
      storageDays: "90",
      daysLeft: "84",
    },
  };

  return shared[slug] ?? {};
}

const pageStyle = `
  :root { color-scheme: light; }
  * { box-sizing: border-box; }
  body {
    margin: 0;
    background: #fff;
    color: #1c1e24;
    font: 14px/1.4 -apple-system, BlinkMacSystemFont, "Segoe UI", Helvetica, Arial, sans-serif;
  }
  header {
    display: flex;
    align-items: center;
    gap: 16px;
    height: 68px;
    padding: 0 24px;
    background: #fff;
    border-bottom: 1px solid #d9dee5;
  }
  h1 { margin: 0; font-size: 14px; font-weight: 650; }
  .brand {
    display: flex;
    align-items: center;
    padding: 0;
    border-radius: 0;
    color: inherit;
  }
  .brand:hover { background: transparent; }
  .brand img { display: block; height: 36px; width: auto; }
  a {
    color: #167eb4;
    text-decoration: none;
    border-radius: 999px;
    padding: 4px 10px;
  }
  a:hover { background: #f2f7fb; }
  .preview {
    display: flex;
    flex-direction: column;
    height: 100vh;
  }
  .letter-bar { gap: 20px; }
  .letter-bar .brand {
    margin-right: 8px;
    padding-right: 24px;
    border-right: 1px solid #e4e8ee;
  }
  .template-name {
    margin-left: 4px;
    margin-right: auto;
    min-width: 0;
  }
  .template-name h1 {
    margin: 0;
    font-size: 16px;
    line-height: 22px;
    font-weight: 650;
    letter-spacing: -0.01em;
  }
  .back {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    padding: 6px 12px;
    border: 1px solid #d9dee5;
    border-radius: 999px;
    color: #1c1e24;
    background: #fff;
  }
  .back:hover { background: #f2f7fb; }
  .locale { position: relative; }
  .locale summary {
    display: flex;
    align-items: center;
    min-width: 92px;
    padding: 8px 36px 8px 14px;
    border: 1px solid #d9dee5;
    border-radius: 8px;
    background: #fff url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 16 16'%3E%3Cpath d='M4 6l4 4 4-4' fill='none' stroke='%235c6170' stroke-width='1.5' stroke-linecap='round' stroke-linejoin='round'/%3E%3C/svg%3E") right 12px center / 16px no-repeat;
    color: #1c1e24;
    font-size: 15px;
    list-style: none;
    cursor: pointer;
  }
  .locale summary::-webkit-details-marker { display: none; }
  .locale ul {
    position: absolute;
    z-index: 2;
    right: 0;
    top: calc(100% + 6px);
    margin: 0;
    padding: 6px;
    min-width: 148px;
    max-height: 280px;
    overflow-y: auto;
    list-style: none;
    background: #fff;
    border: 1px solid #e4e8ee;
    border-radius: 10px;
    box-shadow: 0 10px 24px rgba(22, 126, 180, 0.12);
  }
  .locale a {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 24px;
    padding: 8px 14px;
    border-radius: 8px;
    color: #1c1e24;
  }
  .locale a:hover { background: #f2f7fb; }
  .locale svg { display: block; flex: none; }
  main { padding: 24px 16px 48px; }
  .letters {
    margin: 0;
    padding: 0;
    list-style: none;
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(240px, 1fr));
    gap: 12px;
  }
  .letters a {
    display: flex;
    flex-direction: column;
    align-items: flex-start;
    gap: 12px;
    height: 100%;
    padding: 16px;
    border: 1px solid #e4e8ee;
    border-radius: 12px;
    background: #fff;
    color: #1c1e24;
    transition: transform 180ms ease, box-shadow 180ms ease, border-color 180ms ease;
  }
  .letters a:hover {
    transform: translateY(-2px);
    border-color: #c5dff0;
    background: #fff;
    box-shadow: 0 10px 24px rgba(22, 126, 180, 0.12);
  }
  .letters a:focus-visible {
    outline: 2px solid #167eb4;
    outline-offset: 2px;
  }
  .mail {
    display: grid;
    place-items: center;
    width: 40px;
    height: 40px;
    border-radius: 10px;
    background: #f2f7fb;
    color: #167eb4;
  }
  .letter-title {
    display: flex;
    align-items: flex-start;
    gap: 12px;
    width: 100%;
    min-width: 0;
  }
  .letter-copy {
    display: flex;
    flex-direction: column;
    gap: 2px;
    min-width: 0;
  }
  .letters strong {
    min-width: 0;
    font-size: 15px;
    font-weight: 650;
    line-height: 20px;
    overflow-wrap: break-word;
  }
  .letter-slug {
    color: #8b919e;
    font-size: 12px;
    line-height: 16px;
    font-weight: 500;
    overflow-wrap: anywhere;
  }
  @media (prefers-reduced-motion: reduce) {
    .letters a { transition: none; }
    .letters a:hover { transform: none; }
  }
  iframe {
    display: block;
    width: 100%;
    flex: 1;
    min-height: 0;
    border: 0;
    background: #fff;
  }
`;

function layout(title, body) {
  return `<!DOCTYPE html>
<html lang="ru">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>${escapeHtml(title)}</title>
  <style>${pageStyle}</style>
</head>
<body>
${body}
</body>
</html>`;
}

function indexPage() {
  const locales = listLocales();
  const locale = locales.includes("ru") ? "ru" : locales[0];
  const items = listTemplates()
    .map((slug) => {
      const href = locale ? `/${slug}/${locale}` : `/${slug}`;
      let name = slug;
      if (locale) {
        try {
          name = previewData(slug, locale).title;
        } catch {
          name = slug;
        }
      }
      const slugLabel = escapeHtml(slug).replaceAll("_", "_<wbr>");
      return `<li><a href="${escapeHtml(href)}"><span class="letter-title"><span class="mail" aria-hidden="true"><svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linejoin="round"><path d="M3.5 6.5h17v11h-17z"/><path d="M3.5 7.5 12 13l8.5-5.5"/></svg></span><span class="letter-copy"><strong>${escapeHtml(name)}</strong><span class="letter-slug">${slugLabel}</span></span></span></a></li>`;
    })
    .join("");

  return layout(
    "DV.net",
    `<header>
  <a class="brand" href="/"><img src="https://cdn.dv.net/img/logo.png" alt="DV.net" width="124" height="36"></a>
</header>
<main>
  <ul class="letters">${items || "<li>Шаблонов нет</li>"}</ul>
</main>`,
  );
}

function previewPage(slug, locale) {
  const locales = listLocales();
  const { subject } = previewData(slug, locale);
  const options = locales
    .map((item) => {
      const current = item === locale ? ' aria-current="page"' : "";
      const mark =
        item === locale
          ? '<svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true"><path d="M3.5 8.5 6.5 11.5 12.5 4.5" fill="none" stroke="#167eb4" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"/></svg>'
          : "";
      return `<li><a href="/${slug}/${item}"${current}>${escapeHtml(item)}${mark}</a></li>`;
    })
    .join("");

  return layout(
    subject,
    `<div class="preview">
<header class="letter-bar">
  <a class="brand" href="/"><img src="https://cdn.dv.net/img/logo.png" alt="DV.net" width="124" height="36"></a>
  <a class="back" href="/">Назад</a>
  <div class="template-name">
    <h1>${escapeHtml(slug)}</h1>
  </div>
  <details class="locale">
    <summary aria-label="Язык, ${escapeHtml(locale)}">${escapeHtml(locale)}</summary>
    <ul>${options}</ul>
  </details>
</header>
<iframe title="${escapeHtml(subject)}" src="/${slug}/${locale}/raw"></iframe>
</div>`,
  );
}

function send(res, status, body, type) {
  res.writeHead(status, {
    "content-type": `${type}; charset=utf-8`,
    "cache-control": "no-store",
  });
  res.end(body);
}

const server = createServer((req, res) => {
  const url = new URL(req.url ?? "/", `http://127.0.0.1:${port}`);
  const parts = url.pathname.split("/").filter(Boolean);

  if (parts.length === 0) {
    send(res, 200, indexPage(), "text/html");
    return;
  }

  const [slug, locale, raw] = parts;
  if (!listTemplates().includes(slug)) {
    send(res, 404, "Шаблон не найден", "text/plain");
    return;
  }

  const locales = listLocales();
  if (!locale || !locales.includes(locale)) {
    const fallback = locales[0];
    if (!fallback) {
      send(res, 404, "Нет локалей", "text/plain");
      return;
    }
    res.writeHead(302, { location: `/${slug}/${fallback}` });
    res.end();
    return;
  }

  try {
    if (raw === "raw" && parts.length === 3) {
      const { data } = previewData(slug, locale);
      const template = readFileSync(join(templatesDir, `${slug}.mustache`), "utf8");
      send(res, 200, withPreviewPageBackground(render(template, data)), "text/html");
      return;
    }
    if (parts.length === 2) {
      send(res, 200, previewPage(slug, locale), "text/html");
      return;
    }
  } catch (error) {
    send(res, 500, error instanceof Error ? error.message : "Ошибка", "text/plain");
    return;
  }

  send(res, 404, "Не найдено", "text/plain");
});

server.listen(port, "127.0.0.1", () => {
  const address = `http://127.0.0.1:${port}`;
  console.log(address);
  if (process.platform === "darwin" && !process.env.PREVIEW_NO_OPEN) {
    spawn("open", [address], { stdio: "ignore", detached: true }).unref();
  }
});
