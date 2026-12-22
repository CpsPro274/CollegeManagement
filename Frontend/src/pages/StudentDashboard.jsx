import { useEffect, useMemo, useState } from "react";
import { DonutChart } from "../components/Charts";
import "./StudentDashboard.css";

function getStatusClass(percentage) {
  if (percentage === null || percentage === undefined) return "status-neutral";
  if (percentage >= 85) return "status-green";
  if (percentage >= 75) return "status-yellow";
  return "status-red";
}

function formatPct(pct) {
  if (pct === null || pct === undefined) return "—";
  return `${Number(pct).toFixed(2)}%`;
}

function cleanSubjectName(name) {
  return String(name || "").replace(/\s*\(\d{4}\s+Scheme\)$/i, "");
}

function getAttendanceHint(presentHours, totalHours, percentage) {
  if (!totalHours || percentage === null || percentage === undefined) return null;
  if (percentage < 75) {
    const needed = Math.ceil(3 * totalHours - 4 * presentHours);
    return `Attend next ${needed} hr${needed === 1 ? "" : "s"} to reach 75%`;
  }
  const buffer = Math.floor((4 * presentHours - 3 * totalHours) / 3);
  if (buffer <= 0) return "Right on the 75% threshold";
  return `Can miss ${buffer} hr${buffer === 1 ? "" : "s"} and stay ≥ 75%`;
}

function formatDate(isoStr) {
  return new Date(isoStr).toLocaleDateString("en-IN", {
    day: "2-digit",
    month: "short",
    year: "numeric",
  });
}

function formatTimeRange(startIso, endIso) {
  const opts = { hour: "2-digit", minute: "2-digit", hour12: true };
  return `${new Date(startIso).toLocaleTimeString("en-IN", opts)} – ${new Date(
    endIso
  ).toLocaleTimeString("en-IN", opts)}`;
}

function formatProgrammeName(name = "Programme") {
  return name.replace(/^B\.?Tech\b\s*/i, "Bachelor of Technology in ");
}

