#!/usr/bin/env node
// Generates the Supabase Auth email templates (copy-paste HTML for the dashboard) and their local previews.
// Same shell as the backend's invitation email (backend/.../email/EmailLayout.java): table layout, inline CSS, system
// fonts, no images, no JavaScript. Colors: the published palette (primary #107b85, bg #f1f6f7, text #14272e, secondary #52656c), as customised by the owner in the live Supabase dashboard.
//
//   node scripts/build-email-templates.mjs            writes supabase/email-templates/*.html + subjects.md
//                                                     and previews to the folder given by PREVIEW_DIR (default: none)
//
// The Go template variables ({{ .ConfirmationURL }} ...) are emitted verbatim; previews substitute sample values.
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const out = join(root, 'supabase', 'email-templates');
const FONT = "-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif";

function shell({ title, preheader, heading, paragraphs = [], button, code, footnotes = [] }) {
  const p = (t) => `<p style="margin:0 0 16px 0;font:400 16px/24px ${FONT};color:#14272e;">${t}</p>`;
  const small = (t) => `<p style="margin:0 0 8px 0;font:400 13px/19px ${FONT};color:#52656c;">${t}</p>`;
  const btn = button
    ? `<table role="presentation" cellpadding="0" cellspacing="0" border="0" style="margin:0 0 24px 0;"><tr><td align="center" bgcolor="#107b85" style="background:#107b85;border-radius:10px;"><a href="${button.url}" style="display:inline-block;padding:14px 28px;font:700 16px/20px ${FONT};color:#FFFFFF;text-decoration:none;border-radius:10px;">${button.label}</a></td></tr></table>` +
      `<p style="margin:0 0 16px 0;font:400 13px/19px ${FONT};color:#52656c;">Button not working? Copy this link into your browser:<br><a href="${button.url}" style="color:#107b85;word-break:break-all;">${button.url}</a></p>`
    : '';
  const codeBox = code
    ? `<table role="presentation" cellpadding="0" cellspacing="0" border="0" style="margin:0 0 24px 0;"><tr><td style="background:#f1f6f7;border:1px solid #D9E2E8;border-radius:12px;padding:16px 24px;font:700 28px/32px 'SFMono-Regular',Consolas,'Liberation Mono',Menlo,monospace;letter-spacing:6px;color:#14272e;">${code}</td></tr></table>`
    : '';
  return `<!DOCTYPE html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="color-scheme" content="light"><meta name="supported-color-schemes" content="light"><title>${title}</title></head>
<body style="margin:0;padding:0;background:#f1f6f7;">
<div style="display:none;max-height:0;overflow:hidden;opacity:0;color:#f1f6f7;">${preheader}</div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="background:#f1f6f7;"><tr><td align="center" style="padding:24px 12px;">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="max-width:600px;">
<tr><td style="padding:0 4px 16px 4px;"><table role="presentation" cellpadding="0" cellspacing="0" border="0"><tr><td width="36" height="36" align="center" valign="middle" style="background:#107b85;border-radius:10px;color:#FFFFFF;font:700 20px/36px ${FONT};">T</td><td style="padding-left:10px;font:700 20px/24px ${FONT};color:#14272e;">TripSync</td></tr></table></td></tr>
<tr><td style="background:#FFFFFF;border:1px solid #D9E2E8;border-radius:16px;padding:32px 28px;">
<h1 style="margin:0 0 16px 0;font:700 24px/30px ${FONT};color:#14272e;">${heading}</h1>
${paragraphs.map(p).join('\n')}
${btn}${codeBox}
${footnotes.map(small).join('\n')}
</td></tr>
<tr><td align="center" style="padding:20px 12px 0 12px;font:400 13px/19px ${FONT};color:#52656c;"><strong style="color:#14272e;">TripSync</strong> &middot; Plan together. Travel better.</td></tr>
</table></td></tr></table>
</body></html>
`;
}

