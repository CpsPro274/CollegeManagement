import { useCallback, useEffect, useMemo, useState } from "react";
import { BarChart } from "../components/Charts";
import QuizPlayerModal from "../components/QuizPlayerModal";
import { subscribeToEvents } from "../utils/sse";
import "./StudentDashboard.css";

function cleanSubjectName(name) {
  return String(name || "").replace(/\s*\(\d{4}\s+Scheme\)$/i, "");
}

function formatPct(pct) {
  if (pct === null || pct === undefined) return "—";
  return `${Number(pct).toFixed(1)}%`;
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
    return { text: `Needs ${needed} hr${needed === 1 ? "" : "s"} for 75%`, tone: "red" };
  }
  const buffer = Math.max(0, Math.floor((4 * presentHours - 3 * totalHours) / 3));
  return { text: `Can miss ${buffer} hr${buffer === 1 ? "" : "s"}`, tone: "green" };
}

const HOME_STYLES = `
.shd-shell {
  min-height: calc(100vh - 60px);
  background: var(--bg-page);
  color: var(--text-primary);
  padding: 22px 24px 36px;
}
.shd-container {
  width: 100%;
  max-width: 100%;
  margin: 0;
  display: flex;
  flex-direction: column;
  gap: 18px;
}
.shd-header {
  display: flex;
  flex-wrap: wrap;
  justify-content: space-between;
  align-items: center;
  gap: 14px;
}
.shd-title {
  margin: 0;
  font-size: 1.55rem;
  font-weight: 700;
  letter-spacing: -0.02em;
  color: var(--ink-heading, var(--text-primary));
}
.shd-subtitle {
  margin: 4px 0 0;
  font-size: 0.88rem;
  color: var(--text-muted);
}
.shd-header-actions {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 10px;
}
.shd-date-chip {
  display: inline-flex;
  align-items: center;
  gap: 7px;
  height: 36px;
  padding: 0 12px;
  border-radius: 8px;
  border: 1px solid var(--border);
  background: var(--bg-card);
  color: var(--text-secondary);
  font-size: 0.83rem;
  font-weight: 500;
  white-space: nowrap;
}
.shd-quick-menu {
  position: relative;
}
.shd-quick-menu summary {
  list-style: none;
  display: inline-flex;
  align-items: center;
  gap: 6px;
  height: 36px;
  padding: 0 13px;
  border-radius: 8px;
  border: 1px solid var(--border);
  background: var(--bg-card);
  color: var(--text-primary);
  font-size: 0.83rem;
  font-weight: 600;
  cursor: pointer;
  user-select: none;
}
.shd-quick-menu summary::-webkit-details-marker {
  display: none;
}
.shd-quick-menu summary:hover {
  border-color: var(--accent);
  color: var(--accent);
}
.shd-quick-dropdown {
  position: absolute;
  right: 0;
  top: 42px;
  z-index: 20;
  min-width: 170px;
  display: flex;
  flex-direction: column;
  background: var(--bg-card);
  border: 1px solid var(--border);
  border-radius: 10px;
  box-shadow: var(--shadow-lg);
  overflow: hidden;
}
.shd-quick-dropdown button {
  border: 0;
  border-bottom: 1px solid var(--border);
  background: var(--bg-card);
  color: var(--text-primary);
  padding: 10px 14px;
  text-align: left;
  font-size: 0.84rem;
  font-weight: 500;
  cursor: pointer;
}
.shd-quick-dropdown button:last-child {
  border-bottom: 0;
}
.shd-quick-dropdown button:hover {
  background: var(--accent-soft);
  color: var(--accent);
}
.shd-kpi-grid {
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  gap: 16px;
}
@media (max-width: 1080px) {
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
  border-radius: 12px;
  padding: 18px 20px;
  display: flex;
  flex-direction: column;
  gap: 8px;
  box-shadow: 0 1px 3px rgba(15, 23, 42, 0.04);
}
.shd-kpi-top {
  display: flex;
  align-items: center;
  gap: 8px;
}
.shd-kpi-icon {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  color: var(--accent);
}
.shd-kpi-label {
  font-size: 0.85rem;
  font-weight: 500;
  color: var(--text-secondary);
}
.shd-kpi-value {
  font-size: 1.85rem;
  font-weight: 700;
  letter-spacing: -0.02em;
  line-height: 1.15;
  color: var(--ink-heading, var(--text-primary));
}
.shd-kpi-value.tone-green { color: var(--ink-heading, var(--text-primary)); }
.shd-kpi-value.tone-yellow { color: var(--yellow-text); }
.shd-kpi-value.tone-red { color: var(--red-text); }
.shd-kpi-sub {
  font-size: 0.8rem;
  color: var(--text-muted);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.shd-kpi-foot {
  margin-top: 2px;
  display: flex;
  align-items: center;
}
.shd-workspace-grid {
  display: grid;
  grid-template-columns: minmax(0, 1.35fr) minmax(0, 1fr);
  gap: 18px;
  align-items: start;
}
@media (max-width: 1080px) {
  .shd-workspace-grid {
    grid-template-columns: 1fr;
  }
}
.shd-col-stack {
  display: flex;
  flex-direction: column;
  gap: 18px;
  min-width: 0;
}
.shd-card {
  background: var(--bg-card);
  border: 1px solid var(--border);
  border-radius: 12px;
  padding: 20px;
  display: flex;
  flex-direction: column;
  gap: 14px;
  box-shadow: 0 1px 3px rgba(15, 23, 42, 0.04);
}
.shd-card-header {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 12px;
}
.shd-card-title {
  margin: 0;
  font-size: 1.05rem;
  font-weight: 600;
  color: var(--ink-heading, var(--text-primary));
}
.shd-card-sub {
  margin: 3px 0 0;
  font-size: 0.8rem;
  color: var(--text-muted);
}
.shd-card-foot {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  padding-top: 10px;
  border-top: 1px solid var(--border);
  font-size: 0.78rem;
  color: var(--text-muted);
}
.shd-subj-list {
  display: flex;
  flex-direction: column;
  gap: 14px;
}
.shd-subj-item {
  display: flex;
  flex-direction: column;
  gap: 6px;
}
.shd-subj-top {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
}
.shd-subj-name {
  font-size: 0.9rem;
  font-weight: 600;
  color: var(--text-primary);
  min-width: 0;
}
.shd-subj-bar-row {
  display: flex;
  align-items: center;
  gap: 10px;
}
.shd-subj-pct {
  width: 44px;
  flex-shrink: 0;
  font-size: 0.78rem;
  font-weight: 600;
  color: var(--text-muted);
  font-variant-numeric: tabular-nums;
}
.shd-subj-track {
  position: relative;
  flex: 1;
  height: 8px;
  border-radius: 999px;
  background: var(--bg-subtle);
  overflow: visible;
}
.shd-subj-fill {
  height: 100%;
  border-radius: 999px;
  transition: width 0.25s ease;
}
.shd-subj-threshold {
  position: absolute;
  left: 75%;
  top: -2px;
  bottom: -2px;
  width: 1.5px;
  background: var(--border-strong);
  opacity: 0.45;
  pointer-events: none;
}
.shd-subj-meta-row {
  display: flex;
  align-items: center;
  justify-content: flex-end;
}
.shd-margin-inline {
  font-size: 0.75rem;
  font-weight: 600;
}
.shd-margin-inline.tone-red { color: var(--red-text); }
.shd-margin-inline.tone-green { color: var(--green-text); }
.shd-timeline {
  display: flex;
  flex-direction: column;
}
.shd-timeline-row {
  display: grid;
  grid-template-columns: 70px 16px 1fr auto;
  align-items: start;
  gap: 10px;
  padding: 11px 4px;
  border-bottom: 1px solid var(--border);
}
.shd-timeline-row:last-child {
  border-bottom: 0;
}
.shd-timeline-row.is-past {
  opacity: 0.78;
}
.shd-timeline-row.is-highlight {
  background: var(--accent-soft);
  margin: 0 -8px;
  padding: 11px 12px;
  border-radius: 8px;
  border-bottom-color: transparent;
}
.shd-tl-time {
  display: flex;
  flex-direction: column;
  font-size: 0.76rem;
  font-variant-numeric: tabular-nums;
  line-height: 1.35;
}
.shd-tl-time strong {
  font-weight: 600;
  color: var(--text-primary);
}
.shd-tl-time span {
  color: var(--text-muted);
}
.shd-tl-dot {
  width: 8px;
  height: 8px;
  margin-top: 5px;
  border-radius: 50%;
  background: var(--border-strong);
  justify-self: center;
}
.shd-tl-dot.tone-green { background: var(--green-bar); }
.shd-tl-dot.tone-accent { background: var(--accent); box-shadow: 0 0 0 3px var(--accent-soft); }
.shd-tl-dot.tone-neutral { background: var(--border-strong); }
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
  border-radius: 10px;
  border: 1px solid var(--border);
  background: var(--bg-page);
}
.shd-row-main {
  min-width: 0;
  flex: 1;
  display: flex;
  flex-direction: column;
  gap: 3px;
}
.shd-row-title {
  font-size: 0.9rem;
  font-weight: 600;
  color: var(--text-primary);
}
.shd-row-meta {
  font-size: 0.78rem;
  color: var(--text-muted);
  display: flex;
  flex-wrap: wrap;
  gap: 5px 10px;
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
  padding: 2px 9px;
  border-radius: 999px;
  font-size: 0.73rem;
  font-weight: 600;
  white-space: nowrap;
  border: 1px solid var(--border);
  background: var(--bg-subtle);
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
.shd-marks-val {
  font-size: 0.92rem;
  font-weight: 700;
  color: var(--text-primary);
}
.shd-empty {
  padding: 22px 16px;
  text-align: center;
  border: 1px dashed var(--border);
  border-radius: 10px;
  color: var(--text-muted);
  font-size: 0.86rem;
}
.shd-chart-wrap .chart-card {
  border: none;
  padding: 0;
  background: transparent;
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

  const overallTone = getAttendanceTone(overall.percentage);
  const overallDelta =
    overall.percentage === null || overall.percentage === undefined
      ? "No sessions yet"
      : overall.percentage >= 75
        ? `+${(Number(overall.percentage) - 75).toFixed(1)}% above minimum`
        : `${(75 - Number(overall.percentage)).toFixed(1)}% below minimum`;

  const todayFullLabel = new Date(nowMs).toLocaleDateString("en-IN", {
    weekday: "long",
    day: "numeric",
    month: "short",
    year: "numeric",
  });
  const todayShortLabel = new Date(nowMs).toLocaleDateString("en-IN", {
    weekday: "long",
    day: "numeric",
    month: "short",
  });

  const academicLine = [
    data?.programme?.name || user?.programmeId?.name,
    data?.academicRecord?.academicYear ? `Academic Year ${data.academicRecord.academicYear}` : null,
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
            <h1 className="shd-title">
              Welcome back{user?.name ? `, ${user.name}` : ""}
            </h1>
            <p className="shd-subtitle">{academicLine || "Student Overview"}</p>
          </div>
          <div className="shd-header-actions">
            <span className="shd-date-chip">
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <rect x="3" y="4" width="18" height="18" rx="2" />
                <line x1="16" y1="2" x2="16" y2="6" />
                <line x1="8" y1="2" x2="8" y2="6" />
                <line x1="3" y1="10" x2="21" y2="10" />
              </svg>
              Today: {todayFullLabel}
            </span>
            <details className="shd-quick-menu">
              <summary>Quick Actions ▾</summary>
              <div className="shd-quick-dropdown">
                <button type="button" onClick={() => onNavigate?.("/attendance")}>
                  View Attendance
                </button>
                <button type="button" onClick={() => onNavigate?.("/ica")}>
                  View ICA Marks
                </button>
                <button type="button" onClick={() => onNavigate?.("/calendar")}>
                  Academic Calendar
                </button>
              </div>
            </details>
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
                  <span className="shd-kpi-icon" aria-hidden="true">
                    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                      <path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2" />
                      <circle cx="9" cy="7" r="4" />
                      <path d="M22 21v-2a4 4 0 0 0-3-3.87M16 3.13a4 4 0 0 1 0 7.75" />
                    </svg>
                  </span>
                  <span className="shd-kpi-label">Overall Attendance</span>
                </div>
                <div className={`shd-kpi-value tone-${overallTone}`}>
                  {formatPct(overall.percentage)}
                </div>
                <div className="shd-kpi-sub">
                  Target: 75% · {presentHours}/{totalHours}h attended
                </div>
                <div className="shd-kpi-foot">
                  <span className={`shd-badge tone-${overallTone}`}>{overallDelta}</span>
                </div>
              </div>

              <div className="shd-kpi-card">
                <div className="shd-kpi-top">
                  <span className="shd-kpi-icon" aria-hidden="true">
                    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                      <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" />
                      <polyline points="14 2 14 8 20 8" />
                      <line x1="9" y1="13" x2="15" y2="13" />
                      <line x1="9" y1="17" x2="13" y2="17" />
                    </svg>
                  </span>
                  <span className="shd-kpi-label">Upcoming Tests</span>
                </div>
                <div className="shd-kpi-value">{upcomingTests.length}</div>
                <div className="shd-kpi-sub">
                  {upcomingTests[0] ? `Next: ${upcomingTests[0].title}` : "No upcoming tests or quizzes"}
                </div>
                <div className="shd-kpi-foot">
                  <span className={`shd-badge tone-${upcomingTests.length > 0 ? "yellow" : "green"}`}>
                    {upcomingTests.length > 0 ? `${upcomingTests.length} Scheduled` : "All Clear"}
                  </span>
                </div>
              </div>

              <div className="shd-kpi-card">
                <div className="shd-kpi-top">
                  <span className="shd-kpi-icon" aria-hidden="true">
                    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                      <circle cx="12" cy="12" r="10" />
                      <line x1="12" y1="8" x2="12" y2="12" />
                      <line x1="12" y1="16" x2="12.01" y2="16" />
                    </svg>
                  </span>
                  <span className="shd-kpi-label">Subjects Below 75%</span>
                </div>
                <div className={`shd-kpi-value tone-${below75Count > 0 ? "red" : "green"}`}>
                  {below75Count}
                </div>
                <div className="shd-kpi-sub">
                  Out of {subjects.length} enrolled subject{subjects.length === 1 ? "" : "s"}
                </div>
                <div className="shd-kpi-foot">
                  <span className={`shd-badge tone-${below75Count > 0 ? "red" : "green"}`}>
                    {below75Count > 0 ? "Attention Needed" : "Good Standing"}
                  </span>
                </div>
              </div>

              <div className="shd-kpi-card">
                <div className="shd-kpi-top">
                  <span className="shd-kpi-icon" aria-hidden="true">
                    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                      <path d="M22 10v6M2 10l10-5 10 5-10 5z" />
                      <path d="M6 12v5c3 3 9 3 12 0v-5" />
                    </svg>
                  </span>
                  <span className="shd-kpi-label">Current Semester</span>
                </div>
                <div className="shd-kpi-value">
                  {data?.academicRecord?.semester ? `Semester ${data.academicRecord.semester}` : "Active"}
                </div>
                <div className="shd-kpi-sub">
                  {subjects.length} course{subjects.length === 1 ? "" : "s"} enrolled · {unreadNotifications.count ?? 0} unread notif{(unreadNotifications.count ?? 0) === 1 ? "" : "s"}
                </div>
                <div className="shd-kpi-foot">
                  <span className="shd-badge tone-accent">Active</span>
                </div>
              </div>
            </section>

            <div className="shd-workspace-grid">
              <div className="shd-col-stack">
                <article className="shd-card">
                  <div className="shd-card-header">
                    <div>
                      <h2 className="shd-card-title">Subject Attendance</h2>
                      <p className="shd-card-sub">Current attendance vs. 75% required threshold</p>
                    </div>
                    <button
                      type="button"
                      className="detail-link-btn"
                      onClick={() => onNavigate?.("/attendance")}
                    >
                      This Semester →
                    </button>
                  </div>

                  {subjects.length === 0 ? (
                    <div className="shd-empty">No enrolled subjects found for this semester.</div>
                  ) : (
                    <div className="shd-subj-list">
                      {subjects.map((s) => {
                        const hasSessions = s.percentage !== null && s.percentage !== undefined;
                        const pct = hasSessions ? Number(s.percentage) : 0;
                        const tone = !hasSessions ? "neutral" : pct >= 75 ? "green" : "yellow";
                        const barColor = !hasSessions
                          ? "var(--border-strong)"
                          : pct >= 75
                            ? "var(--accent)"
                            : "var(--yellow-bar)";
                        const margin = getAttendanceMarginText(s.presentHours, s.totalHours, s.percentage);
                        return (
                          <div key={s.subjectId || s.subjectCode} className="shd-subj-item">
                            <div className="shd-subj-top">
                              <span className="shd-subj-name">
                                {cleanSubjectName(s.name)} ({s.subjectCode})
                              </span>
                              <span className={`shd-badge tone-${tone}`}>
                                {hasSessions
                                  ? `${pct.toFixed(1)}% · ${s.presentHours}/${s.totalHours}h`
                                  : "No sessions"}
                              </span>
                            </div>
                            <div className="shd-subj-bar-row">
                              <span className="shd-subj-pct">
                                {hasSessions ? `${pct.toFixed(1)}%` : "—"}
                              </span>
                              <div className="shd-subj-track">
                                <div
                                  className="shd-subj-fill"
                                  style={{
                                    width: `${Math.min(100, Math.max(0, pct))}%`,
                                    background: barColor,
                                  }}
                                />
                                <span className="shd-subj-threshold" title="75% threshold" />
                              </div>
                            </div>
                            {margin && (
                              <div className="shd-subj-meta-row">
                                <span className={`shd-margin-inline tone-${margin.tone}`}>
                                  {margin.text}
                                </span>
                              </div>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  )}

                  <div className="shd-card-foot">
                    <span>75% threshold marker shown on each bar</span>
                    <button
                      type="button"
                      className="detail-link-btn"
                      onClick={() => onNavigate?.("/attendance")}
                    >
                      Full Attendance →
                    </button>
                  </div>
                </article>

                <article className="shd-card">
                  <div className="shd-card-header">
                    <div>
                      <h2 className="shd-card-title">Recent ICA Marks</h2>
                      <p className="shd-card-sub">Scores &amp; assessment breakdown</p>
                    </div>
                    <button
                      type="button"
                      className="detail-link-btn"
                      onClick={() => onNavigate?.("/ica")}
                    >
                      All ICA Marks →
                    </button>
                  </div>

                  {icaChartItems.length > 0 && (
                    <div className="shd-chart-wrap">
                      <BarChart items={icaChartItems} max={100} />
                    </div>
                  )}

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
              </div>

              <div className="shd-col-stack">
                <article className="shd-card">
                  <div className="shd-card-header">
                    <div>
                      <h2 className="shd-card-title">Today&apos;s Timetable</h2>
                      <p className="shd-card-sub">
                        {todayShortLabel} · {scheduleWithState.length} session{scheduleWithState.length === 1 ? "" : "s"} scheduled
                      </p>
                    </div>
                    <button
                      type="button"
                      className="detail-link-btn"
                      onClick={() => onNavigate?.("/calendar")}
                    >
                      Calendar →
                    </button>
                  </div>

                  {scheduleWithState.length === 0 ? (
                    <div className="shd-empty">No classes scheduled for today.</div>
                  ) : (
                    <div className="shd-timeline">
                      {scheduleWithState.map((slot) => {
                        const isHighlight =
                          slot.timingState === "current" || slot.timingState === "next";
                        const isPast = slot.timingState === "past";
                        const dotTone = isPast
                          ? "green"
                          : isHighlight
                            ? "accent"
                            : "neutral";
                        const statusText =
                          slot.timingState === "current"
                            ? "Ongoing"
                            : slot.timingState === "next"
                              ? "Next Up"
                              : isPast
                                ? "Completed"
                                : "Upcoming";
                        const badgeTone =
                          slot.timingState === "current"
                            ? "accent"
                            : slot.timingState === "next"
                              ? "yellow"
                              : isPast
                                ? "green"
                                : "neutral";
                        return (
                          <div
                            key={slot.id}
                            className={`shd-timeline-row ${isHighlight ? "is-highlight" : ""} ${
                              isPast ? "is-past" : ""
                            }`}
                          >
                            <div className="shd-tl-time">
                              <strong>{formatClockTime(slot.startTime)}</strong>
                              <span>{formatClockTime(slot.endTime)}</span>
                            </div>
                            <span className={`shd-tl-dot tone-${dotTone}`} aria-hidden="true" />
                            <div className="shd-row-main">
                              <div className="shd-row-title">
                                {cleanSubjectName(slot.subjectName)}
                              </div>
                              <div className="shd-row-meta">
                                {slot.room && <span>Room {slot.room}</span>}
                                {slot.teacherName && <span>{slot.teacherName}</span>}
                                <span>{slot.type || "Theory"}</span>
                                {slot.batch && <span>Batch {slot.batch}</span>}
                              </div>
                            </div>
                            <span className={`shd-badge tone-${badgeTone}`}>{statusText}</span>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </article>

                <article className="shd-card">
                  <div className="shd-card-header">
                    <div>
                      <h2 className="shd-card-title">Upcoming Tests &amp; Quizzes</h2>
                      <p className="shd-card-sub">Scheduled exams &amp; online quizzes</p>
                    </div>
                    <button
                      type="button"
                      className="detail-link-btn"
                      onClick={() => onNavigate?.("/calendar")}
                    >
                      View All →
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
              </div>
            </div>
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
