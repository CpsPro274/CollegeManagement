function loadNodemailer() {
  try {
    return require("nodemailer");
  } catch {
    return null;
  }
}

function isSmtpConfigured() {
  return Boolean(
    process.env.SMTP_HOST &&
      process.env.SMTP_USER &&
      process.env.SMTP_PASS &&
      loadNodemailer()
  );
}

function isDevOtpAllowed() {
  return (
    process.env.NODE_ENV === "development" &&
    process.env.ALLOW_DEV_OTP === "true"
  );
}

function isMailerAvailable() {
  return isSmtpConfigured() || isDevOtpAllowed();
}

async function sendOtpEmail(toEmail, otp) {
  if (process.env.SMTP_HOST && process.env.SMTP_USER && process.env.SMTP_PASS) {
    const nodemailer = loadNodemailer();
    if (nodemailer) {
      const transporter = nodemailer.createTransport({
        host: process.env.SMTP_HOST,
        port: Number(process.env.SMTP_PORT || 587),
        secure: Number(process.env.SMTP_PORT) === 465,
        auth: {
          user: process.env.SMTP_USER,
          pass: process.env.SMTP_PASS,
        },
      });

      await transporter.sendMail({
        from: process.env.SMTP_FROM || process.env.SMTP_USER,
        to: toEmail,
        subject: "SVKM Portal — Password Reset OTP",
        text: `Your SVKM password reset OTP is ${otp}. It expires in 30 seconds.`,
        html: `<p>Your SVKM password reset OTP is <strong>${otp}</strong>.</p><p>This OTP expires in <strong>30 seconds</strong>.</p>`,
      });

      return { sentVia: "smtp" };
    }
  }

  if (isDevOtpAllowed()) {
    console.log(`[DEV OTP] Password reset OTP for ${toEmail}: ${otp} (expires in 30s)`);
    return { sentVia: "console", devOtp: otp };
  }

  const err = new Error("Email delivery service is not configured");
  err.statusCode = 503;
  throw err;
}

async function sendTestNotificationEmail(toEmails, { subject, text }) {
  if (!isSmtpConfigured() || !Array.isArray(toEmails) || toEmails.length === 0) {
    return { sent: 0 };
  }
  const nodemailer = loadNodemailer();
  if (!nodemailer) return { sent: 0 };

  const transporter = nodemailer.createTransport({
    host: process.env.SMTP_HOST,
    port: Number(process.env.SMTP_PORT || 587),
    secure: Number(process.env.SMTP_PORT) === 465,
    auth: {
      user: process.env.SMTP_USER,
      pass: process.env.SMTP_PASS,
    },
  });

  await transporter.sendMail({
    from: process.env.SMTP_FROM || process.env.SMTP_USER,
    bcc: toEmails.filter(Boolean),
    subject,
    text,
  });
  return { sent: toEmails.length };
}

module.exports = {
  sendOtpEmail,
  sendTestNotificationEmail,
  isMailerAvailable,
  isDevOtpAllowed,
};
