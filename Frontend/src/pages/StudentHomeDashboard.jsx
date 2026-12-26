import { useCallback, useEffect, useMemo, useState } from "react";
import { BarChart, DonutChart, LineChart } from "../components/Charts";
import QuizPlayerModal from "../components/QuizPlayerModal";
import { subscribeToEvents } from "../utils/sse";
import "./StudentDashboard.css";

function cleanSubjectName(name) {
  return String(name || "").replace(/\s*\(\d{4}\s+Scheme\)$/i, "");
}

function formatPct(pct) {
  if (pct === null || pct === undefined) return "—";
  return `${Number(pct).toFixed(2)}%`;
}

function formatTestDateTime(startIso, endIso) {
  const start = new Date(startIso);
  const end = new Date(endIso);
  if (Number.isNaN(start.getTime())) return "—";
  const datePart = start.toLocaleDateString("en-IN", {
    day: "2-digit",
    month: "short",
  });
  const timeOpts = { hour: "2-digit", minute: "2-digit", hour12: true };
  const startTime = start.toLocaleTimeString("en-IN", timeOpts);
  const endTime = Number.isNaN(end.getTime()) ? "" : ` – ${end.toLocaleTimeString("en-IN", timeOpts)}`;
  return `${datePart}, ${startTime}${endTime}`;
}

function toMinutes(timeStr) {
  const [hh, mm] = String(timeStr || "").split(":").map(Number);
  if (!Number.isFinite(hh) || !Number.isFinite(mm)) return -1;
  return hh * 60 + mm;
}

function formatClockTime(timeStr) {
  const mins = toMinutes(timeStr);
  if (mins < 0) return timeStr || "—";
  const h24 = Math.floor(mins / 60);
  const m = mins % 60;
  const period = h24 >= 12 ? "PM" : "AM";
  const h12 = h24 % 12 === 0 ? 12 : h24 % 12;
  return `${h12}:${String(m).padStart(2, "0")} ${period}`;
}

function getAttendanceTone(percentage) {
  if (percentage === null || percentage === undefined) return "neutral";
  if (percentage >= 85) return "green";
  if (percentage >= 75) return "yellow";
  return "red";
}

function getBarColor(percentage) {
  if (percentage === null || percentage === undefined) return "var(--border-strong)";
  if (percentage >= 85) return "var(--green-bar)";
  if (percentage >= 75) return "var(--yellow-bar)";
  return "var(--red-bar)";
}

function formatTestStatus(test) {
  if (test.isOnlineQuiz) {
    const attemptStatus = test.attemptSummary?.status;
    if (attemptStatus === "submitted" || attemptStatus === "auto_submitted") {
      return { label: "Submitted", tone: "green" };
    }
    if (attemptStatus === "in_progress") {
      return { label: "In Progress", tone: "yellow" };
    }
    if (test.quizStatus === "published") {
      return { label: "Quiz Live", tone: "accent" };
    }
    if (test.quizStatus === "ended") {
      return { label: "Ended", tone: "neutral" };
    }
    return { label: "Scheduled", tone: "neutral" };
  }
  const endMs = test.endTime ? new Date(test.endTime).getTime() : NaN;
  if (Number.isFinite(endMs) && Date.now() >= endMs) {
    return { label: "Ended", tone: "neutral" };
  }
  return { label: "Scheduled", tone: "neutral" };
}

function formatIcaStatus(status) {
  const norm = String(status || "").toUpperCase();
  if (norm === "ABSENT" || norm === "AB") return { label: "Absent", tone: "red" };
  if (norm === "SUBMITTED" || norm === "EVALUATED" || norm === "GRADED") {
    return { label: norm.charAt(0) + norm.slice(1).toLowerCase(), tone: "green" };
  }
  if (norm === "PENDING" || norm === "DRAFT") {
    return { label: norm.charAt(0) + norm.slice(1).toLowerCase(), tone: "yellow" };
  }
  return { label: status || "Recorded", tone: "neutral" };
}

function formatCountdownDuration(ms) {
  const totalSec = Math.max(0, Math.floor(ms / 1000));
  const days = Math.floor(totalSec / 86400);
  const hours = Math.floor((totalSec % 86400) / 3600);
  const mins = Math.floor((totalSec % 3600) / 60);
  const secs = totalSec % 60;
  if (days > 0) return `${days}d ${hours}h`;
  if (hours > 0) return `${hours}h ${mins}m`;
  return `${mins}m ${String(secs).padStart(2, "0")}s`;
}

