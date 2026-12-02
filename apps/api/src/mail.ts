/** Weekly email digests, sent through the Resend HTTP API. */

export interface DigestItem {
  kind: "mention" | "reply";
  actor_name: string | null;
  thread_id: string;
  thread_title: string;
  post_id: string | null;
}

export interface MailConfig {
  apiKey: string;
  /** e.g. `Community <community@example.com>` (the domain must be verified in Resend). */
  from: string;
}

const escapeHtml = (s: string) =>
  s.replace(
    /[&<>"']/g,
    (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!,
  );

export function renderDigest(name: string, items: readonly DigestItem[], siteUrl: string) {
  const link = (i: DigestItem) =>
    `${siteUrl}/t/${encodeURIComponent(i.thread_id)}${i.post_id ? `#p-${i.post_id}` : ""}`;
  const line = (i: DigestItem) =>
    `${i.actor_name ?? "Someone"} ${i.kind === "mention" ? "mentioned you in" : "replied in"} “${i.thread_title}”`;
  const subject =
    items.length === 1
      ? `New activity: ${items[0]!.thread_title}`
      : `${items.length} new notifications`;
  const text = [
    `Hi ${name},`,
    "",
    "Here's what you missed:",
    "",
    ...items.map((i) => `- ${line(i)}\n  ${link(i)}`),
    "",
    `Turn these emails off in your profile: ${siteUrl}/profile`,
  ].join("\n");
  const html = `<p>Hi ${escapeHtml(name)},</p>
<p>Here's what you missed:</p>
<ul>${items.map((i) => `<li><a href="${escapeHtml(link(i))}">${escapeHtml(line(i))}</a></li>`).join("")}</ul>
<p style="color:#667085;font-size:13px">Turn these emails off in <a href="${escapeHtml(siteUrl)}/profile">your profile</a>.</p>`;
  return { subject, text, html };
}

/** The email with a magic sign-in link (English and German, as we don't know the reader's). */
export function signInMail(to: string, url: string) {
  const subject = "Your sign-in link · Dein Anmeldelink";
  const text = [
    "Sign in to the community with this link (valid for 15 minutes):",
    "Melde dich mit diesem Link an (15 Minuten gültig):",
    "",
    url,
    "",
    "If you didn't ask for it, ignore this email. · Falls du ihn nicht angefordert hast, ignoriere diese E-Mail.",
  ].join("\n");
  const html = `<p>Sign in to the community with this link (valid for 15 minutes):<br>
Melde dich mit diesem Link an (15 Minuten gültig):</p>
<p><a href="${escapeHtml(url)}">${escapeHtml(url)}</a></p>
<p style="color:#667085;font-size:13px">If you didn't ask for it, ignore this email. · Falls du ihn nicht angefordert hast, ignoriere diese E-Mail.</p>`;
  return { to, subject, text, html };
}

export async function sendMail(
  config: MailConfig,
  message: { to: string; subject: string; text: string; html: string },
  fetchImpl: typeof fetch = fetch,
) {
  const response = await fetchImpl("https://api.resend.com/emails", {
    method: "POST",
    headers: { authorization: `Bearer ${config.apiKey}`, "content-type": "application/json" },
    body: JSON.stringify({ from: config.from, ...message }),
  });
  return response.ok;
}
