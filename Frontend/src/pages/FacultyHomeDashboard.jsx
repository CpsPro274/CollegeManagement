import { useCallback, useEffect, useState } from "react";
import { BarChart, DonutChart, LineChart } from "../components/Charts";
import { subscribeToEvents } from "../utils/sse";

const TOKEN_KEY = "svkm_token";

function toDateInputValue(date = new Date()) {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

function cleanSubjectName(name) {
  return String(name || "").replace(/\s*\(\d{4}\s+Scheme\)$/i, "");
}

function formatSessionTime(value) {
  if (!value) return "";
  if (/^\d{1,2}:\d{2}/.test(String(value))) return String(value);
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return String(value);
  return d.toLocaleTimeString("en-IN", {
    hour: "2-digit",
    minute: "2-digit",
    hour12: true,
  });
}

function toTimeInputValue(value) {
  if (!value) return "";
  if (/^\d{2}:\d{2}$/.test(String(value))) return String(value);
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return "";
  const hh = String(d.getHours()).padStart(2, "0");
  const mm = String(d.getMinutes()).padStart(2, "0");
  return `${hh}:${mm}`;
}

function formatTestWindow(startIso, endIso) {
  if (!startIso) return "Schedule TBA";
  const start = new Date(startIso);
  if (Number.isNaN(start.getTime())) return "Schedule TBA";
  const datePart = start.toLocaleDateString("en-IN", {
    day: "2-digit",
    month: "short",
  });
  const startTime = start.toLocaleTimeString("en-IN", {
    hour: "2-digit",
    minute: "2-digit",
    hour12: true,
  });
  if (!endIso) return `${datePart}, ${startTime}`;
  const end = new Date(endIso);
  if (Number.isNaN(end.getTime())) return `${datePart}, ${startTime}`;
  const endTime = end.toLocaleTimeString("en-IN", {
    hour: "2-digit",
    minute: "2-digit",
    hour12: true,
  });
  return `${datePart}, ${startTime} – ${endTime}`;
}

function formatQuizStatus(status) {
  const normalized = String(status || "").toUpperCase();
  if (normalized === "PUBLISHED") return { label: "Published", tone: "green" };
  if (normalized === "SCHEDULED") return { label: "Scheduled", tone: "accent" };
  if (normalized === "ENDED") return { label: "Ended", tone: "muted" };
  if (normalized === "CLOSED") return { label: "Closed", tone: "muted" };
  return { label: "Draft", tone: "yellow" };
}

const badgeStyleMap = {
  red: {
    background: "var(--red-bg)",
    color: "var(--red-text)",
    border: "1px solid var(--red-border)",
  },
  yellow: {
    background: "var(--yellow-bg)",
    color: "var(--yellow-text)",
    border: "1px solid var(--yellow-border)",
  },
  green: {
    background: "var(--green-bg)",
    color: "var(--green-text)",
    border: "1px solid var(--green-border)",
  },
  accent: {
    background: "var(--accent-soft)",
    color: "var(--accent)",
    border: "1px solid var(--accent-border)",
  },
  muted: {
    background: "var(--bg-subtle)",
    color: "var(--text-muted)",
    border: "1px solid var(--border)",
  },
};

function StatusPill({ children, tone = "muted" }) {
  const palette = badgeStyleMap[tone] || badgeStyleMap.muted;
  return (
    <span
      style={{
        ...palette,
        display: "inline-flex",
        alignItems: "center",
        padding: "2px 8px",
        borderRadius: "999px",
        fontSize: "0.75rem",
        fontWeight: 600,
        whiteSpace: "nowrap",
      }}
    >
      {children}
    </span>
  );
}

function PanelHeader({ title, subtitle, actionLabel, onAction }) {
  return (
    <div
      style={{
        display: "flex",
        justifyContent: "space-between",
        alignItems: "flex-start",
        gap: "12px",
        borderBottom: "1px solid var(--border)",
        paddingBottom: "10px",
      }}
    >
      <div>
        <h2
          style={{
            margin: 0,
            fontSize: "1.1rem",
            fontWeight: 500,
            color: "var(--ink-heading)",
          }}
        >
          {title}
        </h2>
        {subtitle && (
          <p
            style={{
              margin: "2px 0 0",
              fontSize: "0.8rem",
              color: "var(--text-muted)",
            }}
          >
            {subtitle}
          </p>
        )}
      </div>
      {actionLabel && onAction && (
        <button
          type="button"
          onClick={onAction}
          style={{
            border: "none",
            background: "transparent",
            color: "var(--accent)",
            fontSize: "0.82rem",
            fontWeight: 600,
            cursor: "pointer",
            padding: "2px 4px",
            whiteSpace: "nowrap",
          }}
        >
          {actionLabel} →
        </button>
      )}
    </div>
  );
}

function EmptyState({ message }) {
  return (
    <p
      style={{
        margin: "8px 0",
        padding: "16px 14px",
        borderRadius: "8px",
        background: "var(--bg-chrome)",
        border: "1px dashed var(--border)",
        color: "var(--text-muted)",
        fontSize: "0.86rem",
        textAlign: "center",
      }}
    >
      {message}
    </p>
  );
}

function FacultyHomeDashboard({
  user,
  token: propToken,
  onNavigate,
  onOpenAttendance,
}) {
  const token = propToken || localStorage.getItem(TOKEN_KEY) || "";
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [defaulterFilter, setDefaulterFilter] = useState("ALL");
  const [notifyLoading, setNotifyLoading] = useState(false);
  const [notifyFeedback, setNotifyFeedback] = useState(null);

  const fetchDashboard = useCallback(
    async ({ silent = false } = {}) => {
      if (!token) {
        setError("Authentication token is missing.");
        setLoading(false);
        return;
      }
      if (!silent) {
        setLoading(true);
      }
      try {
        const res = await fetch("/api/faculty/dashboard", {
          headers: { Authorization: `Bearer ${token}` },
        });
        const body = await res.json().catch(() => ({}));
        if (!res.ok) {
          throw new Error(body.message || "Failed to load faculty dashboard.");
        }
        setData(body);
        setError("");
      } catch (err) {
        if (!silent || !data) {
          setError(err?.message || "Unable to reach server.");
        }
      } finally {
        if (!silent) {
          setLoading(false);
        }
      }
    },
    [token, data]
  );

  useEffect(() => {
    fetchDashboard({ silent: false });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [token]);

  useEffect(() => {
    if (!token) return undefined;
    const refresh = () => fetchDashboard({ silent: true });
    return subscribeToEvents(token, {
      attendance_update: refresh,
      attendance: refresh,
      ica_update: refresh,
      ica: refresh,
      test_update: refresh,
      test: refresh,
      calendar_update: refresh,
      notification_update: refresh,
      message: refresh,
    });
  }, [token, fetchDashboard]);

  const summary = data?.summary || {};
  const todaySchedule = Array.isArray(data?.todaySchedule) ? data.todaySchedule : [];
  const defaulters = Array.isArray(data?.defaulters) ? data.defaulters : [];
  const upcomingTests = Array.isArray(data?.upcomingTests) ? data.upcomingTests : [];
  const allocations = Array.isArray(data?.allocations) ? data.allocations : [];
  const subjectHealth = Array.isArray(data?.subjectHealth) ? data.subjectHealth : [];
  const attendanceTrend = Array.isArray(data?.attendanceTrend) ? data.attendanceTrend : [];
  const pendingQueue = data?.pendingQueue || {};
  const unmarkedSlotsToday = Array.isArray(pendingQueue.unmarkedSlotsToday)
    ? pendingQueue.unmarkedSlotsToday
    : [];
  const pendingIcaAllocations = Array.isArray(pendingQueue.pendingIcaAllocations)
    ? pendingQueue.pendingIcaAllocations
    : [];
  const draftTests = Array.isArray(pendingQueue.draftTests) ? pendingQueue.draftTests : [];
  const recentEditableSessions = Array.isArray(data?.recentEditableSessions)
    ? data.recentEditableSessions
    : [];
  const quizAndBankHealth = data?.quizAndBankHealth || {};
  const activeQuizzes = Array.isArray(quizAndBankHealth.activeQuizzes)
    ? quizAndBankHealth.activeQuizzes
    : [];
  const questionBankBySubject = Array.isArray(quizAndBankHealth.questionBankBySubject)
    ? quizAndBankHealth.questionBankBySubject
    : [];

  const defaulterSubjects = [];
  const seenSubjectCodes = new Set();
  for (const d of defaulters) {
    if (d.subjectCode && !seenSubjectCodes.has(d.subjectCode)) {
      seenSubjectCodes.add(d.subjectCode);
      const allocMatch = allocations.find((a) => a.subjectCode === d.subjectCode);
      defaulterSubjects.push({
        subjectCode: d.subjectCode,
        subjectName: d.subjectName,
        subjectId: d.subjectId || allocMatch?.subjectId || null,
      });
    }
  }
  const activeDefaulterFilter =
    defaulterFilter === "ALL" || seenSubjectCodes.has(defaulterFilter) ? defaulterFilter : "ALL";
  const filteredDefaulters =
    activeDefaulterFilter === "ALL"
      ? defaulters
      : defaulters.filter((d) => d.subjectCode === activeDefaulterFilter);

  const theoryCount = allocations.filter(
    (a) => String(a.type || "").toLowerCase() !== "lab"
  ).length;
  const labCount = allocations.filter(
    (a) => String(a.type || "").toLowerCase() === "lab"
  ).length;
  const allocationSegments = [
    { label: "Theory", value: theoryCount, color: "var(--accent)" },
    { label: "Lab", value: labCount, color: "var(--green-bar)" },
  ];

  const subjectHealthItems = subjectHealth.map((item) => {
    const pct = Number(item.percentage ?? 0);
    return {
      label: `${item.subjectCode} · ${cleanSubjectName(item.subjectName)}`,
      value: pct,
      displayValue: `${pct.toFixed(1)}% (${item.presentHours ?? 0}/${item.totalHours ?? 0}h)`,
      color: pct >= 75 ? "var(--green-bar)" : "var(--red-bar)",
    };
  });

  const todayDateStr = toDateInputValue();
  const todayLabel = new Date().toLocaleDateString("en-IN", {
    weekday: "long",
    day: "numeric",
    month: "short",
    year: "numeric",
  });

  function handleMarkAttendance(item) {
    if (item?.allocationId && typeof onOpenAttendance === "function") {
      onOpenAttendance({
        programmeId: item.programmeId,
        allocationId: item.allocationId,
        academicYear: item.academicYear,
        semester: item.semester,
        division: item.division,
        batch: item.batch || "",
        subjectId: item.subjectId,
        date: todayDateStr,
        startTime: item.startTime,
        endTime: item.endTime,
      });
      return;
    }
    onNavigate?.("/attendance");
  }

  function handleOpenAllocationAttendance(alloc) {
    if (alloc?.id && typeof onOpenAttendance === "function") {
      onOpenAttendance({
        programmeId: alloc.programmeId,
        allocationId: alloc.id,
        academicYear: alloc.academicYear,
        semester: alloc.semester,
        division: alloc.division,
        batch: alloc.batch || "",
        subjectId: alloc.subjectId,
      });
      return;
    }
    onNavigate?.("/attendance");
  }

  function handleReviewSession(session) {
    const matchedAlloc = allocations.find(
      (a) =>
        String(a.programmeId) === String(session.programmeId) &&
        String(a.subjectId) === String(session.subjectId) &&
        String(a.semester) === String(session.semester) &&
        String(a.division) === String(session.division) &&
        String(a.batch || "") === String(session.batch || "")
    );
    const allocationId = session.allocationId || matchedAlloc?.id;
    if (allocationId && typeof onOpenAttendance === "function") {
      onOpenAttendance({
        programmeId: session.programmeId,
        allocationId,
        academicYear: session.academicYear,
        semester: session.semester,
        division: session.division,
        batch: session.batch || "",
        subjectId: session.subjectId,
        date: session.date ? toDateInputValue(new Date(session.date)) : todayDateStr,
        startTime: toTimeInputValue(session.startTime),
        endTime: toTimeInputValue(session.endTime),
      });
      return;
    }
    onNavigate?.("/attendance");
  }

  async function handleNotifyDefaulters() {
    if (!token || notifyLoading) return;
    setNotifyLoading(true);
    setNotifyFeedback(null);
    try {
      const selectedSubject =
        activeDefaulterFilter !== "ALL"
          ? defaulterSubjects.find((s) => s.subjectCode === activeDefaulterFilter)
          : null;
      const payload = selectedSubject?.subjectId ? { subjectId: selectedSubject.subjectId } : {};
      const res = await fetch("/api/faculty/notify-defaulters", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify(payload),
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(body.message || "Failed to notify defaulters.");
      }
      const count = body.sentCount ?? 0;
      setNotifyFeedback({
        tone: "green",
        text:
          count > 0
            ? `Sent attendance alert to ${count} defaulter${count === 1 ? "" : "s"}.`
            : "No matching defaulters to notify.",
      });
    } catch (err) {
      setNotifyFeedback({
        tone: "red",
        text: err?.message || "Unable to send defaulter notifications.",
      });
    } finally {
      setNotifyLoading(false);
    }
  }

  const kpiCards = [
    {
      label: "Active Allocations",
      value: summary.allocationCount ?? allocations.length ?? 0,
      hint: "Assigned subjects & batches",
      tone: "var(--accent)",
    },
    {
      label: "Total Defaulters <75%",
      value: summary.defaulterCount ?? defaulters.length ?? 0,
      hint: "Students below attendance threshold",
      tone:
        (summary.defaulterCount ?? defaulters.length ?? 0) > 0
          ? "var(--red-text)"
          : "var(--green-text)",
    },
    {
      label: "Today's Classes",
      value: summary.todayClassesCount ?? todaySchedule.length ?? 0,
      hint: todayLabel,
      tone: "var(--text-primary)",
    },
    {
      label: "Upcoming Tests",
      value: summary.upcomingTestsCount ?? upcomingTests.length ?? 0,
      hint: "Scheduled assessments",
      tone: "var(--text-primary)",
    },
  ];

  return (
    <div className="home-dashboard">
      <header
        className="home-panel home-hero-band"
        style={{
          flexDirection: "row",
          flexWrap: "wrap",
          justifyContent: "space-between",
          alignItems: "center",
          gap: "12px",
        }}
      >
        <div>
          <span
            style={{
              display: "inline-block",
              fontSize: "0.72rem",
              fontWeight: 700,
              color: "var(--accent)",
              background: "var(--bg-card)",
              border: "1px solid var(--accent-border)",
              padding: "3px 8px",
              borderRadius: "4px",
              marginBottom: "6px",
            }}
          >
            FACULTY WORKSPACE
          </span>
          <h1
            style={{
              margin: 0,
              fontSize: "1.45rem",
              fontWeight: 500,
              color: "var(--ink-heading)",
            }}
          >
            Welcome{user?.name ? `, ${user.name}` : ""}
          </h1>
          <p
            style={{
              margin: "2px 0 0",
              fontSize: "0.84rem",
              color: "var(--text-muted)",
            }}
          >
            {todayLabel}
            {user?.sapId ? ` · SAP ID ${user.sapId}` : ""}
          </p>
        </div>

        <div style={{ display: "flex", flexWrap: "wrap", gap: "8px" }}>
          <button
            type="button"
            className="app-action-btn"
            onClick={() => onNavigate?.("/attendance")}
          >
            Mark Attendance
          </button>
          <button
            type="button"
            className="logout-btn"
            onClick={() => onNavigate?.("/calendar")}
          >
            Schedule & Tests
          </button>
        </div>
      </header>

      {error && (
        <div
          className="app-alert error"
          role="alert"
          style={{
            display: "flex",
            justifyContent: "space-between",
            alignItems: "center",
            gap: "12px",
            flexWrap: "wrap",
          }}
        >
          <span>{error}</span>
          <button
            type="button"
            className="logout-btn"
            onClick={() => fetchDashboard({ silent: false })}
          >
            Retry
          </button>
        </div>
      )}

      {loading && !data ? (
        <>
          <div className="home-kpi-strip" aria-busy="true">
            {[0, 1, 2, 3].map((idx) => (
              <div key={idx} className="home-kpi-card">
                <span style={{ fontSize: "0.8rem", color: "var(--text-muted)" }}>
                  Loading...
                </span>
                <strong style={{ fontSize: "1.5rem", color: "var(--text-muted)" }}>
                  —
                </strong>
              </div>
            ))}
          </div>
          <div className="home-panel">
            <p style={{ margin: 0, color: "var(--text-muted)", fontSize: "0.9rem" }}>
              Loading your teaching schedule, defaulters watchlist, and upcoming tests...
            </p>
          </div>
        </>
      ) : (
        <>
          <section className="home-kpi-strip" aria-label="Faculty overview metrics">
            {kpiCards.map((card) => (
              <div key={card.label} className="home-kpi-card">
                <span
                  style={{
                    fontSize: "0.78rem",
                    fontWeight: 600,
                    color: "var(--text-muted)",
                  }}
                >
                  {card.label}
                </span>
                <strong
                  style={{
                    fontSize: "1.7rem",
                    lineHeight: 1.15,
                    fontWeight: 800,
                    color: card.tone,
                  }}
                >
                  {card.value}
                </strong>
                <span style={{ fontSize: "0.76rem", color: "var(--text-muted)" }}>
                  {card.hint}
                </span>
              </div>
            ))}
          </section>

          <section className="home-grid-2col" aria-label="Teaching analytics">
            <div className="home-panel home-chart-frame">
              {allocations.length === 0 ? (
                <EmptyState message="No active allocations to chart." />
              ) : (
                <DonutChart
                  title="Teaching Allocations Mix"
                  centerValue={allocations.length}
                  centerLabel="Allocations"
                  segments={allocationSegments}
                />
              )}
            </div>

            <div className="home-panel home-chart-frame">
              {attendanceTrend.length === 0 ? (
                <EmptyState message="No recent attendance sessions to plot trend." />
              ) : (
                <LineChart
                  title="Recent Session Attendance Trend"
                  points={attendanceTrend}
                  threshold={75}
                />
              )}
            </div>
          </section>

          <section className="home-panel home-chart-frame" aria-label="Subject attendance health">
            {subjectHealthItems.length === 0 ? (
              <EmptyState message="No attendance sessions recorded yet for subject health." />
            ) : (
              <BarChart
                title="Subject Attendance Health (75% threshold)"
                items={subjectHealthItems}
                threshold={75}
              />
            )}
          </section>

          <div className="home-grid-2col">
            {/* 1. Today's Teaching Schedule */}
            <section className="home-panel" aria-label="Today's teaching schedule">
              <PanelHeader
                title="Today's Teaching Schedule"
                subtitle={`${todaySchedule.length} class${todaySchedule.length === 1 ? "" : "es"} scheduled today`}
                actionLabel="Full Calendar"
                onAction={() => onNavigate?.("/calendar")}
              />
              {todaySchedule.length === 0 ? (
                <EmptyState message="No classes scheduled for today." />
              ) : (
                <div style={{ display: "flex", flexDirection: "column", gap: "10px" }}>
                  {todaySchedule.map((slot) => (
                    <div
                      key={slot.id || `${slot.subjectCode}-${slot.startTime}`}
                      style={{
                        display: "flex",
                        justifyContent: "space-between",
                        alignItems: "center",
                        gap: "12px",
                        flexWrap: "wrap",
                        padding: "12px 14px",
                        borderRadius: "8px",
                        border: "1px solid var(--border)",
                        background: "var(--bg-chrome)",
                      }}
                    >
                      <div style={{ minWidth: 0, flex: "1 1 200px" }}>
                        <div
                          style={{
                            display: "flex",
                            alignItems: "center",
                            gap: "8px",
                            flexWrap: "wrap",
                            marginBottom: "4px",
                          }}
                        >
                          <StatusPill tone="accent">
                            {slot.startTime} – {slot.endTime}
                          </StatusPill>
                          {slot.type && <StatusPill tone="muted">{slot.type}</StatusPill>}
                          {slot.room && (
                            <span style={{ fontSize: "0.76rem", color: "var(--text-muted)" }}>
                              Room {slot.room}
                            </span>
                          )}
                        </div>
                        <div
                          style={{
                            fontWeight: 600,
                            fontSize: "0.92rem",
                            color: "var(--text-primary)",
                          }}
                        >
                          {slot.subjectCode ? `${slot.subjectCode} · ` : ""}
                          {cleanSubjectName(slot.subjectName)}
                        </div>
                        <div
                          style={{
                            fontSize: "0.78rem",
                            color: "var(--text-muted)",
                            marginTop: "2px",
                          }}
                        >
                          {slot.programmeCode || slot.programmeName}
                          {slot.semester ? ` · Sem ${slot.semester}` : ""}
                          {slot.division ? ` · Div ${slot.division}` : ""}
                          {slot.batch ? ` · Batch ${slot.batch}` : ""}
                        </div>
                      </div>
                      <button
                        type="button"
                        className="app-action-btn"
                        onClick={() => handleMarkAttendance(slot)}
                        style={{ whiteSpace: "nowrap" }}
                      >
                        Mark Attendance
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </section>

            {/* 2. Defaulters Watchlist */}
            <section className="home-panel" aria-label="Defaulters watchlist">
              <PanelHeader
                title="Defaulters Watchlist (<75%)"
                subtitle={`Showing ${filteredDefaulters.length} of ${summary.defaulterCount ?? defaulters.length} below threshold`}
                actionLabel="View Attendance"
                onAction={() => onNavigate?.("/attendance")}
              />
              {defaulters.length > 0 && (
                <div
                  style={{
                    display: "flex",
                    flexWrap: "wrap",
                    justifyContent: "space-between",
                    alignItems: "center",
                    gap: "8px",
                  }}
                >
                  <div style={{ display: "flex", flexWrap: "wrap", gap: "6px" }}>
                    <button
                      type="button"
                      onClick={() => setDefaulterFilter("ALL")}
                      style={{
                        padding: "4px 10px",
                        borderRadius: "999px",
                        fontSize: "0.75rem",
                        fontWeight: 600,
                        cursor: "pointer",
                        border: "1px solid var(--border)",
                        background:
                          activeDefaulterFilter === "ALL" ? "var(--accent)" : "var(--bg-chrome)",
                        color:
                          activeDefaulterFilter === "ALL"
                            ? "var(--on-accent)"
                            : "var(--text-secondary)",
                      }}
                    >
                      All ({defaulters.length})
                    </button>
                    {defaulterSubjects.map((subj) => {
                      const active = activeDefaulterFilter === subj.subjectCode;
                      return (
                        <button
                          key={subj.subjectCode}
                          type="button"
                          onClick={() => setDefaulterFilter(subj.subjectCode)}
                          style={{
                            padding: "4px 10px",
                            borderRadius: "999px",
                            fontSize: "0.75rem",
                            fontWeight: 600,
                            cursor: "pointer",
                            border: "1px solid var(--border)",
                            background: active ? "var(--accent)" : "var(--bg-chrome)",
                            color: active ? "var(--on-accent)" : "var(--text-secondary)",
                          }}
                        >
                          {subj.subjectCode}
                        </button>
                      );
                    })}
                  </div>
                  <button
                    type="button"
                    className="app-action-btn"
                    disabled={notifyLoading}
                    onClick={handleNotifyDefaulters}
                    style={{ padding: "6px 12px", fontSize: "0.78rem" }}
                  >
                    {notifyLoading ? "Notifying..." : "Notify Defaulters"}
                  </button>
                </div>
              )}
              {notifyFeedback && (
                <div
                  role="status"
                  style={{
                    padding: "8px 12px",
                    borderRadius: "8px",
                    fontSize: "0.8rem",
                    fontWeight: 500,
                    background:
                      notifyFeedback.tone === "green" ? "var(--green-bg)" : "var(--red-bg)",
                    color:
                      notifyFeedback.tone === "green" ? "var(--green-text)" : "var(--red-text)",
                    border: `1px solid ${
                      notifyFeedback.tone === "green"
                        ? "var(--green-border)"
                        : "var(--red-border)"
                    }`,
                  }}
                >
                  {notifyFeedback.text}
                </div>
              )}
              {filteredDefaulters.length === 0 ? (
                <EmptyState message="No students are currently below 75% attendance." />
              ) : (
                <div style={{ display: "flex", flexDirection: "column", gap: "8px" }}>
                  {filteredDefaulters.map((student, idx) => {
                    const pct = Number(student.percentage ?? 0);
                    const isCritical = pct < 60;
                    const severityTone = isCritical ? "red" : "yellow";
                    return (
                      <div
                        key={`${student.studentId || student.sapId}-${student.subjectCode}-${idx}`}
                        style={{
                          display: "flex",
                          justifyContent: "space-between",
                          alignItems: "center",
                          gap: "12px",
                          padding: "10px 12px",
                          borderRadius: "8px",
                          border: "1px solid var(--border)",
                          background: "var(--bg-chrome)",
                        }}
                      >
                        <div style={{ minWidth: 0 }}>
                          <div
                            style={{
                              fontWeight: 600,
                              fontSize: "0.88rem",
                              color: "var(--text-primary)",
                            }}
                          >
                            {student.studentName}{" "}
                            <span style={{ fontWeight: 500, color: "var(--text-muted)" }}>
                              ({student.sapId})
                            </span>
                          </div>
                          <div style={{ fontSize: "0.78rem", color: "var(--text-muted)" }}>
                            {student.subjectCode} · {cleanSubjectName(student.subjectName)}
                            {student.programmeCode ? ` · ${student.programmeCode}` : ""}
                          </div>
                        </div>
                        <div
                          style={{
                            display: "flex",
                            flexDirection: "column",
                            alignItems: "flex-end",
                            gap: "3px",
                            flexShrink: 0,
                          }}
                        >
                          <div style={{ display: "flex", alignItems: "center", gap: "6px" }}>
                            <StatusPill tone={severityTone}>
                              {isCritical ? "Critical" : "Warning"}
                            </StatusPill>
                            <StatusPill tone={severityTone}>{pct.toFixed(1)}%</StatusPill>
                          </div>
                          {student.totalHours != null && (
                            <div
                              style={{
                                fontSize: "0.72rem",
                                color: "var(--text-muted)",
                              }}
                            >
                              {student.presentHours}/{student.totalHours} hrs
                            </div>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </section>

            {/* 3. Upcoming Tests & Quizzes */}
            <section className="home-panel" aria-label="Upcoming tests and quizzes">
              <PanelHeader
                title="Upcoming Tests & Quizzes"
                subtitle="Next scheduled assessments"
                actionLabel="Manage Calendar"
                onAction={() => onNavigate?.("/calendar")}
              />
              {upcomingTests.length === 0 ? (
                <EmptyState message="No upcoming tests or quizzes scheduled." />
              ) : (
                <div style={{ display: "flex", flexDirection: "column", gap: "10px" }}>
                  {upcomingTests.map((test) => {
                    const quizBadge = test.isOnlineQuiz
                      ? formatQuizStatus(test.quizStatus)
                      : null;
                    return (
                      <div
                        key={test.id}
                        style={{
                          padding: "12px 14px",
                          borderRadius: "8px",
                          border: "1px solid var(--border)",
                          background: "var(--bg-chrome)",
                          display: "flex",
                          flexDirection: "column",
                          gap: "6px",
                        }}
                      >
                        <div
                          style={{
                            display: "flex",
                            justifyContent: "space-between",
                            alignItems: "flex-start",
                            gap: "8px",
                            flexWrap: "wrap",
                          }}
                        >
                          <div>
                            <div
                              style={{
                                fontWeight: 600,
                                fontSize: "0.92rem",
                                color: "var(--text-primary)",
                              }}
                            >
                              {test.title}
                            </div>
                            <div style={{ fontSize: "0.78rem", color: "var(--text-muted)" }}>
                              {test.subjectCode} · {cleanSubjectName(test.subjectName)}
                              {test.programmeCode ? ` · ${test.programmeCode}` : ""}
                            </div>
                          </div>
                          <div style={{ display: "flex", gap: "6px", flexWrap: "wrap" }}>
                            {test.isOnlineQuiz ? (
                              <>
                                <StatusPill tone={quizBadge.tone}>
                                  Quiz: {quizBadge.label}
                                </StatusPill>
                                <StatusPill tone="accent">
                                  {test.questionCount ?? 0} Qs
                                </StatusPill>
                              </>
                            ) : (
                              <StatusPill tone="muted">
                                {test.examType || "Offline"}
                              </StatusPill>
                            )}
                          </div>
                        </div>
                        <div
                          style={{
                            display: "flex",
                            flexWrap: "wrap",
                            gap: "10px",
                            fontSize: "0.78rem",
                            color: "var(--text-muted)",
                          }}
                        >
                          <span>{formatTestWindow(test.startTime, test.endTime)}</span>
                          {test.room && <span>· Room {test.room}</span>}
                          {test.maxMarks != null && <span>· Max {test.maxMarks} marks</span>}
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </section>

            {/* 4. Quick Actions & Allocations Summary */}
            <section className="home-panel" aria-label="Quick actions and allocations">
              <PanelHeader
                title="Quick Actions & Allocations"
                subtitle={`${allocations.length} active teaching allocation${allocations.length === 1 ? "" : "s"}`}
              />

              <div
                style={{
                  display: "grid",
                  gridTemplateColumns: "repeat(auto-fit, minmax(140px, 1fr))",
                  gap: "8px",
                }}
              >
                <button
                  type="button"
                  className="app-action-btn"
                  onClick={() => onNavigate?.("/attendance")}
                >
                  Mark Attendance
                </button>
                <button
                  type="button"
                  className="logout-btn"
                  onClick={() => onNavigate?.("/ica")}
                >
                  Enter ICA Marks
                </button>
                <button
                  type="button"
                  className="logout-btn"
                  onClick={() => onNavigate?.("/calendar")}
                >
                  Manage Schedule/Tests
                </button>
              </div>

              {allocations.length === 0 ? (
                <EmptyState message="No active subject allocations found." />
              ) : (
                <div style={{ display: "flex", flexDirection: "column", gap: "8px" }}>
                  {allocations.map((alloc) => (
                    <div
                      key={alloc.id}
                      style={{
                        display: "flex",
                        justifyContent: "space-between",
                        alignItems: "center",
                        gap: "10px",
                        padding: "10px 12px",
                        borderRadius: "8px",
                        border: "1px solid var(--border)",
                        background: "var(--bg-chrome)",
                      }}
                    >
                      <div style={{ minWidth: 0 }}>
                        <div
                          style={{
                            fontWeight: 600,
                            fontSize: "0.86rem",
                            color: "var(--text-primary)",
                          }}
                        >
                          {alloc.subjectCode} · {cleanSubjectName(alloc.subjectName)}
                        </div>
                        <div style={{ fontSize: "0.76rem", color: "var(--text-muted)" }}>
                          {alloc.programmeCode || alloc.programmeName} · Sem {alloc.semester} · Div{" "}
                          {alloc.division}
                          {alloc.batch ? ` · Batch ${alloc.batch}` : ""}
                          {alloc.type ? ` · ${alloc.type}` : ""}
                        </div>
                      </div>
                      <button
                        type="button"
                        className="logout-btn"
                        onClick={() => handleOpenAllocationAttendance(alloc)}
                        style={{ padding: "6px 10px", fontSize: "0.78rem" }}
                      >
                        Attendance
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </section>
          </div>

          <div className="home-grid-2col">
            {/* 5. Pending Work Queue */}
            <section className="home-panel" aria-label="Pending work queue">
              <PanelHeader
                title="Pending Work Queue"
                subtitle={`${unmarkedSlotsToday.length + pendingIcaAllocations.length + draftTests.length} pending item${unmarkedSlotsToday.length + pendingIcaAllocations.length + draftTests.length === 1 ? "" : "s"}`}
              />
              {unmarkedSlotsToday.length === 0 &&
              pendingIcaAllocations.length === 0 &&
              draftTests.length === 0 ? (
                <EmptyState message="All today's attendance, ICA entries, and quizzes are up to date." />
              ) : (
                <div style={{ display: "flex", flexDirection: "column", gap: "8px" }}>
                  {unmarkedSlotsToday.map((slot) => (
                    <div
                      key={`unmarked-${slot.id || slot.startTime}`}
                      style={{
                        display: "flex",
                        justifyContent: "space-between",
                        alignItems: "center",
                        gap: "10px",
                        padding: "10px 12px",
                        borderRadius: "8px",
                        border: "1px solid var(--border)",
                        background: "var(--bg-chrome)",
                      }}
                    >
                      <div style={{ minWidth: 0 }}>
                        <div style={{ display: "flex", alignItems: "center", gap: "6px", flexWrap: "wrap" }}>
                          <StatusPill tone="yellow">Unmarked Today</StatusPill>
                          <span style={{ fontSize: "0.76rem", color: "var(--text-muted)" }}>
                            {slot.startTime} – {slot.endTime}
                          </span>
                        </div>
                        <div style={{ fontWeight: 600, fontSize: "0.86rem", marginTop: "3px" }}>
                          {slot.subjectCode} · {cleanSubjectName(slot.subjectName)}
                        </div>
                        <div style={{ fontSize: "0.75rem", color: "var(--text-muted)" }}>
                          {slot.programmeCode} · Sem {slot.semester} · Div {slot.division}
                          {slot.batch ? ` · Batch ${slot.batch}` : ""}
                        </div>
                      </div>
                      <button
                        type="button"
                        className="app-action-btn"
                        onClick={() => handleMarkAttendance(slot)}
                        style={{ padding: "6px 10px", fontSize: "0.78rem", whiteSpace: "nowrap" }}
                      >
                        Mark Now
                      </button>
                    </div>
                  ))}

                  {pendingIcaAllocations.map((alloc) => (
                    <div
                      key={`ica-${alloc.id}`}
                      style={{
                        display: "flex",
                        justifyContent: "space-between",
                        alignItems: "center",
                        gap: "10px",
                        padding: "10px 12px",
                        borderRadius: "8px",
                        border: "1px solid var(--border)",
                        background: "var(--bg-chrome)",
                      }}
                    >
                      <div style={{ minWidth: 0 }}>
                        <StatusPill tone="accent">Missing ICA Marks</StatusPill>
                        <div style={{ fontWeight: 600, fontSize: "0.86rem", marginTop: "3px" }}>
                          {alloc.subjectCode} · {cleanSubjectName(alloc.subjectName)}
                        </div>
                        <div style={{ fontSize: "0.75rem", color: "var(--text-muted)" }}>
                          {alloc.programmeCode} · Sem {alloc.semester} · Div {alloc.division}
                          {alloc.batch ? ` · Batch ${alloc.batch}` : ""}
                        </div>
                      </div>
                      <button
                        type="button"
                        className="logout-btn"
                        onClick={() => onNavigate?.("/ica")}
                        style={{ padding: "6px 10px", fontSize: "0.78rem", whiteSpace: "nowrap" }}
                      >
                        Enter ICA
                      </button>
                    </div>
                  ))}

                  {draftTests.map((test) => (
                    <div
                      key={`draft-${test.id}`}
                      style={{
                        display: "flex",
                        justifyContent: "space-between",
                        alignItems: "center",
                        gap: "10px",
                        padding: "10px 12px",
                        borderRadius: "8px",
                        border: "1px solid var(--border)",
                        background: "var(--bg-chrome)",
                      }}
                    >
                      <div style={{ minWidth: 0 }}>
                        <StatusPill tone="muted">Draft Quiz</StatusPill>
                        <div style={{ fontWeight: 600, fontSize: "0.86rem", marginTop: "3px" }}>
                          {test.title}
                        </div>
                        <div style={{ fontSize: "0.75rem", color: "var(--text-muted)" }}>
                          {test.subjectCode} · {cleanSubjectName(test.subjectName)}
                        </div>
                      </div>
                      <button
                        type="button"
                        className="logout-btn"
                        onClick={() => onNavigate?.("/calendar")}
                        style={{ padding: "6px 10px", fontSize: "0.78rem", whiteSpace: "nowrap" }}
                      >
                        Publish
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </section>

            {/* 6. Recent Editable Sessions (48h) */}
            <section className="home-panel" aria-label="Recent editable sessions">
              <PanelHeader
                title="Recent Editable Sessions (48h)"
                subtitle="Attendance sessions within the 48-hour edit window"
                actionLabel="All Sessions"
                onAction={() => onNavigate?.("/attendance")}
              />
              {recentEditableSessions.length === 0 ? (
                <EmptyState message="No attendance sessions recorded in the last 48 hours." />
              ) : (
                <div style={{ display: "flex", flexDirection: "column", gap: "8px" }}>
                  {recentEditableSessions.map((session) => (
                    <div
                      key={session.id}
                      style={{
                        display: "flex",
                        justifyContent: "space-between",
                        alignItems: "center",
                        gap: "10px",
                        padding: "10px 12px",
                        borderRadius: "8px",
                        border: "1px solid var(--border)",
                        background: "var(--bg-chrome)",
                      }}
                    >
                      <div style={{ minWidth: 0 }}>
                        <div style={{ display: "flex", alignItems: "center", gap: "6px", flexWrap: "wrap" }}>
                          <StatusPill tone="green">
                            {session.presentCount ?? 0}/{session.totalCount ?? 0} Present
                          </StatusPill>
                          <span style={{ fontSize: "0.75rem", color: "var(--text-muted)" }}>
                            {session.date ? toDateInputValue(new Date(session.date)) : ""} ·{" "}
                            {formatSessionTime(session.startTime)}–{formatSessionTime(session.endTime)}
                          </span>
                        </div>
                        <div style={{ fontWeight: 600, fontSize: "0.86rem", marginTop: "3px" }}>
                          {session.subjectCode} · {cleanSubjectName(session.subjectName)}
                        </div>
                        <div style={{ fontSize: "0.75rem", color: "var(--text-muted)" }}>
                          {session.programmeCode} · Sem {session.semester} · Div {session.division}
                          {session.batch ? ` · Batch ${session.batch}` : ""}
                        </div>
                      </div>
                      <button
                        type="button"
                        className="logout-btn"
                        onClick={() => handleReviewSession(session)}
                        style={{ padding: "6px 10px", fontSize: "0.78rem", whiteSpace: "nowrap" }}
                      >
                        Review / Edit
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </section>
          </div>

          {/* 7. Quizzes & Question Bank Health */}
          <section className="home-panel" aria-label="Quizzes and question bank health">
            <PanelHeader
              title="Quizzes & Question Bank Health"
              subtitle="Live quiz participation and question bank readiness"
              actionLabel="Open Calendar"
              onAction={() => onNavigate?.("/calendar")}
            />
            <div className="home-grid-2col">
              <div style={{ display: "flex", flexDirection: "column", gap: "8px" }}>
                <h3
                  style={{
                    margin: 0,
                    fontSize: "0.84rem",
                    fontWeight: 700,
                    color: "var(--text-secondary)",
                  }}
                >
                  Active & Recent Quizzes
                </h3>
                {activeQuizzes.length === 0 ? (
                  <EmptyState message="No published or closed online quizzes yet." />
                ) : (
                  activeQuizzes.map((quiz) => {
                    const badge = formatQuizStatus(quiz.quizStatus);
                    const enrolled = Number(quiz.enrolledCount ?? 0);
                    const submitted = Number(quiz.submittedCount ?? 0);
                    const pct = enrolled > 0 ? Math.min(100, Math.round((submitted / enrolled) * 100)) : 0;
                    return (
                      <div
                        key={quiz.id}
                        style={{
                          padding: "10px 12px",
                          borderRadius: "8px",
                          border: "1px solid var(--border)",
                          background: "var(--bg-chrome)",
                          display: "flex",
                          flexDirection: "column",
                          gap: "6px",
                        }}
                      >
                        <div
                          style={{
                            display: "flex",
                            justifyContent: "space-between",
                            alignItems: "center",
                            gap: "8px",
                          }}
                        >
                          <div style={{ fontWeight: 600, fontSize: "0.86rem" }}>
                            {quiz.title}
                          </div>
                          <StatusPill tone={badge.tone}>{badge.label}</StatusPill>
                        </div>
                        <div style={{ fontSize: "0.76rem", color: "var(--text-muted)" }}>
                          {quiz.subjectCode} · {submitted}/{enrolled} submitted ·{" "}
                          {quiz.inProgressCount ?? 0} in progress
                        </div>
                        <div
                          style={{
                            height: "6px",
                            borderRadius: "999px",
                            background: "var(--bg-subtle)",
                            overflow: "hidden",
                          }}
                        >
                          <div
                            style={{
                              width: `${pct}%`,
                              height: "100%",
                              background: "var(--accent)",
                            }}
                          />
                        </div>
                      </div>
                    );
                  })
                )}
              </div>

              <div style={{ display: "flex", flexDirection: "column", gap: "8px" }}>
                <h3
                  style={{
                    margin: 0,
                    fontSize: "0.84rem",
                    fontWeight: 700,
                    color: "var(--text-secondary)",
                  }}
                >
                  Question Bank by Subject
                </h3>
                {questionBankBySubject.length === 0 ? (
                  <EmptyState message="No allocated subjects found for question bank." />
                ) : (
                  <div style={{ display: "flex", flexDirection: "column", gap: "8px" }}>
                    {questionBankBySubject.map((item) => {
                      const qCount = Number(item.questionCount ?? 0);
                      return (
                        <div
                          key={item.subjectId || item.subjectCode}
                          style={{
                            display: "flex",
                            justifyContent: "space-between",
                            alignItems: "center",
                            gap: "10px",
                            padding: "10px 12px",
                            borderRadius: "8px",
                            border: "1px solid var(--border)",
                            background: "var(--bg-chrome)",
                          }}
                        >
                          <div style={{ minWidth: 0 }}>
                            <div style={{ fontWeight: 600, fontSize: "0.86rem" }}>
                              {item.subjectCode} · {cleanSubjectName(item.subjectName)}
                            </div>
                          </div>
                          <StatusPill tone={qCount > 0 ? "accent" : "yellow"}>
                            {qCount} {qCount === 1 ? "question" : "questions"}
                          </StatusPill>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            </div>
          </section>
        </>
      )}
    </div>
  );
}

export default FacultyHomeDashboard;
