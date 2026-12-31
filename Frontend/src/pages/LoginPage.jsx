import { useCallback, useEffect, useState } from "react";
import ThemeToggle from "../components/ThemeToggle";
import SvkmLogo from "../components/SvkmLogo";
import ResetPassword from "./ResetPassword";
import "./LoginPage.css";

function LoginPage({ onLoginSuccess, theme, onToggleTheme, view: controlledView, onViewChange }) {
  const [internalView, setInternalView] = useState("login"); // "login" | "reset"
  const view = controlledView ?? internalView;
  const setView = useCallback(
    (next) => {
      if (onViewChange) {
        onViewChange(next);
      } else {
        setInternalView(next);
      }
    },
    [onViewChange]
  );

  const [sapId, setSapId] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [captchaToken, setCaptchaToken] = useState("");
  const [captchaQuestion, setCaptchaQuestion] = useState("");
  const [captchaError, setCaptchaError] = useState("");
  const [captchaAnswer, setCaptchaAnswer] = useState("");
  const [error, setError] = useState("");
  const [successMsg, setSuccessMsg] = useState("");
  const [loading, setLoading] = useState(false);

  const fetchCaptcha = useCallback(async () => {
    setCaptchaError("");
    try {
      const res = await fetch("/api/auth/captcha");
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.captchaToken || !data.question) {
        setCaptchaToken("");
        setCaptchaQuestion("");
        setCaptchaError(data.message || "Unavailable — click Refresh");
        return;
      }
      setCaptchaToken(data.captchaToken);
      setCaptchaQuestion(data.question);
      setCaptchaAnswer("");
    } catch {
      setCaptchaToken("");
      setCaptchaQuestion("");
      setCaptchaError("Unavailable — click Refresh");
    }
  }, []);

  useEffect(() => {
    if (view !== "login") return undefined;
    let active = true;
    fetch("/api/auth/captcha")
      .then(async (res) => {
        const data = await res.json().catch(() => ({}));
        return { ok: res.ok, data };
      })
      .then(({ ok, data }) => {
        if (!active) return;
        if (!ok || !data.captchaToken || !data.question) {
          setCaptchaToken("");
          setCaptchaQuestion("");
          setCaptchaError(data.message || "Unavailable — click Refresh");
          return;
        }
        setCaptchaError("");
        setCaptchaToken(data.captchaToken);
        setCaptchaQuestion(data.question);
        setCaptchaAnswer("");
      })
      .catch(() => {
        if (!active) return;
        setCaptchaToken("");
        setCaptchaQuestion("");
        setCaptchaError("Unavailable — click Refresh");
      });

    return () => {
      active = false;
    };
  }, [view]);

  async function handleSubmit(e) {
    e.preventDefault();
    setError("");
    setSuccessMsg("");

    if (!sapId.trim() || !password || !captchaAnswer.trim()) {
      setError("Please enter your SAP ID, password, and captcha.");
      return;
    }

    if (!captchaToken) {
      setError("Captcha is unavailable. Click Refresh to load a new captcha.");
      return;
    }

    setLoading(true);
    try {
      const res = await fetch("/api/auth/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          sapId: sapId.trim(),
          password,
          captchaToken,
          captchaAnswer: captchaAnswer.trim(),
        }),
      });

      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setError(data.message || "Login failed. Please check your credentials.");
        fetchCaptcha();
        return;
      }

      onLoginSuccess(data);
    } catch {
      setError("Unable to reach server. Make sure the backend is running.");
    } finally {
      setLoading(false);
    }
  }

  if (view === "reset") {
    return (
      <ResetPassword
        theme={theme}
        onToggleTheme={onToggleTheme}
        onBackToLogin={(msg) => {
          setError("");
          setSuccessMsg(msg || "");
          setView("login");
        }}
      />
    );
  }

  return (
    <div className="login-container">
      <ThemeToggle theme={theme} onToggle={onToggleTheme} floating />
      <div className="login-card">
        <div className="login-header">
          <div className="login-logo-row">
            <SvkmLogo size={44} />
          </div>
          <span className="login-brand">SVKM Admin Portal</span>
          <h1>Sign In</h1>
          <p>Enter your admin SAP ID and password to sign in.</p>
        </div>

        {successMsg && (
          <div className="login-success" role="status" aria-live="polite">
            {successMsg}
          </div>
        )}

        <form className="login-form" onSubmit={handleSubmit} noValidate>
          <div className="form-group">
            <label htmlFor="sapId">SAP ID</label>
            <input
              id="sapId"
              type="text"
              inputMode="numeric"
              placeholder="Enter your SAP ID"
              value={sapId}
              onChange={(e) => setSapId(e.target.value)}
              autoComplete="username"
              required
            />
          </div>

          <div className="form-group">
            <label htmlFor="password">Password</label>
            <div className="password-wrap">
              <input
                id="password"
                type={showPassword ? "text" : "password"}
                placeholder="Enter your password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                autoComplete="current-password"
                required
              />
              <button
                type="button"
                className="toggle-pw"
                onClick={() => setShowPassword((prev) => !prev)}
                aria-label={showPassword ? "Hide password" : "Show password"}
              >
                {showPassword ? "Hide" : "Show"}
              </button>
            </div>
          </div>

          <div className="form-group">
            <label htmlFor="captchaInput">Captcha</label>
            <div className="captcha-row">
              <div
                id="captchaQuestion"
                className={`captcha-question ${captchaError ? "is-error" : ""}`}
                aria-label="Math captcha question"
                aria-live="polite"
              >
                {captchaError || captchaQuestion || "Loading..."}
              </div>
              <button
                type="button"
                className="refresh-captcha-btn"
                onClick={fetchCaptcha}
                aria-label="Refresh captcha question"
                title="Refresh Captcha"
              >
                Refresh
              </button>
            </div>
            <input
              id="captchaInput"
              type="text"
              inputMode="numeric"
              placeholder="Enter answer"
              value={captchaAnswer}
              onChange={(e) => setCaptchaAnswer(e.target.value)}
              autoComplete="off"
              aria-describedby="captchaQuestion"
              required
            />
          </div>

          {error && (
            <div className="login-error" role="alert">
              {error}
            </div>
          )}

          <button type="submit" className="submit-btn" disabled={loading}>
            {loading ? "Signing in..." : "Sign In"}
          </button>
        </form>

        <div className="login-footer">
          <button
            type="button"
            className="link-btn"
            onClick={() => {
              setError("");
              setSuccessMsg("");
              setView("reset");
            }}
          >
            Reset Password
          </button>
        </div>
      </div>
    </div>
  );
}

export default LoginPage;
