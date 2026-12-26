import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import "./FacultyDashboard.css";

const ATTENDANCE_GRACE_DAYS = 2;

function addDaysToDate(dateInput, days) {
  return new Date(new Date(dateInput).getTime() + days * 24 * 60 * 60 * 1000);
}

function toDateInputValue(date = new Date()) {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

function parseTimeToMinutes(timeStr) {
  const [hh, mm] = String(timeStr || "00:00").split(":").map(Number);
  if (!Number.isFinite(hh) || !Number.isFinite(mm)) return 0;
  return hh * 60 + mm;
}

function formatMinutesToTime(totalMinutes) {
  const clamped = Math.min(23 * 60 + 59, Math.max(0, totalMinutes));
  const nextH = String(Math.floor(clamped / 60)).padStart(2, "0");
  const nextM = String(clamped % 60).padStart(2, "0");
  return `${nextH}:${nextM}`;
}

function addHoursToTime(timeStr, hoursToAdd) {
  return formatMinutesToTime(parseTimeToMinutes(timeStr) + Math.round(hoursToAdd * 60));
}

function getNearestPastHour(date = new Date()) {
  const hh = String(date.getHours()).padStart(2, "0");
  return `${hh}:00`;
}

function cleanSubjectName(name) {
  return String(name || "").replace(/\s*\(\d{4}\s+Scheme\)$/i, "");
}

function formatDateTime(isoStr) {
  return new Date(isoStr).toLocaleString("en-IN", {
    day: "2-digit",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    hour12: true,
  });
}

function FacultyDashboard({ token, initialPrefill = null, onConsumePrefill }) {
  const [programmes, setProgrammes] = useState([]);
  const [selectedProgrammeId, setSelectedProgrammeId] = useState(null);
  const [selectedAllocationId, setSelectedAllocationId] = useState(null);
  const [activeTab, setActiveTab] = useState("mark"); // "mark" | "view"
  const prefillRef = useRef(initialPrefill);
  useEffect(() => {
    prefillRef.current = initialPrefill;
  }, [initialPrefill]);

  const [roster, setRoster] = useState([]);
  const [presenceMap, setPresenceMap] = useState({});
  const [sessions, setSessions] = useState([]);
  const [expandedSessionId, setExpandedSessionId] = useState(null);
  const [defaulters, setDefaulters] = useState([]);
  const [showDefaulters, setShowDefaulters] = useState(false);
  const [defaulterSearch, setDefaulterSearch] = useState("");
  const [rosterSearch, setRosterSearch] = useState("");
  const popoverWrapRef = useRef(null);

  const [lectureDate, setLectureDate] = useState(() => toDateInputValue());
  const [startTimeStr, setStartTimeStr] = useState(() => getNearestPastHour());
  const [endTimeStr, setEndTimeStr] = useState(() =>
    addHoursToTime(getNearestPastHour(), 1)
  );
  const [allocFilter, setAllocFilter] = useState("ALL");
  const [isExtra, setIsExtra] = useState(false);

  const [loadedAllocationsToken, setLoadedAllocationsToken] = useState(null);
  const [loadedSubjectKey, setLoadedSubjectKey] = useState(null);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState("");
  const [successMsg, setSuccessMsg] = useState("");

  const authHeaders = useMemo(
    () => ({
      "Content-Type": "application/json",
      Authorization: `Bearer ${token}`,
    }),
    [token]
  );

  const loadDefaulters = useCallback(async () => {
    try {
      const res = await fetch("/api/faculty/defaulters", { headers: authHeaders });
      const data = await res.json().catch(() => ({}));
      if (res.ok) {
        setDefaulters(data.defaulters || []);
      }
    } catch {
      // Ignore silent background refresh error
    }
  }, [authHeaders]);

  // Load faculty programmes + allocations + initial defaulters
  useEffect(() => {
    let ignore = false;

    fetch("/api/faculty/defaulters", { headers: authHeaders })
      .then(async (res) => {
        const data = await res.json().catch(() => ({}));
        return { ok: res.ok, data };
      })
      .then(({ ok, data }) => {
        if (!ignore && ok) {
          setDefaulters(data.defaulters || []);
        }
      })
      .catch(() => {
        // Ignore silent background refresh error
      });

    fetch("/api/faculty/allocations", { headers: authHeaders })
      .then(async (res) => {
        const data = await res.json().catch(() => ({}));
        return { ok: res.ok, data };
      })
      .then(({ ok, data }) => {
        if (ignore) return;
        if (!ok) {
          setError(data.message || "Failed to load programmes.");
          setLoadedAllocationsToken(token);
          return;
        }
        const list = data.programmes || [];
        setProgrammes(list);
        setError("");
        const pendingPrefill = prefillRef.current;
        if (pendingPrefill && list.length > 0) {
          const matchedProg = list.find((p) => p.programme._id === pendingPrefill.programmeId);
          const matchedAlloc = matchedProg?.allocations?.find(
            (a) => a._id === pendingPrefill.allocationId
          );
          if (matchedProg && matchedAlloc) {
            setSelectedProgrammeId(matchedProg.programme._id);
            setSelectedAllocationId(matchedAlloc._id);
            setActiveTab("mark");
            setAllocFilter("ALL");
            setIsExtra(false);
            if (pendingPrefill.date) setLectureDate(pendingPrefill.date);
            if (pendingPrefill.startTime) setStartTimeStr(pendingPrefill.startTime);
            if (pendingPrefill.endTime) setEndTimeStr(pendingPrefill.endTime);
            prefillRef.current = null;
            onConsumePrefill?.();
            setLoadedAllocationsToken(token);
            return;
          }
        }
        if (list.length > 0) {
          const firstProg = list[0];
          const firstAlloc = firstProg.allocations?.[0] || null;
          setSelectedProgrammeId(firstProg.programme._id);
          if (firstAlloc) {
            setSelectedAllocationId(firstAlloc._id);
            const defaultDuration = firstAlloc.type === "Lab" ? 2 : 1;
            setEndTimeStr((prevEnd) => {
              const startMins = parseTimeToMinutes(startTimeStr);
              const nextEnd = formatMinutesToTime(startMins + defaultDuration * 60);
              return prevEnd && nextEnd ? nextEnd : prevEnd;
            });
          }
        }
        setLoadedAllocationsToken(token);
      })
      .catch(() => {
        if (ignore) return;
        setError("Unable to reach server.");
        setLoadedAllocationsToken(token);
      });

    return () => {
      ignore = true;
    };
    // Initial default endTime should use initial startTimeStr once per token load.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [authHeaders, token]);

  const loadingAllocations = loadedAllocationsToken !== token;

  const selectedProgrammeGroup = useMemo(
    () => programmes.find((p) => p.programme._id === selectedProgrammeId) || null,
    [programmes, selectedProgrammeId]
  );

  const selectedAllocation = useMemo(
    () =>
      selectedProgrammeGroup?.allocations.find((a) => a._id === selectedAllocationId) ||
      null,
    [selectedProgrammeGroup, selectedAllocationId]
  );

  const filterOptions = useMemo(() => {
    const divisions = Array.from(
      new Set((selectedProgrammeGroup?.allocations || []).map((a) => a.division).filter(Boolean))
    ).sort();
    return ["ALL", "Theory", "Lab", ...divisions.map((d) => `Div ${d}`)];
  }, [selectedProgrammeGroup]);

  const subjectKey = selectedAllocationId ? `${token}:${selectedAllocationId}` : null;

  const loadSubjectData = useCallback(
    async (allocationId) => {
      if (!allocationId) return;
      setError("");
      try {
        const encodedId = encodeURIComponent(allocationId);
        const [rosterRes, attRes] = await Promise.all([
          fetch(`/api/faculty/roster?allocationId=${encodedId}`, {
            headers: authHeaders,
          }),
          fetch(`/api/faculty/attendance?allocationId=${encodedId}`, {
            headers: authHeaders,
          }),
        ]);

        const rosterData = await rosterRes.json().catch(() => ({}));
        const attData = await attRes.json().catch(() => ({}));

        if (!rosterRes.ok) throw new Error(rosterData.message || "Failed to load roster");
        if (!attRes.ok) throw new Error(attData.message || "Failed to load lectures");

        const students = rosterData.students || [];
        setRoster(students);

        const initialPresence = {};
        for (const s of students) {
          initialPresence[s.studentId] = true;
        }
        setPresenceMap(initialPresence);
        setSessions(attData.sessions || []);
      } catch (err) {
        setError(err.message || "Failed to load roster and lectures.");
      }
    },
    [authHeaders]
  );

  // Load roster & past sessions when allocation changes
  useEffect(() => {
    if (!subjectKey || !selectedAllocationId) return undefined;
    let ignore = false;
    const encodedId = encodeURIComponent(selectedAllocationId);

    Promise.all([
      fetch(`/api/faculty/roster?allocationId=${encodedId}`, {
        headers: authHeaders,
      }).then(async (res) => ({
        ok: res.ok,
        data: await res.json().catch(() => ({})),
      })),
      fetch(`/api/faculty/attendance?allocationId=${encodedId}`, {
        headers: authHeaders,
      }).then(async (res) => ({
        ok: res.ok,
        data: await res.json().catch(() => ({})),
      })),
    ])
      .then(([rosterResult, attResult]) => {
        if (ignore) return;
        if (!rosterResult.ok) {
          setError(rosterResult.data.message || "Failed to load roster");
          setLoadedSubjectKey(subjectKey);
          return;
        }
        if (!attResult.ok) {
          setError(attResult.data.message || "Failed to load lectures");
          setLoadedSubjectKey(subjectKey);
          return;
        }
        const students = rosterResult.data.students || [];
        setRoster(students);
        const initialPresence = {};
        for (const s of students) {
          initialPresence[s.studentId] = true;
        }
        setPresenceMap(initialPresence);
        setSessions(attResult.data.sessions || []);
        setError("");
        setLoadedSubjectKey(subjectKey);
      })
      .catch(() => {
        if (ignore) return;
        setError("Unable to reach server.");
        setLoadedSubjectKey(subjectKey);
      });

    return () => {
      ignore = true;
    };
  }, [subjectKey, selectedAllocationId, authHeaders]);

  const loadingSubjectData = Boolean(subjectKey) && loadedSubjectKey !== subjectKey;

  function applyAllocationDefaults(alloc) {
    if (!alloc) return;
    const defaultDuration = alloc.type === "Lab" ? 2 : 1;
    setEndTimeStr(addHoursToTime(startTimeStr, defaultDuration));
  }

  function handleSelectProgramme(progGroup) {
    const firstAlloc = progGroup.allocations[0] || null;
    setSelectedProgrammeId(progGroup.programme._id);
    setSelectedAllocationId(firstAlloc?._id || null);
    setAllocFilter("ALL");
    setExpandedSessionId(null);
    setSuccessMsg("");
    setError("");
    applyAllocationDefaults(firstAlloc);
  }

  function handleSelectAllocation(alloc) {
    setSelectedAllocationId(alloc._id);
    setActiveTab("mark");
    setExpandedSessionId(null);
    setSuccessMsg("");
    setError("");
    applyAllocationDefaults(alloc);
  }

  function handleStartTimeChange(nextStart) {
    const prevStartMins = parseTimeToMinutes(startTimeStr);
    const prevEndMins = parseTimeToMinutes(endTimeStr);
    const fallbackDuration = selectedAllocation?.type === "Lab" ? 120 : 60;
    const durationMins =
      prevEndMins > prevStartMins ? prevEndMins - prevStartMins : fallbackDuration;

    setStartTimeStr(nextStart);
    setEndTimeStr(formatMinutesToTime(parseTimeToMinutes(nextStart) + durationMins));
  }

  function handleToggleStudent(studentId) {
    setPresenceMap((prev) => ({
      ...prev,
      [studentId]: !prev[studentId],
    }));
  }

  async function handleSubmitAttendance(e) {
    e.preventDefault();
    if (!selectedAllocation) return;
    setError("");
    setSuccessMsg("");

    const startLocal = new Date(`${lectureDate}T${startTimeStr}:00`);
    const endLocal = new Date(`${lectureDate}T${endTimeStr}:00`);

    if (endLocal <= startLocal) {
      setError("End time must be after start time.");
      return;
    }

    if (selectedAllocation.semesterStartDate && selectedAllocation.semesterEndDate) {
      const semStart = new Date(selectedAllocation.semesterStartDate);
      const semEnd = new Date(selectedAllocation.semesterEndDate);
      const semEndWithGrace = addDaysToDate(semEnd, ATTENDANCE_GRACE_DAYS);
      if (new Date() > semEndWithGrace) {
        setError(
          `Attendance marking window closed on ${formatDateTime(
            semEndWithGrace
          )} (2-day grace after semester end).`
        );
        return;
      }
      if (startLocal < semStart || endLocal > semEnd) {
        setError(
          `Lecture date/time must be within the semester (${formatDateTime(
            semStart
          )} – ${formatDateTime(semEnd)}).`
        );
        return;
      }
    }

    setSubmitting(true);
    try {
      const res = await fetch("/api/faculty/attendance", {
        method: "POST",
        headers: authHeaders,
        body: JSON.stringify({
          allocationId: selectedAllocation._id,
          startTime: startLocal.toISOString(),
          endTime: endLocal.toISOString(),
          isExtra,
          records: roster.map((s) => ({
            studentId: s.studentId,
            isPresent: Boolean(presenceMap[s.studentId]),
          })),
        }),
      });

      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setError(data.message || "Failed to submit attendance.");
        return;
      }

      setSuccessMsg("Attendance saved successfully.");
      setIsExtra(false);
      await Promise.all([loadSubjectData(selectedAllocation._id), loadDefaulters()]);
      setActiveTab("view");
    } catch {
      setError("Unable to reach server.");
    } finally {
      setSubmitting(false);
    }
  }

  async function handleUpdatePastStudent(sessionId, studentId, nextIsPresent) {
    setError("");
    try {
      const res = await fetch(`/api/faculty/attendance/${sessionId}/student`, {
        method: "PATCH",
        headers: authHeaders,
        body: JSON.stringify({ studentId, isPresent: nextIsPresent }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setError(data.message || "Failed to update student.");
        return;
      }
      setSessions((prev) =>
        prev.map((s) => (s._id === sessionId ? data.session : s))
      );
      loadDefaulters();
    } catch {
      setError("Unable to reach server.");
    }
  }

  const presentCount = roster.filter((s) => presenceMap[s.studentId]).length;

  useEffect(() => {
    if (!showDefaulters) return undefined;
    function handleOutsideClick(e) {
      if (popoverWrapRef.current && !popoverWrapRef.current.contains(e.target)) {
        setShowDefaulters(false);
      }
    }
    function handleEsc(e) {
      if (e.key === "Escape") setShowDefaulters(false);
    }
    document.addEventListener("mousedown", handleOutsideClick);
    document.addEventListener("keydown", handleEsc);
    return () => {
      document.removeEventListener("mousedown", handleOutsideClick);
      document.removeEventListener("keydown", handleEsc);
    };
  }, [showDefaulters]);

  const filteredRoster = useMemo(() => {
    const q = rosterSearch.trim().toLowerCase();
    if (!q) return roster;
    return roster.filter(
      (s) =>
        s.name.toLowerCase().includes(q) || s.sapId.toLowerCase().includes(q)
    );
  }, [roster, rosterSearch]);

  const filteredDefaulters = useMemo(() => {
    const q = defaulterSearch.trim().toLowerCase();
    if (!q) return defaulters;
    return defaulters.filter(
      (d) =>
        d.studentName.toLowerCase().includes(q) ||
        d.sapId.toLowerCase().includes(q) ||
        d.subjectCode.toLowerCase().includes(q) ||
        d.programmeCode.toLowerCase().includes(q)
    );
  }, [defaulters, defaulterSearch]);

  function handleMarkAll(isPresentValue) {
    const next = {};
    for (const s of roster) {
      next[s.studentId] = isPresentValue;
    }
    setPresenceMap(next);
  }

  return (
    <div className="faculty-shell">
      <header className="faculty-topbar">
        <div>
          <span className="faculty-badge">FACULTY PORTAL</span>
          <h1>Attendance &amp; Courses</h1>
        </div>

        <div className="topbar-actions" ref={popoverWrapRef}>
          <button
            type="button"
            className={`defaulters-btn ${defaulters.length > 0 ? "has-alerts" : ""}`}
            aria-expanded={showDefaulters}
            onClick={() => setShowDefaulters((prev) => !prev)}
          >
            Below 75% Report ({defaulters.length})
          </button>

          {showDefaulters && (
            <div className="defaulters-popover" role="region" aria-label="Below 75% attendance report">
              <div className="defaulters-header">
                <div>
                  <strong>Below 75% Attendance</strong>
                  <p>Students across all your subjects &amp; programmes</p>
                </div>
                <button
                  type="button"
                  className="close-popover-btn"
                  onClick={() => setShowDefaulters(false)}
                  aria-label="Close report"
                >
                  ×
                </button>
              </div>

              {defaulters.length > 0 && (
                <div className="defaulters-search-wrap">
                  <input
                    type="search"
                    placeholder="Search student, SAP ID, subject..."
                    value={defaulterSearch}
                    onChange={(e) => setDefaulterSearch(e.target.value)}
                    aria-label="Filter defaulters"
                  />
                </div>
              )}

              {defaulters.length === 0 ? (
                <p className="defaulters-empty">All students are at 75% or above.</p>
              ) : filteredDefaulters.length === 0 ? (
                <p className="defaulters-empty">No matching students found.</p>
              ) : (
                <div className="defaulters-list">
                  {filteredDefaulters.map((d) => (
                    <div
                      key={`${d.studentId}-${d.subjectCode}-${d.programmeCode}-${d.semester}`}
                      className="defaulter-item"
                    >
                      <div className="defaulter-main">
                        <span className="defaulter-name">{d.studentName}</span>
                        <span className="defaulter-sap">{d.sapId}</span>
                        <span className="defaulter-context">
                          {d.programmeCode} • {d.subjectCode} ({d.subjectName}) • Sem {d.semester}
                        </span>
                      </div>
                      <div className="defaulter-stats">
                        <span className="defaulter-pct">{d.percentage}%</span>
                        <span className="defaulter-hrs">
                          {d.presentHours}/{d.totalHours} hrs
                        </span>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}
        </div>
      </header>

      <main className="faculty-content">
        {error && !selectedAllocation && (
          <div className="alert-error" role="alert">
            {error}
          </div>
        )}

        {loadingAllocations ? (
          <div className="panel">Loading your programmes...</div>
        ) : programmes.length === 0 ? (
          <div className="panel">No teaching allocations found for your account.</div>
        ) : (
          <>
            {/* 1. Programmes List */}
            <section className="section-block">
              <h2>1. Programmes You Teach</h2>
              <div className="card-row">
                {programmes.map((pg) => (
                  <button
                    key={pg.programme._id}
                    type="button"
                    className={`select-card ${
                      pg.programme._id === selectedProgrammeId ? "active" : ""
                    }`}
                    onClick={() => handleSelectProgramme(pg)}
                  >
                    <span className="card-code">{pg.programme.programmeCode}</span>
                    <span className="card-name">{pg.programme.name}</span>
                    <span className="card-sub">
                      {pg.allocations.length} subject allocation
                      {pg.allocations.length === 1 ? "" : "s"}
                    </span>
                  </button>
                ))}
              </div>
            </section>

            {/* 2. Subjects under Selected Programme */}
            {selectedProgrammeGroup && (
              <section className="section-block">
                <div className="section-head-row">
                  <h2>
                    2. Subjects in {selectedProgrammeGroup.programme.programmeCode}{" "}
                    <span className="section-year-badge">
                      {selectedProgrammeGroup.allocations[0]?.academicYear || "2026-27"}
                    </span>
                  </h2>
                  <div className="alloc-filter-pills" role="group" aria-label="Filter allocations">
                    {filterOptions.map((f) => (
                      <button
                        key={f}
                        type="button"
                        className={`filter-pill ${allocFilter === f ? "active" : ""}`}
                        aria-pressed={allocFilter === f}
                        onClick={() => setAllocFilter(f)}
                      >
                        {f === "ALL" ? "All" : f}
                      </button>
                    ))}
                  </div>
                </div>
                <div className="card-row">
                  {[...selectedProgrammeGroup.allocations]
                    .filter((a) => {
                      if (allocFilter === "Theory") return a.type === "Theory";
                      if (allocFilter === "Lab") return a.type === "Lab";
                      if (allocFilter.startsWith("Div ")) return a.division === allocFilter.slice(4);
                      return true;
                    })
                    .sort((a, b) => {
                      const c = a.subject.subjectCode.localeCompare(b.subject.subjectCode);
                      if (c !== 0) return c;
                      const d = a.division.localeCompare(b.division);
                      if (d !== 0) return d;
                      if (a.type !== b.type) return a.type === "Theory" ? -1 : 1;
                      return (a.batch || "").localeCompare(b.batch || "");
                    })
                    .map((alloc) => (
                      <button
                        key={alloc._id}
                        type="button"
                        className={`select-card ${
                          alloc._id === selectedAllocationId ? "active" : ""
                        }`}
                        onClick={() => handleSelectAllocation(alloc)}
                      >
                        <span className="card-code">{alloc.subject.subjectCode}</span>
                        <span className="card-name">{cleanSubjectName(alloc.subject.name)}</span>
                        <div className="card-pills">
                          <span className="type-pill">
                            {alloc.type}
                            {alloc.batch ? ` • ${alloc.batch}` : ""}
                          </span>
                          <span className={`div-pill div-${alloc.division}`}>
                            Div {alloc.division}
                          </span>
                        </div>
                      </button>
                    ))}
                </div>
              </section>
            )}

            {/* 3. Attendance Mark & View under Selected Subject */}
            {selectedAllocation && (
              <section className="panel">
                <div className="panel-header">
                  <div>
                    <h3>
                      {selectedAllocation.subject.subjectCode} —{" "}
                      {selectedAllocation.subject.name}
                    </h3>
                    <p className="panel-sub">
                      Sem {selectedAllocation.semester} • Div{" "}
                      {selectedAllocation.division} • {selectedAllocation.type}
                      {selectedAllocation.batch
                        ? ` (Batch ${selectedAllocation.batch})`
                        : ""}{" "}
                      • {selectedAllocation.academicYear}
                    </p>
                  </div>

                  <div className="tab-group" role="tablist" aria-label="Attendance actions">
                    <button
                      type="button"
                      role="tab"
                      aria-selected={activeTab === "mark"}
                      className={`tab-btn ${activeTab === "mark" ? "active" : ""}`}
                      onClick={() => setActiveTab("mark")}
                    >
                      Mark Attendance
                    </button>
                    <button
                      type="button"
                      role="tab"
                      aria-selected={activeTab === "view"}
                      className={`tab-btn ${activeTab === "view" ? "active" : ""}`}
                      onClick={() => setActiveTab("view")}
                    >
                      View Lectures ({sessions.length})
                    </button>
                  </div>
                </div>

                {error && (
                  <div className="alert-error" role="alert">
                    {error}
                  </div>
                )}
                {successMsg && (
                  <div className="alert-success" role="status" aria-live="polite">
                    {successMsg}
                  </div>
                )}

                {loadingSubjectData ? (
                  <p className="muted-text">Loading roster and lectures...</p>
                ) : activeTab === "mark" ? (
                  <form onSubmit={handleSubmitAttendance} className="mark-form">
                    <div className="time-grid">
                      <label className="field-label">
                        Date
                        <input
                          type="date"
                          value={lectureDate}
                          min={
                            selectedAllocation.semesterStartDate
                              ? toDateInputValue(new Date(selectedAllocation.semesterStartDate))
                              : undefined
                          }
                          max={
                            selectedAllocation.semesterEndDate
                              ? toDateInputValue(new Date(selectedAllocation.semesterEndDate))
                              : undefined
                          }
                          onChange={(e) => setLectureDate(e.target.value)}
                          required
                        />
                      </label>
                      <label className="field-label">
                        Start Time
                        <input
                          type="time"
                          value={startTimeStr}
                          onChange={(e) => handleStartTimeChange(e.target.value)}
                          required
                        />
                      </label>
                      <label className="field-label">
                        End Time
                        <input
                          type="time"
                          value={endTimeStr}
                          onChange={(e) => setEndTimeStr(e.target.value)}
                          required
                        />
                      </label>
                      <label className="extra-check">
                        <input
                          type="checkbox"
                          checked={isExtra}
                          onChange={(e) => setIsExtra(e.target.checked)}
                        />
                        Extra / Makeup Lecture
                      </label>
                      <button
                        type="submit"
                        className="primary-btn inline-submit-btn"
                        disabled={submitting || roster.length === 0}
                      >
                        {submitting ? "Saving..." : "Submit Attendance"}
                      </button>
                    </div>

                    <div className="roster-bar">
                      <span>
                        Uncheck absent students (default: all checked)
                        {selectedAllocation.semesterStartDate &&
                          selectedAllocation.semesterEndDate && (
                            <span className="semester-window-note">
                              {" "}
                              • Semester window:{" "}
                              {toDateInputValue(
                                new Date(selectedAllocation.semesterStartDate)
                              )}{" "}
                              to{" "}
                              {toDateInputValue(
                                new Date(selectedAllocation.semesterEndDate)
                              )}{" "}
                              (marking grace: +{ATTENDANCE_GRACE_DAYS}d)
                            </span>
                          )}
                      </span>
                      <strong>
                        {presentCount} / {roster.length} Present
                      </strong>
                    </div>

                    {roster.length === 0 ? (
                      <p className="muted-text">No students enrolled in this class.</p>
                    ) : (
                      <>
                        <div className="roster-tools">
                          <input
                            type="search"
                            className="roster-search"
                            placeholder="Search student by name or SAP ID..."
                            value={rosterSearch}
                            onChange={(e) => setRosterSearch(e.target.value)}
                            aria-label="Search roster"
                          />
                          <div className="bulk-actions">
                            <button
                              type="button"
                              className="bulk-btn"
                              onClick={() => handleMarkAll(true)}
                            >
                              All Present
                            </button>
                            <button
                              type="button"
                              className="bulk-btn"
                              onClick={() => handleMarkAll(false)}
                            >
                              All Absent
                            </button>
                          </div>
                        </div>

                        {filteredRoster.length === 0 ? (
                          <p className="muted-text">No students match &ldquo;{rosterSearch}&rdquo;.</p>
                        ) : (
                          <div className="student-list">
                            {filteredRoster.map((stu) => {
                              const isPresent = Boolean(presenceMap[stu.studentId]);
                              return (
                                <button
                                  type="button"
                                  key={stu.studentId}
                                  className={`student-box ${isPresent ? "present" : "absent"}`}
                                  onClick={() => handleToggleStudent(stu.studentId)}
                                  aria-pressed={isPresent}
                                  title={`${stu.name} — SAP ID: ${stu.sapId || ""}`}
                                >
                                  <div className="student-info">
                                    <span className="stu-name">{stu.name}</span>
                                    <span className="stu-sap">
                                      {String(stu.sapId || "")}
                                    </span>
                                  </div>
                                  <span className={`stu-status-pill ${isPresent ? "present" : "absent"}`}>
                                    {isPresent ? "Present" : "Absent"}
                                  </span>
                                </button>
                              );
                            })}
                          </div>
                        )}
                      </>
                    )}
                  </form>
                ) : sessions.length === 0 ? (
                  <p className="muted-text">No lectures recorded yet for this subject.</p>
                ) : (
                  <div className="sessions-list">
                    {sessions.map((sess) => {
                      const present = sess.records.filter((r) => r.isPresent).length;
                      const isExpanded = expandedSessionId === sess._id;
                      return (
                        <div key={sess._id} className="session-card">
                          <button
                            type="button"
                            className="session-summary"
                            aria-expanded={isExpanded}
                            onClick={() =>
                              setExpandedSessionId(isExpanded ? null : sess._id)
                            }
                          >
                            <div>
                              <strong>{formatDateTime(sess.startTime)}</strong>
                              <span className="session-meta">
                                {" "}
                                • {sess.hours} hr{sess.hours === 1 ? "" : "s"}
                                {sess.isExtra ? " • Extra Lecture" : ""}
                                {sess.markedBy?.name
                                  ? ` • Marked by ${sess.markedBy.name}`
                                  : ""}
                              </span>
                            </div>
                            <span className="session-count">
                              {present} / {sess.records.length} Present{" "}
                              {isExpanded ? "▲" : "▼"}
                            </span>
                          </button>

                          {isExpanded && (
                            <div className="session-records">
                              {sess.records.map((rec) => {
                                const sid = rec.studentId?._id || rec.studentId;
                                const sapDisplay = String(rec.studentId?.sapId || sid || "");
                                return (
                                  <button
                                    type="button"
                                    key={sid}
                                    className={`student-box ${
                                      rec.isPresent ? "present" : "absent"
                                    }`}
                                    onClick={() =>
                                      handleUpdatePastStudent(
                                        sess._id,
                                        sid,
                                        !rec.isPresent
                                      )
                                    }
                                    aria-pressed={rec.isPresent}
                                    title={`${rec.studentId?.name || "Student"} — SAP ID: ${sapDisplay}`}
                                  >
                                    <div className="student-info">
                                      <span className="stu-name">
                                        {rec.studentId?.name || "Student"}
                                      </span>
                                      <span className="stu-sap">{sapDisplay}</span>
                                    </div>
                                    <span
                                      className={`stu-status-pill ${
                                        rec.isPresent ? "present" : "absent"
                                      }`}
                                    >
                                      {rec.isPresent ? "Present" : "Absent"}
                                    </span>
                                  </button>
                                );
                              })}
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                )}
              </section>
            )}
          </>
        )}
      </main>
    </div>
  );
}

export default FacultyDashboard;
