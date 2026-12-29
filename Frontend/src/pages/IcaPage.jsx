import { useEffect, useMemo, useState } from "react";
import { canInPortal } from "../utils/rbac";
import "./IcaPage.css";

const EXAM_TYPES = ["Test1", "Test1_Retest", "Test2", "Assignment1", "Lab", "Quiz"];

function IcaPage({ user, token, onGoAttendance }) {
  const role = user?.role;
  const isFaculty = role === "faculty";
  const isStudent = role === "student";
  const isAdmin = role === "admin";
  const canReadIca = canInPortal(user, "ica:read", role);
  const canWriteIca = isFaculty && canInPortal(user, "ica:write", role);

  const [allocations, setAllocations] = useState([]);
  const [allocLoadedToken, setAllocLoadedToken] = useState(null);
  const [allocErr, setAllocErr] = useState("");
  const [selectedAllocId, setSelectedAllocId] = useState("");
  const [selectedExam, setSelectedExam] = useState("Test1");
  const [maxMarks, setMaxMarks] = useState(20);
  const [facultyRows, setFacultyRows] = useState([]);
  const [facultyLoadedKey, setFacultyLoadedKey] = useState(null);

  const [studentRows, setStudentRows] = useState([]);
  const [studentLoadedToken, setStudentLoadedToken] = useState(null);

  const [adminRows, setAdminRows] = useState([]);
  const [adminSearch, setAdminSearch] = useState("");
  const [adminLoadedToken, setAdminLoadedToken] = useState(null);

  const [saving, setSaving] = useState(false);
  const [msg, setMsg] = useState("");
  const [err, setErr] = useState("");

  const authHeaders = useMemo(
    () => ({
      "Content-Type": "application/json",
      Authorization: `Bearer ${token}`,
    }),
    [token]
  );

  // Faculty: load allocations
  useEffect(() => {
    if (!isFaculty || !canReadIca) return undefined;
    let active = true;
    fetch("/api/faculty/allocations", { headers: authHeaders })
      .then(async (r) => {
        const data = await r.json().catch(() => ({}));
        if (!r.ok) throw new Error(data.message || "Failed to load allocations");
        return data;
      })
      .then((data) => {
        if (!active) return;
        const list = (data.programmes || []).flatMap((p) =>
          (p.allocations || []).map((a) => ({
            ...a,
            programmeCode: p.programme?.programmeCode || "",
          }))
        );
        setAllocations(list);
        setAllocErr("");
        setSelectedAllocId((prev) => prev || list[0]?._id || list[0]?.id || "");
        setAllocLoadedToken(token);
      })
      .catch((e) => {
        if (!active) return;
        setAllocErr(e.message || "Failed to load allocations");
        setAllocLoadedToken(token);
      });
    return () => {
      active = false;
    };
  }, [isFaculty, canReadIca, token, authHeaders]);

  const facultyKey = isFaculty && canReadIca && selectedAllocId
    ? `${token}:${selectedAllocId}:${selectedExam}`
    : null;

  // Faculty: load ICA sheet for selected allocation & exam type
  useEffect(() => {
    if (!facultyKey) return undefined;
    let active = true;
    fetch(
      `/api/faculty/ica?allocationId=${encodeURIComponent(selectedAllocId)}&examType=${encodeURIComponent(selectedExam)}`,
      { headers: authHeaders }
    )
      .then(async (res) => {
        const data = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(data.message || "Failed to load ICA");
        return data;
      })
      .then((data) => {
        if (!active) return;
        setMaxMarks(data.maxMarks || 20);
        setFacultyRows(data.students || []);
        setErr("");
        setFacultyLoadedKey(facultyKey);
      })
      .catch((e) => {
        if (!active) return;
        setErr(e.message || "Failed to load ICA");
        setFacultyRows([]);
        setFacultyLoadedKey(facultyKey);
      });
    return () => {
      active = false;
    };
  }, [facultyKey, selectedAllocId, selectedExam, authHeaders]);

  // Student: load own ICA marks
  useEffect(() => {
    if (!isStudent || !canReadIca) return undefined;
    let active = true;
    fetch("/api/student/ica", { headers: authHeaders })
      .then(async (r) => {
        const data = await r.json().catch(() => ({}));
        if (!r.ok) throw new Error(data.message || "Failed to load ICA marks");
        return data;
      })
      .then((data) => {
        if (!active) return;
        setStudentRows(data.records || []);
        setErr("");
        setStudentLoadedToken(token);
      })
      .catch((e) => {
        if (!active) return;
        setStudentRows([]);
        setErr(e.message || "Failed to load ICA marks");
        setStudentLoadedToken(token);
      });
    return () => {
      active = false;
    };
  }, [isStudent, canReadIca, token, authHeaders]);

  // Admin: load read-only ICA overview
  useEffect(() => {
    if (!isAdmin || !canReadIca) return undefined;
    let active = true;
    fetch("/api/admin/ica?limit=200", { headers: authHeaders })
      .then(async (r) => {
        const data = await r.json().catch(() => ({}));
        if (!r.ok) throw new Error(data.message || "Failed to load ICA records");
        return data;
      })
      .then((data) => {
        if (!active) return;
        setAdminRows(data.items || []);
        setErr("");
        setAdminLoadedToken(token);
      })
      .catch((e) => {
        if (!active) return;
        setAdminRows([]);
        setErr(e.message || "Failed to load ICA records");
        setAdminLoadedToken(token);
      });
    return () => {
      active = false;
    };
  }, [isAdmin, canReadIca, token, authHeaders]);

  const loadingAllocations = isFaculty && canReadIca && allocLoadedToken !== token;
  const loadingFacultySheet =
    isFaculty && canReadIca && Boolean(facultyKey) && facultyLoadedKey !== facultyKey;
  const loadingStudent = isStudent && canReadIca && studentLoadedToken !== token;
  const loadingAdmin = isAdmin && canReadIca && adminLoadedToken !== token;

  const filteredAdminRows = useMemo(() => {
    const q = adminSearch.trim().toLowerCase();
    if (!q) return adminRows;
    return adminRows.filter((r) => {
      const hay = [
        r.studentId?.name,
        r.studentId?.sapId,
        r.teacherId?.name,
        r.subjectId?.subjectCode,
        r.subjectId?.name,
        r.programmeId?.programmeCode,
        r.examType,
        r.status,
      ]
        .filter(Boolean)
        .join(" ")
        .toLowerCase();
      return hay.includes(q);
    });
  }, [adminRows, adminSearch]);

  async function handleSaveMarks() {
    if (!canWriteIca) return;
    setErr("");
    setMsg("");

    const numericMax = Number(maxMarks);
    if (!Number.isFinite(numericMax) || numericMax < 1) {
      setErr("Max marks must be a number of at least 1.");
      return;
    }

    const payloadRecords = [];
    for (const r of facultyRows) {
      if (r.status === "ABSENT") {
        payloadRecords.push({
          studentId: r.studentId,
          status: "ABSENT",
          marksAwarded: null,
        });
        continue;
      }

      const raw = r.marksAwarded;
      if (raw === "" || raw === null || raw === undefined) {
        setErr(`Please enter marks for ${r.name || r.sapId} or mark them ABSENT.`);
        return;
      }
      const numericMarks = Number(raw);
      if (!Number.isFinite(numericMarks) || numericMarks < 0 || numericMarks > numericMax) {
        setErr(
          `Marks for ${r.name || r.sapId} must be between 0 and ${numericMax}.`
        );
        return;
      }
      payloadRecords.push({
        studentId: r.studentId,
        status: "PRESENT",
        marksAwarded: numericMarks,
      });
    }

    setSaving(true);
    try {
      const res = await fetch("/api/faculty/ica/bulk", {
        method: "POST",
        headers: authHeaders,
        body: JSON.stringify({
          allocationId: selectedAllocId,
          examType: selectedExam,
          maxMarks: numericMax,
          records: payloadRecords,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.message || "Failed to save ICA marks");
      setMsg(`Saved ICA marks for ${data.count} students.`);
    } catch (e) {
      setErr(e.message || "Failed to save ICA marks");
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="ica-shell">
      <div className="ica-container">
        {(err || allocErr) && (
          <div className="app-alert error" role="alert">
            {err || allocErr}
          </div>
        )}
        {msg && (
          <div className="app-alert success" role="status" aria-live="polite">
            {msg}
          </div>
        )}

        {isFaculty ? (
          !canReadIca ? (
            <section className="ica-panel">
              <h2>ICA Marks</h2>
              <p className="ica-sub">You do not have permission to view ICA records.</p>
            </section>
          ) : (
          <section className="ica-panel">
            <div className="ica-toolbar">
              <div className="ica-toolbar-controls">
                <select
                  className="ica-select"
                  aria-label="Select teaching allocation"
                  value={selectedAllocId}
                  onChange={(e) => {
                    setErr("");
                    setMsg("");
                    setSelectedAllocId(e.target.value);
                  }}
                >
                  {loadingAllocations ? (
                    <option value="">Loading allocations...</option>
                  ) : allocations.length === 0 ? (
                    <option value="">No allocations found</option>
                  ) : (
                    allocations.map((a) => {
                      const id = a._id || a.id;
                      const code = a.subject?.subjectCode || a.subjectCode || "Subject";
                      const name = a.subject?.name || a.subjectName || "";
                      return (
                        <option key={id} value={id}>
                          {code} {name ? `— ${name}` : ""} (
                          {a.programmeCode ? `${a.programmeCode} • ` : ""}Div{" "}
                          {a.division}
                          {a.batch ? `/${a.batch}` : ""})
                        </option>
                      );
                    })
                  )}
                </select>
                <select
                  className="ica-select"
                  aria-label="Select exam type"
                  value={selectedExam}
                  onChange={(e) => {
                    setErr("");
                    setMsg("");
                    setSelectedExam(e.target.value);
                  }}
                >
                  {EXAM_TYPES.map((t) => (
                    <option key={t} value={t}>
                      {t}
                    </option>
                  ))}
                </select>
                {canWriteIca ? (
                  <label className="ica-max-label" htmlFor="icaMaxMarks">
                    Max Marks:
                    <input
                      id="icaMaxMarks"
                      type="number"
                      min={1}
                      className="ica-max-input"
                      value={maxMarks}
                      onChange={(e) => setMaxMarks(e.target.value)}
                    />
                  </label>
                ) : (
                  <span className="ica-max-label">
                    Max Marks: <strong>{maxMarks}</strong>
                  </span>
                )}
              </div>
              {canWriteIca && (
                <button
                  type="button"
                  className="app-action-btn"
                  disabled={saving || loadingFacultySheet || facultyRows.length === 0}
                  onClick={handleSaveMarks}
                >
                  {saving ? "Saving..." : "Save Marks"}
                </button>
              )}
            </div>

            {loadingAllocations || loadingFacultySheet ? (
              <p className="ica-sub">Loading students...</p>
            ) : (
              <div className="ica-table-wrap">
                <table className="ica-table">
                  <thead>
                    <tr>
                      <th>SAP ID</th>
                      <th>Student Name</th>
                      <th>Status</th>
                      <th>Marks (/{maxMarks})</th>
                    </tr>
                  </thead>
                  <tbody>
                    {facultyRows.map((r, idx) => (
                      <tr key={r.studentId}>
                        <td className="mono">{r.sapId}</td>
                        <td>{r.name}</td>
                        <td>
                          {canWriteIca ? (
                            <select
                              className="ica-cell-select"
                              aria-label={`Status for ${r.name || r.sapId}`}
                              value={r.status}
                              onChange={(e) => {
                                const st = e.target.value;
                                setFacultyRows((prev) =>
                                  prev.map((row, i) =>
                                    i === idx
                                      ? {
                                          ...row,
                                          status: st,
                                          marksAwarded:
                                            st === "ABSENT" ? "" : row.marksAwarded,
                                        }
                                      : row
                                  )
                                );
                              }}
                            >
                              <option value="PRESENT">PRESENT</option>
                              <option value="ABSENT">ABSENT</option>
                            </select>
                          ) : (
                            <span
                              className={`ica-pill ${
                                r.status === "ABSENT" ? "pill-absent" : "pill-present"
                              }`}
                            >
                              {r.status}
                            </span>
                          )}
                        </td>
                        <td>
                          {canWriteIca ? (
                            <input
                              type="number"
                              className="ica-marks-input"
                              aria-label={`Marks for ${r.name || r.sapId}`}
                              step="0.5"
                              min={0}
                              max={maxMarks}
                              disabled={r.status === "ABSENT"}
                              value={r.status === "ABSENT" ? "" : r.marksAwarded}
                              onChange={(e) => {
                                const val = e.target.value;
                                setFacultyRows((prev) =>
                                  prev.map((row, i) =>
                                    i === idx ? { ...row, marksAwarded: val } : row
                                  )
                                );
                              }}
                            />
                          ) : r.status === "ABSENT" ? (
                            "AB"
                          ) : (
                            r.marksAwarded !== "" &&
                            r.marksAwarded !== null &&
                            r.marksAwarded !== undefined
                              ? r.marksAwarded
                              : "—"
                          )}
                        </td>
                      </tr>
                    ))}
                    {facultyRows.length === 0 && (
                      <tr>
                        <td colSpan={4} className="ica-sub">
                          No enrolled students found for this allocation.
                        </td>
                      </tr>
                    )}
                  </tbody>
                </table>
              </div>
            )}
          </section>
          )
        ) : isStudent ? (
          !canReadIca ? (
            <section className="ica-panel">
              <h2>My ICA Marks</h2>
              <p className="ica-sub">You do not have permission to view ICA marks.</p>
              {onGoAttendance && (
                <button
                  type="button"
                  className="ica-back-btn"
                  onClick={onGoAttendance}
                >
                  ← Back to Dashboard
                </button>
              )}
            </section>
          ) : (
          <section className="ica-panel">
            <div className="ica-heading-row">
              <h2>My ICA Marks</h2>
              {onGoAttendance && (
                <button
                  type="button"
                  className="ica-back-btn"
                  onClick={onGoAttendance}
                >
                  ← Back to Dashboard
                </button>
              )}
            </div>
            {loadingStudent ? (
              <p className="ica-sub">Loading ICA marks...</p>
            ) : (
              <div className="ica-table-wrap">
                <table className="ica-table">
                  <thead>
                    <tr>
                      <th>Subject</th>
                      <th>Exam</th>
                      <th>Faculty</th>
                      <th>Status</th>
                      <th>Marks</th>
                    </tr>
                  </thead>
                  <tbody>
                    {studentRows.map((r) => (
                      <tr key={r.id}>
                        <td>
                          {r.subjectCode} — {r.subjectName}
                        </td>
                        <td>{r.examType}</td>
                        <td>{r.teacherName}</td>
                        <td>
                          <span
                            className={`ica-pill ${
                              r.status === "ABSENT" ? "pill-absent" : "pill-present"
                            }`}
                          >
                            {r.status}
                          </span>
                        </td>
                        <td>
                          {r.status === "ABSENT"
                            ? "AB"
                            : `${r.marksAwarded ?? "—"} / ${r.maxMarks}`}
                        </td>
                      </tr>
                    ))}
                    {studentRows.length === 0 && (
                      <tr>
                        <td colSpan={5} className="ica-sub">
                          No ICA marks recorded yet.
                        </td>
                      </tr>
                    )}
                  </tbody>
                </table>
              </div>
            )}
          </section>
          )
        ) : isAdmin ? (
          !canReadIca ? (
            <section className="ica-panel">
              <h2>ICA Records Overview</h2>
              <p className="ica-sub">You do not have permission to view ICA records.</p>
              {onGoAttendance && (
                <button
                  type="button"
                  className="app-action-btn"
                  onClick={onGoAttendance}
                >
                  Manage in Admin Console
                </button>
              )}
            </section>
          ) : (
          <section className="ica-panel">
            <div className="ica-toolbar">
              <div>
                <h2>ICA Records Overview</h2>
                <p className="ica-sub">
                  Showing {filteredAdminRows.length} of {adminRows.length} recent records (read-only)
                </p>
              </div>
              <div className="ica-toolbar-controls">
                <input
                  type="search"
                  className="ica-search-input"
                  aria-label="Search ICA records"
                  placeholder="Search student, SAP ID, subject, exam..."
                  value={adminSearch}
                  onChange={(e) => setAdminSearch(e.target.value)}
                />
                {onGoAttendance && (
                  <button
                    type="button"
                    className="app-action-btn"
                    onClick={onGoAttendance}
                  >
                    Manage in Admin Console
                  </button>
                )}
              </div>
            </div>

            {loadingAdmin ? (
              <p className="ica-sub">Loading ICA records...</p>
            ) : (
              <div className="ica-table-wrap">
                <table className="ica-table">
                  <thead>
                    <tr>
                      <th>Student</th>
                      <th>Programme</th>
                      <th>Subject</th>
                      <th>Exam</th>
                      <th>Faculty</th>
                      <th>Status</th>
                      <th>Marks</th>
                    </tr>
                  </thead>
                  <tbody>
                    {filteredAdminRows.map((r) => (
                      <tr key={r._id}>
                        <td>
                          <div>{r.studentId?.name || "—"}</div>
                          <div className="mono ica-sub">
                            {r.studentId?.sapId || "—"}
                          </div>
                        </td>
                        <td>
                          {r.programmeId?.programmeCode || "—"}
                          {r.semester ? ` • Sem ${r.semester}` : ""}
                          {r.division ? ` • Div ${r.division}` : ""}
                          {r.batch ? ` / ${r.batch}` : ""}
                        </td>
                        <td>
                          {r.subjectId?.subjectCode || "—"} —{" "}
                          {r.subjectId?.name || "—"}
                        </td>
                        <td>{r.examType}</td>
                        <td>{r.teacherId?.name || "—"}</td>
                        <td>
                          <span
                            className={`ica-pill ${
                              r.status === "ABSENT" ? "pill-absent" : "pill-present"
                            }`}
                          >
                            {r.status}
                          </span>
                        </td>
                        <td>
                          {r.status === "ABSENT"
                            ? "AB"
                            : `${r.marksAwarded ?? "—"} / ${r.maxMarks}`}
                        </td>
                      </tr>
                    ))}
                    {filteredAdminRows.length === 0 && (
                      <tr>
                        <td colSpan={7} className="ica-sub">
                          No matching ICA records found.
                        </td>
                      </tr>
                    )}
                  </tbody>
                </table>
              </div>
            )}
          </section>
          )
        ) : (
          <section className="ica-panel">
            <h2>ICA Marks</h2>
            <p className="ica-sub">
              ICA access is not available for your role ({String(role || "unknown")}).
            </p>
            {onGoAttendance && (
              <button
                type="button"
                className="ica-back-btn"
                onClick={onGoAttendance}
              >
                ← Back to Dashboard
              </button>
            )}
          </section>
        )}
      </div>
    </div>
  );
}

export default IcaPage;
