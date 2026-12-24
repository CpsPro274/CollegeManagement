import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import FullCalendar from "@fullcalendar/react";
import "@fullcalendar/react/skeleton.css";
import "@fullcalendar/react/themes/monarch/theme.css";
import "@fullcalendar/react/themes/monarch/palettes/blue.css";
import dayGridPlugin from "@fullcalendar/react/daygrid";
import timeGridPlugin from "@fullcalendar/react/timegrid";
import listPlugin from "@fullcalendar/react/list";
import interactionPlugin from "@fullcalendar/react/interaction";
import monarchTheme from "@fullcalendar/react/themes/monarch";
import QuestionBankModal from "../components/QuestionBankModal";
import QuizPlayerModal from "../components/QuizPlayerModal";
import QuizResultsModal from "../components/QuizResultsModal";
import { subscribeToEvents } from "../utils/sse";
import "./CalendarPage.css";

const EXAM_TYPES = ["Test1", "Test1_Retest", "Test2", "Assignment1", "Lab", "Quiz", "Other"];

const EXAM_TYPE_COLORS = {
  Test1: { bg: "#eff6ff", border: "#93c5fd", text: "#1d4ed8", dot: "#2563eb" },
  Test1_Retest: { bg: "#fffbeb", border: "#fcd34d", text: "#b45309", dot: "#d97706" },
  Test2: { bg: "#f5f3ff", border: "#c4b5fd", text: "#6d28d9", dot: "#7c3aed" },
  Assignment1: { bg: "#ecfdf5", border: "#6ee7b7", text: "#047857", dot: "#059669" },
  Lab: { bg: "#ecfeff", border: "#67e8f9", text: "#0e7490", dot: "#0891b2" },
  Quiz: { bg: "#fff1f2", border: "#fda4af", text: "#be123c", dot: "#e11d48" },
  Other: { bg: "#f8fafc", border: "#cbd5e1", text: "#334155", dot: "#64748b" },
};

function pad2(n) {
  return String(n).padStart(2, "0");
}

function toDateInput(d) {
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
}

