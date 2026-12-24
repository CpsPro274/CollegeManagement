import { useCallback, useEffect, useState } from "react";

function buildInitialPresence(json) {
  const map = {};
  for (const r of json?.rows || []) {
    if (json.reconciliationStatus === "reconciled") {
      map[r.studentId] = r.effectiveStatus === "Present";
    } else {
      // Before attendance is saved, default-check students who actually took the test
      map[r.studentId] = r.attemptStatus !== "not_started";
    }
  }
  return map;
}

function QuizResultsModal({ test, isFaculty, token, onClose }) {
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [msg, setMsg] = useState("");
  const [savingSession, setSavingSession] = useState(false);
  const [savingAttendance, setSavingAttendance] = useState(false);
  const [presentMap, setPresentMap] = useState({});

  const fetchResults = useCallback(async () => {
    const url = isFaculty
      ? `/api/faculty/scheduled-tests/${test.id}/results`
      : `/api/student/scheduled-tests/${test.id}/result`;
    const res = await fetch(url, {
      headers: { Authorization: `Bearer ${token}` },
    });
    const json = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(json.message || "Failed to load results");
    return json;
  }, [isFaculty, test.id, token]);

  const loadResults = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const json = await fetchResults();
      setData(json);
      if (isFaculty) {
        setPresentMap(buildInitialPresence(json));
      }
    } catch (err) {
      setError(err.message || "Unable to load results");
    } finally {
      setLoading(false);
    }
  }, [fetchResults, isFaculty]);

  useEffect(() => {
    let active = true;
    fetchResults()
      .then((json) => {
        if (!active) return;
        setData(json);
        if (isFaculty) {
          setPresentMap(buildInitialPresence(json));
        }
        setError("");
      })
      .catch((err) => {
        if (!active) return;
        setError(err.message || "Unable to load results");
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [fetchResults, isFaculty]);

  async function handleLinkSession(sessionId) {
    setSavingSession(true);
    setError("");
    setMsg("");
    try {
      const res = await fetch(`/api/faculty/scheduled-tests/${test.id}/attendance-session`, {
        method: "PATCH",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ attendanceSessionId: sessionId || null }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(json.message || "Failed to link attendance session");
      await loadResults();
    } catch (err) {
      setError(err.message || "Unable to update attendance session");
    } finally {
      setSavingSession(false);
    }
  }

  async function handleSaveAttendance() {
    setSavingAttendance(true);
    setError("");
    setMsg("");
    try {
      const presentStudentIds = Object.entries(presentMap)
        .filter(([, isPres]) => Boolean(isPres))
        .map(([sid]) => sid);
      const res = await fetch(`/api/faculty/scheduled-tests/${test.id}/attendance`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ presentStudentIds }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(json.message || "Failed to save attendance");
      setMsg(json.message || "Attendance saved and reconciled.");
      await loadResults();
    } catch (err) {
      setError(err.message || "Unable to save attendance");
    } finally {
      setSavingAttendance(false);
    }
  }

  function setPresenceBulk(mode) {
    if (!data?.rows) return;
    const next = {};
    for (const r of data.rows) {
      if (mode === "all") next[r.studentId] = true;
      else if (mode === "none") next[r.studentId] = false;
      else if (mode === "attempted") next[r.studentId] = r.attemptStatus !== "not_started";
    }
    setPresentMap(next);
  }

  return (
    <div className="cal-modal-backdrop" onClick={onClose}>
      <div
        className="cal-modal cal-modal-wide"
        role="dialog"
        aria-modal="true"
        aria-label="Quiz results and attendance reconciliation"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="cal-modal-head">
          <div>
            <span className="cal-up-code">{test.subjectCode} · Quiz Results</span>
            <h2>{test.title}</h2>
          </div>
          <button type="button" className="cal-modal-close" onClick={onClose}>
            ×
          </button>
        </div>

        {error && <div className="cal-alert error">{error}</div>}
        {msg && <div className="cal-alert success">{msg}</div>}
        {loading ? (
          <p className="cal-empty">Loading results...</p>
        ) : !data ? null : isFaculty ? (
          <>
            <div className="qr-bar">
              <span
                className={`quiz-badge ${
                  data.reconciliationStatus === "reconciled" ? "success" : "warn"
                }`}
              >
                {data.reconciliationStatus === "reconciled"
                  ? "Attendance Reconciled"
                  : "Pending Attendance — check Present students below & Save"}
              </span>
              {data.availableSessions?.length > 0 && (
                <label className="qr-session-pick">
                  Attendance Session:
                  <select
                    value={data.matchedSessionId || ""}
                    disabled={savingSession}
                    onChange={(e) => handleLinkSession(e.target.value)}
                  >
                    {data.availableSessions.map((s) => (
                      <option key={s.id} value={s.id}>
                        {s.type} ({s.hours}h) · {s.presentCount}/{s.totalCount} Present
                      </option>
                    ))}
                  </select>
                </label>
              )}
            </div>

            <div className="qr-bar">
              <div className="qb-csv-actions">
                <button type="button" className="cal-btn" onClick={() => setPresenceBulk("attempted")}>
                  Mark Attempted Present
                </button>
                <button type="button" className="cal-btn" onClick={() => setPresenceBulk("all")}>
                  All Present
                </button>
                <button type="button" className="cal-btn" onClick={() => setPresenceBulk("none")}>
                  Clear All
                </button>
              </div>
              <button
                type="button"
                className="cal-btn primary"
                disabled={savingAttendance}
                onClick={handleSaveAttendance}
              >
                {savingAttendance ? "Saving..." : "Save Attendance & Reconcile"}
              </button>
            </div>

            <div className="qr-table-wrap">
              <table className="qr-table">
                <thead>
                  <tr>
                    <th>Present</th>
                    <th>SAP ID</th>
                    <th>Student</th>
                    <th>Attempt</th>
                    <th>Violation</th>
                    <th>Raw Score</th>
                    <th>Status</th>
                    <th>Final Score</th>
                  </tr>
                </thead>
                <tbody>
                  {(data.rows || []).map((r) => (
                    <tr key={r.studentId}>
                      <td>
                        <input
                          type="checkbox"
                          checked={Boolean(presentMap[r.studentId])}
                          onChange={(e) =>
                            setPresentMap((prev) => ({
                              ...prev,
                              [r.studentId]: e.target.checked,
                            }))
                          }
                          aria-label={`Mark ${r.name} present`}
                        />
                      </td>
                      <td>{r.sapId}</td>
                      <td>{r.name}</td>
                      <td>{r.attemptStatus}</td>
                      <td>{r.violationReason || "—"}</td>
                      <td>
                        {r.rawScore !== null ? `${r.rawScore} / ${r.maxScore}` : "—"}
                      </td>
                      <td>
                        <span
                          className={`quiz-badge ${
                            r.effectiveStatus === "Present"
                              ? "success"
                              : r.effectiveStatus === "AB"
                                ? "danger"
                                : "warn"
                          }`}
                        >
                          {r.effectiveStatus}
                        </span>
                      </td>
                      <td>
                        <strong>
                          {r.effectiveStatus === "AB"
                            ? "AB (0)"
                            : r.effectiveScore !== null
                              ? `${r.effectiveScore} / ${r.maxScore}`
                              : "Pending"}
                        </strong>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </>
        ) : data.resultsLocked ? (
          <div className="cal-alert warn">
            Results and answer key will unlock after{" "}
            {new Date(data.endTime).toLocaleTimeString("en-IN", {
              hour: "2-digit",
              minute: "2-digit",
            })}
            .
          </div>
        ) : (
          <>
            <div className="cal-detail-grid">
              <div>
                <small>Attendance Status</small>
                <strong>{data.effectiveStatus}</strong>
              </div>
              <div>
                <small>Final Score</small>
                <strong>
                  {data.effectiveStatus === "AB"
                    ? "AB (Absent in class)"
                    : data.effectiveScore !== null
                      ? `${data.effectiveScore} / ${data.maxScore}`
                      : `Pending Attendance (Raw: ${data.rawScore}/${data.maxScore})`}
                </strong>
              </div>
              <div>
                <small>Attempt Status</small>
                <strong>{data.attemptStatus}</strong>
              </div>
              {data.violationReason && (
                <div>
                  <small>Violation</small>
                  <strong>{data.violationReason}</strong>
                </div>
              )}
            </div>
            <div className="qb-list" style={{ marginTop: 14 }}>
              {(data.review || []).map((item) => (
                <div key={item.index} className="qb-item">
                  <div className="qb-item-top">
                    <strong>
                      Q{item.index + 1}. {item.questionText}
                    </strong>
                    <span>{item.marks} mark(s)</span>
                  </div>
                  <div className="qb-options">
                    {item.options.map((opt, oIdx) => {
                      const isCorrect = oIdx === item.correctOptionIndex;
                      const isSelected = oIdx === item.selectedOptionIndex;
                      return (
                        <span
                          key={oIdx}
                          className={`qb-opt ${isCorrect ? "correct" : isSelected ? "wrong" : ""}`}
                        >
                          {oIdx + 1}. {opt}
                          {isSelected ? " (Your choice)" : ""}
                        </span>
                      );
                    })}
                  </div>
                </div>
              ))}
            </div>
          </>
        )}
      </div>
    </div>
  );
}

export default QuizResultsModal;