const IGNORE = 'If you did not request this, you can safely ignore this email.';
const NOT_YOU = 'If this was not you, reset your password straight away from the TripSync sign-in screen.';

// file, dashboard name, subject, variables used, template config
export const templates = [
  {
    file: '01-confirm-signup', name: 'Confirm sign up', subject: 'Confirm your TripSync account',
    vars: ['.ConfirmationURL'],
    html: shell({
      title: 'Confirm your TripSync account', preheader: 'Confirm your email address to start planning trips together.',
      heading: 'Confirm your email address',
      paragraphs: ['Welcome to TripSync! Confirm your email address to finish creating your account and start planning trips with friends.'],
      button: { label: 'Confirm email address', url: '{{ .ConfirmationURL }}' },
      footnotes: ['This link can be used once and expires soon. ' + IGNORE],
    }),
  },
  {
    file: '02-invite-user', name: 'Invite user', subject: "You're invited to join TripSync",
    vars: ['.ConfirmationURL'],
    html: shell({
      title: "You're invited to TripSync", preheader: 'Accept your invitation to create a TripSync account.',
      heading: "You're invited to TripSync",
      paragraphs: ['You have been invited to create a TripSync account, where friends plan trips together. Accept the invitation to set up your account.'],
      button: { label: 'Accept invitation', url: '{{ .ConfirmationURL }}' },
      footnotes: ["Didn't expect this? You can safely ignore this email. No account is created unless you accept."],
    }),
  },
  {
    file: '03-magic-link', name: 'Magic link or OTP', subject: 'Your TripSync sign-in link',
    vars: ['.ConfirmationURL', '.Token'],
    html: shell({
      title: 'Your TripSync sign-in link', preheader: 'Use this link to sign in to TripSync.',
      heading: 'Sign in to TripSync',
      paragraphs: ['Use the button below to sign in. If your device asks for a code instead, enter the code shown here.'],
      button: { label: 'Sign in', url: '{{ .ConfirmationURL }}' },
      code: '{{ .Token }}',
      footnotes: ['This link and code can be used once and expire soon. ' + IGNORE],
    }),
  },
  {
    file: '04-change-email', name: 'Change email address', subject: 'Confirm your new TripSync email address',
    vars: ['.ConfirmationURL', '.Email', '.NewEmail'],
    html: shell({
      title: 'Confirm your new email address', preheader: 'Confirm the new email address for your TripSync account.',
      heading: 'Confirm your new email address',
      paragraphs: ['You asked to change the email address of your TripSync account from <strong>{{ .Email }}</strong> to <strong>{{ .NewEmail }}</strong>. Confirm the change to continue.'],
      button: { label: 'Confirm new email address', url: '{{ .ConfirmationURL }}' },
      footnotes: ['Until you confirm, your account keeps using the current address. ' + IGNORE],
    }),
  },
  {
    file: '05-reset-password', name: 'Reset password', subject: 'Reset your TripSync password',
    vars: ['.ConfirmationURL'],
    html: shell({
      title: 'Reset your TripSync password', preheader: 'Choose a new password for your TripSync account.',
      heading: 'Reset your password',
      paragraphs: ['We received a request to reset the password of your TripSync account. Choose a new one with the button below.'],
      button: { label: 'Reset password', url: '{{ .ConfirmationURL }}' },
      footnotes: ['This link can be used once and expires soon. Your password stays the same until you choose a new one. ' + IGNORE],
    }),
  },
  {
    file: '06-reauthentication', name: 'Reauthentication', subject: '{{ .Token }} is your TripSync verification code',
    vars: ['.Token'],
    html: shell({
      title: 'Your TripSync verification code', preheader: 'Your verification code for a sensitive change.',
      heading: 'Confirm it\'s you',
      paragraphs: ['Enter this code in TripSync to confirm a sensitive change to your account.'],
      code: '{{ .Token }}',
      footnotes: ['Never share this code. TripSync will never ask you for it by email or phone. ' + IGNORE],
    }),
  },
  {
    file: '07-notify-password-changed', name: 'Security notification: Password changed', subject: 'Your TripSync password was changed',
    vars: ['.Email'],
    html: shell({
      title: 'Your password was changed', preheader: 'The password of your TripSync account was changed.',
      heading: 'Your password was changed',
      paragraphs: ['The password of the TripSync account for <strong>{{ .Email }}</strong> was just changed.', NOT_YOU],
    }),
  },
  {
    file: '08-notify-email-changed', name: 'Security notification: Email address changed', subject: 'Your TripSync email address was changed',
    vars: ['.OldEmail', '.Email'],
    html: shell({
      title: 'Your email address was changed', preheader: 'The email address of your TripSync account was changed.',
      heading: 'Your email address was changed',
      paragraphs: ['The email address of your TripSync account was changed from <strong>{{ .OldEmail }}</strong> to <strong>{{ .Email }}</strong>.', NOT_YOU],
    }),
  },
  {
    file: '09-notify-identity-linked', name: 'Security notification: Sign-in method linked', subject: 'A sign-in method was linked to your TripSync account',
    vars: ['.Provider', '.Email'],
    html: shell({
      title: 'A sign-in method was linked', preheader: 'A new way to sign in was added to your TripSync account.',
      heading: 'A sign-in method was linked',
      paragraphs: ['<strong>{{ .Provider }}</strong> was linked as a way to sign in to the TripSync account for <strong>{{ .Email }}</strong>.', NOT_YOU],
    }),
  },
  {
    file: '10-notify-identity-unlinked', name: 'Security notification: Sign-in method removed', subject: 'A sign-in method was removed from your TripSync account',
    vars: ['.Provider', '.Email'],
    html: shell({
      title: 'A sign-in method was removed', preheader: 'A way to sign in was removed from your TripSync account.',
      heading: 'A sign-in method was removed',
      paragraphs: ['<strong>{{ .Provider }}</strong> was removed as a way to sign in to the TripSync account for <strong>{{ .Email }}</strong>.', NOT_YOU],
    }),
  },
];

