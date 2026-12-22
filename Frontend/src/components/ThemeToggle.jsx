import "./ThemeToggle.css";

function ThemeToggle({ theme, onToggle, floating = false }) {
  const isDark = theme === "dark";

  return (
    <button
      type="button"
      className={`theme-toggle ${isDark ? "is-dark" : "is-light"} ${
        floating ? "is-floating" : ""
      }`}
      onClick={onToggle}
      aria-label={isDark ? "Switch to light mode" : "Switch to dark mode"}
      title={isDark ? "Switch to light mode" : "Switch to dark mode"}
    >
      <span className="toggle-stars" aria-hidden="true">
        <span className="star s1" />
        <span className="star s2" />
        <span className="star s3" />
      </span>

      <span className="toggle-thumb" aria-hidden="true">
        <svg className="icon-sun" viewBox="0 0 24 24" fill="none">
          <circle cx="12" cy="12" r="4.5" fill="currentColor" />
          <path
            d="M12 2v2.5M12 19.5V22M4.93 4.93l1.77 1.77M17.3 17.3l1.77 1.77M2 12h2.5M19.5 12H22M4.93 19.07l1.77-1.77M17.3 6.7l1.77-1.77"
            stroke="currentColor"
            strokeWidth="2"
            strokeLinecap="round"
          />
        </svg>

        <svg className="icon-moon" viewBox="0 0 24 24" fill="none">
          <path
            d="M20.35 15.35A8.5 8.5 0 0 1 8.65 3.65a8.5 8.5 0 1 0 11.7 11.7Z"
            fill="currentColor"
          />
        </svg>
      </span>
    </button>
  );
}

export default ThemeToggle;