function toTimeInput(d) {
  return `${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
}

function defaultEndTimeFor(startDate) {
  const end = new Date(startDate.getTime() + 60 * 60 * 1000);
  if (toDateInput(end) !== toDateInput(startDate)) {
    return "23:59";
  }
  return toTimeInput(end);
}

function createInitialForm() {
  const now = new Date();
  return {
    cohortKey: "",
    title: "Test 1",
    examType: "Test1",
    date: toDateInput(now),
    startTime: toTimeInput(now),
    endTime: defaultEndTimeFor(now),
    room: "",
    maxMarks: "20",
    instructions: "",
    isOnlineQuiz: false,
    questionCount: "10",
    durationMinutes: "15",
  };
}

function CalendarPage({ user, token }) {
  const isFaculty = user?.role === "faculty";
  const calendarRef = useRef(null);

  const [tests, setTests] = useState([]);
  const [allocations, setAllocations] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [toast, setToast] = useState("");

  const [subjectFilter, setSubjectFilter] = useState("ALL");
  const [examTypeFilter, setExamTypeFilter] = useState("ALL");

  const [selectedTest, setSelectedTest] = useState(null);
  const [modalMode, setModalMode] = useState(null); // null | "create" | "edit"
  const [saving, setSaving] = useState(false);
  const [publishing, setPublishing] = useState(false);
  const [startingQuiz, setStartingQuiz] = useState(false);
  const [showQuestionBank, setShowQuestionBank] = useState(false);
  const [activeQuizAttempt, setActiveQuizAttempt] = useState(null);
  const [resultsTest, setResultsTest] = useState(null);
  const [nowMs, setNowMs] = useState(() => Date.now());
  const [formError, setFormError] = useState("");
  const [form, setForm] = useState(createInitialForm);

  const fetchCalendarData = useCallback(async () => {
    const endpoint = isFaculty ? "/api/faculty/scheduled-tests" : "/api/student/scheduled-tests";
    const reqs = [
      fetch(endpoint, { headers: { Authorization: `Bearer ${token}` } }).then(async (r) => {
        const d = await r.json().catch(() => ({}));
        if (!r.ok) throw new Error(d.message || `Failed to load scheduled tests (${r.status})`);
        return d;
      }),
    ];
    if (isFaculty) {
      reqs.push(
        fetch("/api/faculty/allocations", { headers: { Authorization: `Bearer ${token}` } }).then(
          async (r) => {
            const d = await r.json().catch(() => ({}));
            if (!r.ok) throw new Error(d.message || `Failed to load allocations (${r.status})`);
            return d;
          }
        )
      );
    }

    const [testsData, allocData] = await Promise.all(reqs);
    const flatAllocations = allocData
      ? (allocData.programmes || []).flatMap((p) =>
          (p.allocations || []).map((a) => ({
            ...a,
            programmeId: p.programme?._id || "",
            programmeCode: p.programme?.programmeCode || "",
            subjectId: a.subject?._id || "",
            subjectCode: a.subject?.subjectCode || "",
            subjectName: a.subject?.name || "",
          }))
        )
      : null;

    return { tests: testsData.tests || [], flatAllocations };
  }, [isFaculty, token]);

  const loadData = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const { tests: loadedTests, flatAllocations } = await fetchCalendarData();
      setTests(loadedTests);
      if (flatAllocations) {
        setAllocations(flatAllocations);
      }
    } catch (err) {
      setError(err.message || "Unable to load calendar.");
    } finally {
      setLoading(false);
    }
  }, [fetchCalendarData]);

  useEffect(() => {
    let active = true;
    fetchCalendarData()
      .then(({ tests: loadedTests, flatAllocations }) => {
        if (!active) return;
        setTests(loadedTests);
        if (flatAllocations) setAllocations(flatAllocations);
        setError("");
      })
      .catch((err) => {
        if (!active) return;
        setError(err.message || "Unable to load calendar.");
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [fetchCalendarData]);

  useEffect(() => {
    const id = setInterval(() => setNowMs(Date.now()), 15000);
    return () => clearInterval(id);
  }, []);

  useEffect(() => {
    if (!token) return undefined;
    let active = true;
    const unsubscribe = subscribeToEvents(token, {
      calendar_update: async () => {
        try {
          const { tests: loadedTests, flatAllocations } = await fetchCalendarData();
          if (!active) return;
          setTests(loadedTests);
          if (flatAllocations) setAllocations(flatAllocations);
          setSelectedTest((prev) => {
            if (!prev) return null;
            const updated = loadedTests.find((t) => t.id === prev.id);
            return updated || null;
          });
        } catch {
          // ignore transient refresh failure
        }
      },
    });
    return () => {
      active = false;
      unsubscribe();
    };
  }, [token, fetchCalendarData]);

  const cohortOptions = useMemo(() => {
    const map = new Map();
    for (const al of allocations) {
      const batchVal = al.batch || "ALL";
      const key = `${al.programmeId}|${al.subjectId}|${al.academicYear}|${al.semester}|${al.division}|${batchVal}`;
      if (!map.has(key)) {
        map.set(key, {
          key,
          programmeId: al.programmeId,
          programmeCode: al.programmeCode,
          subjectId: al.subjectId,
          subjectCode: al.subjectCode,
          subjectName: al.subjectName,
          academicYear: al.academicYear,
          semester: al.semester,
          division: al.division,
          batch: batchVal,
          label: `${al.subjectCode} · ${al.subjectName} — ${al.programmeCode} Div ${al.division}${batchVal !== "ALL" ? ` (${batchVal})` : ""}`,
        });
      }
    }
    return Array.from(map.values());
  }, [allocations]);

  const facultySubjects = useMemo(() => {
    const map = new Map();
    for (const al of allocations) {
      if (al.subjectId && !map.has(al.subjectId)) {
        map.set(al.subjectId, {
          subjectId: al.subjectId,
          subjectCode: al.subjectCode,
          subjectName: al.subjectName,
        });
      }
    }
    return Array.from(map.values());
  }, [allocations]);

  const subjectFilterOptions = useMemo(() => {
    const map = new Map();
    for (const t of tests) {
      if (t.subjectCode && !map.has(t.subjectCode)) {
        map.set(t.subjectCode, `${t.subjectCode} · ${t.subjectName || ""}`);
      }
    }
    return Array.from(map.entries()).map(([code, label]) => ({ code, label }));
  }, [tests]);

  const filteredTests = useMemo(() => {
    return tests.filter((t) => {
      if (subjectFilter !== "ALL" && t.subjectCode !== subjectFilter) return false;
      if (examTypeFilter !== "ALL" && (t.examType || "Other") !== examTypeFilter) return false;
      return true;
    });
  }, [tests, subjectFilter, examTypeFilter]);

  const calendarEvents = useMemo(() => {
    return filteredTests.map((t) => {
      const palette = EXAM_TYPE_COLORS[t.examType] || EXAM_TYPE_COLORS.Other;
      return {
        id: String(t.id),
        title: `${t.subjectCode} · ${t.title}`,
        start: t.startTime,
        end: t.endTime,
        backgroundColor: palette.bg,
        borderColor: palette.border,
        textColor: palette.text,
        extendedProps: { test: t, palette },
      };
    });
  }, [filteredTests]);

  const upcomingTests = useMemo(() => {
    const startOfToday = new Date();
    startOfToday.setHours(0, 0, 0, 0);
    return filteredTests
      .filter((t) => new Date(t.endTime) >= startOfToday)
      .sort((a, b) => new Date(a.startTime) - new Date(b.startTime));
  }, [filteredTests]);

  function openCreateModal(startObj = null, endObj = null, preset = null) {
    if (!isFaculty) return;
    const now = new Date();
    const targetDate = startObj ? toDateInput(startObj) : toDateInput(now);
    const hasSpecificTime =
      startObj &&
      (startObj.getHours() !== 0 || startObj.getMinutes() !== 0) &&
      endObj;
    const startTime = hasSpecificTime ? toTimeInput(startObj) : toTimeInput(now);
    const endTime = hasSpecificTime ? toTimeInput(endObj) : defaultEndTimeFor(now);

    setFormError("");
    setSelectedTest(null);
    setModalMode("create");
    setForm({
      cohortKey: preset?.cohortKey || cohortOptions[0]?.key || "",
      title: preset?.title || "Test 1",
      examType: preset?.examType || "Test1",
      date: targetDate,
      startTime,
      endTime,
      room: "",
      maxMarks: "20",
      instructions: "",
      isOnlineQuiz: Boolean(preset?.isOnlineQuiz),
      questionCount: "10",
      durationMinutes: "15",
    });
  }

  function openEditModal(test) {
    const s = new Date(test.startTime);
    const e = new Date(test.endTime);
    setFormError("");
    setModalMode("edit");
    setForm({
      cohortKey: "",
      title: test.title,
      examType: test.examType || "Test1",
      date: toDateInput(s),
      startTime: toTimeInput(s),
      endTime: toTimeInput(e),
      room: test.room || "",
      maxMarks: test.maxMarks !== null && test.maxMarks !== undefined ? String(test.maxMarks) : "",
      instructions: test.instructions || "",
    });
  }

  async function handleEventDropOrResize(info) {
    if (!isFaculty) {
      info.revert();
      return;
    }
    const test = info.event.extendedProps?.test;
    if (!test) {
      info.revert();
      return;
    }
    const newStart = info.event.start;
    const newEnd = info.event.end || new Date(newStart.getTime() + 60 * 60 * 1000);

    try {
      const res = await fetch(`/api/faculty/scheduled-tests/${test.id}`, {
        method: "PATCH",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          startTime: newStart.toISOString(),
          endTime: newEnd.toISOString(),
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.message || `Failed to reschedule (${res.status})`);
      setToast(data.message || `Rescheduled "${test.title}"`);
      await loadData();
    } catch (err) {
      info.revert();
      setError(err.message || "Unable to reschedule test.");
    }
  }

  async function handleSubmit(e) {
    e.preventDefault();
    setFormError("");
    const startIso = new Date(`${form.date}T${form.startTime}:00`);
    const isQuizCreate = modalMode === "create" && form.isOnlineQuiz;
    const durMins = Number(form.durationMinutes);
    if (isQuizCreate && (!Number.isFinite(durMins) || durMins < 1)) {
      setFormError("Please enter a valid quiz duration in minutes.");
      return;
    }
    const endIso = isQuizCreate
      ? new Date(startIso.getTime() + durMins * 60 * 1000)
      : new Date(`${form.date}T${form.endTime}:00`);
    if (Number.isNaN(startIso.getTime()) || Number.isNaN(endIso.getTime())) {
      setFormError("Please enter a valid date and time.");
      return;
    }

    setSaving(true);
    try {
      if (modalMode === "create") {
        const cohort = cohortOptions.find((c) => c.key === form.cohortKey);
        if (!cohort) {
          setFormError("Please select a subject and cohort.");
          setSaving(false);
          return;
        }
        const res = await fetch("/api/faculty/scheduled-tests", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${token}`,
          },
          body: JSON.stringify({
            programmeId: cohort.programmeId,
            subjectId: cohort.subjectId,
            academicYear: cohort.academicYear,
            semester: cohort.semester,
            division: cohort.division,
            batch: cohort.batch === "ALL" ? null : cohort.batch,
            title: form.title,
            examType: form.examType,
            startTime: startIso.toISOString(),
            endTime: endIso.toISOString(),
            room: form.room,
            maxMarks: form.maxMarks ? Number(form.maxMarks) : null,
            instructions: form.instructions,
            isOnlineQuiz: form.isOnlineQuiz,
            questionCount: form.isOnlineQuiz ? Number(form.questionCount) : null,
            durationMinutes: form.isOnlineQuiz && form.durationMinutes ? Number(form.durationMinutes) : null,
          }),
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(data.message || `Failed to schedule test (${res.status})`);
        setToast(data.message || "Test scheduled!");
      } else if (modalMode === "edit" && selectedTest) {
        const res = await fetch(`/api/faculty/scheduled-tests/${selectedTest.id}`, {
          method: "PATCH",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${token}`,
          },
          body: JSON.stringify({
            title: form.title,
            examType: form.examType,
            startTime: startIso.toISOString(),
            endTime: endIso.toISOString(),
            room: form.room,
            maxMarks: form.maxMarks ? Number(form.maxMarks) : null,
            instructions: form.instructions,
            isOnlineQuiz: form.isOnlineQuiz,
            questionCount: form.isOnlineQuiz ? Number(form.questionCount) : null,
            durationMinutes: form.isOnlineQuiz && form.durationMinutes ? Number(form.durationMinutes) : null,
          }),
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(data.message || `Failed to update test (${res.status})`);
        setToast(data.message || "Test rescheduled!");
      }
      setModalMode(null);
      setSelectedTest(null);
      await loadData();
    } catch (err) {
      setFormError(err.message || "Unable to save scheduled test.");
    } finally {
      setSaving(false);
    }
  }

  async function handlePublishQuiz(test) {
    setPublishing(true);
    setFormError("");
    try {
      const res = await fetch(`/api/faculty/scheduled-tests/${test.id}/publish`, {
        method: "POST",
        headers: { Authorization: `Bearer ${token}` },
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.message || `Failed to publish quiz (${res.status})`);
      setToast(data.message || "Quiz published!");
      setSelectedTest((prev) =>
        prev ? { ...prev, quizStatus: "published", publishedAt: data.publishedAt } : null
      );
      await loadData();
    } catch (err) {
      setFormError(err.message || "Unable to publish quiz.");
    } finally {
      setPublishing(false);
    }
  }

  async function handleStartQuiz(test) {
    setStartingQuiz(true);
    setFormError("");
    try {
      const res = await fetch(`/api/student/scheduled-tests/${test.id}/start`, {
        method: "POST",
        headers: { Authorization: `Bearer ${token}` },
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.message || `Unable to start quiz (${res.status})`);
      setSelectedTest(null);
      setActiveQuizAttempt({ test, attemptData: data });
    } catch (err) {
      setFormError(err.message || "Unable to start quiz.");
    } finally {
      setStartingQuiz(false);
    }
  }

  async function handleCancelTest(test) {
    if (!window.confirm(`Cancel "${test.title}" for ${test.subjectCode}? Students will be notified.`)) {
      return;
    }
    setSaving(true);
    setFormError("");
    try {
      const res = await fetch(`/api/faculty/scheduled-tests/${test.id}`, {
        method: "DELETE",
        headers: { Authorization: `Bearer ${token}` },
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.message || `Failed to cancel test (${res.status})`);
      setToast(data.message || "Test cancelled.");
      setSelectedTest(null);
      setModalMode(null);
      await loadData();
    } catch (err) {
      setFormError(err.message || "Unable to cancel test.");
    } finally {
      setSaving(false);
    }
  }

  function renderEventContent(eventInfo) {
    const test = eventInfo.event.extendedProps?.test;
    const palette = eventInfo.event.extendedProps?.palette || EXAM_TYPE_COLORS.Other;
    const tooltip = [
      eventInfo.timeText,
      test?.subjectCode,
      test?.title,
      test?.room ? `(${test.room})` : "",
    ]
      .filter(Boolean)
      .join(" · ");

    return (
      <div
        className="fc-custom-event"
        title={tooltip}
        style={{ borderLeftColor: palette.dot }}
      >
        <div className="fc-custom-top">
          {eventInfo.timeText && <span className="fc-custom-time">{eventInfo.timeText}</span>}
          <strong className="fc-custom-code">{test?.subjectCode}</strong>
        </div>
        <div className="fc-custom-title">{test?.title}</div>
      </div>
    );
  }

  return (
    <div className="cal-page">
      <header className="cal-header">
        <div>
          <h1>Academic Calendar</h1>
          <p>
            {isFaculty
              ? "Schedule tests by clicking any date/time slot, or drag events to reschedule."
              : "Switch between Month, Week, Day, and Agenda views for your upcoming tests."}
          </p>
        </div>
        <div className="cal-header-actions">
          <select
            className="cal-filter-select"
            aria-label="Filter by subject"
            value={subjectFilter}
            onChange={(e) => setSubjectFilter(e.target.value)}
          >
            <option value="ALL">All Subjects</option>
            {subjectFilterOptions.map((s) => (
              <option key={s.code} value={s.code}>
                {s.label}
              </option>
            ))}
          </select>

          <select
            className="cal-filter-select"
            aria-label="Filter by exam type"
            value={examTypeFilter}
            onChange={(e) => setExamTypeFilter(e.target.value)}
          >
            <option value="ALL">All Exam Types</option>
            {EXAM_TYPES.map((et) => (
              <option key={et} value={et}>
                {et}
              </option>
            ))}
          </select>

          {isFaculty && (
            <>
              <button
                type="button"
                className="cal-btn"
                onClick={() => setShowQuestionBank(true)}
                disabled={facultySubjects.length === 0}
              >
                Question Bank
              </button>
              <button
                type="button"
                className="cal-btn primary"
                onClick={() => openCreateModal()}
                disabled={cohortOptions.length === 0}
              >
                + Schedule Test
              </button>
            </>
          )}
        </div>
      </header>

      {error && (
        <div className="cal-alert error" role="alert">
          <span>{error}</span>
          <button type="button" onClick={loadData}>
            Retry
          </button>
        </div>
      )}
      {toast && (
        <div className="cal-alert success" role="status">
          <span>{toast}</span>
          <button type="button" onClick={() => setToast("")}>
            ×
          </button>
        </div>
      )}

      <div className="cal-layout">
        <section className="cal-grid-card cal-fc-wrap" aria-label="Academic test calendar">
          <FullCalendar
            ref={calendarRef}
            plugins={[dayGridPlugin, timeGridPlugin, listPlugin, interactionPlugin, monarchTheme]}
            initialView="dayGridMonth"
            headerToolbar={{
              left: "prev,next today",
              center: "title",
              right: "dayGridMonth,timeGridWeek,timeGridDay,listMonth",
            }}
            todayText="Today"
            views={{
              dayGridMonth: { buttonText: "Month" },
              timeGridWeek: { buttonText: "Week" },
              timeGridDay: { buttonText: "Day" },
              listMonth: { buttonText: "Agenda" },
            }}
            height="calc(100vh - 185px)"
            fixedWeekCount={false}
            nowIndicator
            eventDisplay="block"
            dayMaxEvents={3}
            slotMinTime="07:00:00"
            slotMaxTime="21:00:00"
            allDaySlot={false}
            selectable={isFaculty}
            selectMirror={isFaculty}
            editable={isFaculty}
            eventDurationEditable={isFaculty}
            events={calendarEvents}
            eventContent={renderEventContent}
            dateClick={(arg) => {
              if (isFaculty) openCreateModal(arg.date);
            }}
            select={(arg) => {
              if (isFaculty) openCreateModal(arg.start, arg.end);
            }}
            eventClick={(arg) => {
              const test = arg.event.extendedProps?.test;
              if (test) {
                setModalMode(null);
                setSelectedTest(test);
              }
            }}
            eventDrop={handleEventDropOrResize}
            eventResize={handleEventDropOrResize}
          />
        </section>

        <aside className="cal-sidebar" aria-label="Upcoming scheduled tests">
          <h2>Upcoming Tests ({upcomingTests.length})</h2>
          {loading ? (
            <p className="cal-empty">Loading schedule...</p>
          ) : upcomingTests.length === 0 ? (
            <p className="cal-empty">No upcoming tests scheduled.</p>
          ) : (
            <div className="cal-upcoming-list">
              {upcomingTests.map((t) => {
                const s = new Date(t.startTime);
                const e = new Date(t.endTime);
                const pal = EXAM_TYPE_COLORS[t.examType] || EXAM_TYPE_COLORS.Other;
                return (
                  <button
                    key={t.id}
                    type="button"
                    className="cal-upcoming-card"
                    onClick={() => {
                      setModalMode(null);
                      setSelectedTest(t);
                      calendarRef.current?.getApi().gotoDate(s);
                    }}
                  >
                    <div className="cal-up-top">
                      <span
                        className="cal-up-code"
                        style={{ background: pal.bg, color: pal.text, borderColor: pal.border }}
                      >
                        {t.subjectCode} · {t.examType}
                      </span>
                      <span className="cal-up-date">
                        {s.toLocaleDateString("en-IN", { day: "numeric", month: "short" })}
                      </span>
                    </div>
                    <strong>{t.title}</strong>
                    <span className="cal-up-sub">{t.subjectName}</span>
                    <span className="cal-up-meta">
                      {toTimeInput(s)} – {toTimeInput(e)} · Div {t.division}
                      {t.batch ? ` (${t.batch})` : ""}
                      {t.room ? ` · ${t.room}` : ""}
                    </span>
                  </button>
                );
              })}
            </div>
          )}
        </aside>
      </div>

      {/* Test Details Modal */}
      {selectedTest && !modalMode && (
        <div className="cal-modal-backdrop" onClick={() => setSelectedTest(null)}>
          <div
            className="cal-modal"
            role="dialog"
            aria-modal="true"
            aria-label="Scheduled test details"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="cal-modal-head">
              <div>
                <span className="cal-up-code">
                  {selectedTest.subjectCode} · {selectedTest.examType}
                </span>
                {selectedTest.isOnlineQuiz && (
                  <span
                    className={`quiz-badge ${
                      selectedTest.quizStatus === "published" ? "success" : "warn"
                    }`}
                    style={{ marginLeft: 8 }}
                  >
                    {selectedTest.quizStatus === "published" ? "Published" : "Scheduled"}
                  </span>
                )}
                <h2>{selectedTest.title}</h2>
              </div>
              <button type="button" className="cal-modal-close" onClick={() => setSelectedTest(null)}>
                ×
              </button>
            </div>
            <div className="cal-detail-grid">
              <div>
                <small>Subject</small>
                <strong>{selectedTest.subjectName}</strong>
              </div>
              <div>
                <small>Cohort</small>
                <strong>
                  {selectedTest.programmeCode} · Div {selectedTest.division}
                  {selectedTest.batch ? ` (${selectedTest.batch})` : ""}
                </strong>
              </div>
              <div>
                <small>Date</small>
                <strong>
                  {new Date(selectedTest.startTime).toLocaleDateString("en-IN", {
                    weekday: "short",
                    day: "numeric",
                    month: "short",
                    year: "numeric",
                  })}
                </strong>
              </div>
              <div>
                <small>Time</small>
                <strong>
                  {toTimeInput(new Date(selectedTest.startTime))} –{" "}
                  {toTimeInput(new Date(selectedTest.endTime))}
                </strong>
              </div>
              {selectedTest.room && (
                <div>
                  <small>Room / Lab</small>
                  <strong>{selectedTest.room}</strong>
                </div>
              )}
              {selectedTest.maxMarks !== null && (
                <div>
                  <small>Max Marks</small>
                  <strong>{selectedTest.maxMarks}</strong>
                </div>
              )}
              {!isFaculty && selectedTest.teacherName && (
                <div>
                  <small>Scheduled By</small>
                  <strong>{selectedTest.teacherName}</strong>
                </div>
              )}
            </div>
            {selectedTest.instructions && (
              <div className="cal-instructions">
                <small>Instructions</small>
                <p>{selectedTest.instructions}</p>
              </div>
            )}
            {selectedTest.isOnlineQuiz && (
              <div className="cal-instructions">
                <small>Online Proctored Quiz</small>
                <p>
                  {selectedTest.questionCount || 0} random MCQ(s)
                  {selectedTest.durationMinutes ? ` · ${selectedTest.durationMinutes} min limit` : ""}
                  {" · "}Tab/window switching auto-submits immediately.
                </p>
              </div>
            )}
            {formError && <div className="cal-alert error">{formError}</div>}
            {isFaculty ? (
              <div className="cal-modal-actions">
                <button
                  type="button"
                  className="cal-btn danger"
                  disabled={saving || publishing}
                  onClick={() => handleCancelTest(selectedTest)}
                >
                  Cancel Test
                </button>
                <button
                  type="button"
                  className="cal-btn"
                  onClick={() => openEditModal(selectedTest)}
                >
                  Reschedule / Edit
                </button>
                {selectedTest.isOnlineQuiz && (
                  <>
                    <button
                      type="button"
                      className="cal-btn"
                      onClick={() => {
                        const t = selectedTest;
                        setSelectedTest(null);
                        setResultsTest(t);
                      }}
                    >
                      Results &amp; Attendance
                    </button>
                    {selectedTest.quizStatus !== "published" && (
                      <button
                        type="button"
                        className="cal-btn primary"
                        disabled={publishing}
                        onClick={() => handlePublishQuiz(selectedTest)}
                      >
                        {publishing ? "Publishing..." : "Publish Quiz"}
                      </button>
                    )}
                  </>
                )}
              </div>
            ) : (
              selectedTest.isOnlineQuiz && (
                <div className="cal-modal-actions">
                  {nowMs >= new Date(selectedTest.endTime).getTime() ? (
                    <button
                      type="button"
                      className="cal-btn primary"
                      onClick={() => {
                        const t = selectedTest;
                        setSelectedTest(null);
                        setResultsTest(t);
                      }}
                    >
                      View Result &amp; Review
                    </button>
                  ) : selectedTest.attemptSummary &&
                    selectedTest.attemptSummary.status !== "in_progress" ? (
                    <span className="quiz-badge success">
                      {selectedTest.attemptSummary.status === "auto_submitted"
                        ? "Auto-Submitted (Results after end time)"
                        : "Submitted (Results after end time)"}
                    </span>
                  ) : selectedTest.quizStatus === "published" &&
                    nowMs >= new Date(selectedTest.startTime).getTime() ? (
                    <button
                      type="button"
                      className="cal-btn primary"
                      disabled={startingQuiz}
                      onClick={() => handleStartQuiz(selectedTest)}
                    >
                      {startingQuiz
                        ? "Starting..."
                        : selectedTest.attemptSummary?.status === "in_progress"
                          ? "Resume Quiz"
                          : "Start Quiz (Fullscreen)"}
                    </button>
                  ) : (
                    <span className="quiz-badge warn">
                      {selectedTest.quizStatus === "published"
                        ? "Opens at scheduled start time"
                        : "Waiting for teacher to publish"}
                    </span>
                  )}
                </div>
              )
            )}
          </div>
        </div>
      )}

      {/* Create / Edit Test Modal */}
      {isFaculty && modalMode && (
        <div className="cal-modal-backdrop" onClick={() => setModalMode(null)}>
          <form
            className="cal-modal cal-modal-schedule"
            role="dialog"
            aria-modal="true"
            aria-label={modalMode === "create" ? "Schedule test" : "Edit scheduled test"}
            onClick={(e) => e.stopPropagation()}
            onSubmit={handleSubmit}
          >
            <div className="cal-modal-head">
              <div>
                <h2>{modalMode === "create" ? "Schedule Test" : "Reschedule / Edit Test"}</h2>
                <p className="cal-modal-sub">
                  {modalMode === "create"
                    ? "Create an exam or online proctored quiz and notify the cohort."
                    : "Update the schedule — students receive real-time updates."}
                </p>
              </div>
              <button
                type="button"
                className="cal-modal-close"
                aria-label="Close modal"
                onClick={() => setModalMode(null)}
              >
                ×
              </button>
            </div>
            <div className="cal-form-grid">
              {modalMode === "create" && (
                <label className="full">
                  Subject &amp; Cohort
                  <select
                    value={form.cohortKey}
                    onChange={(e) => setForm((f) => ({ ...f, cohortKey: e.target.value }))}
                    required
                  >
                    {cohortOptions.map((c) => (
                      <option key={c.key} value={c.key}>
                        {c.label}
                      </option>
                    ))}
                  </select>
                </label>
              )}
              <label>
                Test Title
                <input
                  value={form.title}
                  onChange={(e) => setForm((f) => ({ ...f, title: e.target.value }))}
                  placeholder="e.g. Unit Test 1"
                  required
                />
              </label>
              <label>
                Exam Type
                <select
                  value={form.examType}
                  onChange={(e) => {
                    const nextType = e.target.value;
                    setForm((f) => ({
                      ...f,
                      examType: nextType,
                      isOnlineQuiz: nextType === "Quiz" ? true : f.isOnlineQuiz,
                    }));
                  }}
                >
                  {EXAM_TYPES.map((et) => (
                    <option key={et} value={et}>
                      {et}
                    </option>
                  ))}
                </select>
              </label>
              {modalMode === "create" && (
                <label className={`full quiz-toggle-card ${form.isOnlineQuiz ? "active" : ""}`}>
                  <input
                    type="checkbox"
                    checked={form.isOnlineQuiz}
                    onChange={(e) =>
                      setForm((f) => ({ ...f, isOnlineQuiz: e.target.checked }))
                    }
                  />
                  <div className="quiz-toggle-copy">
                    <strong>Online Proctored Quiz</strong>
                    <span>Draw random MCQs from the Subject Question Bank with auto-grading</span>
                  </div>
                </label>
              )}
              {modalMode === "create" && form.isOnlineQuiz && (
                <div className="full cal-quiz-config-box">
                  <label>
                    Number of Questions (N)
                    <input
                      type="number"
                      min={1}
                      max={200}
                      value={form.questionCount}
                      onChange={(e) =>
                        setForm((f) => ({ ...f, questionCount: e.target.value }))
                      }
                      required
                    />
                  </label>
                  <label>
                    Duration (minutes)
                    <input
                      type="number"
                      min={1}
                      max={180}
                      value={form.durationMinutes}
                      onChange={(e) =>
                        setForm((f) => ({ ...f, durationMinutes: e.target.value }))
                      }
                      required
                    />
                  </label>
                </div>
              )}
              <label>
                Date
                <input
                  type="date"
                  value={form.date}
                  onChange={(e) => setForm((f) => ({ ...f, date: e.target.value }))}
                  required
                />
              </label>
              {modalMode === "create" && form.isOnlineQuiz ? (
                <label>
                  Start Time
                  <input
                    type="time"
                    value={form.startTime}
                    onChange={(e) => setForm((f) => ({ ...f, startTime: e.target.value }))}
                    required
                  />
                  {(() => {
                    const s = new Date(`${form.date}T${form.startTime}:00`);
                    const mins = Number(form.durationMinutes);
                    if (Number.isNaN(s.getTime()) || !Number.isFinite(mins) || mins < 1) return null;
                    const e = new Date(s.getTime() + mins * 60 * 1000);
                    return (
                      <span className="cal-end-preview">
                        Window ends at <strong>{toTimeInput(e)}</strong>
                      </span>
                    );
                  })()}
                </label>
              ) : (
                <div className="cal-time-pair">
                  <label>
                    Start Time
                    <input
                      type="time"
                      value={form.startTime}
                      onChange={(e) => setForm((f) => ({ ...f, startTime: e.target.value }))}
                      required
                    />
                  </label>
                  <label>
                    End Time
                    <input
                      type="time"
                      value={form.endTime}
                      onChange={(e) => setForm((f) => ({ ...f, endTime: e.target.value }))}
                      required
                    />
                  </label>
                </div>
              )}
              <label>
                Room / Lab (optional)
                <input
                  value={form.room}
                  onChange={(e) => setForm((f) => ({ ...f, room: e.target.value }))}
                  placeholder="e.g. Room 402"
                />
              </label>
              <label>
                Max Marks (optional)
                <input
                  type="number"
                  min={1}
                  max={500}
                  value={form.maxMarks}
                  onChange={(e) => setForm((f) => ({ ...f, maxMarks: e.target.value }))}
                  placeholder={form.isOnlineQuiz ? "Auto from questions" : "e.g. 20"}
                />
              </label>
              <label className="full">
                Instructions / Syllabus (optional)
                <textarea
                  rows={2}
                  value={form.instructions}
                  onChange={(e) => setForm((f) => ({ ...f, instructions: e.target.value }))}
                  placeholder="Chapters 1–3, bring calculator..."
                />
              </label>
            </div>
            {formError && <div className="cal-alert error">{formError}</div>}
            <div className="cal-modal-actions">
              <button
                type="button"
                className="cal-btn"
                onClick={() => setModalMode(null)}
                disabled={saving}
              >
                Cancel
              </button>
              <button type="submit" className="cal-btn primary" disabled={saving}>
                {saving ? "Saving..." : modalMode === "create" ? "Schedule & Notify" : "Save & Notify"}
              </button>
            </div>
          </form>
        </div>
      )}

      {isFaculty && showQuestionBank && (
        <QuestionBankModal
          token={token}
          subjects={facultySubjects}
          initialSubjectId={facultySubjects[0]?.subjectId}
          onClose={() => setShowQuestionBank(false)}
          onScheduleQuiz={(subjectId) => {
            const matchingCohort = cohortOptions.find((c) => c.subjectId === subjectId);
            setShowQuestionBank(false);
            openCreateModal(null, null, {
              cohortKey: matchingCohort?.key || cohortOptions[0]?.key || "",
              title: "Quiz 1",
              examType: "Quiz",
              isOnlineQuiz: true,
            });
          }}
        />
      )}

      {resultsTest && (
        <QuizResultsModal
          test={resultsTest}
          isFaculty={isFaculty}
          token={token}
          onClose={() => setResultsTest(null)}
        />
      )}

      {activeQuizAttempt && (
        <QuizPlayerModal
          test={activeQuizAttempt.test}
          attemptData={activeQuizAttempt.attemptData}
          token={token}
          onFinished={() => {
            setActiveQuizAttempt(null);
            loadData();
          }}
        />
      )}
    </div>
  );
}

export default CalendarPage;
