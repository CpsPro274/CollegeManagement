import { useCallback, useEffect, useState } from "react";
import "./TimetableUploadModal.css";

const DAY_LABELS = {
  1: "Monday",
  2: "Tuesday",
  3: "Wednesday",
  4: "Thursday",
  5: "Friday",
  6: "Saturday",
};

function detectDelimiter(headerLine) {
  const clean = headerLine.replace(/^\uFEFF/, "");
  if (clean.includes("\t") && !clean.includes(",")) return "\t";
  if (clean.includes(";") && !clean.includes(",")) return ";";
  return ",";
}

function parseCsvLine(line, delimiter = ",") {
  const result = [];
  let cur = "";
  let inQuotes = false;
  for (let i = 0; i < line.length; i += 1) {
    const ch = line[i];
    if (ch === '"') {
      if (inQuotes && line[i + 1] === '"') {
        cur += '"';
        i += 1;
      } else {
        inQuotes = !inQuotes;
      }
    } else if (ch === delimiter && !inQuotes) {
      result.push(cur.trim());
      cur = "";
    } else {
      cur += ch;
    }
  }
  result.push(cur.trim());
  return result;
}

function TimetableUploadModal({ token, onClose }) {
  const [slots, setSlots] = useState([]);
  const [loading, setLoading] = useState(true);
  const [uploading, setUploading] = useState(false);
  const [mode, setMode] = useState("replace");
  const [error, setError] = useState("");
  const [errorList, setErrorList] = useState([]);
  const [msg, setMsg] = useState("");
  const [filterDiv, setFilterDiv] = useState("");

  const loadSlots = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch("/api/admin/timetable", {
        headers: { Authorization: `Bearer ${token}` },
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.message || "Failed to load timetable");
      setSlots(data.slots || []);
    } catch (err) {
      setError(err.message || "Unable to load timetable");
    } finally {
      setLoading(false);
    }
  }, [token]);

  useEffect(() => {
    let cancelled = false;
    fetch("/api/admin/timetable", {
      headers: { Authorization: `Bearer ${token}` },
    })
      .then(async (res) => {
        const data = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(data.message || "Failed to load timetable");
        if (!cancelled) setSlots(data.slots || []);
      })
      .catch((err) => {
        if (!cancelled) setError(err.message || "Unable to load timetable");
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [token]);

  function downloadTemplate() {
    const csv = [
      "programmeCode,academicYear,semester,division,batch,type,subjectCode,teacherSapId,dayOfWeek,startTime,endTime,room",
      "BTECH_CS,2026-27,3,A,,Theory,CS301,50001230002,Monday,09:00,10:00,CR-401",
      "BTECH_CS,2026-27,3,A,A1,Lab,CS301,50001230002,Tuesday,11:00,13:00,Lab-1",
    ].join("\n");
    const blob = new Blob([csv], { type: "text/csv" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = "timetable_template.csv";
    a.click();
    URL.revokeObjectURL(url);
  }

  async function handleCsvFile(e) {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    setUploading(true);
    setError("");
    setErrorList([]);
    setMsg("");

    try {
      const text = (await file.text()).replace(/^\uFEFF/, "");
      const lines = text
        .split(/\r?\n/)
        .map((l) => l.trim())
        .filter(Boolean);
      if (lines.length < 2) {
        throw new Error("CSV must include a header row and at least one timetable row.");
      }

      const delimiter = detectDelimiter(lines[0]);
      const rows = [];
      for (let i = 1; i < lines.length; i += 1) {
        const cols = parseCsvLine(lines[i], delimiter);
        if (cols.every((c) => !c)) continue;
        if (cols.length < 11) {
          const preview = lines[i].length > 80 ? `${lines[i].slice(0, 80)}...` : lines[i];
          throw new Error(
            `Row ${i + 1} ("${preview}") has ${cols.length} column(s), expected at least 11 (comma, semicolon, or tab separated).`
          );
        }
        rows.push({
          programmeCode: cols[0],
          academicYear: cols[1],
          semester: cols[2],
          division: cols[3],
          batch: cols[4] || "",
          type: cols[5],
          subjectCode: cols[6],
          teacherSapId: cols[7],
          dayOfWeek: cols[8],
          startTime: cols[9],
          endTime: cols[10],
          room: cols[11] || "",
        });
      }

      const res = await fetch("/api/admin/timetable/bulk", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ mode, rows }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setErrorList(Array.isArray(data.errors) ? data.errors : []);
        throw new Error(data.message || "Timetable upload failed");
      }

      setMsg(data.message || "Timetable uploaded successfully.");
      await loadSlots();
    } catch (err) {
      setError(err.message || "Unable to upload timetable CSV");
    } finally {
      setUploading(false);
    }
  }

  async function handleDeleteSlot(id) {
    setError("");
    setMsg("");
    try {
      const res = await fetch(`/api/admin/timetable/${id}`, {
        method: "DELETE",
        headers: { Authorization: `Bearer ${token}` },
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.message || "Failed to delete slot");
      await loadSlots();
    } catch (err) {
      setError(err.message || "Failed to delete slot");
    }
  }

  const visibleSlots = filterDiv.trim()
    ? slots.filter((s) =>
        `${s.programmeCode} ${s.division} ${s.subjectCode} ${s.teacherName}`
          .toLowerCase()
          .includes(filterDiv.trim().toLowerCase())
      )
    : slots;

  return (
    <div className="tt-backdrop" onClick={onClose}>
      <div
        className="tt-modal"
        role="dialog"
        aria-modal="true"
        aria-label="Timetable CSV Upload"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="tt-head">
          <div>
            <h2>Timetable Management (CSV)</h2>
            <p className="tt-sub">
              Upload weekly Theory &amp; Lab slots. Validated against Subject Allocations and checked for conflicts.
            </p>
          </div>
          <button type="button" className="tt-close" aria-label="Close" onClick={onClose}>
            ×
          </button>
        </div>

        <div className="tt-toolbar">
          <label className="tt-mode-label">
            Upload Mode
            <select
              className="tt-select"
              value={mode}
              onChange={(e) => setMode(e.target.value)}
            >
              <option value="replace">Replace division timetable</option>
              <option value="append">Append to existing slots</option>
            </select>
          </label>
          <div className="tt-actions">
            <button type="button" className="tt-btn" onClick={downloadTemplate}>
              Download CSV Template
            </button>
            <label className="tt-btn primary">
              {uploading ? "Uploading..." : "Upload Timetable CSV"}
              <input type="file" accept=".csv" onChange={handleCsvFile} disabled={uploading} hidden />
            </label>
          </div>
        </div>

        {error && (
          <div className="tt-alert error" role="alert">
            <strong>{error}</strong>
            {errorList.length > 1 && (
              <ul>
                {errorList.slice(0, 8).map((eItem, idx) => (
                  <li key={idx}>{eItem}</li>
                ))}
              </ul>
            )}
          </div>
        )}
        {msg && <div className="tt-alert success">{msg}</div>}

        <div className="tt-section-head">
          <strong>Active Timetable Slots ({visibleSlots.length})</strong>
          <input
            type="search"
            className="tt-select"
            placeholder="Filter by programme, div, subject, teacher..."
            value={filterDiv}
            onChange={(e) => setFilterDiv(e.target.value)}
          />
        </div>

        <div className="tt-table-wrap">
          {loading ? (
            <p className="tt-empty">Loading timetable...</p>
          ) : visibleSlots.length === 0 ? (
            <p className="tt-empty">No timetable slots uploaded yet.</p>
          ) : (
            <table className="tt-table">
              <thead>
                <tr>
                  <th>Day</th>
                  <th>Time</th>
                  <th>Cohort</th>
                  <th>Subject</th>
                  <th>Type</th>
                  <th>Teacher</th>
                  <th>Room</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {visibleSlots.map((s) => (
                  <tr key={s.id}>
                    <td>{DAY_LABELS[s.dayOfWeek] || s.dayOfWeek}</td>
                    <td>
                      {s.startTime}–{s.endTime}
                    </td>
                    <td>
                      {s.programmeCode} · Sem {s.semester} · Div {s.division}
                      {s.batch ? ` (${s.batch})` : ""}
                    </td>
                    <td>
                      {s.subjectCode} · {s.subjectName}
                    </td>
                    <td>
                      <span className={`tt-pill ${s.type === "Lab" ? "lab" : "theory"}`}>
                        {s.type}
                      </span>
                    </td>
                    <td>
                      {s.teacherName} ({s.teacherSapId})
                    </td>
                    <td>{s.room || "—"}</td>
                    <td>
                      <button
                        type="button"
                        className="tt-btn danger"
                        onClick={() => handleDeleteSlot(s.id)}
                      >
                        Delete
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      </div>
    </div>
  );
}

export default TimetableUploadModal;