function formatRelativeTime(dateStr) {
  const d = new Date(dateStr);
  if (Number.isNaN(d.getTime())) return "";
  const diffSec = Math.floor((Date.now() - d.getTime()) / 1000);
  if (diffSec < 60) return "Just now";
  if (diffSec < 3600) return `${Math.floor(diffSec / 60)}m ago`;
  if (diffSec < 86400) return `${Math.floor(diffSec / 3600)}h ago`;
  return d.toLocaleDateString("en-IN", { day: "2-digit", month: "short" });
}

function getAttendanceMarginText(presentHours, totalHours, percentage) {
  if (!totalHours || percentage === null || percentage === undefined) return null;
  if (percentage < 75) {
    const needed = Math.max(1, Math.ceil(3 * totalHours - 4 * presentHours));
    return { text: `Attend next ${needed} hrs for 75%`, tone: "red" };
  }
  const buffer = Math.max(0, Math.floor((4 * presentHours - 3 * totalHours) / 3));
  return { text: `Can miss ${buffer} hrs`, tone: "green" };
}

const HOME_STYLES = `
.shd-shell {
  min-height: calc(100vh - 60px);
  background: var(--bg-page);
  color: var(--text-primary);
  padding: 24px;
}
.shd-container {
  width: 100%;
  max-width: 100%;
  margin: 0;
  display: flex;
  flex-direction: column;
  gap: 20px;
}
.shd-header {
  display: flex;
  flex-wrap: wrap;
  justify-content: space-between;
  align-items: center;
  gap: 16px;
  background: var(--accent-soft);
  border: 1px solid var(--accent-border);
  border-radius: var(--radius-control, 8px);
  padding: 18px 24px;
}
.shd-workspace-tag {
  display: inline-block;
  font-size: 0.72rem;
  font-weight: 700;
  color: var(--accent);
  background: var(--bg-card);
  border: 1px solid var(--accent-border);
  padding: 3px 8px;
  border-radius: 4px;
  margin-bottom: 6px;
}
.shd-title {
  margin: 0;
  font-size: 1.45rem;
  font-weight: 500;
  color: var(--ink-heading, var(--text-primary));
}
.shd-subtitle {
  margin: 4px 0 0;
  font-size: 0.88rem;
  color: var(--text-muted);
}
.shd-quick-links {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
}
.shd-nav-pill {
  padding: 7px 13px;
  border-radius: var(--radius-control, 8px);
  border: 1px solid var(--border);
  background: var(--bg-chrome);
  color: var(--text-primary);
  font-size: 0.84rem;
  font-weight: 600;
  cursor: pointer;
  transition: border-color 0.15s ease, color 0.15s ease, background-color 0.15s ease;
}
.shd-nav-pill:hover {
  border-color: var(--accent);
  color: var(--accent);
  background: var(--accent-soft);
}
.shd-kpi-grid {
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  gap: 16px;
}
@media (max-width: 1024px) {
  .shd-kpi-grid {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }
}
@media (max-width: 600px) {
  .shd-shell {
    padding: 16px;
  }
  .shd-kpi-grid {
    grid-template-columns: 1fr;
  }
}
.shd-kpi-card {
  background: var(--bg-card);
  border: 1px solid var(--border);
  border-radius: var(--radius-control, 8px);
  padding: 18px 20px;
  display: flex;
  flex-direction: column;
  gap: 8px;
}
.shd-kpi-top {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}
.shd-kpi-label {
  font-size: 0.82rem;
  font-weight: 600;
  color: var(--text-muted);
}
.shd-kpi-value {
  font-size: 1.75rem;
  font-weight: 800;
  line-height: 1.15;
  color: var(--ink-heading, var(--text-primary));
}
.shd-kpi-value.tone-green { color: var(--green-text); }
.shd-kpi-value.tone-yellow { color: var(--yellow-text); }
.shd-kpi-value.tone-red { color: var(--red-text); }
.shd-kpi-sub {
  font-size: 0.8rem;
  color: var(--text-muted);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.shd-main-grid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 18px;
}
@media (max-width: 960px) {
  .shd-main-grid {
    grid-template-columns: 1fr;
  }
}
.shd-charts-grid {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 18px;
}
@media (max-width: 1100px) {
  .shd-charts-grid {
    grid-template-columns: 1fr;
  }
}
.shd-card {
  background: var(--bg-card);
  border: 1px solid var(--border);
  border-radius: var(--radius-control, 8px);
  padding: 20px;
  display: flex;
  flex-direction: column;
  gap: 14px;
}
.shd-charts-grid .shd-card {
  border-radius: var(--radius-card, 12px);
}
.shd-card-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
}
.shd-card-title {
  margin: 0;
  font-size: 1.1rem;
  font-weight: 500;
  color: var(--ink-heading, var(--text-primary));
}
.shd-list {
  display: flex;
  flex-direction: column;
  gap: 10px;
}
.shd-row {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 12px;
  padding: 12px 14px;
  border-radius: 8px;
  border: 1px solid var(--border);
  background: var(--bg-page);
}
.shd-row.is-highlight {
  border-color: var(--accent-border);
  background: var(--accent-soft);
}
.shd-row.is-past {
  opacity: 0.68;
}
.shd-row-main {
  min-width: 0;
  flex: 1;
  display: flex;
  flex-direction: column;
  gap: 3px;
}
.shd-row-title {
  font-size: 0.92rem;
  font-weight: 600;
  color: var(--text-primary);
}
.shd-row-meta {
  font-size: 0.8rem;
  color: var(--text-muted);
  display: flex;
  flex-wrap: wrap;
  gap: 6px 10px;
}
.shd-row-right {
  display: flex;
  flex-direction: row;
  flex-wrap: wrap;
  align-items: center;
  justify-content: flex-end;
  gap: 6px;
  flex-shrink: 0;
}
.shd-badge {
  display: inline-flex;
  align-items: center;
  padding: 2px 8px;
  border-radius: 999px;
  font-size: 0.72rem;
  font-weight: 600;
  white-space: nowrap;
  border: 1px solid var(--border);
  background: var(--bg-chrome);
  color: var(--text-secondary);
}
.shd-badge.tone-green {
  background: var(--green-pill);
  color: var(--green-text);
  border-color: var(--green-border);
}
.shd-badge.tone-yellow {
  background: var(--yellow-pill);
  color: var(--yellow-text);
  border-color: var(--yellow-border);
}
.shd-badge.tone-red {
  background: var(--red-pill);
  color: var(--red-text);
  border-color: var(--red-border);
}
.shd-badge.tone-accent {
  background: var(--accent-soft);
  color: var(--accent);
  border-color: var(--accent-border);
}
.shd-margin-inline {
  display: inline-flex;
  align-items: center;
  padding: 1px 7px;
  border-radius: 999px;
  font-size: 0.72rem;
  font-weight: 600;
  white-space: nowrap;
}
.shd-margin-inline.tone-red {
  background: var(--red-bg);
  border: 1px solid var(--red-border);
  color: var(--red-text);
}
.shd-margin-inline.tone-green {
  background: var(--green-bg);
  border: 1px solid var(--green-border);
  color: var(--green-text);
}
.shd-marks-val {
  font-size: 0.95rem;
  font-weight: 700;
  color: var(--text-primary);
}
.shd-empty {
  padding: 24px 16px;
  text-align: center;
  border: 1px dashed var(--border);
  border-radius: 8px;
  color: var(--text-muted);
  font-size: 0.88rem;
}
.shd-chart-wrap .chart-card {
  border: none;
  padding: 0;
  background: transparent;
}
.shd-margin-list {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
  padding-top: 6px;
  border-top: 1px solid var(--border);
}
.shd-margin-pill {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  padding: 4px 9px;
  border-radius: 6px;
  font-size: 0.76rem;
  font-weight: 600;
  background: var(--bg-subtle);
  color: var(--text-secondary);
}
.shd-margin-pill.tone-green {
  background: var(--green-bg);
  color: var(--green-text);
  border: 1px solid var(--green-border);
}
.shd-margin-pill.tone-red {
  background: var(--red-bg);
  color: var(--red-text);
  border: 1px solid var(--red-border);
}
.shd-btn-sm {
  padding: 5px 10px;
  border-radius: 6px;
  border: 1px solid var(--border);
  background: var(--bg-card);
  color: var(--text-primary);
  font-size: 0.76rem;
  font-weight: 600;
  cursor: pointer;
  white-space: nowrap;
}
.shd-btn-sm:hover:not(:disabled) {
  border-color: var(--accent);
  color: var(--accent);
  background: var(--accent-soft);
}
.shd-btn-sm.primary {
  border-color: var(--accent);
  background: var(--accent);
  color: var(--on-accent);
}
.shd-btn-sm.primary:hover:not(:disabled) {
  background: var(--accent-hover);
  color: var(--on-accent);
}
.shd-btn-sm:disabled {
  opacity: 0.6;
  cursor: not-allowed;
}
.shd-countdown {
  font-weight: 600;
  color: var(--accent);
}
.shd-countdown.live {
  color: var(--green-text);
}
.shd-full-span {
  grid-column: 1 / -1;
}
`;

