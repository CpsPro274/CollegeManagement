import { useEffect, useState } from "react";
import ThemeToggle from "../components/ThemeToggle";
import SvkmLogo from "../components/SvkmLogo";
import "./LoginPage.css";

function ResetPassword({ onBackToLogin, theme, onToggleTheme }) {
  const [step, setStep] = useState(1); // 1: email, 2: otp, 3: new password
  const [email, setEmail] = useState("");
  const [otp, setOtp] = useState("");
  const [secondsLeft, setSecondsLeft] = useState(0);
  const [devOtpHint, setDevOtpHint] = useState("");
  const [resetToken, setResetToken] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [showNewPassword, setShowNewPassword] = useState(false);
  const [showConfirmPassword, setShowConfirmPassword] = useState(false);
  const [error, setError] = useState("");
  const [info, setInfo] = useState("");
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    if (step !== 2 || secondsLeft <= 0) return undefined;
    const timer = setInterval(() => {
      setSecondsLeft((prev) => (prev > 0 ? prev - 1 : 0));
    }, 1000);
    return () => clearInterval(timer);
  }, [step, secondsLeft]);

  async function handleSendOtp(e) {
    if (e) e.preventDefault();
    setError("");
    setInfo("");
    setDevOtpHint("");
    setResetToken("");

    if (!email.trim()) {
      setError("Please enter your registered email.");
      return;
    }

    setLoading(true);
    try {
      const res = await fetch("/api/auth/forgot-password", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email: email.trim() }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setError(data.message || "Could not send OTP.");
        return;
      }

      setSecondsLeft(data.expiresInSeconds || 30);
      setOtp("");
      setStep(2);
      setInfo(data.message || "OTP sent to your registered email.");
      if (data.devOtp) {
        setDevOtpHint(`Dev mode OTP: ${data.devOtp}`);
      }
    } catch {
      setError("Unable to reach server.");
    } finally {
      setLoading(false);
    }
  }

  async function handleVerifyOtp(e) {
    e.preventDefault();
    setError("");
    setInfo("");

    if (secondsLeft <= 0) {
      setError("OTP expired (30s limit). Please resend OTP.");
      return;
    }

    if (!otp.trim()) {
      setError("Please enter the 6-digit OTP.");
      return;
    }

    setLoading(true);
    try {
      const res = await fetch("/api/auth/verify-otp", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email: email.trim(), otp: otp.trim() }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setError(data.message || "OTP verification failed.");
        return;
      }

      if (!data.resetToken) {
        setError("Reset token was not returned. Please request a new OTP.");
        return;
      }

      setResetToken(data.resetToken);
      setDevOtpHint("");
      setStep(3);
    } catch {
      setError("Unable to reach server.");
    } finally {
      setLoading(false);
    }
  }

  async function handleResetPassword(e) {
    e.preventDefault();
    setError("");

    if (!resetToken) {
      setError("Reset session missing or expired. Please request and verify a new OTP.");
      return;
    }

    if (newPassword.length < 6) {
      setError("Password must be at least 6 characters.");
      return;
    }

    if (newPassword !== confirmPassword) {
      setError("Passwords do not match.");
      return;
    }

    setLoading(true);
    try {
      const res = await fetch("/api/auth/reset-password", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          email: email.trim(),
          resetToken,
          newPassword,
          confirmPassword,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setError(data.message || "Failed to update password.");
        return;
      }

      setResetToken("");
      onBackToLogin("Password updated successfully. Please log in with your new password.");
    } catch {
      setError("Unable to reach server.");
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="login-container">
      <ThemeToggle theme={theme} onToggle={onToggleTheme} floating />
      <div className="login-card">
        <div className="login-header">
          <div className="login-logo-row">
            <SvkmLogo size={44} />
          </div>
          <span className="login-brand">SVKM Academic Portal</span>
          <h1>Reset Password</h1>
          <p>
            {step === 1 && "Enter your email to receive a 30-second OTP."}
            {step === 2 && `Enter the OTP sent to ${email}`}
            {step === 3 && "Enter and confirm your new password."}
          </p>
        </div>

        {step === 1 && (
          <form className="login-form" onSubmit={handleSendOtp} noValidate>
            <div className="form-group">
              <label htmlFor="resetEmail">Email</label>
              <input
                id="resetEmail"
                type="email"
                placeholder="name@svkm.edu.in"
                autoComplete="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                required
              />
            </div>

            {error && <div className="login-error" role="alert">{error}</div>}

            <button type="submit" className="submit-btn" disabled={loading}>
              {loading ? "Sending OTP..." : "Send OTP"}
            </button>
          </form>
        )}

        {step === 2 && (
          <form className="login-form" onSubmit={handleVerifyOtp} noValidate>
            <div className="otp-timer-row">
              <span
                className={secondsLeft > 0 ? "otp-timer" : "otp-timer expired"}
                role="status"
                aria-live="polite"
              >
                {secondsLeft > 0 ? `Expires in ${secondsLeft}s` : "OTP expired"}
              </span>
              <button
                type="button"
                className="link-btn"
                onClick={() => handleSendOtp()}
                disabled={loading || secondsLeft > 0}
              >
                Resend OTP
              </button>
            </div>

            {info && (
              <div className="login-info" role="status" aria-live="polite">
                {info}
              </div>
            )}
            {devOtpHint && (
              <div className="login-info" role="status" aria-live="polite">
                {devOtpHint}
              </div>
            )}

            <div className="form-group">
              <label htmlFor="otpInput">6-Digit OTP</label>
              <input
                id="otpInput"
                type="text"
                inputMode="numeric"
                maxLength={6}
                autoComplete="one-time-code"
                placeholder="Enter 6-digit OTP"
                value={otp}
                onChange={(e) => setOtp(e.target.value)}
                required
              />
            </div>

            {error && <div className="login-error" role="alert">{error}</div>}

            <button type="submit" className="submit-btn" disabled={loading || secondsLeft <= 0}>
              {loading ? "Verifying..." : "Verify OTP"}
            </button>
          </form>
        )}

        {step === 3 && (
          <form className="login-form" onSubmit={handleResetPassword} noValidate>
            <div className="form-group">
              <label htmlFor="newPassword">New Password</label>
              <div className="password-wrap">
                <input
                  id="newPassword"
                  type={showNewPassword ? "text" : "password"}
                  autoComplete="new-password"
                  placeholder="At least 6 characters"
                  value={newPassword}
                  onChange={(e) => setNewPassword(e.target.value)}
                  required
                />
                <button
                  type="button"
                  className="toggle-pw"
                  onClick={() => setShowNewPassword((prev) => !prev)}
                  aria-label={showNewPassword ? "Hide new password" : "Show new password"}
                >
                  {showNewPassword ? "Hide" : "Show"}
                </button>
              </div>
            </div>

            <div className="form-group">
              <label htmlFor="confirmPassword">Re-enter New Password</label>
              <div className="password-wrap">
                <input
                  id="confirmPassword"
                  type={showConfirmPassword ? "text" : "password"}
                  autoComplete="new-password"
                  placeholder="Re-enter new password"
                  value={confirmPassword}
                  onChange={(e) => setConfirmPassword(e.target.value)}
                  required
                />
                <button
                  type="button"
                  className="toggle-pw"
                  onClick={() => setShowConfirmPassword((prev) => !prev)}
                  aria-label={showConfirmPassword ? "Hide confirm password" : "Show confirm password"}
                >
                  {showConfirmPassword ? "Hide" : "Show"}
                </button>
              </div>
            </div>

            {error && <div className="login-error" role="alert">{error}</div>}

            <button type="submit" className="submit-btn" disabled={loading}>
              {loading ? "Updating..." : "Update Password"}
            </button>
          </form>
        )}

        <div className="login-footer">
          <button type="button" className="link-btn" onClick={() => onBackToLogin("")}>
            Back to Login
          </button>
        </div>
      </div>
    </div>
  );
}

export default ResetPassword;