function StudentDashboard({ user, token }) {
  const [data, setData] = useState(null);
  const [details, setDetails] = useState([]);
  const [loadedToken, setLoadedToken] = useState(null);
  const [detailsLoadedKey, setDetailsLoadedKey] = useState(null);
  const [detailsRetryCount, setDetailsRetryCount] = useState(0);
  const [error, setError] = useState("");
  const [detailsError, setDetailsError] = useState("");

  const [view, setView] = useState("overview"); // "overview" | "details"
  const [subjectFilter, setSubjectFilter] = useState("ALL");
  const [statusFilter, setStatusFilter] = useState("ALL");

  useEffect(() => {
    let ignore = false;
    fetch("/api/student/dashboard", {
      headers: { Authorization: `Bearer ${token}` },
    })
      .then(async (res) => ({
        ok: res.ok,
        body: await res.json().catch(() => ({})),
      }))
      .then(({ ok, body }) => {
        if (ignore) return;
        if (!ok) {
          setError(body.message || "Failed to load dashboard.");
          setLoadedToken(token);
          return;
        }
        setData(body);
        setError("");
        setLoadedToken(token);
      })
      .catch(() => {
        if (ignore) return;
        setError("Unable to reach server.");
        setLoadedToken(token);
      });

    return () => {
      ignore = true;
    };
  }, [token]);

  const detailsKey = view === "details" ? `${token}:${detailsRetryCount}` : null;

  useEffect(() => {
    if (!detailsKey) return undefined;
    let ignore = false;
    fetch("/api/student/attendance-details", {
      headers: { Authorization: `Bearer ${token}` },
    })
      .then(async (res) => ({
        ok: res.ok,
        body: await res.json().catch(() => ({})),
      }))
      .then(({ ok, body }) => {
        if (ignore) return;
        if (!ok) {
          setDetailsError(body.message || "Failed to load detailed attendance.");
          setDetailsLoadedKey(detailsKey);
          return;
        }
        setDetails(body.records || []);
        setDetailsError("");
        setDetailsLoadedKey(detailsKey);
      })
      .catch(() => {
        if (ignore) return;
        setDetailsError("Unable to reach server.");
        setDetailsLoadedKey(detailsKey);
      });

    return () => {
      ignore = true;
    };
  }, [detailsKey, token]);

  const loading = loadedToken !== token;
  const loadingDetails = Boolean(detailsKey) && detailsLoadedKey !== detailsKey;

  const rawProgrammeName =
    data?.programme?.name || user?.programmeId?.name || "Programme";
  const programmeName = formatProgrammeName(rawProgrammeName);
  const overall = data?.overallAttendance;
  const subjects = data?.subjects || [];

  const filteredDetails = useMemo(() => {
    return details.filter((item) => {
      if (subjectFilter !== "ALL" && String(item.subjectId) !== String(subjectFilter)) {
        return false;
      }
      if (statusFilter === "PRESENT" && !item.isPresent) return false;
      if (statusFilter === "ABSENT" && item.isPresent) return false;
      return true;
    });
  }, [details, subjectFilter, statusFilter]);

  function openSubjectDetails(subjectId) {
    setSubjectFilter(String(subjectId));
    setStatusFilter("ALL");
    setDetailsError("");
    setView("details");
  }

  return (
    <div className="student-shell">
      <header className="student-topbar">
        <div>
          <h1 className="programme-title">{programmeName}</h1>
        </div>

        <div className="student-tabs" role="tablist" aria-label="Attendance views">
          <button
            type="button"
            role="tab"
            id="student-tab-overview"
            aria-selected={view === "overview"}
            aria-controls="student-panel-overview"
            className={`student-tab-btn ${view === "overview" ? "active" : ""}`}
            onClick={() => setView("overview")}
          >
            Course Overview
          </button>
          <button
            type="button"
            role="tab"
            id="student-tab-details"
            aria-selected={view === "details"}
            aria-controls="student-panel-details"
            className={`student-tab-btn ${view === "details" ? "active" : ""}`}
            onClick={() => {
              setSubjectFilter("ALL");
              setStatusFilter("ALL");
              setDetailsError("");
              setView("details");
            }}
          >
            View Detailed Attendance
          </button>
        </div>
      </header>

      <main className="student-content">
        {loading ? (
          <div className="student-panel">Loading your courses and attendance...</div>
        ) : error ? (
          <div className="student-alert-error" role="alert">
            {error}
          </div>
        ) : view === "overview" ? (
          <div
            id="student-panel-overview"
            role="tabpanel"
            aria-labelledby="student-tab-overview"
            className="student-tabpanel"
          >
            {/* Unified Top Summary Card: Overall Aggregate Attendance + Hours Donut */}
            <section className={`overall-card overall-unified ${getStatusClass(overall?.percentage)}`}>
              <div className="overall-summary-left">
                <div className="overall-headline-row">
                  <div>
                    <span className="overall-label">Overall Aggregate Attendance</span>
                    <p className="overall-sub">
                      {overall?.totalHours
                        ? `${overall.presentHours} / ${overall.totalHours} hours attended across all subjects`
                        : "No lectures recorded yet"}
                    </p>
                  </div>
                  <span className="overall-pct">{formatPct(overall?.percentage)}</span>
                </div>
                {overall?.totalHours > 0 && (
                  <span className="overall-target-pill">
                    {getAttendanceHint(overall.presentHours, overall.totalHours, overall.percentage)}
                  </span>
                )}
              </div>

              {overall?.totalHours > 0 && (
                <div className="overall-donut-side">
                  <DonutChart
                    centerValue={`${overall.totalHours} hrs`}
                    centerLabel="Total"
                    segments={[
                      { label: "Present hrs", value: overall.presentHours, color: "var(--green-bar)" },
                      {
                        label: "Absent hrs",
                        value: Math.max(0, overall.totalHours - overall.presentHours),
                        color: "var(--red-bar)",
                      },
                    ]}
                  />
                </div>
              )}
            </section>

            {/* Courses & Per-Subject Aggregate Attendance */}
            <section className="courses-section">
              <h2>Your Courses &amp; Attendance</h2>
              {subjects.length === 0 ? (
                <div className="student-panel">No enrolled courses found.</div>
              ) : (
                <div className="courses-grid">
                  {subjects.map((sub) => {
                    const statusCls = getStatusClass(sub.percentage);
                    const hint = getAttendanceHint(
                      sub.presentHours,
                      sub.totalHours,
                      sub.percentage
                    );
                    return (
                      <div key={sub.enrollmentId} className={`course-card ${statusCls}`}>
                        <div className="course-top">
                          <div>
                            <span className="course-code">
                              {sub.subjectCode} ({sub.syllabusYear}) • {sub.enrollmentType}
                            </span>
                            <h3>{cleanSubjectName(sub.name)}</h3>
                          </div>
                          <div className="course-pct-box">
                            <span className="course-pct">{formatPct(sub.percentage)}</span>
                          </div>
                        </div>

                        <div className="progress-track">
                          <div
                            className="progress-fill"
                            style={{
                              width: `${
                                sub.percentage !== null
                                  ? Math.min(100, sub.percentage)
                                  : 0
                              }%`,
                            }}
                          />
                          <span className="bar-threshold" style={{ left: "75%" }} title="75% target" />
                        </div>

                        <div className="course-footer">
                          <span>
                            Aggregate:{" "}
                            <strong>
                              {sub.presentHours}/{sub.totalHours} hrs
                            </strong>
                          </span>
                          <span className="breakdown">
                            Theory: {sub.theory.presentHours}/{sub.theory.totalHours} hrs
                            {sub.lab.totalHours > 0 &&
                              ` • Lab: ${sub.lab.presentHours}/${sub.lab.totalHours} hrs`}
                          </span>
                        </div>

                        {hint && <div className="course-hint-pill">{hint}</div>}

                        <button
                          type="button"
                          className="detail-link-btn"
                          onClick={() => openSubjectDetails(sub.subjectId)}
                        >
                          View Detailed Attendance →
                        </button>
                      </div>
                    );
                  })}
                </div>
              )}
            </section>
          </div>
        ) : (
          <section
            id="student-panel-details"
            role="tabpanel"
            aria-labelledby="student-tab-details"
            className="student-panel"
          >
            <div className="detail-header">
              <div>
                <h2>Detailed Attendance Log</h2>
                <p className="detail-sub">
                  Showing {filteredDetails.length} lecture
                  {filteredDetails.length === 1 ? "" : "s"}
                </p>
              </div>

              <div className="detail-filters">
                <button
                  type="button"
                  className="detail-back-btn"
                  onClick={() => setView("overview")}
                >
                  ← Back to Courses
                </button>
                <select
                  aria-label="Filter by subject"
                  value={subjectFilter}
                  onChange={(e) => setSubjectFilter(e.target.value)}
                >
                  <option value="ALL">All Subjects</option>
                  {subjects.map((sub) => (
                    <option key={sub.subjectId} value={sub.subjectId}>
                      {sub.subjectCode} — {sub.name}
                    </option>
                  ))}
                </select>

                <select
                  aria-label="Filter by status"
                  value={statusFilter}
                  onChange={(e) => setStatusFilter(e.target.value)}
                >
                  <option value="ALL">All Status</option>
                  <option value="PRESENT">Present Only</option>
                  <option value="ABSENT">Absent Only</option>
                </select>
              </div>
            </div>

            {loadingDetails ? (
              <p className="detail-empty">Loading lecture records...</p>
            ) : detailsError ? (
              <div className="student-alert-error detail-error-row" role="alert">
                <span>{detailsError}</span>
                <button
                  type="button"
                  className="detail-back-btn"
                  onClick={() => {
                    setDetailsError("");
                    setDetailsRetryCount((prev) => prev + 1);
                  }}
                >
                  Retry
                </button>
              </div>
            ) : filteredDetails.length === 0 ? (
              <p className="detail-empty">No matching attendance records found.</p>
            ) : (
              <div className="detail-table-wrap">
                <table className="detail-table">
                  <thead>
                    <tr>
                      <th>Date</th>
                      <th>Time</th>
                      <th>Subject</th>
                      <th>Status</th>
                    </tr>
                  </thead>
                  <tbody>
                    {filteredDetails.map((row) => (
                      <tr key={row.sessionId}>
                        <td className="detail-date">{formatDate(row.startTime)}</td>
                        <td className="detail-time">
                          {formatTimeRange(row.startTime, row.endTime)}
                        </td>
                        <td>
                          <div className="detail-subject-cell">
                            <strong>
                              {row.subjectCode} — {row.subjectName}
                            </strong>
                            <span className="detail-meta-tags">
                              {row.type} ({row.hours} hr{row.hours === 1 ? "" : "s"})
                              {row.isExtra ? " • Extra" : ""}
                            </span>
                          </div>
                        </td>
                        <td>
                          <span
                            className={`detail-status-pill ${
                              row.isPresent ? "pill-present" : "pill-absent"
                            }`}
                          >
                            {row.isPresent ? "Present" : "Absent"}
                          </span>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>
        )}
      </main>
    </div>
  );
}

export default StudentDashboard;