export default function StudentHomeDashboard({ user, token, onNavigate }) {
  const authToken = token || localStorage.getItem("svkm_token") || "";
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [nowMs, setNowMs] = useState(() => Date.now());
  const [startingQuizId, setStartingQuizId] = useState(null);
  const [quizError, setQuizError] = useState("");
  const [activeQuizAttempt, setActiveQuizAttempt] = useState(null);
  const [notifBusy, setNotifBusy] = useState(false);

  const fetchDashboard = useCallback(
    async ({ silent = false } = {}) => {
      if (!authToken) {
        setError("Authentication token missing.");
        setLoading(false);
        return;
      }
      if (!silent) setLoading(true);
      try {
        const res = await fetch("/api/student/dashboard", {
          headers: { Authorization: `Bearer ${authToken}` },
        });
        const body = await res.json().catch(() => ({}));
        if (!res.ok) {
          setError(body.message || "Failed to load student dashboard.");
          return;
        }
        setData(body);
        setError("");
      } catch {
        setError("Unable to reach server.");
      } finally {
        setLoading(false);
      }
    },
    [authToken]
  );

  useEffect(() => {
    fetchDashboard();
  }, [fetchDashboard]);

  useEffect(() => {
    const timer = setInterval(() => setNowMs(Date.now()), 1000);
    return () => clearInterval(timer);
  }, []);

  async function handleStartQuiz(test) {
    if (!authToken || startingQuizId) return;
    setStartingQuizId(test.id);
    setQuizError("");
    try {
      const res = await fetch(`/api/student/scheduled-tests/${test.id}/start`, {
        method: "POST",
        headers: { Authorization: `Bearer ${authToken}` },
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(body.message || `Unable to start quiz (${res.status})`);
      }
      setActiveQuizAttempt({ test, attemptData: body });
    } catch (err) {
      setQuizError(err.message || "Unable to start quiz.");
    } finally {
      setStartingQuizId(null);
    }
  }

  async function handleMarkNotificationRead(notifId) {
    if (!authToken) return;
    setData((prev) => {
      if (!prev?.unreadNotifications) return prev;
      const nextItems = (prev.unreadNotifications.items || []).filter((n) => n.id !== notifId);
      return {
        ...prev,
        unreadNotifications: {
          count: Math.max(0, (prev.unreadNotifications.count || 0) - 1),
          items: nextItems,
        },
      };
    });
    try {
      await fetch(`/api/student/notifications/${notifId}/read`, {
        method: "PATCH",
        headers: { Authorization: `Bearer ${authToken}` },
      });
      fetchDashboard({ silent: true });
    } catch {
      fetchDashboard({ silent: true });
    }
  }

  async function handleMarkAllRead() {
    if (!authToken || notifBusy) return;
    setNotifBusy(true);
    setData((prev) =>
      prev
        ? {
            ...prev,
            unreadNotifications: { count: 0, items: [] },
          }
        : prev
    );
    try {
      await fetch("/api/student/notifications/read-all", {
        method: "PATCH",
        headers: { Authorization: `Bearer ${authToken}` },
      });
      fetchDashboard({ silent: true });
    } finally {
      setNotifBusy(false);
    }
  }

  useEffect(() => {
    if (!authToken) return undefined;
    const refresh = () => fetchDashboard({ silent: true });
    return subscribeToEvents(authToken, {
      attendance_update: refresh,
      ica_update: refresh,
      test_update: refresh,
      notification_update: refresh,
      calendar_update: refresh,
      dashboard_update: refresh,
    });
  }, [authToken, fetchDashboard]);

  const subjects = data?.subjects || [];
  const overall = data?.overallAttendance || { presentHours: 0, totalHours: 0, percentage: null };
  const upcomingTests = data?.upcomingTests || [];
  const recentIca = data?.recentIca || [];
  const attendanceTrend = data?.attendanceTrend || [];
  const unreadNotifications = data?.unreadNotifications || { count: 0, items: [] };

  const sortedSchedule = useMemo(() => {
    const list = [...(data?.todaySchedule || [])];
    return list.sort((a, b) => toMinutes(a.startTime) - toMinutes(b.startTime));
  }, [data?.todaySchedule]);

  const scheduleWithState = useMemo(() => {
    const now = new Date();
    const nowMins = now.getHours() * 60 + now.getMinutes();
    let foundNext = false;

    return sortedSchedule.map((slot) => {
      const startMins = toMinutes(slot.startTime);
      const endMins = toMinutes(slot.endTime);
      if (startMins >= 0 && endMins >= 0 && nowMins >= startMins && nowMins <= endMins) {
        return { ...slot, timingState: "current" };
      }
      if (!foundNext && startMins > nowMins) {
        foundNext = true;
        return { ...slot, timingState: "next" };
      }
      if (endMins >= 0 && nowMins > endMins) {
        return { ...slot, timingState: "past" };
      }
      return { ...slot, timingState: "upcoming" };
    });
  }, [sortedSchedule]);

  const below75Count = useMemo(
    () => subjects.filter((s) => s.percentage !== null && s.percentage !== undefined && s.percentage < 75).length,
    [subjects]
  );

  const attendanceChartItems = useMemo(
    () =>
      subjects.map((s) => {
        const margin = getAttendanceMarginText(
          s.presentHours,
          s.totalHours,
          s.percentage
        );
        return {
          label: `${s.subjectCode} · ${cleanSubjectName(s.name)}`,
          badge: margin ? (
            <span className={`shd-margin-inline tone-${margin.tone}`}>
              {margin.text}
            </span>
          ) : null,
          value: s.percentage ?? 0,
          displayValue:
            s.percentage !== null && s.percentage !== undefined
              ? `${Number(s.percentage).toFixed(1)}% (${s.presentHours}/${s.totalHours}h)`
              : "No sessions",
          color: getBarColor(s.percentage),
        };
      }),
    [subjects]
  );

  const icaChartItems = useMemo(
    () =>
      recentIca
        .filter(
          (ica) =>
            ica.marksAwarded !== null &&
            ica.marksAwarded !== undefined &&
            Number(ica.maxMarks) > 0
        )
        .map((ica) => {
          const pct = Math.min(
            100,
            Math.max(0, (Number(ica.marksAwarded) / Number(ica.maxMarks)) * 100)
          );
          return {
            label: `${ica.subjectCode} · ${ica.examType}`,
            value: Number(pct.toFixed(1)),
            displayValue: `${ica.marksAwarded}/${ica.maxMarks} (${pct.toFixed(0)}%)`,
            color: getBarColor(pct),
          };
        }),
    [recentIca]
  );

  const presentHours = Number(overall.presentHours) || 0;
  const totalHours = Number(overall.totalHours) || 0;
  const missedHours = Math.max(0, totalHours - presentHours);
  const donutCenterValue =
    overall.percentage !== null && overall.percentage !== undefined
      ? `${Number(overall.percentage).toFixed(1)}%`
      : "—";

  const overallTone = getAttendanceTone(overall.percentage);
  const thresholdLabel =
    overall.percentage === null || overall.percentage === undefined
      ? "No sessions yet"
      : overall.percentage >= 75
        ? "Meets ≥ 75%"
        : "Below 75%";

  const academicLine = [
    data?.programme?.name || user?.programmeId?.name,
    data?.academicRecord?.semester ? `Sem ${data.academicRecord.semester}` : null,
    data?.academicRecord?.division ? `Div ${data.academicRecord.division}` : null,
    data?.academicRecord?.batch ? `Batch ${data.academicRecord.batch}` : null,
  ]
    .filter(Boolean)
    .join(" · ");

  return (
    <div className="shd-shell">
      <style>{HOME_STYLES}</style>
      <div className="shd-container">
        <header className="shd-header">
          <div>
            <span className="shd-workspace-tag">STUDENT WORKSPACE</span>
            <h1 className="shd-title">
              Welcome{user?.name ? `, ${user.name}` : ""}
            </h1>
            <p className="shd-subtitle">
              {academicLine || "Student Overview"}
            </p>
          </div>
          <div className="shd-quick-links">
            <button
              type="button"
              className="app-action-btn"
              onClick={() => onNavigate?.("/attendance")}
            >
              Attendance
            </button>
            <button
              type="button"
              className="logout-btn"
              onClick={() => onNavigate?.("/ica")}
            >
              ICA Marks
            </button>
            <button
              type="button"
              className="logout-btn"
              onClick={() => onNavigate?.("/calendar")}
            >
              Calendar
            </button>
          </div>
        </header>

        {loading && !data ? (
          <div className="student-panel">Loading your dashboard...</div>
        ) : error && !data ? (
          <div className="student-alert-error detail-error-row" role="alert">
            <span>{error}</span>
            <button type="button" className="app-action-btn" onClick={() => fetchDashboard()}>
              Retry
            </button>
          </div>
        ) : (
          <>
            {error && (
              <div className="student-alert-error" role="alert">
                {error}
              </div>
            )}

            <section className="shd-kpi-grid" aria-label="Key metrics">
              <div className="shd-kpi-card">
                <div className="shd-kpi-top">
                  <span className="shd-kpi-label">Overall Attendance</span>
                  <span className={`shd-badge tone-${overallTone}`}>{thresholdLabel}</span>
                </div>
                <div className={`shd-kpi-value tone-${overallTone}`}>
                  {formatPct(overall.percentage)}
                </div>
                <div className="shd-kpi-sub">
                  {overall.presentHours} / {overall.totalHours} hours attended
                </div>
              </div>

              <div className="shd-kpi-card">
                <div className="shd-kpi-top">
                  <span className="shd-kpi-label">Subjects Below 75%</span>
                  <span className={`shd-badge tone-${below75Count > 0 ? "red" : "green"}`}>
                    {below75Count > 0 ? "Attention" : "On Track"}
                  </span>
                </div>
                <div className={`shd-kpi-value tone-${below75Count > 0 ? "red" : "green"}`}>
                  {below75Count}
                </div>
                <div className="shd-kpi-sub">
                  Out of {subjects.length} enrolled subject{subjects.length === 1 ? "" : "s"}
                </div>
              </div>

              <div className="shd-kpi-card">
                <div className="shd-kpi-top">
                  <span className="shd-kpi-label">Upcoming Tests</span>
                  <span className={`shd-badge tone-${upcomingTests.length > 0 ? "accent" : "neutral"}`}>
                    {upcomingTests.length > 0 ? "Scheduled" : "Clear"}
                  </span>
                </div>
                <div className="shd-kpi-value">{upcomingTests.length}</div>
                <div className="shd-kpi-sub">
                  {upcomingTests[0]
                    ? `Next: ${upcomingTests[0].title}`
                    : "No upcoming tests or quizzes"}
                </div>
              </div>

              <div className="shd-kpi-card">
                <div className="shd-kpi-top">
                  <span className="shd-kpi-label">Unread Notifications</span>
                  <span
                    className={`shd-badge tone-${
                      unreadNotifications.count > 0 ? "yellow" : "neutral"
                    }`}
                  >
                    {unreadNotifications.count > 0 ? "Unread" : "Caught Up"}
                  </span>
                </div>
                <div className="shd-kpi-value">{unreadNotifications.count ?? 0}</div>
                <div className="shd-kpi-sub">
                  {unreadNotifications.items?.[0]?.title || "No unread notifications"}
                </div>
              </div>
            </section>

            <section className="shd-charts-grid" aria-label="Attendance and ICA analytics">
              <article className="shd-card">
                <div className="shd-card-header">
                  <h2 className="shd-card-title">Overall Attendance</h2>
                  <button
                    type="button"
                    className="detail-link-btn"
                    onClick={() => onNavigate?.("/attendance")}
                  >
                    Details →
                  </button>
                </div>
                {totalHours === 0 ? (
                  <div className="shd-empty">No attendance hours recorded yet.</div>
                ) : (
                  <div className="shd-chart-wrap">
                    <DonutChart
                      centerValue={donutCenterValue}
                      centerLabel="Overall"
                      segments={[
                        { label: "Present Hrs", value: presentHours, color: "var(--green-bar)" },
                        { label: "Missed Hrs", value: missedHours, color: "var(--red-bar)" },
                      ]}
                    />
                  </div>
                )}
              </article>

              <article className="shd-card">
                <div className="shd-card-header">
                  <h2 className="shd-card-title">Attendance Trend</h2>
                  <button
                    type="button"
                    className="detail-link-btn"
                    onClick={() => onNavigate?.("/attendance")}
                  >
                    History →
                  </button>
                </div>
                {attendanceTrend.length === 0 ? (
                  <div className="shd-empty">No recent sessions to plot trend.</div>
                ) : (
                  <div className="shd-chart-wrap">
                    <LineChart points={attendanceTrend} max={100} threshold={75} />
                  </div>
                )}
              </article>

              <article className="shd-card">
                <div className="shd-card-header">
                  <h2 className="shd-card-title">Recent ICA Scores</h2>
                  <button
                    type="button"
                    className="detail-link-btn"
                    onClick={() => onNavigate?.("/ica")}
                  >
                    All ICA →
                  </button>
                </div>
                {icaChartItems.length === 0 ? (
                  <div className="shd-empty">No graded ICA scores yet.</div>
                ) : (
                  <div className="shd-chart-wrap">
                    <BarChart items={icaChartItems} max={100} />
                  </div>
                )}
              </article>
            </section>

            <section className="shd-main-grid">
              <article className="shd-card">
                <div className="shd-card-header">
                  <h2 className="shd-card-title">Today&apos;s Classes</h2>
                  <button
                    type="button"
                    className="detail-link-btn"
                    onClick={() => onNavigate?.("/calendar")}
                  >
                    View Calendar →
                  </button>
                </div>

                {scheduleWithState.length === 0 ? (
                  <div className="shd-empty">No classes scheduled for today.</div>
                ) : (
                  <div className="shd-list">
                    {scheduleWithState.map((slot) => {
                      const isHighlight =
                        slot.timingState === "current" || slot.timingState === "next";
                      const isPast = slot.timingState === "past";
                      return (
                        <div
                          key={slot.id}
                          className={`shd-row ${isHighlight ? "is-highlight" : ""} ${
                            isPast ? "is-past" : ""
                          }`}
                        >
                          <div className="shd-row-main">
                            <div className="shd-row-title">
                              {cleanSubjectName(slot.subjectName)} ({slot.subjectCode})
                            </div>
                            <div className="shd-row-meta">
                              <span>
                                {formatClockTime(slot.startTime)} – {formatClockTime(slot.endTime)}
                              </span>
                              {slot.room && <span>Room {slot.room}</span>}
                              {slot.teacherName && <span>{slot.teacherName}</span>}
                              {slot.batch && <span>Batch {slot.batch}</span>}
                            </div>
                          </div>
                          <div className="shd-row-right">
                            {slot.timingState === "current" && (
                              <span className="shd-badge tone-green">Live Now</span>
                            )}
                            {slot.timingState === "next" && (
                              <span className="shd-badge tone-accent">Next Up</span>
                            )}
                            <span className="shd-badge">{slot.type || "Theory"}</span>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </article>

              <article className="shd-card">
                <div className="shd-card-header">
                  <h2 className="shd-card-title">Upcoming Tests &amp; Quizzes</h2>
                  <button
                    type="button"
                    className="detail-link-btn"
                    onClick={() => onNavigate?.("/calendar")}
                  >
                    Open Calendar →
                  </button>
                </div>

                {upcomingTests.length === 0 ? (
                  <div className="shd-empty">No upcoming tests or online quizzes.</div>
                ) : (
                  <div className="shd-list">
                    {quizError && (
                      <div className="student-alert-error" role="alert">
                        {quizError}
                      </div>
                    )}
                    {upcomingTests.map((test) => {
                      const statusMeta = formatTestStatus(test);
                      const startMs = new Date(test.startTime).getTime();
                      const endMs = new Date(test.endTime).getTime();
                      const attemptStatus = test.attemptSummary?.status;
                      const isWindowActive =
                        Number.isFinite(startMs) &&
                        Number.isFinite(endMs) &&
                        nowMs >= startMs &&
                        nowMs < endMs;
                      const canLaunchQuiz =
                        test.isOnlineQuiz &&
                        test.quizStatus === "published" &&
                        (attemptStatus === "in_progress" ||
                          (isWindowActive &&
                            attemptStatus !== "submitted" &&
                            attemptStatus !== "auto_submitted"));

                      let countdownText = "";
                      if (Number.isFinite(startMs) && nowMs < startMs) {
                        countdownText = `Starts in ${formatCountdownDuration(startMs - nowMs)}`;
                      } else if (isWindowActive) {
                        countdownText = `Live · ends in ${formatCountdownDuration(endMs - nowMs)}`;
                      }

                      return (
                        <div key={test.id} className="shd-row">
                          <div className="shd-row-main">
                            <div className="shd-row-title">{test.title}</div>
                            <div className="shd-row-meta">
                              <span>
                                {cleanSubjectName(test.subjectName)} ({test.subjectCode})
                              </span>
                              <span>{formatTestDateTime(test.startTime, test.endTime)}</span>
                              {!test.isOnlineQuiz && test.room && <span>Room {test.room}</span>}
                              {countdownText && (
                                <span className={`shd-countdown ${isWindowActive ? "live" : ""}`}>
                                  {countdownText}
                                </span>
                              )}
                            </div>
                          </div>
                          <div className="shd-row-right">
                            {test.isOnlineQuiz ? (
                              <span className="shd-badge tone-accent">Online Quiz</span>
                            ) : (
                              <span className="shd-badge">{test.examType || "Test"}</span>
                            )}
                            <span className={`shd-badge tone-${statusMeta.tone}`}>
                              {statusMeta.label}
                            </span>
                            {canLaunchQuiz && (
                              <button
                                type="button"
                                className="shd-btn-sm primary"
                                disabled={startingQuizId === test.id}
                                onClick={() => handleStartQuiz(test)}
                              >
                                {startingQuizId === test.id
                                  ? "Starting..."
                                  : attemptStatus === "in_progress"
                                    ? "Resume Quiz"
                                    : "Start Quiz"}
                              </button>
                            )}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </article>

              <article className="shd-card">
                <div className="shd-card-header">
                  <h2 className="shd-card-title">Subject Attendance Snapshot</h2>
                  <button
                    type="button"
                    className="detail-link-btn"
                    onClick={() => onNavigate?.("/attendance")}
                  >
                    Full Attendance →
                  </button>
                </div>

                {attendanceChartItems.length === 0 ? (
                  <div className="shd-empty">No enrolled subjects found for this semester.</div>
                ) : (
                  <div className="shd-chart-wrap">
                    <BarChart items={attendanceChartItems} max={100} threshold={75} />
                  </div>
                )}
              </article>

              <article className="shd-card">
                <div className="shd-card-header">
                  <h2 className="shd-card-title">Recent ICA Marks</h2>
                  <button
                    type="button"
                    className="detail-link-btn"
                    onClick={() => onNavigate?.("/ica")}
                  >
                    All ICA Marks →
                  </button>
                </div>

                {recentIca.length === 0 ? (
                  <div className="shd-empty">No ICA marks recorded yet.</div>
                ) : (
                  <div className="shd-list">
                    {recentIca.map((ica) => {
                      const hasMarks =
                        ica.marksAwarded !== null && ica.marksAwarded !== undefined;
                      const statusMeta = formatIcaStatus(ica.status);
                      return (
                        <div key={ica.id} className="shd-row">
                          <div className="shd-row-main">
                            <div className="shd-row-title">
                              {cleanSubjectName(ica.subjectName)} ({ica.subjectCode})
                            </div>
                            <div className="shd-row-meta">
                              <span>{ica.examType}</span>
                              {ica.semester && <span>Sem {ica.semester}</span>}
                            </div>
                          </div>
                          <div className="shd-row-right">
                            {hasMarks ? (
                              <span className="shd-marks-val">
                                {ica.marksAwarded} / {ica.maxMarks}
                              </span>
                            ) : (
                              <span className={`shd-badge tone-${statusMeta.tone}`}>
                                {statusMeta.label}
                              </span>
                            )}
                            {hasMarks && ica.status && (
                              <span className={`shd-badge tone-${statusMeta.tone}`}>
                                {statusMeta.label}
                              </span>
                            )}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </article>
              <article className="shd-card shd-full-span">
                <div className="shd-card-header">
                  <h2 className="shd-card-title">
                    Unread Notifications ({unreadNotifications.count ?? 0})
                  </h2>
                  {(unreadNotifications.items || []).length > 0 && (
                    <button
                      type="button"
                      className="shd-btn-sm"
                      disabled={notifBusy}
                      onClick={handleMarkAllRead}
                    >
                      {notifBusy ? "Marking..." : "Mark all read"}
                    </button>
                  )}
                </div>

                {(unreadNotifications.items || []).length === 0 ? (
                  <div className="shd-empty">You&apos;re all caught up — no unread notifications.</div>
                ) : (
                  <div className="shd-list">
                    {unreadNotifications.items.map((n) => (
                      <div key={n.id} className="shd-row">
                        <div className="shd-row-main">
                          <div className="shd-row-title">{n.title}</div>
                          <div className="shd-row-meta">
                            {n.message && <span>{n.message}</span>}
                            {n.createdAt && <span>{formatRelativeTime(n.createdAt)}</span>}
                          </div>
                        </div>
                        <div className="shd-row-right">
                          <button
                            type="button"
                            className="shd-btn-sm"
                            onClick={() => handleMarkNotificationRead(n.id)}
                          >
                            Mark read
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </article>
            </section>
          </>
        )}
      </div>

      {activeQuizAttempt && (
        <QuizPlayerModal
          test={activeQuizAttempt.test}
          attemptData={activeQuizAttempt.attemptData}
          token={authToken}
          onFinished={() => {
            setActiveQuizAttempt(null);
            fetchDashboard({ silent: true });
          }}
        />
      )}
    </div>
  );
}