// Not applicable to TripSync today (no phone numbers, no MFA): not generated, listed in the README instead.
export const notApplicable = ['Phone number changed', 'Verification method added', 'Verification method removed'];

const SAMPLE = {
  '{{ .ConfirmationURL }}': 'https://abcdefgh.supabase.co/auth/v1/verify?token=pkce_0123456789abcdef&type=signup&redirect_to=https://tripsync-frontend-omega.vercel.app',
  '{{ .Token }}': '482915', '{{ .Email }}': 'alex@example.com', '{{ .NewEmail }}': 'alex.new@example.com',
  '{{ .OldEmail }}': 'alex@example.com', '{{ .Provider }}': 'Google',
};
export const sample = (s) => Object.entries(SAMPLE).reduce((t, [k, v]) => t.split(k).join(v), s);

mkdirSync(out, { recursive: true });
for (const t of templates) writeFileSync(join(out, `${t.file}.html`), t.html);
writeFileSync(join(out, 'subjects.md'),
  '# Subject lines\n\nGenerated by `scripts/build-email-templates.mjs`. Paste each subject into the matching template of the Supabase dashboard (Authentication > Emails).\n\n| Template | Subject | Variables used |\n|---|---|---|\n' +
  templates.map((t) => `| ${t.name} | \`${t.subject}\` | ${t.vars.map((v) => `\`{{ ${v} }}\``).join(', ')} |`).join('\n') + '\n');

if (process.env.PREVIEW_DIR) {
  mkdirSync(process.env.PREVIEW_DIR, { recursive: true });
  for (const t of templates) writeFileSync(join(process.env.PREVIEW_DIR, `${t.file}.html`), sample(t.html));
}
console.log(`wrote ${templates.length} templates to ${out}`);
