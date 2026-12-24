import { useCallback, useEffect, useMemo, useState } from "react";

const OPTION_LETTERS = ["A", "B", "C", "D"];

function parseCsvLine(line) {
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
    } else if (ch === "," && !inQuotes) {
      result.push(cur.trim());
      cur = "";
    } else {
      cur += ch;
    }
  }
  result.push(cur.trim());
  return result;
}

function QuestionBankModal({ token, subjects, initialSubjectId, onClose, onChanged, onScheduleQuiz }) {
  const [subjectId, setSubjectId] = useState(initialSubjectId || subjects[0]?.subjectId || "");
  const [questions, setQuestions] = useState([]);
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [msg, setMsg] = useState("");
  const [showAddForm, setShowAddForm] = useState(false);
  const [searchQuery, setSearchQuery] = useState("");

  const [form, setForm] = useState({
    questionText: "",
    opt0: "",
    opt1: "",
    opt2: "",
    opt3: "",
    correctOptionIndex: "0",
    marks: "1",
    topic: "",
  });

  const fetchQuestions = useCallback(async () => {
    if (!subjectId) return [];
    const res = await fetch(`/api/faculty/question-bank?subjectId=${subjectId}`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.message || "Failed to load question bank");
    return data.questions || [];
  }, [subjectId, token]);

  const loadQuestions = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const list = await fetchQuestions();
      setQuestions(list);
    } catch (err) {
      setError(err.message || "Unable to load question bank");
    } finally {
      setLoading(false);
    }
  }, [fetchQuestions]);

  useEffect(() => {
    let active = true;
    fetchQuestions()
      .then((list) => {
        if (!active) return;
        setQuestions(list);
        setError("");
      })
      .catch((err) => {
        if (!active) return;
        setError(err.message || "Unable to load question bank");
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [fetchQuestions]);

  async function handleAddQuestion(e) {
    e.preventDefault();
    setSaving(true);
    setError("");
    setMsg("");
    try {
      const res = await fetch("/api/faculty/question-bank", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          subjectId,
          questionText: form.questionText,
          options: [form.opt0, form.opt1, form.opt2, form.opt3],
          correctOptionIndex: Number(form.correctOptionIndex),
          marks: Number(form.marks) || 1,
          topic: form.topic,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.message || "Failed to add question");
      setMsg("Question added.");
      setForm({
        questionText: "",
        opt0: "",
        opt1: "",
        opt2: "",
        opt3: "",
        correctOptionIndex: "0",
        marks: "1",
        topic: "",
      });
      await loadQuestions();
      onChanged?.();
    } catch (err) {
      setError(err.message || "Failed to add question");
    } finally {
      setSaving(false);
    }
  }

  async function handleCsvUpload(e) {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    setSaving(true);
    setError("");
    setMsg("");
    try {
      const text = await file.text();
      const lines = text
        .split(/\r?\n/)
        .map((l) => l.trim())
        .filter(Boolean);
      if (lines.length < 2) {
        throw new Error("CSV must have a header row and at least one question row.");
      }
      const parsed = [];
      for (let i = 1; i < lines.length; i += 1) {
        const cols = parseCsvLine(lines[i]);
        if (cols.length < 6) {
          throw new Error(`Row ${i + 1} has fewer than 6 columns.`);
        }
        const correctOneBased = Number(cols[5]);
        if (!Number.isInteger(correctOneBased) || correctOneBased < 1 || correctOneBased > 4) {
          throw new Error(`Row ${i + 1}: correctOption must be 1, 2, 3, or 4.`);
        }
        parsed.push({
          questionText: cols[0],
          options: [cols[1], cols[2], cols[3], cols[4]],
          correctOptionIndex: correctOneBased - 1,
          marks: cols[6] ? Number(cols[6]) : 1,
          topic: cols[7] || "",
        });
      }
      const res = await fetch("/api/faculty/question-bank/bulk", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ subjectId, questions: parsed }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.message || "Bulk upload failed");
      setMsg(data.message || `${parsed.length} question(s) uploaded.`);
      await loadQuestions();
      onChanged?.();
    } catch (err) {
      setError(err.message || "CSV upload failed");
    } finally {
      setSaving(false);
    }
  }

  function downloadTemplate() {
    const csv = [
      "questionText,option1,option2,option3,option4,correctOption(1-4),marks,topic",
      '"What is the time complexity of binary search?","O(n)","O(log n)","O(n^2)","O(1)",2,1,"Algorithms"',
    ].join("\n");
    const blob = new Blob([csv], { type: "text/csv" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = "question_bank_template.csv";
    a.click();
    URL.revokeObjectURL(url);
  }

  async function handleDelete(id) {
    setError("");
    try {
      const res = await fetch(`/api/faculty/question-bank/${id}`, {
        method: "DELETE",
        headers: { Authorization: `Bearer ${token}` },
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.message || "Failed to delete");
      await loadQuestions();
      onChanged?.();
    } catch (err) {
      setError(err.message || "Failed to delete question");
    }
  }

  const totalMarks = useMemo(
    () => questions.reduce((sum, q) => sum + (Number(q.marks) || 1), 0),
    [questions]
  );

  const filteredQuestions = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return questions;
    return questions.filter(
      (item) =>
        item.questionText?.toLowerCase().includes(q) ||
        item.topic?.toLowerCase().includes(q) ||
        item.uploadedBy?.toLowerCase().includes(q)
    );
  }, [questions, searchQuery]);

  return (
    <div className="cal-modal-backdrop" onClick={onClose}>
      <div
        className="cal-modal cal-modal-wide"
        role="dialog"
        aria-modal="true"
        aria-label="Subject Question Bank"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="cal-modal-head">
          <div>
            <h2>Shared Subject Question Bank</h2>
            <p className="cal-modal-sub">
              All teachers allocated to a subject can contribute MCQs to its shared bank.
            </p>
          </div>
          <button
            type="button"
            className="cal-modal-close"
            aria-label="Close modal"
            onClick={onClose}
          >
            ×
          </button>
        </div>

        <div className="qb-toolbar">
          <label className="qb-subject-select">
            Subject
            <select value={subjectId} onChange={(e) => setSubjectId(e.target.value)}>
              {subjects.map((s) => (
                <option key={s.subjectId} value={s.subjectId}>
                  {s.subjectCode} · {s.subjectName}
                </option>
              ))}
            </select>
          </label>
          <div className="qb-csv-actions">
            <button
              type="button"
              className={`cal-btn ${showAddForm ? "" : "primary"}`}
              onClick={() => setShowAddForm((v) => !v)}
            >
              {showAddForm ? "Hide Form" : "+ Add Question"}
            </button>
            <button type="button" className="cal-btn" onClick={downloadTemplate}>
              CSV Template
            </button>
            <label className="cal-btn qb-upload-btn">
              Upload CSV
              <input type="file" accept=".csv" onChange={handleCsvUpload} disabled={saving} hidden />
            </label>
          </div>
        </div>

        {error && <div className="cal-alert error">{error}</div>}
        {msg && <div className="cal-alert success">{msg}</div>}

        {(showAddForm || (!loading && questions.length === 0)) && (
          <form className="qb-form" onSubmit={handleAddQuestion}>
            <div className="qb-form-title">New Multiple-Choice Question</div>
            <div className="cal-form-grid">
              <label className="full">
                Question
                <textarea
                  rows={2}
                  value={form.questionText}
                  onChange={(e) => setForm((f) => ({ ...f, questionText: e.target.value }))}
                  placeholder="Enter MCQ question..."
                  required
                />
              </label>
              {[0, 1, 2, 3].map((optIdx) => {
                const key = `opt${optIdx}`;
                const isCorrect = Number(form.correctOptionIndex) === optIdx;
                return (
                  <label key={optIdx} className={`qb-opt-input-wrap ${isCorrect ? "is-correct" : ""}`}>
                    <div className="qb-opt-input-head">
                      <span>Option {OPTION_LETTERS[optIdx]}</span>
                      <button
                        type="button"
                        className={`qb-correct-chip ${isCorrect ? "active" : ""}`}
                        onClick={() =>
                          setForm((f) => ({ ...f, correctOptionIndex: String(optIdx) }))
                        }
                      >
                        {isCorrect ? "✓ Correct" : "Mark Correct"}
                      </button>
                    </div>
                    <input
                      value={form[key]}
                      onChange={(e) => setForm((f) => ({ ...f, [key]: e.target.value }))}
                      placeholder={`Enter option ${OPTION_LETTERS[optIdx]}...`}
                      required
                    />
                  </label>
                );
              })}
              <label>
                Marks
                <input
                  type="number"
                  min="0.5"
                  step="0.5"
                  value={form.marks}
                  onChange={(e) => setForm((f) => ({ ...f, marks: e.target.value }))}
                />
              </label>
              <label>
                Topic (optional)
                <input
                  value={form.topic}
                  onChange={(e) => setForm((f) => ({ ...f, topic: e.target.value }))}
                  placeholder="e.g. Unit 1 · Trees"
                />
              </label>
            </div>
            <div className="qb-form-footer">
              <button type="submit" className="cal-btn primary" disabled={saving || !subjectId}>
                {saving ? "Saving..." : "+ Add Question"}
              </button>
            </div>
          </form>
        )}

        <div className="qb-list-head">
          <div className="qb-stats">
            <strong>Bank Questions ({filteredQuestions.length})</strong>
            <span className="qb-stat-pill">{totalMarks} total marks</span>
          </div>
          {questions.length > 0 && (
            <input
              type="search"
              className="qb-search-input"
              placeholder="Search question, topic, or author..."
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
            />
          )}
        </div>
        <div className="qb-list">
          {loading ? (
            <p className="cal-empty">Loading questions...</p>
          ) : filteredQuestions.length === 0 ? (
            <p className="cal-empty">
              {questions.length === 0
                ? "No questions yet for this subject. Add one above or upload a CSV."
                : "No questions match your search."}
            </p>
          ) : (
            filteredQuestions.map((q, idx) => (
              <div key={q.id} className="qb-item">
                <div className="qb-item-top">
                  <div className="qb-item-q">
                    <span className="qb-q-num">Q{idx + 1}</span>
                    <span>{q.questionText}</span>
                  </div>
                  <button
                    type="button"
                    className="qb-del-btn"
                    onClick={() => handleDelete(q.id)}
                    title="Delete question"
                  >
                    Delete
                  </button>
                </div>
                <div className="qb-options">
                  {q.options.map((opt, oIdx) => (
                    <span
                      key={oIdx}
                      className={`qb-opt ${oIdx === q.correctOptionIndex ? "correct" : ""}`}
                    >
                      <strong>{OPTION_LETTERS[oIdx] || oIdx + 1}.</strong> {opt}
                    </span>
                  ))}
                </div>
                <div className="qb-meta">
                  <span className="qb-meta-pill">{q.marks} mark(s)</span>
                  {q.topic && <span className="qb-meta-pill topic">{q.topic}</span>}
                  <span>Added by {q.uploadedBy}</span>
                </div>
              </div>
            ))
          )}
        </div>

        <div className="cal-modal-actions">
          <button type="button" className="cal-btn" onClick={onClose}>
            Close
          </button>
          {onScheduleQuiz && (
            <button
              type="button"
              className="cal-btn primary"
              disabled={!subjectId || questions.length === 0}
              onClick={() => onScheduleQuiz(subjectId)}
            >
              Schedule Quiz for This Subject →
            </button>
          )}
        </div>
      </div>
    </div>
  );
}

export default QuestionBankModal;
