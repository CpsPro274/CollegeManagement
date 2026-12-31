import { useEffect, useMemo, useState } from "react";
import { canInPortal } from "../utils/rbac";
import "./IcaPage.css";

function IcaPage({ user, token, onGoAttendance }) {
  const isAdmin = user?.role === "admin";
  const canReadIca = isAdmin && canInPortal(user, "ica:read", "admin");

  const [adminRows, setAdminRows] = useState([]);
  const [adminSearch, setAdminSearch] = useState("");
  const [adminLoadedToken, setAdminLoadedToken] = useState(null);
  const [err, setErr] = useState("");

  const authHeaders = useMemo(
    () => ({
      "Content-Type": "application/json",
      Authorization: `Bearer ${token}`,
    }),
    [token]
  );

  useEffect(() => {
    if (!canReadIca) return undefined;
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
  }, [canReadIca, token, authHeaders]);

  const loadingAdmin = canReadIca && adminLoadedToken !== token;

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

  return (
    <div className="ica-shell">
      <div className="ica-container">
        {err && (
          <div className="app-alert error" role="alert">
            {err}
          </div>
        )}

        {!canReadIca ? (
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
        )}
      </div>
    </div>
  );
}

export default IcaPage;
