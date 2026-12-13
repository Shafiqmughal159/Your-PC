export function isEmailConfigured() {
  return Boolean(process.env.RESEND_API_KEY && process.env.EMAIL_FROM && process.env.PUBLIC_APP_URL);
}

export async function sendPasswordResetEmail(email, resetToken) {
  if (!isEmailConfigured()) return { dispatched: false, reason: 'Email delivery is not configured' };
  const base = new URL(process.env.PUBLIC_APP_URL);
  if (process.env.NODE_ENV === 'production' && base.protocol !== 'https:') {
    throw new Error('PUBLIC_APP_URL must use HTTPS in production');
  }
  const resetUrl = new URL('/reset-password.html', base);
  resetUrl.searchParams.set('token', resetToken);
  const response = await fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: {
      'Authorization': `Bearer ${process.env.RESEND_API_KEY}`,
      'Content-Type': 'application/json'
    },
    body: JSON.stringify({
      from: process.env.EMAIL_FROM,
      to: [email],
      subject: 'Reset your Your PC password',
      text: `A password reset was requested for your Your PC account. This link expires in one hour and can only be used once: ${resetUrl.toString()}\n\nIf you did not request this, ignore this email.`,
      html: `<p>A password reset was requested for your Your PC account.</p><p><a href="${resetUrl.toString()}">Reset your password</a></p><p>This link expires in one hour and can only be used once. If you did not request this, ignore this email.</p>`
    })
  });
  if (!response.ok) {
    const detail = await response.text().catch(() => '');
    throw new Error(`Email provider rejected the request (HTTP ${response.status}): ${detail.slice(0, 300)}`);
  }
  return { dispatched: true, provider: 'resend' };
}
